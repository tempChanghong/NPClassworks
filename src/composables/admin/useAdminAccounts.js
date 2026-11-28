import {computed, onScopeDispose, ref, watch} from "vue";
import {classworksV2Api, describeApiError} from "@/utils/classworksV2Client";
import {confirmAction, promptAction} from "@/utils/actionDialog";

// The page owns shared credentials, notifications, undo and cross-section refreshes.
export function useAdminAccounts({selectedSchoolId, selectedSchool, active, errorMessage, successMessage,
  recentCredentials, roleName, offerUndo, bootstrap, loadRoster}) {
  const localAccounts = ref([]);
  const accountsLoaded = ref(false);
  const accountLoading = ref(false), accountCreating = ref(false);
  const accountBusy = computed(() => accountLoading.value || accountCreating.value);
  let loadGeneration = 0, scopeGeneration = 0, disposed = false;
  watch([selectedSchoolId, active], () => {
    loadGeneration++; scopeGeneration++;
    localAccounts.value = [];
    accountsLoaded.value = false;
    accountLoading.value = false;
    accountCreating.value = false;
  }, {flush: "sync"});
  onScopeDispose(() => { disposed = true; loadGeneration++; scopeGeneration++; });
  function operationScope() {
    const schoolId = selectedSchoolId.value, generation = scopeGeneration;
    const school = selectedSchool.value?.school;
    return {schoolId, schoolName: school?.name || "", schoolCode: school?.code,
      current: () => !disposed && active.value && Boolean(schoolId) && generation === scopeGeneration && schoolId === selectedSchoolId.value};
  }
  const accountSearch = ref("");
  const accountStatusFilter = ref("ALL");
  const newAdminUsername = ref("");
  const newAdminName = ref("");
  const newAdminPin = ref("");
  const newAdminRole = ref("ADMIN");
  watch([selectedSchoolId, active], () => {
    newAdminUsername.value = newAdminName.value = newAdminPin.value = "";
    recentCredentials.value = [];
  }, {flush: "sync"});
  watch([selectedSchoolId, active], () => { if (active.value) void loadLocalAccounts(); }, {flush: "post"});
  const accountStatusOptions = [
    {title: "全部状态", value: "ALL"},
    {title: "正常使用", value: "ACTIVE"},
    {title: "已停用", value: "DISABLED"},
    {title: "管理员", value: "ADMIN"},
    {title: "教师", value: "TEACHER"},
  ];
  const adminRoleOptions = computed(() => selectedSchool.value?.role === "OWNER"
    ? [
        {title: "管理员", value: "ADMIN"},
        {title: "学校所有者", value: "OWNER"},
      ]
    : [{title: "管理员", value: "ADMIN"}]);
  const filteredLocalAccounts = computed(() => {
    const keyword = accountSearch.value.toLowerCase();
    return localAccounts.value.filter((account) => {
      const matchesText = !keyword || [account.name, account.username, account.schoolRole]
        .filter(Boolean).some((value) => String(value).toLowerCase().includes(keyword));
      const matchesStatus = accountStatusFilter.value === "ALL" ||
        (accountStatusFilter.value === "ACTIVE" && !account.disabled) ||
        (accountStatusFilter.value === "DISABLED" && account.disabled) ||
        (accountStatusFilter.value === "ADMIN" && ["OWNER", "ADMIN"].includes(account.schoolRole)) ||
        (accountStatusFilter.value === "TEACHER" && !["OWNER", "ADMIN"].includes(account.schoolRole));
      return matchesText && matchesStatus;
    });
  });

  async function loadLocalAccounts() {
    if (disposed || !active.value) return;
    const schoolId = selectedSchoolId.value, generation = ++loadGeneration;
    const current = () => !disposed && active.value && generation === loadGeneration && schoolId === selectedSchoolId.value;
    if (!schoolId) {
      localAccounts.value = [];
      accountLoading.value = false;
      return;
    }
    accountLoading.value = true;
    try {
      const accounts = await classworksV2Api.localAccounts(schoolId);
      if (current()) {
        localAccounts.value = accounts;
        accountsLoaded.value = true;
      }
    } catch (error) {
      if (!current()) return;
      localAccounts.value = [];
      accountsLoaded.value = false;
      if (error.response?.status === 403) {
        recentCredentials.value = [];
        newAdminPin.value = "";
        await bootstrap();
        if (!current()) return;
      }
      errorMessage.value = describeApiError(error, "加载本地账号失败");
    } finally {
      if (current()) accountLoading.value = false;
    }
  }

  async function createAdministrator() {
    const scope = operationScope();
    if (accountCreating.value || !scope.current()) return;
    const input = {username: newAdminUsername.value, name: newAdminName.value, pin: newAdminPin.value, role: newAdminRole.value};
    accountCreating.value = true;
    errorMessage.value = "";
    try {
      await classworksV2Api.createLocalAdministrator(scope.schoolId, input);
      if (!scope.current()) return;
      recentCredentials.value = [{
        school: scope.schoolName,
        name: input.name,
        username: input.username,
        pin: input.pin,
        workspaces: roleName(input.role),
      }];
      if (input.username === newAdminUsername.value && input.name === newAdminName.value
        && input.pin === newAdminPin.value && input.role === newAdminRole.value) {
        newAdminUsername.value = "";
        newAdminName.value = "";
        newAdminPin.value = "";
      }
      successMessage.value = "管理账号已创建。请交付本次凭据，由接任者重新登录。";
      await loadLocalAccounts();
    } catch (error) {
      if (scope.current()) {
        errorMessage.value = describeApiError(error, "创建管理员失败");
        if (error.response?.data?.code === "LOCAL_USERNAME_EXISTS") {
          accountSearch.value = input.username.trim().toLowerCase();
          accountStatusFilter.value = "ALL";
          await loadLocalAccounts();
        }
      }
    } finally {
      if (scope.current()) accountCreating.value = false;
    }
  }

  async function resetAccountPin(account) {
    const scope = operationScope();
    if (!scope.current()) return;
    const pin = await promptAction({
      title: "重置账号 PIN",
      message: `为 ${account.name || account.username} 设置新 PIN。保存后，该账号的其他设备将退出。`,
      label: "新 PIN（4～8位数字）",
      secret: true,
      confirmText: "重置 PIN",
      color: "warning",
      rules: [(value) => /^\d{4,8}$/.test(value) || "请输入4～8位数字"],
    });
    if (pin === null || !scope.current()) return;
    try {
      await classworksV2Api.updateLocalAccount(scope.schoolId, account.id, {pin});
      if (!scope.current()) return;
      recentCredentials.value = [{
        school: scope.schoolName,
        name: account.name,
        username: account.username,
        pin,
        workspaces: "PIN 已重置",
      }];
      successMessage.value = "PIN 已重置，该账号的其他设备已退出。";
      await loadLocalAccounts();
    } catch (error) {
      if (scope.current()) errorMessage.value = describeApiError(error, "重置 PIN 失败");
    }
  }

  async function setAccountDisabled(account, disabled) {
    const scope = operationScope();
    if (!scope.current()) return;
    const action = disabled ? "停用" : "启用";
    if (!await confirmAction({
      title: `${action}账号？`,
      message: `将${action}“${account.name || account.username}”。`,
      details: disabled ? ["当前会话将被撤销", "班级分配会保留"] : [],
      confirmText: action,
      color: disabled ? "warning" : "success",
    }) || !scope.current()) return;
    const schoolId = scope.schoolId;
    try {
      await classworksV2Api.updateLocalAccount(schoolId, account.id, {disabled});
      if (!scope.current()) return;
      successMessage.value = `账号已${action}，可在下方短时撤销。`;
      await loadLocalAccounts();
      if (!scope.current()) return;
      const schoolLabel = `${scope.schoolName || "学校"}（${scope.schoolCode ? `学校代码 ${scope.schoolCode}` : `编号 ${schoolId}`}）`;
      const accountLabel = `${account.name || "账号"}（${account.username ? `短账号 ${account.username}` : `编号 ${account.id}`}）`;
      offerUndo({
        message: `${schoolLabel} · 已${action}账号“${accountLabel}”`,
        undo: async () => {
          await classworksV2Api.updateLocalAccount(schoolId, account.id, {disabled: !disabled});
          if (!scope.current()) return;
          successMessage.value = `已撤销“账号${action}”。`;
          await loadLocalAccounts();
        },
      });
    } catch (error) {
      if (scope.current()) errorMessage.value = describeApiError(error, `${action}账号失败`);
    }
  }

  async function deactivateAccount(account) {
    const scope = operationScope();
    if (!scope.current()) return;
    if (!await confirmAction({
      title: "注销本校权限？",
      message: `将移除“${account.name || account.username}”的本校角色和直接教学空间关系。`,
      details: ["本校本地登录将停用，结束现有会话", "任课、岗位职责、发布历史和审计记录保留"],
      confirmText: "注销权限",
      color: "error",
    }) || !scope.current()) return;
    try {
      await classworksV2Api.deactivateLocalAccount(scope.schoolId, account.id);
      if (!scope.current()) return;
      successMessage.value = "本地登录已停用，本校角色和直接教学空间关系已移除。";
      await Promise.all([bootstrap(), loadLocalAccounts(), loadRoster()]);
    } catch (error) {
      if (scope.current()) errorMessage.value = describeApiError(error, "注销账号权限失败");
    }
  }

  function accountSummary(account) {
    const role = account.schoolRole ? roleName(account.schoolRole) : "教师";
    const status = account.disabled
      ? "已停用"
      : "可登录";
    const activeWorkspaces = account.workspaces.filter((workspace) => workspace.term.status === "ACTIVE");
    const lastLogin = account.lastLoginAt
      ? new Date(account.lastLoginAt).toLocaleString("zh-CN")
      : "从未登录";
    return `${role} · ${status} · 当前学期 ${activeWorkspaces.length} 个教学空间 · 最后登录 ${lastLogin}`;
  }

  watch(adminRoleOptions, (options) => {
    if (!options.some((option) => option.value === newAdminRole.value)) {
      newAdminRole.value = "ADMIN";
    }
  });


  return {
    localAccounts,
    accountsLoaded,
    accountBusy,
    accountSearch,
    accountStatusFilter,
    newAdminUsername,
    newAdminName,
    newAdminPin,
    newAdminRole,
    accountStatusOptions,
    adminRoleOptions,
    filteredLocalAccounts,
    loadLocalAccounts,
    createAdministrator,
    resetAccountPin,
    setAccountDisabled,
    deactivateAccount,
    accountSummary,
  };
}
