<template>
  <v-card class="rounded-xl">
    <v-card-title class="d-flex align-center flex-wrap ga-2 pa-5 pb-2">
      <v-icon
        color="primary"
        icon="mdi-file-cog-outline"
      />
      前端故障诊断包
      <v-chip
        size="small"
        variant="tonal"
      >
        {{ diagnostics.events.length }} 条本地记录
      </v-chip>
      <v-spacer />
      <v-btn
        :disabled="includeSchool && !selectedTerm"
        :loading="downloading"
        prepend-icon="mdi-download-outline"
        variant="tonal"
        @click="download"
      >
        下载诊断包
      </v-btn>
    </v-card-title>
    <v-card-text class="px-5 pb-5">
      <v-alert
        class="mb-4"
        type="info"
        variant="tonal"
      >
        文件保存在当前设备。诊断包包含版本、运行环境和本浏览器最近记录的接口及同步错误。{{ managementOverview ? "此处还会包含已加载的管理总览证据。" : "" }}
      </v-alert>
      <template v-if="allowSchoolAttachment && signedIn">
        <v-checkbox
          v-model="includeSchool"
          label="附加学校管理总览"
          hide-details
        />
        <div
          v-if="includeSchool && schools.length"
          class="mb-4"
        >
          <v-select
            v-model="schoolId"
            :items="schools"
            :item-title="school => `${school.name}（${school.code}）`"
            item-value="id"
            label="诊断学校"
          />
          <v-select
            v-model="termId"
            :disabled="!selectedSchool?.terms?.length"
            :items="selectedSchool?.terms ?? []"
            :item-title="termLabel"
            item-value="id"
            label="要附加的学期"
          />
          <p v-if="selectedSchool && !selectedSchool.terms?.length">
            本校尚无学期，可取消附加并下载本机记录。
          </p>
        </div>
        <p
          v-else-if="includeSchool && !directoryFailed"
          role="status"
        >
          {{ readingSchools ? "正在读取可附加的学校…" : "此账号没有可附加管理总览的学校。" }}
        </p>
      </template>
      <v-btn
        v-if="directoryFailed"
        variant="text"
        @click="loadSchools"
      >
        重新读取可附加的学校
      </v-btn>
      <div class="d-flex flex-wrap ga-2 mb-4">
        <v-chip
          prepend-icon="mdi-tag-outline"
          size="small"
        >
          v{{ packageInfo.version }} {{ packageInfo.codename }}
        </v-chip>
        <v-chip
          prepend-icon="mdi-api"
          size="small"
        >
          {{ backendOrigin }}
        </v-chip>
        <v-chip
          :color="navigatorOnline ? 'success' : 'warning'"
          prepend-icon="mdi-lan-connect"
          size="small"
          variant="tonal"
        >
          {{ navigatorOnline ? "当前联网" : "当前离线" }}
        </v-chip>
      </div>
      <v-list
        v-if="recentEvents.length"
        class="diagnostic-event-list rounded-lg"
        density="compact"
        lines="two"
      >
        <v-list-item
          v-for="event in recentEvents"
          :key="`${event.at}-${event.code}`"
          :subtitle="`${categoryName(event.category)} · ${formatTime(event.lastAt || event.at)}${event.count > 1 ? ` · 重复 ${event.count} 次` : ''}`"
          :title="event.message"
        >
          <template #prepend>
            <v-icon
              :color="event.severity === 'ERROR' ? 'error' : event.severity === 'WARNING' ? 'warning' : 'success'"
              :icon="event.severity === 'ERROR' ? 'mdi-alert-circle-outline' : event.severity === 'WARNING' ? 'mdi-alert-outline' : 'mdi-check-circle-outline'"
            />
          </template>
        </v-list-item>
      </v-list>
      <v-empty-state
        v-else
        icon="mdi-check-circle-outline"
        text="当前设备最近没有记录到前端故障"
      />
      <div class="d-flex align-center flex-wrap ga-2 mt-3">
        <div class="text-caption text-medium-emphasis">
          本地记录最多保留 150 条，并在 7 天后自动清理。
        </div>
        <v-spacer />
        <v-btn
          v-if="diagnostics.events.length || Object.keys(diagnostics.snapshots).length"
          color="warning"
          prepend-icon="mdi-delete-sweep-outline"
          size="small"
          variant="text"
          @click="clear"
        >
          清空本地记录
        </v-btn>
      </div>
      <v-alert
        v-if="feedback"
        class="mt-3"
        :type="failed ? 'error' : 'success'"
        variant="tonal"
      >
        {{ feedback }}
      </v-alert>
    </v-card-text>
  </v-card>
</template>

<script setup>
import {computed, onUnmounted, ref, watch} from "vue";
import packageInfo from "../../../package.json";
import {confirmAction} from "@/utils/actionDialog";
import {
  clearLocalDiagnostics,
  createDiagnosticBundle,
  downloadDiagnosticBundle,
  getLocalDiagnostics,
  onLocalDiagnosticsChange,
  sanitizeDiagnosticValue,
} from "@/utils/localDiagnostics";
import {getServerUrl} from "@/utils/socketClient";
import {classworksV2Api, describeApiError, getAccountTokens} from "@/utils/classworksV2Client";

const props = defineProps({
  managementOverview: {type: Object, default: null},
  page: {type: String, default: "school-management-overview"},
  allowSchoolAttachment: Boolean,
});
const emit = defineEmits(["scope-unavailable"]);

const diagnostics = ref(getLocalDiagnostics());
const downloading = ref(false);
const feedback = ref("");
const failed = ref(false);
const schools = ref([]);
const includeSchool = ref(false);
const schoolId = ref("");
const termId = ref("");
const selectedSchool = computed(() => schools.value.find(school => school.id === schoolId.value));
const selectedTerm = computed(() => selectedSchool.value?.terms?.find(term => term.id === termId.value));
const directoryFailed = ref(false);
const readingSchools = ref(false);
let directory, downloadRequest, directoryAccount;
const accountKey = () => {
  const tokens = getAccountTokens();
  return tokens.refreshToken || tokens.accessToken;
};
const signedIn = ref(Boolean(accountKey()));
function termLabel(term) {
  const status = {ACTIVE: "启用", ARCHIVED: "归档", DRAFT: "草稿"}[term.status] || term.status;
  return [term.name, term.academicYear, term.semester && `第${term.semester}学期`, status].filter(Boolean).join(" · ");
}
async function loadSchools() {
  directory?.abort();
  const read = new window.AbortController();
  directory = read;
  schools.value = [];
  schoolId.value = "";
  directoryFailed.value = false;
  directoryAccount = accountKey();
  readingSchools.value = Boolean(props.allowSchoolAttachment && includeSchool.value && directoryAccount);
  if (!readingSchools.value) return;
  try {
    const memberships = await classworksV2Api.mySchools({signal: read.signal});
    if (!read.signal.aborted && directoryAccount === accountKey())
      schools.value = memberships.filter(m => ["OWNER", "ADMIN"].includes(m.role) && m.school?.id).map(m => m.school);
  } catch (error) {
    if (!read.signal.aborted && ![401, 403].includes(error.response?.status)) directoryFailed.value = true;
  } finally {
    if (!read.signal.aborted) readingSchools.value = false;
  }
}
function accountChanged() {
  signedIn.value = Boolean(accountKey());
  if (includeSchool.value && accountKey() !== directoryAccount) includeSchool.value = false;
}
watch(() => props.allowSchoolAttachment, allowed => { if (!allowed) includeSchool.value = false; });
watch(includeSchool, loadSchools, {flush: "sync"});
watch(schoolId, () => { termId.value = ""; }, {flush: "sync"});
watch([includeSchool, schoolId, termId, () => props.managementOverview], () => {
  downloadRequest?.abort();
  feedback.value = "";
}, {flush: "sync"});
window.addEventListener("storage", accountChanged);
const navigatorOnline = ref(typeof navigator === "undefined" || navigator.onLine);
const backendOrigin = computed(() => {
  try {
    return new URL(getServerUrl(), window.location.origin).origin;
  } catch {
    return "API 地址不可用";
  }
});
const recentEvents = computed(() => diagnostics.value.events.slice(-5).reverse());
const stopListening = onLocalDiagnosticsChange(() => {
  diagnostics.value = getLocalDiagnostics();
});
const updateOnline = () => {
  navigatorOnline.value = navigator.onLine;
};
window.addEventListener("online", updateOnline);
window.addEventListener("offline", updateOnline);

function categoryName(category) {
  return {
    API: "接口",
    APP: "页面",
    REALTIME: "实时连接",
    SCREEN_SYNC: "大屏同步",
    SCREEN_HEARTBEAT: "大屏心跳",
  }[category] || category;
}

function formatTime(value) {
  return new Date(value).toLocaleString("zh-CN");
}

async function download() {
  if (downloading.value || (includeSchool.value && !selectedTerm.value)) return;
  const read = new window.AbortController();
  downloadRequest = read;
  const displayed = props.managementOverview;
  const scope = includeSchool.value ? {school: schoolId.value, term: termId.value} :
    displayed ? {school: displayed.school.id, term: displayed.term.id} : null;
  const actor = scope && accountKey();
  downloading.value = true;
  failed.value = false;
  feedback.value = "";
  try {
    const bundle = await createDiagnosticBundle({
      app: {name: "NPClassworks", version: packageInfo.version, codename: packageInfo.codename, codenameZh: packageInfo.codenameZh},
      backendUrl: getServerUrl(),
      context: {page: props.page},
    });
    if (read.signal.aborted) return;
    if (scope) {
      if (!actor || actor !== accountKey() || (includeSchool.value && actor !== directoryAccount))
        throw new Error("账号已切换，请重新选择诊断范围。");
      const current = await classworksV2Api.managementOverview(scope.school, scope.term, {signal: read.signal});
      if (read.signal.aborted || actor !== accountKey()) return;
      bundle.managementOverview = sanitizeDiagnosticValue(displayed ?? current);
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    downloadDiagnosticBundle(bundle, `NPClassworks-diagnostics-${stamp}.json`);
    feedback.value = "诊断包已下载，可直接交给部署或开发人员分析。";
  } catch (error) {
    if (read.signal.aborted) return;
    if (scope && [401, 403, 404].includes(error.response?.status)) {
      if (displayed) emit("scope-unavailable", error);
      if (props.allowSchoolAttachment) {
        includeSchool.value = false;
        accountChanged();
      }
    }
    feedback.value = describeApiError(error, "诊断包未下载，请重试。");
    failed.value = true;
  } finally {
    downloading.value = false;
  }
}

async function clear() {
  if (!await confirmAction({
    title: "清空本地诊断记录？",
    message: "将删除当前浏览器最近保存的接口和同步故障记录，不会影响作业、通知或学校配置。",
    confirmText: "清空记录",
    color: "warning",
  })) return;
  clearLocalDiagnostics();
  failed.value = false;
  diagnostics.value = getLocalDiagnostics();
  feedback.value = "本地诊断记录已清空。";
}

onUnmounted(() => {
  directory?.abort();
  downloadRequest?.abort();
  window.removeEventListener("storage", accountChanged);
  stopListening();
  window.removeEventListener("online", updateOnline);
  window.removeEventListener("offline", updateOnline);
});
</script>

<style scoped>
.diagnostic-event-list {
  border: 1px solid rgba(var(--v-border-color), var(--v-border-opacity));
}
</style>
