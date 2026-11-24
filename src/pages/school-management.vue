<template>
  <v-container
    class="py-8 py-md-12"
    max-width="980"
  >
    <v-card
      class="rounded-xl"
      :loading="checking"
      variant="outlined"
    >
      <div class="management-entry">
        <h1 class="text-h4 font-weight-bold">
          学校管理
        </h1>
        <p
          v-if="checking"
          role="status"
        >
          正在核对本站的 Windows 管理端…
        </p>
        <v-alert
          v-else-if="problem"
          type="warning"
          variant="tonal"
        >
          {{ problem }}
        </v-alert>
        <template v-if="!checking && schools.length">
          <v-alert
            v-if="requestedSchool && !selectedSchool"
            type="info"
            variant="tonal"
          >
            原学校不可访问。请选择你可以管理的学校。
          </v-alert>
          <p v-if="release && !problem">
            在 Windows 打开 NPEduConsole 并填写服务器地址。用短账号和 PIN 登录时填写下方学校代码。若使用浏览器登录，认证后选择同一所学校。
          </p>
          <div class="management-entry__context">
            <div>
              <v-select
                v-model="selectedSchoolId"
                :items="schools"
                item-title="title"
                item-value="id"
                label="选择学校"
                open-text="选择学校"
                close-text="关闭学校选项"
                hide-details
                variant="outlined"
              />
              <div
                v-if="selectedSchool"
                class="meta mt-2"
              >
                学校代码 <strong>{{ selectedSchool.code }}</strong>
              </div>
            </div>
            <dl v-if="release && !problem">
              <template
                v-for="row in addressRows"
                :key="row.label"
              >
                <dt>{{ row.label }}</dt>
                <dd><code>{{ row.value }}</code></dd>
              </template>
            </dl>
          </div>
        </template>
        <div class="d-flex flex-wrap align-center ga-2">
          <v-btn
            v-if="release && !problem"
            color="primary"
            prepend-icon="mdi-download"
            :loading="downloading"
            :disabled="!selectedSchool"
            @click="download"
          >
            获取 Windows 管理端
          </v-btn>
          <v-btn
            v-if="webAvailable"
            :color="problem ? 'primary' : undefined"
            :variant="problem ? 'flat' : 'outlined'"
            :to="webTarget"
          >
            {{ webLabel }}
          </v-btn>
          <v-btn
            v-if="portalRetired"
            variant="text"
            :to="{path: '/settings', query: {section: 'diagnostics'}}"
          >
            浏览器故障诊断
          </v-btn>
        </div>
        <p
          v-if="release && !problem"
          class="meta"
        >
          Windows x64 · {{ release.version }} · {{ (release.sizeBytes / 1048576).toFixed(1) }} MiB
        </p>
        <p
          v-if="notice"
          role="status"
        >
          {{ notice }}
        </p>
      </div>
    </v-card>
  </v-container>
</template>

<script setup>
import {computed, onBeforeUnmount, onMounted, ref, watch} from 'vue';
import {useRoute, useRouter} from 'vue-router';
import {classworksV2Api, getAccountTokens, getInstanceSetupStatus} from '@/utils/classworksV2Client.js';
import {getAdminSectionPolicy, getConsoleRelease, getSchoolManagementHandoffPolicy, retireableAdminSections, saveConsoleRelease,
  setupAddresses, withRequestTimeout} from '@/utils/consoleRelease.js';
import {getServerUrl} from '@/utils/serverUrl.js';
import {screenAccountAccessAllowed} from '@/utils/screenTemporaryExit.js';
import {adminEntrySection, legacySchoolManagementPath, readWebTermOperation, termOperationStorageKey} from '@/utils/schoolManagementEntry.js';

const router = useRouter();
const route = useRoute();
let lifetime = new window.AbortController();
let downloadAttempt;
const addresses = setupAddresses(window.location.origin, getServerUrl());
const checking = ref(true);
const downloading = ref(false);
const problem = ref('');
const notice = ref('');
const release = ref(null);
const schools = ref([]);
const selectedSchoolId = ref('');
const selectedSchool = computed(() => schools.value.find(school => school.id === selectedSchoolId.value));
const accountKey = () => {
  const tokens = getAccountTokens();
  return tokens.refreshToken || tokens.accessToken;
};
const openingAccount = accountKey();
const requestedSchool = computed(() => typeof route.query.school === 'string' ? route.query.school : '');
const sectionPolicy = ref(null);
const pendingActor = ref(null);
const addressRows = addresses?.separate ? [
  {label: 'Console 登录用 KV 服务地址', value: addresses.api},
  {label: '师生网页地址', value: addresses.website},
] : addresses ? [{label: '服务器地址（网页与 KV 共用）', value: addresses.api}] : [];
const portalRetired = computed(() => retireableAdminSections.every(section => sectionPolicy.value?.retired.includes(section)));
const pendingTerm = computed(() => selectedSchool.value && pendingActor.value
  ? readWebTermOperation(termOperationStorageKey(getServerUrl(), pendingActor.value, selectedSchool.value.id), selectedSchool.value.id)
  : null);
const webAvailable = computed(() => !checking.value && (!portalRetired.value || !openingAccount ||
  pendingActor.value === null || pendingTerm.value || problem.value));
const webLabel = computed(() => portalRetired.value && !openingAccount ? '管理员登录与 OWNER 恢复' :
  pendingTerm.value ? '核对原网页学期操作' :
    sectionPolicy.value?.retired.length ? '查看网页版可办栏目' : '继续使用网页版');
const webTarget = computed(() => {
  const hasScope = requestedSchool.value || release.value;
  const school = hasScope ? selectedSchool.value?.id || requestedSchool.value : '';
  const section = pendingTerm.value ? 'terms' : sectionPolicy.value?.retired.length ? adminEntrySection : undefined;
  return {path: legacySchoolManagementPath, query: {section, ...(school && {school}),
    ...(pendingTerm.value && {term: pendingTerm.value.term})}};
});

function isCurrent(attempt) {
  return attempt === lifetime && !attempt.signal.aborted &&
    screenAccountAccessAllowed() && accountKey() === openingAccount;
}

function leaveIfAccountChanged() {
  if (!lifetime.signal.aborted && screenAccountAccessAllowed() && accountKey() !== openingAccount)
    void router.replace(legacySchoolManagementPath);
}

async function readGuide() {
  lifetime.abort();
  const attempt = lifetime = new window.AbortController();
  const {signal} = attempt;
  const schoolId = requestedSchool.value;
  checking.value = true;
  problem.value = '';
  schools.value = [];
  selectedSchoolId.value = '';
  release.value = null;
  sectionPolicy.value = null;
  pendingActor.value = null;
  downloading.value = false;
  notice.value = '';
  if (!screenAccountAccessAllowed()) {
    await router.replace('/');
    return;
  }
  try {
    const policy = await getSchoolManagementHandoffPolicy(addresses, signal);
    if (!isCurrent(attempt)) return;
    if (policy === 'OFF') {
      await router.replace(webTarget.value);
      return;
    }
    if (policy === 'ADDRESS_UNVERIFIED') {
      problem.value = '本站的部署声明与网页使用的 KV 地址无法核对。请联系部署人员确认，再使用学校管理。';
      return;
    }
    const status = await getInstanceSetupStatus({timeout: 4500, signal});
    if (!isCurrent(attempt)) return;
    if (status.state !== 'COMPLETED' || status.supportsDesktopSetup !== true) {
      problem.value = '当前 KV 尚未完成开通，或未报告桌面支持。请从网页版继续。';
      return;
    }
    const [source, availableRelease] = await Promise.all([
      withRequestTimeout(signal, 4500, requestSignal => openingAccount
        ? classworksV2Api.mySchools({signal: requestSignal}) : classworksV2Api.schools({signal: requestSignal})),
      window.crypto?.subtle ? getConsoleRelease(signal) : null,
    ]);
    if (!isCurrent(attempt)) return;
    const allowed = Array.isArray(source) ? (openingAccount
      ? source.filter(membership => ['OWNER', 'ADMIN'].includes(membership?.role)).map(membership => membership.school)
      : source) : [];
    const rows = new Map();
    for (const school of allowed) {
      if (typeof school?.id === 'string' && school.id && typeof school.name === 'string' && school.name && typeof school.code === 'string' && school.code)
        rows.set(school.id, {id: school.id, code: school.code, title: `${school.name}（${school.code}）`});
    }
    if (!rows.size) {
      problem.value = openingAccount ? '当前账号没有可管理的学校。请继续在网页版核对登录。' : '暂未核对到可选学校。请继续使用网页版。';
      return;
    }
    schools.value = [...rows.values()];
    selectedSchoolId.value = schoolId
      ? rows.has(schoolId) ? schoolId : ''
      : schools.value.length === 1 ? schools.value[0].id : '';
    if (!availableRelease) {
      problem.value = '本站暂未提供可校验的 Windows x64 发行包。请继续使用网页版。';
      return;
    }
    release.value = availableRelease;
    try {
      const sections = await getAdminSectionPolicy(addresses, signal, () => status, availableRelease);
      if (!isCurrent(attempt)) return;
      if (openingAccount && retireableAdminSections.every(section => sections.retired.includes(section))) {
        const profile = await withRequestTimeout(signal, 4500, requestSignal => classworksV2Api.profile({signal: requestSignal}));
        if (!isCurrent(attempt)) return;
        pendingActor.value = profile?.id ?? null;
      }
      sectionPolicy.value = sections;
    } catch {
      // The dedicated administrator route will recheck its own policy and can offer the compatibility choice.
    }
  } catch {
    if (isCurrent(attempt)) problem.value = '暂时无法核对学校和 KV 状态。请继续使用网页版。';
  } finally {
    if (!signal.aborted) {
      checking.value = false;
      leaveIfAccountChanged();
    }
  }
}

async function download() {
  const attempt = lifetime;
  const school = selectedSchool.value;
  if (!isCurrent(attempt) || !school || !release.value || downloading.value) return;
  const request = downloadAttempt = new window.AbortController();
  const {signal} = request;
  const currentDownload = () => isCurrent(attempt) && !signal.aborted && school === selectedSchool.value;
  downloading.value = true;
  notice.value = '正在下载并核对文件…';
  try {
    if (await saveConsoleRelease(release.value, signal, currentDownload))
      notice.value = '文件校验通过。完整解压后打开 NPEduConsole.App.exe。';
  } catch {
    if (currentDownload()) notice.value = '下载或文件校验未完成。可以重试，也可以继续使用网页版。';
  } finally {
    if (downloadAttempt === request) {
      downloadAttempt = null;
      downloading.value = false;
    }
  }
}

watch(requestedSchool, readGuide, {flush: 'sync'});
watch(selectedSchoolId, () => {
  downloadAttempt?.abort();
  downloadAttempt = null;
  downloading.value = false;
  notice.value = '';
}, {flush: 'sync'});
onMounted(() => {
  window.addEventListener('storage', leaveIfAccountChanged);
  void readGuide();
});
onBeforeUnmount(() => {
  lifetime.abort();
  downloadAttempt?.abort();
  window.removeEventListener('storage', leaveIfAccountChanged);
});
</script>

<style scoped>
.management-entry { display: grid; gap: 18px; padding: clamp(18px, 4vw, 36px); }
.management-entry__context { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; align-items: start; }
.management-entry__context > div { min-width: 0; }
dl { min-width: 0; padding: 12px 16px; border-radius: 12px; background: rgba(var(--v-theme-on-surface), .055); }
dt { font-weight: 600; }
dd + dt { margin-top: 8px; }
code { overflow-wrap: anywhere; user-select: all; }
.meta { color: rgba(var(--v-theme-on-surface), .76); font-size: .875rem; }
@media (max-width: 690px) { .management-entry__context { grid-template-columns: 1fr; } }
</style>
