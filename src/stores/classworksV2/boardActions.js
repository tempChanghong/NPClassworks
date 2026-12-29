import {classworksV2Api, clearClassroomScreenToken, describeApiError, getClassroomScreenToken} from "@/utils/classworksV2Client";
import {joinWorkspaces, leaveWorkspaces, on as socketOn, onConnect} from "@/utils/socketClient";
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

let realtimeCleanup = [];
let refreshTimer = null;
let transitionTimer = null;
let fallbackTimer = null;
let courseOptionsRequest = 0;
let feedRequest = 0;
const feedServerClock = createServerClock();
let lastTransitionKey = "";
let sameTransitionRepeats = 0;

function resetTransitionTracking() {
  lastTransitionKey = "";
  sameTransitionRepeats = 0;
}

// Mixed into the existing store: actions share its reactive state and Pinia binding.
export const boardActions = {
  clearFeedSnapshot() {
    this.feed = [];
    this.feedPreparations = [];
    this.feedGeneratedAt = null;
    this.feedBoardDate = null;
    this.feedLoadError = "";
    this.feedUsingCache = false;
  },
  async bootstrapStudent({promptForSelection = true} = {}) {
    this.studentLoading = true;
    this.studentError = "";
    try {
      this.schools = await classworksV2Api.schools();
      const savedSchoolExists = this.schools.some((school) => school.id === this.selection.schoolId);
      if (this.selection.schoolId && !savedSchoolExists) {
        this.selection = {};
        this.courseOptions = null;
        this.studentNotice = "学校配置已经更新，请重新选择行政班和走班。";
        localStorage.removeItem(SELECTION_KEY);
      }
      const schoolId = (savedSchoolExists ? this.selection.schoolId : "")
        || (this.schools.length === 1 ? this.schools[0].id : "");
      if (!schoolId) {
        this.selectionDialog = promptForSelection;
        return;
      }
      await this.loadSchool(schoolId, {preserveSelection: true});
      if (this.selection.administrativeClassId) {
        const exists = this.administrativeClasses.some(
          (workspace) => workspace.id === this.selection.administrativeClassId,
        );
        if (exists) {
          this.courseOptions = await classworksV2Api.courseOptions(
            this.selection.administrativeClassId,
          );
          const sanitized = sanitizeCourseGroupIds(
            this.courseOptions,
            this.selection.courseGroupIds,
          );
          if (JSON.stringify(sanitized) !== JSON.stringify(this.selection.courseGroupIds || {})) {
            this.selection = {...this.selection, courseGroupIds: sanitized};
            saveSelection(this.selection);
            this.studentNotice = "班级配置已经更新，已移除失效的走班选择，请确认当前选班。";
          }
          try {
            const validation = await classworksV2Api.validateStudentSelection(
              this.selection.administrativeClassId,
              {
                courseGroupIds: this.selection.courseGroupIds || {},
                declinedSubjectIds: this.selection.declinedSubjectIds || [],
              },
            );
            this.selectionIssues = validation.issues || [];
            this.selectionNeedsConfirmation = false;
            this.selection = {
              ...this.selection,
              courseGroupIds: validation.normalized.courseGroupIds,
              declinedSubjectIds: validation.normalized.declinedSubjectIds,
              confirmedAt: validation.confirmedAt,
            };
            saveSelection(this.selection);
          } catch (validationError) {
            const validation = validationError.response?.data?.data;
            this.selectionIssues = validation?.issues || [];
            this.selectionNeedsConfirmation = true;
            this.studentNotice = "请重新确认走班选择：每个走班科目都要选择教学班或明确标记为不修读。";
            this.selectionDialog = promptForSelection;
          }
          if (this.feedAudience === "student") await this.loadStudentFeed();
        } else {
          this.clearStudentSelection();
          this.selectionDialog = promptForSelection;
        }
      } else {
        this.selectionDialog = promptForSelection;
      }
    } catch (error) {
      this.studentError = describeApiError(error, "加载学校和班级失败");
    } finally {
      this.studentLoading = false;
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

  async loadSchool(schoolId, {preserveSelection = false} = {}) {
    const catalog = await this.fetchSchoolCatalog(schoolId);
    this.term = catalog.term;
    this.grades = catalog.grades;
    this.administrativeClasses = catalog.administrativeClasses;
    this.studentSubjects = catalog.subjects;
    if (!preserveSelection || this.selection.schoolId !== schoolId) {
      this.selection = {schoolId, courseGroupIds: {}};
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
      const issues = error.response?.data?.data?.issues || [];
      let refreshedOptions = options;
      if (error.response?.data?.code === "STUDENT_SELECTION_INVALID") {
        try { refreshedOptions = await classworksV2Api.courseOptions(administrativeClassId); }
        catch { /* Retain the draft when its catalog cannot be read. */ }
      }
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
    const oldWorkspaceIds = this.selectedWorkspaceIds;
    if (catalog) {
      this.term = catalog.term;
      this.grades = catalog.grades;
      this.administrativeClasses = catalog.administrativeClasses;
      this.studentSubjects = catalog.subjects;
    }
    this.courseOptions = options;
    const sanitizedCourseGroupIds = validation.normalized.courseGroupIds;
    this.selection = {
      schoolId,
      schoolName: school.name,
      termId: this.term?.id,
      administrativeClassId,
      administrativeClassName: administrativeClass.name,
      courseGroupIds: sanitizedCourseGroupIds,
      declinedSubjectIds: validation.normalized.declinedSubjectIds,
      confirmedAt: validation.confirmedAt,
    };
    this.selectionIssues = validation.issues || [];
    this.selectionNeedsConfirmation = false;
    saveSelection(this.selection);
    if (this.feedAudience === "student") {
      leaveWorkspaces(oldWorkspaceIds);
      joinWorkspaces(this.realtimeWorkspaceIds);
    }
    this.selectionDialog = false;
    if (this.feedAudience === "student") await this.loadStudentFeed();
  },

  clearStudentSelection() {
    if (this.feedAudience === "student") leaveWorkspaces(this.selectedWorkspaceIds);
    this.selection = {};
    this.courseOptions = null;
    this.feed = []; this.feedPreparations = [];
    this.feedLoadError = "";
    this.feedUsingCache = false;
    this.studentNotice = "";
    this.selectionIssues = [];
    this.selectionNeedsConfirmation = false;
    feedRequest += 1;
    clearTimeout(transitionTimer);
    transitionTimer = null;
    localStorage.removeItem(SELECTION_KEY);
    joinWorkspaces(this.realtimeWorkspaceIds);
  },

  async loadStudentFeed({isCurrent = () => true} = {}) {
    if (!isCurrent()) return;
    const requestId = ++feedRequest;
    if (this.selectedWorkspaceIds.length === 0) {
      if (this.feedAudience === "student") {
        this.clearFeedSnapshot();
      }
      return;
    }
    const boardDate = this.boardDate;
    if (this.feedBoardDate !== boardDate) {
      this.clearFeedSnapshot();
    }
    this.feedLoading = true;
    this.feedLoadError = "";
    this.feedUsingCache = false;
    this.studentError = "";
    let selectionSnapshot = JSON.stringify(this.selection);
    const current = () => requestId === feedRequest && this.feedAudience === "student" && isCurrent()
      && this.boardDate === boardDate && JSON.stringify(this.selection) === selectionSnapshot;
    try {
      let result;
      try {
        result = await classworksV2Api.feed(this.selectedWorkspaceIds, boardDate, {isCurrent: current});
      } catch (error) {
        if (!current()) return;
        if (error.response?.data?.code !== "WORKSPACE_NOT_FOUND" || !this.selection.administrativeClassId) throw error;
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
        selectionSnapshot = JSON.stringify(this.selection);
        saveSelection(this.selection);
        this.courseOptions = options;
        this.selectionNeedsConfirmation = true;
        this.selectionIssues = [];
        this.studentNotice = "班级配置已经更新，已移除失效的走班选择；其他班级作业仍可查看，请重新确认选班。";
        this.selectionDialog = true;
        leaveWorkspaces(oldWorkspaceIds);
        joinWorkspaces(this.realtimeWorkspaceIds);
        // Retry once with the remaining valid spaces; never loop on catalog/feed disagreement.
        result = await classworksV2Api.feed(this.selectedWorkspaceIds, boardDate, {isCurrent: current});
      }
      if (!current()) return;
      this.feed = result.items || []; this.feedPreparations = result.preparations || [];
      this.feedGeneratedAt = result.generatedAt;
      this.feedBoardDate = boardDate;
      feedServerClock.record(result.generatedAt);
      this.scheduleFeedTransition(result.nextTransitionAt, {generatedAt: result.generatedAt, online: true});
    } catch (error) {
      if (current()) {
        this.feed = []; this.feedPreparations = [];
        this.feedGeneratedAt = null;
        this.feedBoardDate = null;
        this.feedLoadError = describeApiError(error, "加载作业失败");
      }
    } finally {
      if (requestId === feedRequest) this.feedLoading = false;
    }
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

  async refreshAfterTrash(op) {
    const bindingId = this.screenSession?.binding.id;
    const isScreen = this.feedAudience === "screen" && bindingId;
    if (isScreen) invalidateTrashCache(bindingId, op);
    if (op.action === "TRASH") {
      const keep = item => item.id !== op.publicationId || item.revision > op.revision ||
        !item.targets?.some(t => t.workspaceId === op.workspaceId);
      this.feed = this.feed.filter(keep);
      this.feedPreparations = this.feedPreparations.filter(keep);
    }
    const active = this.loadActiveFeed();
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
    const nextAudience = audience === "screen" && this.screenSession ? "screen" : "student";
    if (nextAudience === this.feedAudience) return this.loadActiveFeed();
    const oldWorkspaceIds = this.activeWorkspaceIds;
    leaveWorkspaces(oldWorkspaceIds);
    this.feedAudience = nextAudience;
    resetTransitionTracking();
    this.clearFeedSnapshot();
    joinWorkspaces(this.realtimeWorkspaceIds);
    return this.loadActiveFeed();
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
    transitionTimer = setTimeout(() => this.loadActiveFeed(), delay);
  },

  startRealtime() {
    realtimeCleanup.forEach((cleanup) => cleanup?.());
    realtimeCleanup = [];
    clearTimeout(refreshTimer);
    refreshTimer = null;
    clearInterval(fallbackTimer);
    fallbackTimer = null;
    let disposed = false;
    let running = null;
    let pending = false;
    let pendingPublications = false;
    realtimeCleanup.push(() => { disposed = true; pending = false; });
    const drain = () => {
      if (disposed || running) return running;
      running = (async () => {
        while (pending && !disposed) {
          const publications = pendingPublications;
          pending = false;
          pendingPublications = false;
          // Wait for every request, even if one fails, before draining new events.
          const tasks = [() => this.loadActiveFeed({isCurrent: () => !disposed})];
          if (this.isTeacherSignedIn) {
            if (publications) tasks.push(() => this.refreshTeacherPublications());
            tasks.push(() => this.refreshTeacherActionCenter());
          }
          await Promise.allSettled(tasks.map(task => Promise.resolve().then(task)));
        }
      })().finally(() => {
        running = null;
        if (pending && !disposed) return drain();
      });
      return running;
    };
    const requestRefresh = ({immediate = false, publications = true} = {}) => {
      if (disposed) return;
      pending = true;
      pendingPublications ||= publications;
      if (running) return running;
      clearTimeout(refreshTimer);
      if (immediate) return drain();
      refreshTimer = setTimeout(drain, 250);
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
    realtimeCleanup.push(onConnect(() => {
      joinWorkspaces(this.realtimeWorkspaceIds);
      // Socket events missed during a disconnect are not replayed by the server.
      refresh();
    }));
    const resume = () => {
      if (navigator.onLine !== false && document.visibilityState !== "hidden") refresh();
    };
    const pageShown = (event) => { if (event.persisted) resume(); };
    window.addEventListener("online", resume);
    window.addEventListener("visibilitychange", resume);
    window.addEventListener("pageshow", pageShown);
    realtimeCleanup.push(() => window.removeEventListener("online", resume));
    realtimeCleanup.push(() => window.removeEventListener("visibilitychange", resume));
    realtimeCleanup.push(() => window.removeEventListener("pageshow", pageShown));
    joinWorkspaces(this.realtimeWorkspaceIds);
    fallbackTimer = setInterval(() => {
      if (document.visibilityState !== "hidden") {
        if (this.activeWorkspaceIds.length > 0 || this.isTeacherSignedIn) {
          return requestRefresh({immediate: true, publications: false});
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
