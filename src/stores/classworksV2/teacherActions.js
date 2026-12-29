import {
  classworksV2Api,
  clearAccountTokens,
  consumeOAuthError,
  describeApiError,
  getAccountTokens,
  endLocalAccountSession,
} from "@/utils/classworksV2Client";
import {getServerUrl, joinWorkspaces, leaveWorkspaces} from "@/utils/socketClient";
import {isTransientScreenRequestError} from "./screenRequestError";
import {todayBoardDate} from "@/utils/boardDate";
import {teacherPage} from "@/utils/completeTeacherCollection";
import {
  loadTeacherTargetPreferences,
  loadTeacherTargetSyncState,
  reconcileTeacherTargetPreferences,
  rememberTeacherTargets,
  sanitizeTeacherTargetPreferences,
  saveTeacherTargetPreferences,
  toggleFavoriteTeacherTargets,
} from "@/utils/teacherTargetPreferences";
import {
  clearPendingTeacherCreateRequest,
  isAmbiguousPublishError,
  markTeacherCreateRequestAttempted,
  prepareTeacherCreateRequest,
} from "@/utils/teacherPublicationRequest";

import {joinBeforeRead, sharedRead} from "./workspaceReads";

const teacherTargetSyncTasks = new WeakMap();

function collectionRequest(store, key) {
  const sessionVersion = store.teacherSessionVersion;
  const version = ++store[key];
  return () => sessionVersion === store.teacherSessionVersion && version === store[key];
}

function teacherSessionExpired(store, error) {
  if (error.response?.status !== 401 && getAccountTokens().accessToken) return false;
  if (error.response?.status === 401) clearAccountTokens();
  store.clearTeacherSessionState();
  store.teacherError = "登录已失效，请重新登录。";
  return true;
}

async function confirmedCreate(clientRequestId) {
  try {
    const receipt = await classworksV2Api.publicationReceipt(clientRequestId);
    if (receipt?.clientRequestId !== clientRequestId || !receipt.publicationId || !Number.isSafeInteger(receipt.publication?.revision) ||
        receipt.publicationId !== receipt.publication?.id) throw new Error("回执不匹配");
    return receipt.publication;
  } catch (error) {
    if (error.response?.status === 404 && error.response.data?.code === "PUBLICATION_RECEIPT_NOT_FOUND") return null;
    throw error;
  }
}

// A write is complete at the server response. List availability is reported
// separately, and stale reads started before the write cannot replace it.
async function teacherWrite(store, write, fallback) {
  const session = store.teacherSessionVersion;
  const accountId = store.account?.id;
  const server = getServerUrl();
  const identity = () => {
    const {refreshToken, accessToken} = getAccountTokens();
    return refreshToken || accessToken;
  };
  const login = identity();
  const current = () => session === store.teacherSessionVersion && store.account?.id === accountId &&
    server === getServerUrl() && login === identity();
  store.teacherError = "";
  try {
    const result = await write(current);
    if (current()) void store.refreshTeacherLists();
    return result;
  } catch (error) {
    if (current()) {
      if (isAmbiguousPublishError(error) || error.receiptUnknown) {
        error.receiptUnknown = true;
        store.teacherError = "暂时无法确认提交结果，请先核对发布记录。";
        void store.refreshTeacherLists();
      } else {
        store.teacherError = describeApiError(error, fallback);
      }
    }
    throw error;
  }
}

// Mixed into the existing store: actions share its reactive state and Pinia binding.
export const teacherActions = {
  async bootstrapTeacher() {
    const sessionVersion = ++this.teacherSessionVersion;
    this.teacherLoading = true;
    this.teacherRulesLoading = true;
    this.teacherError = consumeOAuthError();
    try {
      if (!getAccountTokens().accessToken) {
        this.teacherRecovery = false;
        return;
      }
      // Only identity and permissions determine whether this is a teacher session.
      const [account, memberships, schoolMemberships] = await Promise.all([
        classworksV2Api.profile(),
        classworksV2Api.myWorkspaces(),
        classworksV2Api.mySchools(),
      ]);
      if (sessionVersion !== this.teacherSessionVersion || !getAccountTokens().accessToken) return;
      this.account = account;
      this.memberships = memberships;
      this.schoolMemberships = schoolMemberships;
      const lists = Promise.all([
        Promise.resolve(joinBeforeRead(this)).then(() => {
          if (sessionVersion === this.teacherSessionVersion) return this.refreshTeacherLists();
        }),
        this.hydrateTeacherTargetPreferences(),
      ]);
      const schoolIds = [...new Set(
        memberships.map((membership) => membership.workspace.term.school.id),
      )];
      const [subjectLists, homeworkSettings] = await Promise.all([
        Promise.all(schoolIds.map((schoolId) => classworksV2Api.subjects(schoolId))),
        Promise.all(schoolIds.map(async (schoolId) => [
          schoolId,
          await classworksV2Api.publicSchoolHomeworkSettings(schoolId),
        ])),
      ]);
      if (sessionVersion !== this.teacherSessionVersion) return;
      this.teacherSubjects = subjectLists.flat();
      this.teacherHomeworkSettingsBySchool = Object.fromEntries(homeworkSettings);
      this.teacherRecovery = false;
      // Writes depend on permissions and rules, not on historical pages or
      // target preferences. Keep the full completion contract for callers.
      this.teacherRulesLoading = false;
      await lists;
    } catch (error) {
      if (sessionVersion !== this.teacherSessionVersion) return;
      this.teacherError = describeApiError(error, "加载教师工作台失败");
      this.teacherRecovery = Boolean(getAccountTokens().accessToken && (this.account || isTransientScreenRequestError(error)));
      if ([401, 403].includes(error.response?.status)) {
        if (error.response.status === 401) clearAccountTokens();
        this.clearTeacherSessionState();
      }
    } finally {
      if (sessionVersion === this.teacherSessionVersion) {
        this.teacherLoading = false;
        this.teacherRulesLoading = false;
      }
    }
  },

  eligibleTeacherWorkspaces(type, subjectId) {
    if (type === "NOTICE") return this.teacherWorkspaces;
    if (!subjectId) return [];
    return this.teacherWorkspaces.filter((workspace) => {
      if (workspace.type === "COURSE_GROUP") return workspace.subjectId === subjectId;
      if (workspace.type !== "ADMIN_CLASS") return false;
      return workspace.subjectRules?.some(
        (rule) => rule.subjectId === subjectId && rule.deliveryMode === "ADMIN_CLASS",
      );
    });
  },

  async hydrateTeacherTargetPreferences() {
    if (!this.account?.id) return;
    if (!this.teacherTargetPreferencesSyncing) {
      this.teacherTargetPreferences = loadTeacherTargetPreferences(this.account.id);
    }
    await this.syncTeacherTargetPreferences({hydrate: true});
  },

  async syncTeacherTargetPreferences({hydrate = false} = {}) {
    if (!this.account?.id) return;
    const accountId = this.account.id;
    const sessionVersion = this.teacherSessionVersion;
    const previous = teacherTargetSyncTasks.get(this);
    if (previous?.sessionVersion === sessionVersion && previous.accountId === accountId) {
      this.teacherTargetPreferencesSyncPending = true;
      return previous.promise;
    }
    const task = {accountId, sessionVersion, promise: null};
    teacherTargetSyncTasks.set(this, task);
    const isCurrent = () => teacherTargetSyncTasks.get(this) === task
      && sessionVersion === this.teacherSessionVersion && accountId === this.account?.id;
    this.teacherTargetPreferencesSyncing = true;
    this.teacherTargetPreferencesError = "";
    task.promise = (async () => {
      try {
        // Let an older write for this account settle before reading and merging.
        // A new session owns the status immediately; the older task cannot clear it.
        if (previous?.accountId === accountId) await previous.promise;
        if (!isCurrent()) return;
        do {
          this.teacherTargetPreferencesSyncPending = false;
          // Fetch first so offline edits are applied to the latest known remote
          // list, preserving favorites added on another device while offline.
          const remoteResult = await classworksV2Api.teacherTargetPreferences();
          if (!isCurrent()) return;
          let remote = sanitizeTeacherTargetPreferences(remoteResult.preferences);
          let remoteRevision = Number.isSafeInteger(remoteResult?.revision) ? remoteResult.revision : undefined;
          let saved = remote;
          let lastSyncRevision = 0;
          const MAX_CONFLICT_RETRIES = 4;
          for (let attempt = 0; attempt <= MAX_CONFLICT_RETRIES; attempt++) {
            // Read AFTER GET/409: edits made while the request was pending must participate.
            const local = loadTeacherTargetPreferences(accountId);
            const syncState = loadTeacherTargetSyncState(accountId);
            lastSyncRevision = syncState.revision;
            const remoteEmpty = !remote.favorites.length && !remote.recent.length;
            const migrateLocal = !syncState.lastSyncedAt && remoteEmpty && (local.favorites.length || local.recent.length);
            const next = syncState.dirty || migrateLocal
              ? reconcileTeacherTargetPreferences(local, remote, syncState)
              : remote;
            if (hydrate && !syncState.dirty && !migrateLocal) {
              saved = next;
              break;
            }
            try {
              const result = await classworksV2Api.saveTeacherTargetPreferences(next, {expectedRevision: remoteRevision});
              if (!isCurrent()) return;
              saved = result.preferences;
              break;
            } catch (saveError) {
              if (!isCurrent()) return;
              const isConflict = saveError?.response?.status === 409
                || saveError?.response?.data?.code === "TEACHER_TARGET_PREFERENCES_CONFLICT";
              if (!isConflict || attempt === MAX_CONFLICT_RETRIES) throw saveError;
              const conflictData = saveError?.response?.data?.data;
              if (conflictData && typeof conflictData === "object" && conflictData.preferences) {
                remote = sanitizeTeacherTargetPreferences(conflictData.preferences);
                remoteRevision = Number.isSafeInteger(conflictData.revision) ? conflictData.revision : remoteRevision;
              } else {
                const latest = await classworksV2Api.teacherTargetPreferences();
                if (!isCurrent()) return;
                remote = sanitizeTeacherTargetPreferences(latest.preferences);
                remoteRevision = Number.isSafeInteger(latest?.revision) ? latest.revision : undefined;
              }
            }
          }
          if (loadTeacherTargetSyncState(accountId).revision !== lastSyncRevision) {
            // A late response may acknowledge only its own snapshot. Keep newer
            // edits and removal records until the following request succeeds.
            this.teacherTargetPreferencesSyncPending = true;
            continue;
          }
          this.teacherTargetPreferences = saveTeacherTargetPreferences(accountId, saved, localStorage, {dirty: false});
          this.teacherTargetPreferencesSynced = true;
        } while (this.teacherTargetPreferencesSyncPending);
      } catch (error) {
        if (!isCurrent()) return;
        this.teacherTargetPreferencesSynced = false;
        this.teacherTargetPreferencesError = describeApiError(error, "同步失败，偏好已保存在本机");
        this.teacherTargetPreferencesSyncPending = false;
      } finally {
        if (teacherTargetSyncTasks.get(this) === task) {
          this.teacherTargetPreferencesSyncing = false;
          teacherTargetSyncTasks.delete(this);
        }
      }
    })();
    return task.promise;
  },

  rememberTeacherTargetCombination(combination) {
    if (!this.account?.id) return;
    try {
      this.teacherTargetPreferences = rememberTeacherTargets(this.account.id, combination);
    } catch {
      this.teacherTargetPreferencesSynced = false;
      this.teacherTargetPreferencesError = "最近目标未能保存在本机，不影响发布结果。";
      return false;
    }
    this.teacherTargetPreferencesSynced = false;
    void this.syncTeacherTargetPreferences();
    return true;
  },

  toggleTeacherTargetFavorite(combination) {
    if (!this.account?.id) return;
    this.teacherTargetPreferences = toggleFavoriteTeacherTargets(this.account.id, combination);
    this.teacherTargetPreferencesSynced = false;
    void this.syncTeacherTargetPreferences();
  },

  async publish(input) {
    const accountId = this.account?.id || "";
    const prepared = accountId && !input?.clientRequestId
      ? prepareTeacherCreateRequest(accountId, input)
      : null;
    const clientRequestId = input?.clientRequestId || prepared?.clientRequestId || "";
    const payload = clientRequestId ? {...input, clientRequestId} : input;
    return teacherWrite(this, async current => {
      if (prepared?.isRetry) {
        let found;
        try {
          found = await confirmedCreate(clientRequestId);
        } catch (error) {
          error.receiptUnknown = true;
          throw error;
        }
        if (found) {
          clearPendingTeacherCreateRequest(accountId, clientRequestId);
          return found;
        }
        if (!current() || !this.isTeacherSignedIn) throw new Error("登录状态已变化");
      }
      if (prepared) markTeacherCreateRequestAttempted(accountId, clientRequestId);
      let publication;
      try {
        publication = await classworksV2Api.createPublication(payload);
        if (!publication?.id || !Number.isSafeInteger(publication.revision)) throw new Error("缺少发布回执");
      } catch (error) {
        if (!prepared) throw error;
        if (!isAmbiguousPublishError(error)) {
          clearPendingTeacherCreateRequest(accountId, clientRequestId);
          throw error;
        }
        // Only GET on uncertain delivery. A second POST requires an explicit
        // retry and an authoritative missing receipt for the same request ID.
        if (current() && this.isTeacherSignedIn) {
          publication = await confirmedCreate(clientRequestId).catch(() => null);
        } else throw error;
        if (!publication) throw error;
      }
      if (prepared) clearPendingTeacherCreateRequest(accountId, clientRequestId);
      return publication;
    }, "发布失败");
  },

  async publicationRevisions(publication, mode = "teacher", page) {
    return mode === "screen"
      ? classworksV2Api.screenPublicationRevisions(publication.id, page)
      : classworksV2Api.publicationRevisions(publication.id, page);
  },

  async latestPublication(publicationId, mode = "teacher") {
    return mode === "screen"
      ? classworksV2Api.screenPublication(publicationId)
      : classworksV2Api.publication(publicationId);
  },

  certify(publication) {
    return teacherWrite(this, () => classworksV2Api.certifyPublication(publication), "教师确认失败");
  },

  async restoreRevision(publication, sourceRevision, mode = "teacher") {
    if (mode !== "screen") {
      return teacherWrite(this, () => classworksV2Api.restorePublication(publication, sourceRevision), "恢复版本失败");
    }
    try {
      const restored = await classworksV2Api.restoreScreenPublication(publication, sourceRevision);
      await this.loadActiveFeed();
      return restored;
    } catch (error) {
      this.screenError = describeApiError(error, "恢复版本失败");
      throw error;
    }
  },

  refreshTeacherLists() {
    const options = {force: true, initial: true};
    return Promise.allSettled([
      this.refreshTeacherPublications(options),
      this.refreshTeacherActionCenter(options),
    ]);
  },

  async refreshTeacherPublications({initial = false, force = false, filters, skip = 0, cursor} = {}) {
    if (!this.isTeacherSignedIn) return;
    if (filters) this.teacherHistoryQuery = {filters, skip};
    const query = this.teacherHistoryQuery;
    const scope = JSON.stringify([this.teacherSessionVersion, query]);
    return sharedRead(this, "history", scope, force, async track => {
      const isCurrent = collectionRequest(this, "teacherPublicationsRequestVersion");
      track(isCurrent);
      this.teacherPublicationsLoading = true;
      try {
        const result = await teacherPage(params => classworksV2Api.publications(params), {...query, cursor, isCurrent});
        if (!result || !isCurrent()) return;
        const {items, ...metadata} = result;
        this.teacherHistoryPage = result.view === "teacher" ? metadata : null;
        this.teacherHistoryQuery = this.teacherHistoryPage ? {filters: result.filters, skip: result.skip} : {};
        this.teacherPublications = items;
        this.teacherTrashEnabled = result.publicationTrash === true;
        if (this.teacherError === this.teacherHistoryError) this.teacherError = "";
        this.teacherHistoryError = "";
      } catch (error) {
        if (!isCurrent()) return;
        if (teacherSessionExpired(this, error)) return;
        if (!isTransientScreenRequestError(error)) {
          this.teacherPublications = []; this.teacherTrashEnabled = false;
          this.teacherHistoryPage = null;
          this.teacherHistoryQuery = {};
        }
        this.teacherHistoryError = describeApiError(error, "刷新发布记录失败");
        if (!initial) this.teacherError = this.teacherHistoryError;
      } finally {
        if (isCurrent()) this.teacherPublicationsLoading = false;
      }
    });
  },

  async refreshTeacherActionCenter({initial = false, force = false, reason, skip = 0} = {}) {
    if (!this.isTeacherSignedIn) return;
    const boardDate = todayBoardDate();
    if (reason !== undefined || this.teacherActionQuery?.filters?.boardDate !== boardDate) {
      this.teacherActionQuery = {filters: {boardDate, ...(reason && {reason})}, skip};
    }
    const query = this.teacherActionQuery;
    return sharedRead(this, "actions", JSON.stringify([this.teacherSessionVersion, query]), force, async track => {
      const isCurrent = collectionRequest(this, "teacherActionCenterRequestVersion");
      track(isCurrent);
      this.teacherActionCenterLoading = true;
      try {
        const result = await teacherPage(params => classworksV2Api.actionRequiredPublications(params), {...query, actions: true, isCurrent});
        if (!result || !isCurrent()) return;
        this.teacherActionQuery = {filters: query.filters, skip: result.skip};
        this.teacherActionCenter = result;
        if (this.teacherError === this.teacherActionsError) this.teacherError = "";
        this.teacherActionsError = "";
      } catch (error) {
        if (!isCurrent()) return;
        if (teacherSessionExpired(this, error)) return;
        if (!isTransientScreenRequestError(error)) {
          this.teacherActionCenter = {items: [], total: 0, summary: {total: 0}};
        }
        this.teacherActionsError = describeApiError(error, "刷新待处理事项失败");
        if (!initial) this.teacherError = this.teacherActionsError;
      } finally {
        if (isCurrent()) this.teacherActionCenterLoading = false;
      }
    });
  },

  updatePublication(publication, input) {
    return teacherWrite(this, () => classworksV2Api.updatePublication(
      publication.id, publication.revision, input,
    ), "更新失败");
  },

  withdraw(publication) {
    return teacherWrite(this, () => classworksV2Api.withdrawPublication(
      publication.id, publication.revision,
    ), "撤回失败");
  },

  clone(publication) {
    return teacherWrite(this, () => classworksV2Api.clonePublication(publication.id, {
      boardDate: publication.type === "ASSIGNMENT" ? todayBoardDate() : null,
      dueAt: null,
    }), "复制失败");
  },

  async signOutTeacher() {
    const pending = endLocalAccountSession();
    this.clearTeacherSessionState();
    this.teacherError = "";
    await pending;
  },

  clearTeacherSessionState() {
    this.teacherSessionVersion += 1;
    this.teacherRulesLoading = false;
    this.teacherRecovery = false;
    this.teacherHistoryError = "";
    this.teacherActionsError = "";
    const teacherWorkspaceIds = this.teacherWorkspaces.map((workspace) => workspace.id);
    this.account = null;
    this.memberships = [];
    this.teacherSubjects = [];
    this.teacherHomeworkSettingsBySchool = {};
    this.teacherPublications = [];
    this.teacherHistoryPage = null;
    this.teacherHistoryQuery = {};
    this.teacherActionQuery = {};
    this.teacherTrashEnabled = false;
    this.teacherActionCenter = {
      items: [],
      total: 0,
      summary: {total: 0, changedAfterCertified: 0, createdByScreen: 0, other: 0, dueSoon: 0, overdue: 0},
    };
    this.teacherPublicationsLoading = false;
    this.teacherLoading = false;
    this.teacherActionCenterLoading = false;
    this.schoolMemberships = [];
    this.teacherTargetPreferences = sanitizeTeacherTargetPreferences();
    this.teacherTargetPreferencesSynced = false;
    this.teacherTargetPreferencesSyncing = false;
    this.teacherTargetPreferencesSyncPending = false;
    this.teacherTargetPreferencesError = "";
    leaveWorkspaces(teacherWorkspaceIds);
    joinWorkspaces(this.activeWorkspaceIds);
  },
};
