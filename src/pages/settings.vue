<template>
  <div class="settings-v2-page">
    <v-app-bar
      color="surface"
      flat
    >
      <v-btn
        icon="mdi-arrow-left"
        title="返回作业板"
        aria-label="返回作业板"
        @click="goBack"
      />
      <v-app-bar-title>
        <div class="font-weight-bold">
          设置
        </div>
      </v-app-bar-title>
      <v-chip
        class="mr-4"
        color="primary"
        :prepend-icon="contextIcon"
        variant="tonal"
      >
        {{ contextLabel }}{{ sectionScope ? " · " + sectionScope : "" }}
      </v-chip>
    </v-app-bar>

    <v-container
      class="settings-v2-container"
      fluid
    >
      <v-skeleton-loader
        v-if="loading"
        type="list-item-avatar-three-line, article"
      />

      <template v-else>
        <v-alert
          v-if="loadError"
          class="mb-5"
          closable
          type="warning"
          variant="tonal"
          @click:close="loadError = ''"
        >
          {{ loadError }}；本机设置仍然可以修改。
        </v-alert>

        <v-select
          v-model="activeSection"
          class="settings-mobile-nav mb-4"
          density="comfortable"
          hide-details
          item-title="title"
          item-value="id"
          :items="navItems"
          aria-label="设置分类"
          variant="outlined"
        />

        <div class="settings-v2-layout">
          <v-card
            class="settings-nav rounded-xl"
            variant="flat"
          >
            <v-list
              aria-label="设置分类"
              density="comfortable"
              nav
            >
              <v-list-item
                v-for="item in navItems"
                :key="item.id"
                :active="activeSection === item.id"
                :prepend-icon="item.icon"
                :title="item.title"
                @click="activeSection = item.id"
              />
            </v-list>
          </v-card>

          <main class="settings-content">
            <template v-if="activeSection === 'appearance'">
              <SettingsPanel
                description="调整主题和背景。"
                icon="mdi-palette-outline"
                title="常用设置"
              >
                <SettingRow
                  description="深色模式更适合长期显示，浅色模式适合光线充足的环境。"
                  title="主题模式"
                >
                  <v-btn-toggle
                    aria-label="主题模式"
                    :model-value="appearance.theme"
                    color="primary"
                    mandatory
                    variant="outlined"
                    @update:model-value="saveAppearance('theme', $event)"
                  >
                    <v-btn
                      prepend-icon="mdi-weather-night"
                      value="dark"
                    >
                      深色
                    </v-btn>
                    <v-btn
                      prepend-icon="mdi-white-balance-sunny"
                      value="light"
                    >
                      浅色
                    </v-btn>
                  </v-btn-toggle>
                </SettingRow>

                <SettingRow
                  description="选择预设图片或输入图片网址。"
                  title="自定义背景"
                >
                  <v-switch
                    aria-label="自定义背景"
                    :model-value="appearance.backgroundEnabled"
                    color="primary"
                    hide-details
                    @update:model-value="saveAppearance('backgroundEnabled', $event)"
                  />
                </SettingRow>

                <div
                  v-if="appearance.backgroundEnabled"
                  class="settings-subsection"
                >
                  <BackgroundPresetPicker class="mb-5" />
                  <div class="setting-slider-label">
                    <span>暗色遮罩</span><strong>{{ appearance.backgroundOpacity }}%</strong>
                  </div>
                  <v-slider
                    aria-label="暗色遮罩"
                    :model-value="appearance.backgroundOpacity"
                    color="primary"
                    hide-details
                    :max="80"
                    :min="0"
                    :step="5"
                    @update:model-value="saveAppearance('backgroundOpacity', $event)"
                  />
                  <div class="setting-slider-label mt-5">
                    <span>背景模糊</span><strong>{{ appearance.backgroundBlur }}px</strong>
                  </div>
                  <v-slider
                    aria-label="背景模糊"
                    :model-value="appearance.backgroundBlur"
                    color="primary"
                    hide-details
                    :max="30"
                    :min="0"
                    :step="2"
                    @update:model-value="saveAppearance('backgroundBlur', $event)"
                  />
                </div>
              </SettingsPanel>
            </template>

            <template v-else-if="activeSection === 'classes'">
              <SettingsPanel
                description="学生自己选择行政班和实际参加的走班教学班。"
                icon="mdi-account-school-outline"
                title="我的班级"
              >
                <SettingRow
                  :description="selectionDescription"
                  title="当前选班"
                >
                  <v-btn
                    color="primary"
                    prepend-icon="mdi-tune-variant"
                    variant="tonal"
                    @click="store.selectionDialog = true"
                  >
                    修改选班
                  </v-btn>
                </SettingRow>
              </SettingsPanel>
            </template>

            <template v-else-if="activeSection === 'teacher'">
              <SettingsPanel
                description="查看当前教师身份、权限范围和登录状态。"
                icon="mdi-account-tie-outline"
                title="教师账号"
              >
                <v-alert
                  v-if="!store.isTeacherSignedIn"
                  type="info"
                  variant="tonal"
                >
                  当前没有登录教师账号。返回作业板后进入教师工作台即可登录。
                </v-alert>
                <template v-else>
                  <SettingRow
                    :description="store.account?.username || store.account?.email || '学校本地账号'"
                    title="当前账号"
                  >
                    <template #scope>
                      <ScopeChip type="account" />
                    </template>
                    <v-chip
                      color="success"
                      variant="tonal"
                    >
                      {{ store.account?.name || "教师" }}
                    </v-chip>
                  </SettingRow>
                  <SettingRow
                    :description="`负责 ${store.teacherWorkspaces.length} 个行政班或走班教学空间`"
                    title="教学范围"
                  >
                    <template #scope>
                      <ScopeChip type="account" />
                    </template>
                    <v-btn
                      prepend-icon="mdi-arrow-left"
                      variant="tonal"
                      @click="goBack"
                    >
                      返回工作台
                    </v-btn>
                  </SettingRow>
                  <SettingRow
                    :description="teacherTargetPreferencesDescription"
                    title="常用发布目标"
                  >
                    <template #scope>
                      <ScopeChip type="account" />
                    </template>
                    <div class="d-flex align-center flex-wrap ga-2">
                      <v-chip
                        :color="store.teacherTargetPreferencesSynced ? 'success' : 'warning'"
                        :prepend-icon="store.teacherTargetPreferencesSynced ? 'mdi-cloud-check-outline' : 'mdi-cloud-alert-outline'"
                        variant="tonal"
                      >
                        {{ store.teacherTargetPreferencesSynced ? "已同步" : "本机暂存" }}
                      </v-chip>
                      <v-btn
                        :loading="store.teacherTargetPreferencesSyncing"
                        prepend-icon="mdi-cloud-sync-outline"
                        variant="tonal"
                        @click="syncTeacherPreferences"
                      >
                        立即同步
                      </v-btn>
                    </div>
                  </SettingRow>
                  <v-alert
                    v-if="store.teacherTargetPreferencesError"
                    class="mb-5"
                    density="compact"
                    type="warning"
                    variant="tonal"
                  >
                    {{ store.teacherTargetPreferencesError }}
                  </v-alert>
                  <SettingRow
                    v-if="canOpenAdmin"
                    description="在 Windows 管理端配置班级、账号、学科和大屏绑定。"
                    title="学校管理"
                  >
                    <template #scope>
                      <ScopeChip type="admin" />
                    </template>
                    <v-btn
                      color="primary"
                      prepend-icon="mdi-shield-account-outline"
                      :to="schoolManagementEntryPath"
                      variant="tonal"
                    >
                      查看管理入口
                    </v-btn>
                  </SettingRow>
                </template>
              </SettingsPanel>
            </template>

            <template v-else-if="activeSection === 'device'">
              <SettingsPanel
                description="查看当前设备状态并处理应用更新。"
                icon="mdi-devices"
                title="设备与维护"
              >
                <SettingRow
                  :description="storageDescription"
                  title="本机存储使用"
                >
                  <v-icon icon="mdi-database-outline" />
                </SettingRow>
                <SettingRow
                  description="重新加载页面并检查已部署的新版本。"
                  title="重新加载应用"
                >
                  <v-btn
                    prepend-icon="mdi-refresh"
                    variant="tonal"
                    @click="reloadApp"
                  >
                    重新加载
                  </v-btn>
                </SettingRow>
                <SettingRow
                  description="重新选择学生或教师入口。"
                  title="重新运行首次设置"
                >
                  <v-btn
                    prepend-icon="mdi-creation-outline"
                    variant="tonal"
                    @click="restartOobe"
                  >
                    打开引导
                  </v-btn>
                </SettingRow>
                <SettingRow
                  description="清理可重新下载的页面资源。选班和登录将保留。"
                  title="清理资源缓存"
                >
                  <v-btn
                    color="warning"
                    prepend-icon="mdi-cached"
                    variant="tonal"
                    @click="clearResourceCaches"
                  >
                    清理缓存
                  </v-btn>
                </SettingRow>
              </SettingsPanel>
            </template>

            <LocalDiagnosticPanel
              v-else-if="activeSection === 'diagnostics'"
              allow-school-attachment
              page="settings-diagnostics"
            />
            <AboutNpClassworks v-else />
          </main>
        </div>
      </template>
    </v-container>

    <ClassSelectionDialog
      v-model="store.selectionDialog"
      @back="restartOobe"
    />

    <v-snackbar
      v-model="snackbar"
      color="success"
    >
      {{ snackbarText }}
    </v-snackbar>
  </div>
</template>

<script setup>
import {computed, onMounted, reactive, ref, watch} from "vue";
import {loadClassworksOobeState} from "@/utils/classworksOobe";
import {getAccountTokens} from "@/utils/classworksV2Client";
import {appReloadBlockReason, requestAppReload} from "@/utils/appReloadProtection";
import {useRoute, useRouter} from "vue-router";
import {useClassworksV2Store} from "@/stores/classworksV2";
import ClassSelectionDialog from "@/components/v2/ClassSelectionDialog.vue";
import BackgroundPresetPicker from "@/components/v2/BackgroundPresetPicker.vue";
import SettingsPanel from "@/components/v2/settings/SettingsPanel.vue";
import SettingRow from "@/components/v2/settings/SettingRow.vue";
import ScopeChip from "@/components/v2/settings/ScopeChip.vue";
import AboutNpClassworks from "@/components/v2/settings/AboutNpClassworks.vue";
import LocalDiagnosticPanel from "@/components/admin/LocalDiagnosticPanel.vue";
import {getSetting, setSetting} from "@/utils/settings";
import {confirmAction} from "@/utils/actionDialog";
import {clearApplicationResourceCaches} from "@/utils/appRecovery";
import {schoolManagementEntryPath} from "@/utils/schoolManagementEntry.js";

const route = useRoute();
const router = useRouter();
const store = useClassworksV2Store();
const loading = ref(true);
const loadError = ref("");
const activeSection = ref(String(route.query.section || "appearance"));
const snackbar = ref(false);
const snackbarText = ref("");
const storageEstimate = ref(null);
// Match the board's role choice for old bookmarks with no valid context.
const context = computed(() => {
  if (["student", "teacher"].includes(route.query.context)) return route.query.context;
  const hasSelection = Boolean(store.selection.administrativeClassId);
  return getAccountTokens().accessToken && (!hasSelection || loadClassworksOobeState().roleHint === "teacher")
    ? "teacher" : "student";
});
const sectionScope = computed(() => ["appearance", "classes", "device"].includes(activeSection.value)
  ? "仅此设备" : activeSection.value === "teacher" ? "账号与权限" : "");
const contextLabel = computed(() => ({student: "学生", teacher: "教师"}[context.value]));
const contextIcon = computed(() => ({
  student: "mdi-book-open-variant",
  teacher: "mdi-account-tie-outline",
}[context.value]));

const appearance = reactive({
  theme: getSetting("theme.mode"),
  backgroundEnabled: getSetting("background.enabled"),
  backgroundBlur: getSetting("background.blur"),
  backgroundOpacity: getSetting("background.opacity"),
});
const commonItems = [
  {id: "appearance", title: "常用设置", icon: "mdi-palette-outline"},
];
const navItems = computed(() => {
  const maintenance = [
    {id: "device", title: "设备与维护", icon: "mdi-devices"},
    {id: "diagnostics", title: "故障诊断", icon: "mdi-file-cog-outline"},
    {id: "about", title: "关于", icon: "mdi-information-outline"},
  ];
  if (context.value === "teacher") return [
    ...commonItems,
    {id: "teacher", title: "教师账号", icon: "mdi-account-tie-outline"},
    ...maintenance,
  ];
  return [
    ...commonItems,
    {id: "classes", title: "我的班级", icon: "mdi-account-school-outline"},
    ...maintenance,
  ];
});

const selectionDescription = computed(() => store.selectedWorkspaceIds.length
  ? `${store.selectedClassName}，共选择 ${store.selectedWorkspaceIds.length} 个行政班或走班空间`
  : "尚未选择行政班和走班教学班");
const canOpenAdmin = computed(() => store.schoolMemberships.some((membership) =>
  ["OWNER", "ADMIN"].includes(membership.role),
));
const teacherTargetPreferencesDescription = computed(() => {
  const preferences = store.teacherTargetPreferences;
  return `已收藏 ${preferences.favorites.length} 组，保留 ${preferences.recent.length} 条最近使用记录；登录同一教师账号可跨设备使用`;
});
const storageDescription = computed(() => {
  if (!storageEstimate.value) return "浏览器未提供存储统计";
  const used = (storageEstimate.value.usage / 1024 / 1024).toFixed(1);
  const quota = (storageEstimate.value.quota / 1024 / 1024).toFixed(0);
  return `已使用约 ${used} MB，可用配额约 ${quota} MB`;
});

watch(navItems, (items) => {
  if (!items.some((item) => item.id === activeSection.value)) activeSection.value = items[0]?.id || "appearance";
}, {immediate: true});

onMounted(async () => {
  const bootstrap = {
    student: () => store.bootstrapStudent({promptForSelection: false}),
    teacher: () => store.bootstrapTeacher(),
  }[context.value];
  try {
    await bootstrap();
  } catch {
    loadError.value = "无法连接 NPClassworks 服务器";
  }
  loading.value = false;
  if (navigator.storage?.estimate) {
    try { storageEstimate.value = await navigator.storage.estimate(); }
    catch { /* Storage estimates are optional on private and embedded browsers. */ }
  }
});


function notify(message) {
  snackbarText.value = message;
  snackbar.value = true;
}

function saveAppearance(field, value) {
  const mapping = {
    theme: "theme.mode",
    backgroundEnabled: "background.enabled",
    backgroundBlur: "background.blur",
    backgroundOpacity: "background.opacity",
  };
  if (!setSetting(mapping[field], value)) return;
  appearance[field] = value;
  notify("已保存到当前设备");
}

function goBack() {
  router.push({path: "/", query: {mode: context.value}});
}

async function syncTeacherPreferences() {
  await store.syncTeacherTargetPreferences();
  notify(store.teacherTargetPreferencesSynced ? "常用发布目标已同步" : "同步失败，数据仍保存在当前设备");
}

function reloadApp() {
  const reason = requestAppReload(window.location);
  if (reason) notify(reason);
}

function restartOobe() {
  store.selectionDialog = false;
  router.push({path: "/", query: {oobe: "1"}});
}

async function clearResourceCaches() {
  const blocked = () => appReloadBlockReason() ||
    (navigator.onLine === false ? "当前处于离线状态，请联网后再清理缓存。" : "");
  const reason = blocked();
  if (reason) return notify(reason);
  if (!await confirmAction({
    title: "清理页面资源缓存",
    message: "下次使用时会重新下载按需资源。离线启动文件、选班、登录和草稿都会保留。",
    confirmText: "清理缓存",
    color: "warning",
  })) return;
  const afterConfirm = blocked();
  if (afterConfirm) return notify(afterConfirm);
  await clearApplicationResourceCaches(window.caches, {keepPrecache: true});
  notify("资源缓存已清理，下次访问会重新下载必要文件");
  if (navigator.storage?.estimate) storageEstimate.value = await navigator.storage.estimate();
}
</script>

<style>
.settings-v2-page { min-height: 100vh; }
.settings-v2-container { max-width: 1780px; padding: clamp(16px, 2vw, 36px); }
.settings-v2-layout { display: grid; gap: 24px; grid-template-columns: 250px minmax(0, 1fr); }
.settings-nav {
  align-self: start;
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  position: sticky;
  top: 88px;
}
.settings-content { min-width: 0; }
.noise-schedule-time-fields {
  align-items: center;
  display: grid;
  gap: 10px;
  grid-template-columns: minmax(120px, 160px) auto minmax(120px, 160px);
}
.settings-mobile-nav { display: none; }
.settings-v2-page .setting-row__control .v-btn { min-height: 44px; }
.settings-v2-page .v-btn-toggle .v-btn--active::after {
  content: "";
  position: absolute;
  bottom: 3px;
  width: 50%;
  border-bottom: 3px solid currentColor;
}
.settings-v2-page :is(.v-btn, .v-list-item):focus-visible {
  outline: 2px solid currentColor;
  outline-offset: -3px;
}
.settings-v2-page .setting-row__copy { overflow-wrap: anywhere; }

.settings-panel {
  background: rgb(var(--v-theme-surface));
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
  border-radius: 20px;
  overflow: hidden;
}
.settings-panel__heading { align-items: center; display: flex; gap: 16px; padding: 24px 26px 20px; }
.settings-panel__heading h1 { font-size: clamp(1.4rem, 0.5vw + 1rem, 1.9rem); line-height: 1.2; }
.settings-panel__heading p { color: rgba(var(--v-theme-on-surface), 0.68); margin-top: 5px; }
.settings-panel__icon {
  align-items: center;
  background: rgba(var(--v-theme-primary), 0.12);
  border-radius: 15px;
  color: rgb(var(--v-theme-primary));
  display: flex;
  flex: 0 0 52px;
  font-size: 1.65rem;
  height: 52px;
  justify-content: center;
}
.settings-panel__body { border-top: 1px solid rgba(var(--v-border-color), var(--v-border-opacity)); padding: 0 26px; }
.setting-row { align-items: center; display: flex; gap: 24px; justify-content: space-between; min-height: 92px; padding: 18px 0; }
.setting-row + .setting-row { border-top: 1px solid rgba(var(--v-border-color), calc(var(--v-border-opacity) * 0.7)); }
.setting-row__copy { min-width: 0; }
.setting-row__title { align-items: center; display: flex; flex-wrap: wrap; font-size: 1rem; font-weight: 700; gap: 8px; }
.setting-row__description { color: rgba(var(--v-theme-on-surface), 0.65); font-size: 0.875rem; margin-top: 5px; }
.setting-row__control { align-items: center; display: flex; flex: 0 0 auto; justify-content: flex-end; }
.scope-chip { align-items: center; border-radius: 999px; display: inline-flex; font-size: 0.68rem; font-weight: 500; gap: 4px; padding: 3px 8px; }
.scope-chip--grey { background: rgba(var(--v-theme-on-surface), 0.08); color: rgba(var(--v-theme-on-surface), 0.7); }
.scope-chip--primary { background: rgba(var(--v-theme-primary), 0.12); color: rgb(var(--v-theme-primary)); }
.scope-chip--success { background: rgba(var(--v-theme-success), 0.12); color: rgb(var(--v-theme-success)); }
.scope-chip--warning { background: rgba(var(--v-theme-warning), 0.14); color: rgb(var(--v-theme-warning)); }
.settings-subsection { background: rgba(var(--v-theme-on-surface), 0.035); border-radius: 14px; margin: 4px 0 22px; padding: 20px; }
.setting-slider-label { align-items: center; display: flex; justify-content: space-between; }
.column-toggle { flex-wrap: wrap; height: auto; }

@media (max-width: 900px) {
  .settings-v2-layout { display: block; }
  .settings-nav { display: none; }
  .settings-mobile-nav { display: block; }
  .settings-content > .settings-panel > .settings-panel__heading { display: none; }
  .settings-content > .settings-panel > .settings-panel__body { border-top: 0; }
  .settings-v2-page .settings-subsection { padding: 12px; }
  .settings-v2-page .setting-row__control .v-btn-toggle { max-width: 100%; }
  .settings-v2-page .setting-row__control .v-btn-toggle .v-btn { flex: 1 1 auto; padding-inline: 10px; }
  .setting-row { align-items: flex-start; flex-direction: column; gap: 14px; }
  .setting-row__control { justify-content: flex-start; width: 100%; }
  .settings-panel__heading,
  .settings-panel__body { padding-left: 18px; padding-right: 18px; }
}
</style>
