<template>
  <v-card class="rounded-xl">
    <v-card-title class="d-flex align-center ga-3 pa-5 pb-2">
      <v-icon
        color="primary"
        icon="mdi-server-network"
      />
      迁移服务器数据
    </v-card-title>
    <v-card-text class="px-5 pb-5">
      <v-alert
        class="mb-5"
        type="info"
        variant="tonal"
      >
        导出当前学校的加密迁移包，可在新服务器的初始化页面中导入。
        迁移包包含账号凭据，仅学校所有者（OWNER）可以导出。
      </v-alert>

      <v-alert
        v-if="errorMessage"
        class="mb-4"
        closable
        type="error"
        variant="tonal"
        @click:close="errorMessage = ''"
      >
        {{ errorMessage }}
      </v-alert>
      <v-alert
        v-if="downloaded"
        class="mb-4"
        type="success"
        variant="tonal"
      >
        迁移包已下载。请将文件与迁移密码分开保存，并在切换域名前停止旧服务器上的正式写入。
      </v-alert>

      <template v-if="readiness">
        <v-alert
          v-if="readiness.hasActiveTerm === false"
          class="mb-4"
          type="warning"
          variant="tonal"
        >
          整校迁出需有一个启用学期。请先在学期管理核对。
        </v-alert>
        <div class="migration-summary mb-5">
          <div>
            <span>学校</span>
            <strong>{{ readiness.school.name }}</strong>
            <small>{{ readiness.school.code }}</small>
          </div>
          <div
            v-for="item in countItems"
            :key="item.label"
          >
            <span>{{ item.label }}</span>
            <strong>{{ item.value }}</strong>
          </div>
        </div>

        <v-alert
          class="mb-5"
          type="warning"
          variant="tonal"
        >
          迁移后网页账号需要重新登录；大屏账号和 PIN 会保留，但设备令牌会失效，每台大屏需要重新登录绑定。OAuth 用户也需要重新授权。
          <template v-if="readiness.retained">
            {{ readiness.retained.photos }} 张在期自习照片、{{ readiness.retained.exitEvents }} 条退出记录留在源服务器。
          </template>
        </v-alert>

        <v-alert
          v-if="readiness.role !== 'OWNER'"
          class="mb-4"
          type="info"
          variant="tonal"
        >
          你可以核对迁出准备情况，请由本校所有者导出迁移包。
        </v-alert>
        <div v-if="hasExportControls">
          <div class="text-subtitle-1 font-weight-bold mb-3">
            1. 设置迁移包密码
          </div>
          <v-row>
            <v-col
              cols="12"
              md="7"
            >
              <v-text-field
                v-model="passphrase"
                :append-inner-icon="showPassphrase ? 'mdi-eye-off-outline' : 'mdi-eye-outline'"
                hint="至少 12 个字符；新服务器导入时必须使用"
                label="迁移密码"
                persistent-hint
                :type="showPassphrase ? 'text' : 'password'"
                variant="outlined"
                @click:append-inner="showPassphrase = !showPassphrase"
              />
            </v-col>
            <v-col
              class="d-flex align-start ga-2"
              cols="12"
              md="5"
            >
              <v-btn
                prepend-icon="mdi-auto-fix"
                variant="tonal"
                @click="generatePassphrase"
              >
                生成强密码
              </v-btn>
              <v-btn
                :disabled="!passphrase"
                icon="mdi-content-copy"
                title="复制迁移密码"
                variant="text"
                @click="copyPassphrase"
              />
            </v-col>
          </v-row>

          <div class="text-subtitle-1 font-weight-bold mt-3 mb-3">
            2. 验证管理员身份
          </div>
          <v-text-field
            v-if="readiness.reauthMethod === 'PIN'"
            v-model="currentPin"
            autocomplete="current-password"
            label="当前管理员 PIN"
            type="password"
            variant="outlined"
          />
          <p v-else-if="readiness.reauthMethod === 'OAUTH'">
            导出时会打开新的浏览器窗口，必须用同一身份提供方重新验证本校所有者。
          </p>
          <p v-else>
            此提供方暂无法核实本次重新认证。普通登录仍可用，请联系运维或由本校有效的本地所有者办理。
          </p>

          <v-checkbox
            v-model="acknowledged"
            color="warning"
            label="我明白该文件包含整校业务数据，目标必须是空白实例，并会妥善保管迁移文件和密码"
          />
        </div>

        <div class="d-flex flex-wrap ga-3">
          <v-btn
            v-if="hasExportControls"
            color="primary"
            :disabled="!canExport"
            :loading="exporting"
            prepend-icon="mdi-package-down"
            size="large"
            @click="exportPackage"
          >
            生成并下载迁移包
          </v-btn>
          <v-btn
            :loading="loading"
            :disabled="exporting"
            prepend-icon="mdi-refresh"
            variant="text"
            @click="loadReadiness"
          >
            重新统计
          </v-btn>
        </div>
      </template>

      <v-skeleton-loader
        v-else-if="loading"
        type="article, actions"
      />
      <v-btn
        v-else
        variant="text"
        @click="loadReadiness"
      >
        重新统计
      </v-btn>
    </v-card-text>
  </v-card>
</template>

<script setup>
import {computed, onBeforeUnmount, onMounted, ref, watch} from "vue";
import {classworksV2Api, describeApiError} from "@/utils/classworksV2Client";

const props = defineProps({schoolId: {type: String, required: true}});
const emit = defineEmits(['dirty', 'access-lost']);
const readiness = ref(null);
const loading = ref(false);
const exporting = ref(false);
const errorMessage = ref("");
const downloaded = ref(false);
const passphrase = ref("");
const showPassphrase = ref(false);
const currentPin = ref("");
const acknowledged = ref(false);
const lifetime = new window.AbortController();
const {signal} = lifetime;
let popup = null;

const countItems = computed(() => {
  const counts = readiness.value?.counts || {};
  return [
    {label: "账号", value: counts.accounts || 0},
    {label: "教学空间", value: counts.workspaces || 0},
    {label: "大屏", value: counts.screens || 0},
    {label: "作业与通知", value: counts.publications || 0},
    {label: "历史版本", value: counts.revisions || 0},
    {label: "审计记录", value: counts.auditLogs || 0},
    ...(readiness.value?.formatVersion === 2 ? [
      {label: "自习策略", value: counts.studySettings},
      {label: "座位表版本", value: counts.seatVersions},
    ] : []),
  ];
});
const hasExportControls = computed(() => readiness.value?.role === 'OWNER' && readiness.value.hasActiveTerm !== false);
const canExport = computed(() => hasExportControls.value && !loading.value &&
  acknowledged.value && passphrase.value.length >= 12 && (
  readiness.value?.reauthMethod === "PIN"
    ? Boolean(currentPin.value)
    : readiness.value?.reauthMethod === "OAUTH"
));
watch(() => Boolean(passphrase.value || currentPin.value || acknowledged.value || exporting.value),
  dirty => emit('dirty', dirty), {flush: 'sync'});

function clearExportInput() {
  passphrase.value = '';
  currentPin.value = '';
  acknowledged.value = false;
  showPassphrase.value = false;
}

function showFailure(error, fallback) {
  if (signal.aborted) return;
  errorMessage.value = describeApiError(error, fallback);
  if (error.response?.status === 403) {
    readiness.value = null;
    clearExportInput();
    emit('access-lost');
  }
}

function generatePassphrase() {
  const bytes = new Uint8Array(24);
  window.crypto.getRandomValues(bytes);
  passphrase.value = btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  showPassphrase.value = true;
}
async function copyPassphrase() {
  await navigator.clipboard.writeText(passphrase.value);
}
async function loadReadiness() {
  if (loading.value || exporting.value || signal.aborted) return;
  loading.value = true;
  errorMessage.value = "";
  try {
    const current = await classworksV2Api.schoolMigrationReadiness(props.schoolId, {signal});
    if (signal.aborted) return;
    if (!current?.school || (current.school.id != null && current.school.id !== props.schoolId))
      throw new Error('服务器返回的迁移准备情况与所选源学校不一致，请重新核对。');
    readiness.value = current;
    if (!hasExportControls.value || !['PIN', 'OAUTH'].includes(current.reauthMethod)) clearExportInput();
  } catch (error) {
    if (!signal.aborted) readiness.value = null;
    showFailure(error, error.response ? '无法读取迁移数据统计' : error.message || '无法读取迁移数据统计');
  } finally {
    if (!signal.aborted) loading.value = false;
  }
}
async function exportPackage() {
  if (!canExport.value || exporting.value) return;
  const school = props.schoolId, useBrowser = readiness.value.reauthMethod === 'OAUTH';
  popup = useBrowser ? window.open('about:blank', '_blank') : null;
  if (popup) popup.opener = null;
  if (useBrowser && !popup) { errorMessage.value = '请允许打开认证窗口后重试。'; return; }
  exporting.value = true;
  errorMessage.value = "";
  downloaded.value = false;
  const requestId = window.crypto.randomUUID(), password = passphrase.value, pin = currentPin.value;
  clearExportInput();
  try {
    let reauthId;
    if (useBrowser) {
      const started = await classworksV2Api.beginSchoolMigrationReauthentication(school, requestId, {signal});
      if (signal.aborted) return;
      popup.location.replace(started.uri);
      const until = Date.now() + started.expiresIn * 1000;
      while (!signal.aborted && Date.now() < until) {
        const status = await classworksV2Api.schoolMigrationReauthenticationState(school, started.reauthId, {signal});
        if (status.state === "VERIFIED") { reauthId = started.reauthId; break; }
        if (popup.closed) break;
        if (!["PENDING", "AUTHENTICATING", "VERIFYING"].includes(status.state)) break;
        await new Promise(resolve => setTimeout(resolve, 1800));
      }
      if (signal.aborted) return;
      if (!reauthId) throw new Error("尚未核实同一所有者的本次重新认证，请重试。");
    }
    const result = await classworksV2Api.exportSchoolMigration(school, {
      passphrase: password,
      ...(useBrowser ? {requestId, reauthId} : {currentPin: pin}),
    }, {signal});
    if (signal.aborted) return;
    const url = URL.createObjectURL(result.blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = result.filename;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    downloaded.value = true;
  } catch (error) {
    showFailure(error, error.message || '迁移包生成失败');
  } finally {
    popup?.close();
    popup = null;
    if (!signal.aborted) exporting.value = false;
  }
}

onMounted(loadReadiness);
onBeforeUnmount(() => {
  lifetime.abort();
  popup?.close();
  clearExportInput();
  emit('dirty', false);
});
</script>

<style scoped>
.migration-summary {
  display: grid;
  gap: 12px;
  grid-template-columns: repeat(4, minmax(0, 1fr));
}
.migration-summary > div {
  background: rgba(var(--v-theme-surface-variant), .42);
  border-radius: 14px;
  min-width: 0;
  padding: 14px;
}
.migration-summary span,
.migration-summary small,
.migration-summary strong { display: block; }
.migration-summary span,
.migration-summary small { color: rgba(var(--v-theme-on-surface), .62); }
.migration-summary strong { font-size: 1.25rem; overflow-wrap: anywhere; }
@media (max-width: 959px) {
  .migration-summary { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 600px) {
  .migration-summary { grid-template-columns: 1fr; }
}
</style>
