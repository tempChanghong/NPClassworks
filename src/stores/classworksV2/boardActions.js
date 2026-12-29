import {classworksV2Api, clearClassroomScreenToken, describeApiError, getClassroomScreenToken} from "@/utils/classworksV2Client";
import {getServerUrl, joinWorkspaces, leaveWorkspaces, on as socketOn, onConnect} from "@/utils/socketClient";
import {publicationTransitionDelay, sanitizeCourseGroupIds} from "@/utils/classworksSelection";
import {sanitizeBoardDate, todayBoardDate} from "@/utils/boardDate";
import {createServerClock} from "@/utils/serverClock";
import {
  clearCachedScreenFeeds,
  clearCachedScreenSession,
  invalidateTrashCache,
  loadCachedScreenFeed,
  normalizeScreenFeedScope,
  readCachedScreenTimeOffset,
  saveCachedScreenFeed,
} from "@/utils/screenOfflineCache";
import {SELECTION_KEY, saveSelection} from "./studentSelection";
import {isTransientScreenRequestError} from "./screenRequestError";
import {organizePublicationFeed} from "@/utils/publicationFeed";
import {resolveStudentPage, STUDENT_PAGE_SIZE, studentPageItems} from "@/utils/studentFeedPage";

import {activeReads, sharedRead, connectBeforeRead, joinBeforeRead, joinedAfterRead} from "./workspaceReads";

let realtimeCleanup = [];
let refreshTimer = null;
let transitionTimer = null;
let fallbackTimer = null;
let courseOptionsRequest = 0;
let feedRequest = 0;
const feedServerClock = createServerClock();
let lastTransitionKey = "";
let sameTransitionRepeats = 0;

// Never reuse data across dates, terms, sites or classroom selections.
// confirmedAt changes on revalidation even when the actual scope is identical.
function studentFeedScope(store) {
  const {schoolId, termId, administrativeClassId, courseGroupIds, declinedSubjectIds} = store.selection;
  return JSON.stringify([getServerUrl(), store.feedAudience, store.boardDate, schoolId, termId, store.term?.id,
    administrativeClassId, Object.entries(courseGroupIds || {}).sort(), [...(declinedSubjectIds || [])].sort()]);
}

function temporaryCatalogFailure(error) {
  return (error.response || error.isAxiosError) && isTransientScreenRequestError(error);
}

// A catalog refresh is authoritative for this page even if the device cannot
// update its saved copy. Explicit class changes still require a successful write.
function persistRefreshedSelection(store) {
  try {
    if (store.selection.schoolId) saveSelection(store.selection);
    else localStorage.removeItem(SELECTION_KEY);
    store.selectionStorageFailed = false;
  } catch {
    store.selectionStorageFailed = true;
  }
}

// A parallel request can fail before a prerequisite proves it is needed.
// Observe rejection immediately, then handle errors in dependency order.
function pendingResult(promise) {
  return promise.then(value => ({value}), error => ({error}));
}

function resetTransitionTracking() {
  lastTransitionKey = "";
  sameTransitionRepeats = 0;
}

// Mixed into the existing store: actions share its reactive state and Pinia binding.
export const boardActions = {
  clearFeedSnapshot() {
    this.studentFeedScope = "";
    this.studentFeedReadAt = null;
    this.feed = [];
    this.feedPreparations = [];
    this.feedGeneratedAt = null;
    this.feedBoardDate = null;
    this.feedLoadError = "";
    this.feedUsingCache = false;
  },
  async bootstrapStudent({promptForSelection = true} = {}) {
    const version = ++this.studentBootstrapVersion;
    const current = () => version === this.studentBootstrapVersion;
    this.studentLoading = true;
    this.studentScopePending = true;
    this.studentRecovery = "";
    this.studentError = "";
    try {
      const saved = this.selection;
      const candidate = saved.administrativeClassId;
      const classId = typeof candidate === "string" && !/[/\\?#%]/.test(candidate) &&
        !/^\.{1,2}$/.test(candidate) ? candidate : "";
      const schoolsRequest = classworksV2Api.schools();
      // Saved IDs are hints for validation only. Do not join rooms or fetch
      // homework until the current term, active class and course options agree.
      const catalogRequest = saved.schoolId && pendingResult(this.fetchSchoolCatalog(saved.schoolId));
      const optionsRequest = classId && pendingResult(classworksV2Api.courseOptions(classId));
      const validationRequest = classId && pendingResult(classworksV2Api.validateStudentSelection(classId, {
        courseGroupIds: saved.courseGroupIds || {},
        declinedSubjectIds: saved.declinedSubjectIds || [],
      }));
      const schools = await schoolsRequest;
      if (!current()) return;
      this.schools = schools;
      const savedSchoolExists = this.schools.some((school) => school.id === this.selection.schoolId);
      if (this.selection.schoolId && !savedSchoolExists) {
        if (this.feedAudience === "student") this.clearFeedSnapshot();
        this.selection = {};
        this.courseOptions = null;
        this.studentNotice = "学校配置已经更新，请重新选择行政班和走班。";
        persistRefreshedSelection(this);
      }
      const schoolId = (savedSchoolExists ? this.selection.schoolId : "")
        || (this.schools.length === 1 ? this.schools[0].id : "");
      if (!schoolId) {
        if (promptForSelection) this.selectionDialog = true;
        return;
      }
      const catalog = savedSchoolExists && catalogRequest ? await catalogRequest
        : await pendingResult(this.fetchSchoolCatalog(schoolId));
      if (!current()) return;
      if (catalog.error) throw catalog.error;
      this.applySchoolCatalog(catalog.value);
      if (this.feedAudience === "student" && this.studentFeedScope !== studentFeedScope(this)) this.clearFeedSnapshot();
      const activeClass = this.administrativeClasses.find(item => item.id === classId);
      if (!classId || !this.selection.administrativeClassId || !activeClass) {
        if (this.selection.administrativeClassId) this.clearStudentSelection();
        if (promptForSelection) this.selectionDialog = true;
        return;
      }

      const options = await optionsRequest;
      if (!current()) return;
      if (options.error) throw options.error;
      this.courseOptions = options.value;
      const sanitized = sanitizeCourseGroupIds(this.courseOptions, saved.courseGroupIds);
      if (JSON.stringify(sanitized) !== JSON.stringify(saved.courseGroupIds || {})) {
        if (this.feedAudience === "student") this.clearFeedSnapshot();
        this.selection = {...this.selection, courseGroupIds: sanitized};
        persistRefreshedSelection(this);
        this.studentNotice = "班级配置已经更新，已移除失效的走班选择，请确认当前选班。";
      }
      const {value: validation, error} = await validationRequest;
      if (!current()) return;
      if (!error) {
        const groups = validation.normalized.courseGroupIds;
        if ((validation.administrativeClass && validation.administrativeClass.id !== classId)
          || Object.entries(groups).some(([subject, id]) => sanitized[subject] !== id)) {
          this.studentRecovery = "选班配置刚刚发生变化，请重新核对。";
          if (this.feedAudience === "student") this.clearFeedSnapshot();
          return;
        }
        this.selectionIssues = validation.issues || [];
        this.selectionNeedsConfirmation = false;
        this.selection = {
          ...this.selection,
          administrativeClassName: activeClass.name || this.selection.administrativeClassName,
          schoolName: schools.find(school => school.id === schoolId)?.name || this.selection.schoolName,
          termId: this.term?.id,
          courseGroupIds: groups,
          declinedSubjectIds: validation.normalized.declinedSubjectIds,
          confirmedAt: validation.confirmedAt,
        };
        persistRefreshedSelection(this);
      } else if (error.response?.data?.code === "STUDENT_SELECTION_INVALID") {
        this.selectionIssues = error.response.data.data?.issues || [];
        this.selectionNeedsConfirmation = true;
        this.studentNotice = "请重新确认走班选择：每个走班科目都要选择教学班或明确标记为不修读。";
        if (promptForSelection) this.selectionDialog = true;
      } else if (temporaryCatalogFailure(error)) {
        this.studentRecovery = "暂时无法核对走班，已保留原选择。";
      } else throw error;
      this.studentScopePending = false;
      if (this.feedAudience === "student") {
        await joinBeforeRead(this);
        await this.loadStudentFeed({isCurrent: current});
      }
    } catch (error) {
      if (!current()) return;
      if (error.response?.data?.code === "ADMIN_CLASS_NOT_FOUND") {
        this.clearStudentSelection();
        this.studentNotice = "原行政班已停用，请重新选择班级。";
        if (promptForSelection) this.selectionDialog = true;
      } else if (temporaryCatalogFailure(error)) {
        this.studentRecovery = "暂时无法加载班级信息，联网后会重新核对。";
      } else {
        if (this.feedAudience === "student") this.clearFeedSnapshot();
        this.studentError = describeApiError(error, "加载学校和班级失败");
      }
    } finally {
      if (current()) this.studentLoading = false;
    }
  },

  async fetchSchoolCatalog(schoolId) {
    const term = await classworksV2Api.currentTerm(schoolId);
    const [grades, administrativeClasses, subjects] = await Promise.all([
      classworksV2Api.grades(term.id),
      classworksV2Api.workspaces({termId: term.id, type: "ADMIN_CLASS"}),
      classworksV2Api.subjects(schoolId),
    ]);
    return {schoolId, term, grades, administrativeClasses, subjects};
  },

  applySchoolCatalog(catalog) {
    this.term = catalog.term;
    this.grades = catalog.grades;
    this.administrativeClasses = catalog.administrativeClasses;
    this.studentSubjects = catalog.subjects;
    if (this.selection.schoolId !== catalog.schoolId) {
      this.selection = {schoolId: catalog.schoolId, courseGroupIds: {}};
      this.courseOptions = null;
      this.selectionIssues = [];
      this.selectionNeedsConfirmation = false;
    }
  },

  async loadCourseOptions(administrativeClassId) {
    const requestId = ++courseOptionsRequest;
    const result = administrativeClassId
      ? await classworksV2Api.courseOptions(administrativeClassId)
      : null;
    if (requestId === courseOptionsRequest) this.courseOptions = result;
    return result;
  },

  async commitStudentSelection({schoolId, administrativeClassId, courseGroupIds, declinedSubjectIds}, {
    catalog = null, courseOptions = null, isCurrent = () => true, onInvalid = null,
  } = {}) {
    const school = this.schools.find((item) => item.id === schoolId);
    const administrativeClass = (catalog?.administrativeClasses || this.administrativeClasses).find(
      (item) => item.id === administrativeClassId,
    );
    if (!school || !administrativeClass || (catalog && catalog.schoolId !== schoolId)) throw new Error("请选择有效的学校和行政班");
    let options = courseOptions || this.courseOptions;
    if (options?.administrativeClass?.id !== administrativeClassId) {
      options = await classworksV2Api.courseOptions(administrativeClassId);
    }
    if (!isCurrent()) return;
    let validation;
    try {
      validation = await classworksV2Api.validateStudentSelection(administrativeClassId, {
        courseGroupIds,
        declinedSubjectIds,
      });
    } catch (error) {
      if (!isCurrent()) return;
      if (error.response?.data?.code !== "STUDENT_SELECTION_INVALID") throw error;
      const issues = error.response?.data?.data?.issues || [];
      let refreshedOptions = options;
      try { refreshedOptions = await classworksV2Api.courseOptions(administrativeClassId); }
      catch { /* Retain the draft when its catalog cannot be read. */ }
      if (!isCurrent()) return;
      if (onInvalid) onInvalid(issues, refreshedOptions);
      else {
        this.selectionIssues = issues;
        this.selectionNeedsConfirmation = true;
        this.courseOptions = refreshedOptions;
      }
      throw error;
    }
    if (!isCurrent()) return;
    const selection = {
      schoolId,
      schoolName: school.name,
      termId: (catalog ? catalog.term : this.term)?.id,
      administrativeClassId,
      administrativeClassName: administrativeClass.name,
      courseGroupIds: validation.normalized.courseGroupIds,
      declinedSubjectIds: validation.normalized.declinedSubjectIds,
      confirmedAt: validation.confirmedAt,
    };
    // A refused storage write must leave the current board and draft intact.
    saveSelection(selection);
    this.selectionStorageFailed = false;
    const version = ++this.studentBootstrapVersion;
    this.studentScopePending = false;
    this.studentLoading = false;
    this.studentRecovery = "";
    const oldWorkspaceIds = this.selectedWorkspaceIds;
    if (catalog) {
      this.term = catalog.term;
      this.grades = catalog.grades;
      this.administrativeClasses = catalog.administrativeClasses;
      this.studentSubjects = catalog.subjects;
    }
    this.courseOptions = options;
    this.selection = selection;
    this.selectionIssues = validation.issues || [];
    this.selectionNeedsConfirmation = false;
    this.studentError = "";
    this.studentNotice = "";
    this.selectionDialog = false;
    if (this.feedAudience === "student") {
      if (this.studentFeedScope !== studentFeedScope(this)) this.clearFeedSnapshot();
      leaveWorkspaces(oldWorkspaceIds);
      await joinBeforeRead(this);
    }
    if (version !== this.studentBootstrapVersion) return;
    if (this.feedAudience === "student") await this.loadStudentFeed();
  },

  clearStudentSelection() {
    this.studentBootstrapVersion++;
    this.studentScopePending = false;
    this.studentLoading = false;
    this.studentRecovery = "";
    if (this.feedAudience === "student") leaveWorkspaces(this.selectedWorkspaceIds);
    this.selection = {};
    this.courseOptions = null;
    if (this.feedAudience === "student") {
      this.clearFeedSnapshot();
      this.feedLoading = false;
      feedRequest += 1;
      clearTimeout(transitionTimer);
      transitionTimer = null;
    }
    this.studentNotice = "";
    this.selectionIssues = [];
    this.selectionNeedsConfirmation = false;
    persistRefreshedSelection(this);
    joinWorkspaces(this.realtimeWorkspaceIds);
  },

  async loadStudentFeed({isCurrent = () => true, force = false} = {}) {
    if (!isCurrent() || this.studentScopePending || this.feedAudience !== "student") return;
    return sharedRead(this, "student", studentFeedScope(this), force, async track => {
      const requestId = ++feedRequest;
      if (this.selectedWorkspaceIds.length === 0) {
        this.clearFeedSnapshot();
        this.feedLoading = false;
        return;
      }
      const boardDate = this.boardDate;
      let scope = studentFeedScope(this);
      if (this.studentFeedScope !== scope) {
        this.clearFeedSnapshot();
      }
      this.feedLoading = true;
      if (!this.studentFeedReadAt) this.feedLoadError = "";
      this.feedUsingCache = false;
      let selectionSnapshot = JSON.stringify(this.selection);
      const current = () => requestId === feedRequest && !this.studentScopePending && this.feedAudience === "student" && isCurrent()
        && studentFeedScope(this) === scope && JSON.stringify(this.selection) === selectionSnapshot;
      track(current);
      try {
        let result;
        try {
          result = await classworksV2Api.feed(this.selectedWorkspaceIds, boardDate, {isCurrent: current, studentIndex: true});
        } catch (error) {
          if (!current()) return;
          if (error.response?.data?.code !== "WORKSPACE_NOT_FOUND" || !this.selection.administrativeClassId) throw error;
          this.clearFeedSnapshot();
          const optionsRequest = courseOptionsRequest;
          let options;
          try {
            options = await classworksV2Api.courseOptions(this.selection.administrativeClassId);
          } catch { throw error; }
          if (!current() || optionsRequest !== courseOptionsRequest) return;
          if (options?.administrativeClass?.id !== this.selection.administrativeClassId) throw error;
          const sanitized = sanitizeCourseGroupIds(options, this.selection.courseGroupIds);
          if (JSON.stringify(sanitized) === JSON.stringify(this.selection.courseGroupIds || {})) throw error;
          const oldWorkspaceIds = this.selectedWorkspaceIds;
          this.selection = {...this.selection, courseGroupIds: sanitized, confirmedAt: null};
          scope = studentFeedScope(this);
          selectionSnapshot = JSON.stringify(this.selection);
          persistRefreshedSelection(this);
          this.courseOptions = options;
          this.selectionNeedsConfirmation = true;
          this.selectionIssues = [];
          this.studentNotice = "班级配置已经更新，已移除失效的走班选择；其他班级作业仍可查看，请重新确认选班。";
          this.selectionDialog = true;
          leaveWorkspaces(oldWorkspaceIds);
          await joinBeforeRead(this);
          if (!current()) return;
          // Retry once with the remaining valid spaces; never loop on catalog/feed disagreement.
          result = await classworksV2Api.feed(this.selectedWorkspaceIds, boardDate, {isCurrent: current, studentIndex: true});
        }
        if (!current()) return;
        if (result.items?.some(row => row.summaryOnly)) {
          const first = studentPageItems(organizePublicationFeed(result.items), STUDENT_PAGE_SIZE);
          const details = await resolveStudentPage(first,
            ids => classworksV2Api.studentFeedDetails(this.selectedWorkspaceIds, boardDate, ids), current);
          if (!current()) return;
          const byId = new Map(details.map(row => [row.id, row]));
          result.items = result.items.map(row => byId.get(row.id) || row);
        }
        this.studentFeedScope = scope;
        this.studentFeedReadAt = Date.now();
        this.feedLoadError = "";
        this.feed = result.items || []; this.feedPreparations = result.preparations || [];
        this.feedGeneratedAt = result.generatedAt;
        this.feedBoardDate = boardDate;
        feedServerClock.record(result.generatedAt);
        this.scheduleFeedTransition(result.nextTransitionAt, {generatedAt: result.generatedAt, online: true});
      } catch (error) {
        if (current()) {
          if (!isTransientScreenRequestError(error) || this.studentFeedScope !== scope) this.clearFeedSnapshot();
          this.feedLoadError = describeApiError(error, "加载作业失败");
        }
      } finally {
        if (requestId === feedRequest) this.feedLoading = false;
      }
    });
  },

  async loadStudentDetails(items, signal) {
    const feed = this.feed;
    const scope = this.studentFeedScope;
    return resolveStudentPage(items,
      ids => classworksV2Api.studentFeedDetails(this.selectedWorkspaceIds, this.boardDate, ids, signal),
      () => !signal?.aborted && this.feed === feed && scope === studentFeedScope(this) && this.feedAudience === "student");
  },

  async loadScreenFeed({isCurrent = () => true} = {}) {
    if (!this.screenSession || !isCurrent()) return;
    const requestId = ++feedRequest;
    const bindingId = this.screenSession.binding.id;
    const boardDate = this.boardDate;
    const token = getClassroomScreenToken();
    const feedScope = normalizeScreenFeedScope(this.screenSession);
    const workspaceScope = () => JSON.stringify([...this.activeWorkspaceIds].sort());
    const workspaceIds = workspaceScope();
    const current = () => requestId === feedRequest && this.feedAudience === "screen" && isCurrent()
      && this.screenSession?.binding?.id === bindingId && this.boardDate === boardDate
      && getClassroomScreenToken() === token && workspaceScope() === workspaceIds;
    if (this.feedBoardDate !== boardDate) {
      this.clearFeedSnapshot();
    }
    this.feedLoading = true;
    this.feedLoadError = "";
    this.feedUsingCache = false;
    try {
      const result = await classworksV2Api.classroomScreenFeed(boardDate, {isCurrent: current});
      if (!current()) return;
      this.feed = result.items || []; this.feedPreparations = result.preparations || [];
      this.feedGeneratedAt = result.generatedAt;
      this.feedBoardDate = boardDate;
      feedServerClock.record(result.generatedAt);
      saveCachedScreenFeed(bindingId, boardDate, result, undefined, feedScope);
      this.scheduleFeedTransition(result.nextTransitionAt, {generatedAt: result.generatedAt, online: true});
      return true;
    } catch (error) {
      if (!current()) return;
      const offlineOffset = readCachedScreenTimeOffset(bindingId, boardDate);
      if (offlineOffset) {
        feedServerClock.restoreOfflineOffset(offlineOffset.serverOffsetMs, offlineOffset.savedAt);
      }
      const offlineNow = feedServerClock.nowMs({online: false});
      const cached = isTransientScreenRequestError(error)
        ? loadCachedScreenFeed(bindingId, boardDate, undefined, feedScope, {nowMs: offlineNow})
        : null;
      if (cached) {
        this.feed = cached.items || []; this.feedPreparations = cached.preparations || [];
        this.feedGeneratedAt = cached.generatedAt;
        this.feedBoardDate = boardDate;
        this.feedUsingCache = true;
        this.feedLoadError = "当前无法连接服务器，正在显示这台大屏上次同步的内容";
        this.scheduleFeedTransition(cached.nextTransitionAt, {online: false});
        return;
      }
      this.feed = []; this.feedPreparations = [];
      this.feedGeneratedAt = null;
      this.feedBoardDate = null;
      this.feedLoadError = describeApiError(error, "加载大屏作业失败");
      if ([401, 409].includes(error.response?.status)) {
        const oldWorkspaceIds = this.activeWorkspaceIds;
        leaveWorkspaces(oldWorkspaceIds);
        clearClassroomScreenToken();
        clearCachedScreenSession();
        clearCachedScreenFeeds(bindingId);
        this.screenSession = null;
        this.feedAudience = "student";
        this.clearFeedSnapshot();
        resetTransitionTracking();
        feedServerClock.reset();
        joinWorkspaces(this.realtimeWorkspaceIds);
      }
    } finally {
      if (requestId === feedRequest) this.feedLoading = false;
    }
  },

  async refreshAfterTrash(op, {confirmed = true} = {}) {
    const bindingId = this.screenSession?.binding.id;
    const isScreen = this.feedAudience === "screen" && bindingId;
    if (isScreen) invalidateTrashCache(bindingId, op);
    if (confirmed && op.action === "TRASH") {
      const removeTarget = item => {
        if (item.id !== op.publicationId || item.revision > op.revision ||
            !item.targets?.some(t => t.workspaceId === op.workspaceId)) return [item];
        const targets = item.targets.filter(t => t.workspaceId !== op.workspaceId);
        return targets.length ? [{...item, targets}] : [];
      };
      if (!op.boardDate || op.boardDate === this.boardDate) {
        this.feed = this.feed.flatMap(removeTarget);
        this.feedPreparations = this.feedPreparations.flatMap(removeTarget);
      }
      if (this.feedAudience === "teacher") {
        this.teacherPublications = this.teacherPublications.flatMap(removeTarget);
      }
    }
    const active = this.loadActiveFeed({force: true});
    if (isScreen && op.boardDate !== this.boardDate) {
      const version = feedRequest, token = getClassroomScreenToken();
      const scope = normalizeScreenFeedScope(this.screenSession);
      const current = () => version === feedRequest && this.screenSession?.binding.id === bindingId &&
        getClassroomScreenToken() === token && this.feedAudience === "screen";
      try {
        const result = await classworksV2Api.classroomScreenFeed(op.boardDate, {isCurrent: current});
        if (current()) saveCachedScreenFeed(bindingId, op.boardDate, result, undefined, scope);
      } catch { /* Keep the invalidated snapshot absent until a successful read. */ }
    }
    await active;
  },

  async loadActiveFeed(options) {
    return this.feedAudience === "screen"
      ? this.loadScreenFeed(options)
      : this.loadStudentFeed(options);
  },

  async setBoardDate(value) {
    const nextDate = sanitizeBoardDate(value, this.boardDate);
    if (nextDate === this.boardDate) return;
    resetTransitionTracking();
    this.clearFeedSnapshot();
    this.boardDate = nextDate;
    await this.loadActiveFeed();
  },

  async copyScreenBoardToToday() {
    const targetBoardDate = todayBoardDate();
    this.screenError = "";
    try {
      const result = await classworksV2Api.copyClassroomScreenBoard(this.boardDate, targetBoardDate);
      if (targetBoardDate !== this.boardDate) {
        resetTransitionTracking();
        this.clearFeedSnapshot();
      }
      this.boardDate = targetBoardDate;
      await this.loadScreenFeed();
      return result;
    } catch (error) {
      this.screenError = describeApiError(error, "复制作业失败");
      throw error;
    }
  },

  async setFeedAudience(audience) {
    if (this.feedAudience !== audience) {
      leaveWorkspaces(this.activeWorkspaceIds);
      this.studentBootstrapVersion++;
      this.studentLoading = false;
      this.feedLoading = false;
      feedRequest++;
      this.feedAudience = audience;
      resetTransitionTracking();
      this.clearFeedSnapshot();
    }
    if (audience === "student") return this.bootstrapStudent({promptForSelection: false});
    if (audience === "screen" && this.screenSession) {
      joinWorkspaces(this.realtimeWorkspaceIds);
      return this.loadScreenFeed();
    }
  },

  scheduleFeedTransition(nextTransitionAt, {generatedAt = null, online = true} = {}) {
    clearTimeout(transitionTimer);
    transitionTimer = null;
    if (!nextTransitionAt) {
      resetTransitionTracking();
      return;
    }
    const transitionKey = `${this.feedAudience}:${this.boardDate}:${nextTransitionAt}`;
    if (transitionKey === lastTransitionKey) {
      sameTransitionRepeats += 1;
    } else {
      lastTransitionKey = transitionKey;
      sameTransitionRepeats = 0;
    }
    const serverMs = online && generatedAt ? feedServerClock.record(generatedAt) : null;
    const referenceNow = online
      ? (serverMs ?? feedServerClock.nowMs({online: true}) ?? Date.now())
      : (feedServerClock.nowMs({online: false}) ?? Date.now());
    const delay = publicationTransitionDelay(nextTransitionAt, referenceNow, {
      repeatCount: sameTransitionRepeats,
    });
    if (delay === null) {
      resetTransitionTracking();
      return;
    }
    transitionTimer = setTimeout(() => this.loadActiveFeed({force: true}), delay);
  },

  startRealtime({activeRole = () => this.feedAudience, startup} = {}) {
    realtimeCleanup.forEach((cleanup) => cleanup?.());
    realtimeCleanup = [];
    clearTimeout(refreshTimer);
    refreshTimer = null;
    clearInterval(fallbackTimer);
    fallbackTimer = null;
    let disposed = false;
    let running = null;
    let starting = Boolean(startup);
    let pending = false;
    let pendingResume = false;
    let retryTimer = null;
    let retryCount = 0;
    const needsRecovery = () => (activeRole() === "student" && this.studentRecovery) ||
      (activeRole() === "teacher" && this.teacherRecovery);
    realtimeCleanup.push(() => { disposed = true; pending = false; clearTimeout(retryTimer); });
    // A socket can reconnect before HTTP is healthy. Bound retries per wakeup.
    const retryAfterResume = () => {
      clearTimeout(retryTimer);
      if (!needsRecovery()) { retryCount = 0; return; }
      if (disposed || retryCount >= 3 || navigator.onLine === false || document.visibilityState === "hidden") return;
      retryTimer = setTimeout(() => {
        if (needsRecovery()) resume();
      }, 1000 * 2 ** retryCount++);
    };
    const visible = () => activeRole() === "screen" || document.visibilityState !== "hidden";
    const drain = () => {
      if (disposed || running || !visible()) return running;
      running = (async () => {
        while (pending && !disposed && visible()) {
          // Include manual and bootstrap reads. Arrivals while waiting collapse
          // into the same trailing pass, never into the pre-event response.
          const reads = activeReads(this, activeRole());
          if (reads.length) {
            await Promise.allSettled(reads);
            continue;
          }
          const resume = pendingResume;
          pendingResume = false;
          pending = false;
          // Wait for every request, even if one fails, before draining new events.
          const recoverStudent = resume && this.studentRecovery && activeRole() === "student";
          const tasks = [];
          if (recoverStudent) {
            if (!this.studentLoading) tasks.push(() => this.bootstrapStudent({promptForSelection: false}));
          } else if (activeRole() !== "teacher") {
            tasks.push(() => this.loadActiveFeed({isCurrent: () => !disposed}));
          }
          if (resume && this.teacherRecovery && activeRole() === "teacher") {
            if (!this.teacherLoading) tasks.push(() => this.bootstrapTeacher());
          } else if (activeRole() === "teacher" && this.isTeacherSignedIn) {
            tasks.push(() => this.refreshTeacherPublications({initial: true}));
            tasks.push(() => this.refreshTeacherActionCenter({initial: true}));
          }
          await Promise.allSettled(tasks.map(task => Promise.resolve().then(task)));
          if (resume) retryAfterResume();
        }
      })().finally(() => {
        running = null;
        if (pending && !disposed) return drain();
      });
      return running;
    };
    const requestRefresh = ({immediate = false, resume = false} = {}) => {
      if (disposed) return;
      pendingResume ||= resume;
      pending = true;
      if (running) return running;
      if (immediate) {
        clearTimeout(refreshTimer);
        refreshTimer = null;
        return drain();
      }
      refreshTimer ??= setTimeout(() => {
        refreshTimer = null;
        drain();
      }, 250);
    };
    const refresh = () => requestRefresh();
    const publicationChanged = () => {
      // A read begun before this event must not repopulate the screen cache
      // while the debounced replacement is waiting for earlier reads to drain.
      if (!disposed && this.feedAudience === "screen" && this.screenSession?.publicationTrash) {
        feedRequest++;
        this.feedLoading = false;
      }
      refresh();
    };
    for (const event of [
      "publication.feed.changed",
      "publication.created",
      "publication.updated",
      "publication.withdrawn",
      "publication.certified",
      "publication.restored",
    ]) {
      realtimeCleanup.push(socketOn(event, publicationChanged));
    }
    let joinRetries = 0, rejoinTimer;
    realtimeCleanup.push(() => clearTimeout(rejoinTimer));
    realtimeCleanup.push(socketOn("workspaces-joined", result => {
      if (joinedAfterRead(this, result)) refresh();
    }));
    realtimeCleanup.push(socketOn("workspaces-join-error", () => {
      if (disposed || rejoinTimer || joinRetries >= 3) return;
      rejoinTimer = setTimeout(() => {
        rejoinTimer = null;
        joinWorkspaces(this.realtimeWorkspaceIds, {connectedOnly: true});
        refresh();
      }, 1000 * 2 ** joinRetries++);
    }));
    realtimeCleanup.push(onConnect(async () => {
      joinRetries = 0;
      clearTimeout(rejoinTimer);
      rejoinTimer = null;
      // During initial discovery there are no reads to reconcile yet. Each
      // role will join its rooms and read after verifying the selection/account.
      if (starting && ((activeRole() === "student" && this.studentScopePending) ||
        (activeRole() === "teacher" && !this.account && this.teacherLoading))) return;
      if (connectBeforeRead(this)) return;
      await joinBeforeRead(this);
      // Socket events missed during a disconnect are not replayed by the server.
      requestRefresh({resume: true});
    }));
    const resume = (event) => {
      if (event) retryCount = 0;
      if (navigator.onLine !== false && document.visibilityState !== "hidden") requestRefresh({resume: true});
    };
    const pageShown = (event) => { if (event.persisted) resume(event); };
    window.addEventListener("online", resume);
    window.addEventListener("visibilitychange", resume);
    window.addEventListener("pageshow", pageShown);
    realtimeCleanup.push(() => window.removeEventListener("online", resume));
    realtimeCleanup.push(() => window.removeEventListener("visibilitychange", resume));
    realtimeCleanup.push(() => window.removeEventListener("pageshow", pageShown));
    // Subscribe before the first read settles. Coalesce invalidations received
    // during that read, but never let an old role refresh the new one.
    if (startup) {
      running = Promise.allSettled([startup]).then(() => {
        starting = false;
        running = null;
        if (disposed) return;
        if (pending) return drain();
        retryAfterResume();
      });
    } else {
      joinWorkspaces(this.realtimeWorkspaceIds);
      retryAfterResume();
    }
    fallbackTimer = setInterval(() => {
      if (document.visibilityState !== "hidden") {
        if (this.activeWorkspaceIds.length > 0 || this.isTeacherSignedIn || this.teacherRecovery || this.studentRecovery) {
          return requestRefresh({immediate: true, resume: true});
        }
      }
    }, 5 * 60 * 1000);
  },

  stopRealtime() {
    realtimeCleanup.forEach((cleanup) => cleanup?.());
    realtimeCleanup = [];
    clearTimeout(refreshTimer);
    refreshTimer = null;
    clearTimeout(transitionTimer);
    transitionTimer = null;
    clearInterval(fallbackTimer);
    fallbackTimer = null;
    resetTransitionTracking();
  },
};
