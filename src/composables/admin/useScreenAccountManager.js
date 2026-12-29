import {computed, onUnmounted, ref, watch} from "vue";
import {classworksV2Api, describeApiError} from "@/utils/classworksV2Client";
import {confirmAction} from "@/utils/actionDialog";

// One instance per admin page; shared messages and undo remain owned by the page.
export function useScreenAccountManager({selectedSchoolId, errorMessage, successMessage, offerUndo, canUse = () => true}) {
  const screenAccounts = ref([]);
  const screenLoading = ref(false), screenMutationBusy = ref(false);
  const screenBusy = computed(() => screenLoading.value || screenMutationBusy.value);
  const screenLoadError = ref(""), screenLoadedAt = ref(null);
  let running = null, disposed = false, scopeGeneration = 0, editGeneration = 0;
  const mutations = new Set();
  function clearSnapshot() { screenAccounts.value = []; screenLoadedAt.value = null; }
  function cancelLoad() {
    running?.controller.abort(); running = null; screenLoading.value = false;
  }
  const screenSearch = ref("");
  const screenStatusFilter = ref("ALL");
  const newScreenName = ref("");
  const newScreenLoginCode = ref("");
  const newScreenPin = ref("");
  const newScreenAdministrativeClassId = ref("");
  const screenEditDialog = ref(false);
  const editingScreenId = ref("");
  const screenEdit = ref({name: "", loginCode: "", pin: "", administrativeClassId: ""});
  const screenEditSnapshot = ref("");
  function leaveScreenScope() {
    scopeGeneration++; editGeneration++; mutations.clear(); screenMutationBusy.value = false;
    stopDutyPolling(); cancelLoad(); clearSnapshot(); screenLoadError.value = "";
    screenEditDialog.value = false; editingScreenId.value = "";
    newScreenName.value = newScreenLoginCode.value = newScreenPin.value = newScreenAdministrativeClassId.value = "";
    screenEdit.value = {name: "", loginCode: "", pin: "", administrativeClassId: ""};
  }
  watch(selectedSchoolId, leaveScreenScope, {flush: "sync"});
  function operationScope() {
    const schoolId = selectedSchoolId.value, generation = scopeGeneration;
    return {schoolId, current: () => !disposed && canUse() && Boolean(schoolId)
      && generation === scopeGeneration && schoolId === selectedSchoolId.value};
  }
  function beginMutation(scope = operationScope()) {
    if (!scope.current()) return null;
    const job = {scope, current: () => mutations.has(job) && scope.current()};
    mutations.add(job); screenMutationBusy.value = true;
    return job;
  }
  function finishMutation(job) {
    if (mutations.delete(job)) screenMutationBusy.value = mutations.size > 0;
  }
  function creationDraft() {
    return {name: newScreenName.value, loginCode: newScreenLoginCode.value,
      pin: newScreenPin.value, administrativeClassId: newScreenAdministrativeClassId.value};
  }
  const screenStatusOptions = [
    {title: "全部状态", value: "ALL"},
    {title: "班笺已登录", value: "NATIVE_LOGIN"},
    {title: "在线", value: "ONLINE"},
    {title: "需关注", value: "DEGRADED"},
    {title: "离线", value: "OFFLINE"},
    {title: "未激活", value: "NOT_ACTIVATED"},
    {title: "已停用", value: "DISABLED"},
  ];

  const hasUnsavedChanges = computed(() => Boolean(
    newScreenName.value || newScreenLoginCode.value || newScreenPin.value || newScreenAdministrativeClassId.value ||
    screenEditDialog.value && JSON.stringify(screenEdit.value) !== screenEditSnapshot.value
  ));

  const filteredScreenAccounts = computed(() => {
    const keyword = screenSearch.value.toLowerCase();
    return screenAccounts.value.filter((screen) => {
      const matchesText = !keyword || [
        screen.name,
        screen.loginCode,
        screen.administrativeClass?.name,
        screen.administrativeClass?.code,
      ].filter(Boolean).some((value) => String(value).toLowerCase().includes(keyword));
      return matchesText && (screenStatusFilter.value === "ALL" || screen.dutyState === screenStatusFilter.value);
    });
  });

  function loadScreenAccounts({afterMutation = false} = {}) {
    if (disposed || !canUse()) return Promise.resolve();
    const schoolId = selectedSchoolId.value;
    if (!schoolId) { cancelLoad(); clearSnapshot(); return Promise.resolve(); }
    if (running) {
      // Vue watchers can request a follow-up after the loop returns but before
      // its Promise's finally clears running. Queue that pass after cleanup.
      if (afterMutation && running.finished) {
        return running.promise.then(() => {
          if (!disposed && selectedSchoolId.value === schoolId) return loadScreenAccounts();
        });
      }
      if (afterMutation) running.again = true;
      return running.promise;
    }
    const job = {controller: new AbortController(), again: false, finished: false};
    running = job; screenLoading.value = true;
    const current = () => !disposed && canUse() && running === job && schoolId === selectedSchoolId.value;
    job.promise = (async () => {
      do {
        job.again = false;
        screenLoadError.value = "";
        try {
          const result = await classworksV2Api.classroomScreens(schoolId, {signal: job.controller.signal});
          if (current() && !job.again) { screenAccounts.value = result; screenLoadedAt.value = new Date().toLocaleString("zh-CN"); }
        } catch (error) {
          if (current() && !job.again) {
            if ([401, 403].includes(error.response?.status)) leaveScreenScope();
            screenLoadError.value = describeApiError(error, "加载大屏账号失败");
          }
        }
      } while (current() && job.again);
      job.finished = true;
    })().finally(() => {
      if (running === job) { running = null; screenLoading.value = false; }
    });
    return job.promise;
  }

  async function createScreenAccount() {
    const job = beginMutation();
    if (!job) return false;
    const input = creationDraft(), submitted = JSON.stringify(input);
    errorMessage.value = "";
    try {
      const created = await classworksV2Api.createClassroomScreenAccount(job.scope.schoolId, input);
      if (!job.current()) return false;
      const unchanged = JSON.stringify(creationDraft()) === submitted;
      if (unchanged) {
        newScreenName.value = ""; newScreenLoginCode.value = "";
        newScreenPin.value = ""; newScreenAdministrativeClassId.value = "";
      }
      await loadScreenAccounts({afterMutation: true});
      if (!job.current()) return false;
      const complete = unchanged && Object.values(creationDraft()).every(value => !value);
      successMessage.value = `大屏账号 ${created.loginCode} 已创建，请在对应一体机上完成首次登录。${complete ? "" : "之后输入的修改仍未保存。"}`;
      return complete;
    } catch (error) {
      if (job.current()) errorMessage.value = describeApiError(error, "创建大屏账号失败");
      return false;
    } finally {
      finishMutation(job);
    }
  }

  function openScreenEdit(screen) {
    editGeneration++;
    editingScreenId.value = screen.id;
    screenEdit.value = {
      name: screen.name,
      loginCode: screen.loginCode || "",
      pin: "",
      administrativeClassId: screen.administrativeClassId,
    };
    screenEditSnapshot.value = JSON.stringify(screenEdit.value);
    screenEditDialog.value = true;
  }

  async function saveScreenAccount() {
    if (!editingScreenId.value) return;
    const job = beginMutation();
    if (!job) return;
    const screenId = editingScreenId.value, generation = editGeneration;
    const submitted = JSON.stringify(screenEdit.value);
    errorMessage.value = "";
    try {
      const input = {
        name: screenEdit.value.name,
        loginCode: screenEdit.value.loginCode,
        administrativeClassId: screenEdit.value.administrativeClassId,
      };
      if (screenEdit.value.pin) input.pin = screenEdit.value.pin;
      await classworksV2Api.updateClassroomScreenAccount(
        job.scope.schoolId,
        screenId,
        input,
      );
      if (!job.current()) return;
      const sameEditor = generation === editGeneration && screenId === editingScreenId.value;
      const unchanged = sameEditor && JSON.stringify(screenEdit.value) === submitted;
      if (sameEditor) screenEditSnapshot.value = submitted;
      if (unchanged) screenEditDialog.value = false;
      successMessage.value = `大屏账号已更新。${sameEditor && !unchanged ? "之后输入的修改仍未保存。" : ""}`;
      await loadScreenAccounts({afterMutation: true});
    } catch (error) {
      if (job.current()) errorMessage.value = describeApiError(error, "更新大屏账号失败");
    } finally {
      finishMutation(job);
    }
  }

  async function resetScreenDevice(screen) {
    const scope = operationScope();
    if (!scope.current()) return;
    if (!await confirmAction({
      title: "解除大屏设备绑定？",
      message: `“${screen.name}”当前的班笺或历史网页会话将失效。`,
      details: ["请先核对原设备上的草稿和待发布作业", "班笺需重新登录，NPEduTools 配对不受影响"],
      confirmText: "解除设备绑定",
      color: "error",
    })) return;
    const job = beginMutation(scope);
    if (!job) return;
    try {
      await classworksV2Api.resetClassroomScreenDevice(scope.schoolId, screen.id);
      if (!job.current()) return;
      successMessage.value = "大屏设备绑定已解除，请在目标设备上重新登录班笺。";
      await loadScreenAccounts({afterMutation: true});
    } catch (error) {
      if (job.current()) errorMessage.value = describeApiError(error, "重置大屏设备失败");
    } finally {
      finishMutation(job);
    }
  }

  async function setScreenActive(screen, isActive) {
    const scope = operationScope();
    if (!scope.current()) return;
    const action = isActive ? "启用" : "停用";
    if (!await confirmAction({
      title: `${action}大屏绑定？`,
      message: `将${action}“${screen.name}”。`,
      details: isActive ? ["原学期或班级未启用时仍不能登录班笺", "NPEduTools 旧配对不会恢复"] :
        ["班笺将无法连接学校，现有 NPEduTools 配对将失效", "原班和大屏账号配置仍会保留"],
      confirmText: action,
      color: isActive ? "success" : "warning",
    })) return;
    const job = beginMutation(scope);
    if (!job) return;
    const schoolId = scope.schoolId;
    try {
      await classworksV2Api.updateClassroomScreenAccount(schoolId, screen.id, {isActive});
      if (!job.current()) return;
      successMessage.value = `大屏账号已${action}，可在下方短时撤销。`;
      await loadScreenAccounts({afterMutation: true});
      if (!job.current()) return;
      offerUndo({
        message: `已${action}大屏“${screen.name}”`,
        undo: async () => {
          await classworksV2Api.updateClassroomScreenAccount(schoolId, screen.id, {isActive: !isActive});
          if (!scope.current()) return;
          successMessage.value = `已撤销“大屏${action}”。`;
          await loadScreenAccounts({afterMutation: true});
        },
      });
    } catch (error) {
      if (job.current()) errorMessage.value = describeApiError(error, `${action}大屏账号失败`);
    } finally {
      finishMutation(job);
    }
  }

  function screenAccountSummary(screen) {
    const login = screen.loginCode ? `账号 ${screen.loginCode}` : "旧版绑定（需设置账号）";
    const device = screen.deviceFingerprint ? "设备已激活" : "等待设备首次登录";
    const status = screen.isActive ? "已启用" : "已停用";
    if (screen.dutyState === "NATIVE_LOGIN") {
      const time = new Date(screen.nativeScreenLoginAt).toLocaleString("zh-CN");
      return `${screen.administrativeClass?.name || "未绑定班级"} · ${login} · 班笺登录于 ${time} · 不监测实时在线状态`;
    }
    const heartbeat = screen.lastHeartbeatAt
      ? `心跳 ${new Date(screen.lastHeartbeatAt).toLocaleString("zh-CN")}`
      : "尚无值守心跳";
    const runtime = screen.runtimeStatus
      ? `v${screen.runtimeStatus.appVersion || "?"} · ${screen.runtimeStatus.syncState || "unknown"}${screen.runtimeStatus.pendingUploads ? ` · 待同步 ${screen.runtimeStatus.pendingUploads}` : ""}`
      : "无运行状态";
    return `${screen.administrativeClass?.name || "未绑定班级"} · ${login} · ${device} · ${status} · ${heartbeat} · ${runtime}`;
  }

  function screenDutyName(state) {
    return {
      NATIVE_LOGIN: "班笺已登录",
      ONLINE: "在线",
      DEGRADED: "需关注",
      OFFLINE: "离线",
      NOT_ACTIVATED: "未激活",
      DISABLED: "已停用",
    }[state] || "未知";
  }

  function screenDutyColor(state) {
    return {ONLINE: "success", DEGRADED: "warning", OFFLINE: "error", NOT_ACTIVATED: "info", DISABLED: "grey"}[state] || "grey";
  }

  async function issueScreenCommand(screen, type) {
    const scope = operationScope();
    if (!scope.current()) return;
    const action = type === "RELOAD_APP" ? "重新载入页面" : "立即刷新数据";
    if (!await confirmAction({
      title: `向大屏下发“${action}”？`,
      message: `指令将在“${screen.name}”下一次心跳时执行。`,
      confirmText: "下发指令",
    })) return;
    const job = beginMutation(scope);
    if (!job) return;
    try {
      await classworksV2Api.issueClassroomScreenCommand(scope.schoolId, screen.id, type);
      if (!job.current()) return;
      successMessage.value = `已向 ${screen.name} 下发“${action}”指令。`;
      await loadScreenAccounts({afterMutation: true});
    } catch (error) {
      if (job.current()) errorMessage.value = describeApiError(error, "下发值守指令失败");
    } finally {
      finishMutation(job);
    }
  }

  let screenDutyTimer = null;
  function startDutyPolling() {
    stopDutyPolling();
    screenDutyTimer = window.setInterval(loadScreenAccounts, 30_000);
  }
  function stopDutyPolling() {
    window.clearInterval(screenDutyTimer);
    screenDutyTimer = null;
  }
  onUnmounted(() => { disposed = true; mutations.clear(); screenMutationBusy.value = false; stopDutyPolling(); cancelLoad(); });

  return {
    screenAccounts,
    screenBusy,
    screenLoading,
    screenLoadError,
    screenLoadedAt,
    screenSearch,
    screenStatusFilter,
    newScreenName,
    newScreenLoginCode,
    newScreenPin,
    newScreenAdministrativeClassId,
    screenEditDialog,
    screenEdit,
    screenStatusOptions,
    filteredScreenAccounts,
    hasUnsavedChanges,
    loadScreenAccounts,
    createScreenAccount,
    openScreenEdit,
    saveScreenAccount,
    resetScreenDevice,
    setScreenActive,
    screenAccountSummary,
    screenDutyName,
    screenDutyColor,
    issueScreenCommand,
    startDutyPolling,
    stopDutyPolling,
    leaveScreenScope,
  };
}
