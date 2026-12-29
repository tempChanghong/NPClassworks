<template>
  <v-container
    v-if="!legacyEnabled"
    class="py-8 py-md-12"
    max-width="760"
  >
    <section
      class="management-entry"
      aria-label="学校管理办理去向"
    >
      <div class="d-flex flex-wrap align-center justify-space-between ga-2">
        <h1 class="text-h4 font-weight-bold">
          学校管理
        </h1>
        <v-btn
          to="/"
          replace
          variant="text"
          prepend-icon="mdi-arrow-left"
          min-height="44"
        >
          返回作业板
        </v-btn>
      </div>
      <p>学校管理请使用 Windows 管理端 NPEduConsole。</p>
      <div
        v-if="requestedSchool !== undefined || requestedTerm !== undefined"
        class="meta"
      >
        <div v-if="requestedSchool">
          原学校编号：{{ requestedSchool }}
        </div>
        <div v-else-if="requestedSchool !== undefined">
          原学校编号不明确，请在管理端选择学校。
        </div>
        <div v-if="requestedTerm">
          原学期编号：{{ requestedTerm }}
        </div>
        <div v-else-if="requestedTerm !== undefined">
          原学期编号不明确。
        </div>
      </div>
      <details
        v-if="bookmark.objects.length"
        class="meta"
      >
        <summary>查看原书签对象</summary>
        <div
          v-for="object in bookmark.objects"
          :key="object.label"
          class="text-break"
        >
          {{ object.label }}：{{ object.id || '编号不明确' }}
        </div>
      </details>
      <div class="school-code-lookup">
        <template v-if="schools.length">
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
          <p
            v-if="selectedSchool"
            class="mt-2"
          >
            学校代码 <code class="font-weight-bold">{{ selectedSchool.code }}</code>
          </p>
        </template>
        <p
          v-else-if="checkingSchools"
          role="status"
        >
          正在查询可选学校…
        </p>
        <div v-else-if="schoolLookupFailed">
          <p role="status">
            暂时无法查询学校代码。
          </p>
          <v-btn
            variant="text"
            @click="refreshDesktopAccess"
          >
            重试查询学校
          </v-btn>
        </div>
        <p v-else>
          {{ openingAccount ? '当前账号没有可管理的学校。' : '本站暂未公开可选学校。' }}
        </p>
      </div>
      <dl v-if="addressRows.length">
        <template
          v-for="row in addressRows"
          :key="row.label"
        >
          <dt>{{ row.label }}</dt>
          <dd><code>{{ row.value }}</code></dd>
        </template>
      </dl>
      <p
        v-if="checking"
        role="status"
      >
        正在核对本站提供的发行包…
      </p>
      <p v-else-if="!release && !notice">
        本站暂未提供可校验的安装包。请使用已安装的管理端或向学校获取。
      </p>
      <p
        v-if="notice"
        role="status"
      >
        {{ notice }}
      </p>
      <div class="d-flex flex-wrap ga-2">
        <v-btn
          v-if="release"
          color="primary"
          :loading="downloading"
          @click="download()"
        >
          {{ downloadReview ? '重试下载 Windows 管理端' : '获取 Windows 管理端' }}
        </v-btn>
        <v-btn
          v-else-if="!checking"
          variant="outlined"
          :loading="downloading"
          @click="download(true)"
        >
          重新检查 Windows 管理端
        </v-btn>
        <v-btn
          v-if="!openingAccount"
          variant="text"
          :to="accessTarget"
        >
          管理员登录与 OWNER 恢复
        </v-btn>
        <v-btn
          v-for="item in originalOperations"
          :key="item.school.id"
          variant="outlined"
          :to="item.target"
        >
          核对原网页学期操作<span v-if="originalOperations.length > 1">（{{ item.school.title }}）</span>
        </v-btn>
        <v-btn
          v-if="openingAccount && pendingActorProblem"
          variant="text"
          :loading="checkingActor || checkingSchools"
          @click="refreshDesktopAccess"
        >
          重新核对本人学期操作
        </v-btn>
        <v-btn
          variant="text"
          :to="{path: '/settings', query: {section: 'diagnostics'}}"
        >
          浏览器故障诊断
        </v-btn>
      </div>
    </section>
  </v-container>
  <v-container
    v-else
    class="py-8 py-md-12"
    max-width="980"
  >
    <v-card
      class="rounded-xl"
      :loading="checking"
      variant="outlined"
    >
      <div class="management-entry">
        <div class="d-flex flex-wrap align-center justify-space-between ga-2">
          <h1 class="text-h4 font-weight-bold">
            学校管理
          </h1>
          <v-btn
            to="/"
            replace
            variant="text"
            prepend-icon="mdi-arrow-left"
            min-height="44"
          >
            返回作业板
          </v-btn>
        </div>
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
            v-if="requestedSchool !== undefined && !selectedSchool"
            type="info"
            variant="tonal"
          >
            {{ requestedSchool ? '原学校不可访问。请选择你可以管理的学校。' : '无法确定链接中的原学校。请选择学校。' }}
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
            @click="download()"
          >
            {{ downloadReview ? '重试下载 Windows 管理端' : '获取 Windows 管理端' }}
          </v-btn>
          <v-btn
            v-else-if="selectedSchool && sectionPolicy && !problem"
            color="primary"
            :loading="downloading"
            @click="download(true)"
          >
            重新检查 Windows 管理端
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
            v-if="pendingTermAvailable"
            variant="outlined"
            :to="{path: legacySchoolManagementPath, query: {section: 'terms', school: selectedSchool.id, term: pendingTerm.term}}"
          >
            核对原网页学期操作
          </v-btn>
          <v-btn
            v-if="!checking && selectedSchool && pendingActorProblem && downloadReview !== 'school-unverified'"
            variant="text"
            :loading="checkingActor"
            @click="checkPendingActor(lifetime)"
          >
            重新核对本人学期操作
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
import {readAdminBookmark} from '@/utils/adminBookmark.js';
import {classworksV2Api, getAccountTokens, getInstanceSetupStatus} from '@/utils/classworksV2Client.js';
import {getAdminSectionPolicy, getConsoleRelease, retireableAdminSections, saveConsoleRelease,
  setupAddresses, withRequestTimeout} from '@/utils/consoleRelease.js';
import {getServerUrl} from '@/utils/serverUrl.js';
import {screenAccountAccessAllowed} from '@/utils/screenTemporaryExit.js';
import {adminEntrySection, legacySchoolManagementPath, readWebTermOperation, termOperationStorageKey} from '@/utils/schoolManagementEntry.js';

const router = useRouter();
const route = useRoute();
const props = defineProps({legacyEnabled: Boolean, handoffEnabled: Boolean});
let lifetime = new window.AbortController();
let downloadAttempt;
const addresses = setupAddresses(window.location.origin, getServerUrl());
const checking = ref(true);
const downloading = ref(false);
const problem = ref('');
const notice = ref('');
const downloadReview = ref('');
const release = ref(null);
const schools = ref([]);
const checkingSchools = ref(false);
const schoolLookupFailed = ref(false);
const selectedSchoolId = ref('');
const selectedSchool = computed(() => schools.value.find(school => school.id === selectedSchoolId.value));
const accountKey = () => {
  const tokens = getAccountTokens();
  return tokens.refreshToken || tokens.accessToken;
};
const openingAccount = accountKey();
// An empty or repeated school parameter retains the bookmark's unresolved scope.
const requestedSchool = computed(() => {
  const school = route.query.school;
  return school === undefined || typeof school === 'string' ? school : '';
});
const requestedTerm = computed(() => {
  const term = route.query.term;
  return term === undefined || typeof term === 'string' ? term : '';
});
const bookmark = computed(() => readAdminBookmark(route.query));
const accessTarget = computed(() => ({path: legacySchoolManagementPath, query: {...bookmark.value.target, access: '1'}}));
const sectionPolicy = ref(null);
const pendingActor = ref(null);
const checkingActor = ref(false);
const pendingActorProblem = ref(false);
const addressRows = addresses?.separate ? [
  {label: 'Console 登录用 KV 服务地址', value: addresses.api},
  {label: '师生网页地址', value: addresses.website},
] : addresses ? [{label: '服务器地址（网页与 KV 共用）', value: addresses.api}] : [];
const portalRetired = computed(() => retireableAdminSections.every(section => sectionPolicy.value?.retired.includes(section)));
const pendingTerm = computed(() => selectedSchool.value && pendingActor.value
  ? readWebTermOperation(termOperationStorageKey(getServerUrl(), pendingActor.value, selectedSchool.value.id), selectedSchool.value.id)
  : null);
const originalOperations = computed(() => {
  if (!pendingActor.value) return [];
  return schools.value.flatMap(school => {
    if (requestedSchool.value !== undefined && school.id !== requestedSchool.value) return [];
    const operation = readWebTermOperation(termOperationStorageKey(getServerUrl(), pendingActor.value, school.id), school.id);
    if (!operation || requestedTerm.value !== undefined && operation.term !== requestedTerm.value) return [];
    return [{school, target: {path: legacySchoolManagementPath, query: {access: '1', section: 'terms', school: school.id, term: operation.term}}}];
  });
});
const pendingTermAvailable = computed(() => !checking.value && pendingTerm.value &&
  !['checking', 'school-unverified'].includes(downloadReview.value));
const webAvailable = computed(() => !checking.value && (!portalRetired.value || !openingAccount) &&
  (!downloadReview.value || downloadReview.value === 'verified' && selectedSchool.value));
const webLabel = computed(() => portalRetired.value && !openingAccount ? '管理员登录与 OWNER 恢复' :
  sectionPolicy.value?.retired.length ? '查看网页版可办栏目' : '继续使用网页版');
const webTarget = computed(() => {
  const school = selectedSchool.value?.id ?? requestedSchool.value;
  const section = sectionPolicy.value?.retired.length ? adminEntrySection : undefined;
  return {path: legacySchoolManagementPath, query: {section, school}};
});

function isCurrent(attempt) {
  return attempt === lifetime && !attempt.signal.aborted &&
    screenAccountAccessAllowed() && accountKey() === openingAccount;
}

async function readSchools(signal) {
  const source = await withRequestTimeout(signal, 4500, requestSignal => openingAccount
    ? classworksV2Api.mySchools({signal: requestSignal}) : classworksV2Api.schools({signal: requestSignal}));
  if (!Array.isArray(source)) throw Error();
  const allowed = openingAccount
    ? source.filter(membership => ['OWNER', 'ADMIN'].includes(membership?.role)).map(membership => membership.school) : source;
  const rows = new Map();
  for (const school of allowed) {
    if (typeof school?.id === 'string' && school.id && typeof school.name === 'string' && school.name && typeof school.code === 'string' && school.code)
      rows.set(school.id, {id: school.id, code: school.code, title: `${school.name}（${school.code}）`});
  }
  return rows;
}

async function readPendingActor(signal) {
  const profile = await withRequestTimeout(signal, 4500, requestSignal => classworksV2Api.profile({signal: requestSignal}));
  return typeof profile?.id === 'string' ? profile.id : null;
}

async function checkPendingActor(attempt) {
  if (checkingActor.value || !isCurrent(attempt)) return;
  checkingActor.value = true;
  try {
    const actor = await readPendingActor(attempt.signal);
    if (!isCurrent(attempt)) return;
    pendingActor.value = actor;
    pendingActorProblem.value = !actor;
  } catch {
    if (isCurrent(attempt)) pendingActorProblem.value = true;
  } finally {
    if (isCurrent(attempt)) checkingActor.value = false;
  }
}

async function refreshDesktopAccess() {
  const attempt = lifetime;
  if (checkingSchools.value || !isCurrent(attempt)) return;
  const preferred = selectedSchoolId.value || requestedSchool.value;
  checkingSchools.value = true;
  schoolLookupFailed.value = false;
  try {
    const rows = await readSchools(attempt.signal);
    if (!isCurrent(attempt)) return;
    schools.value = [...rows.values()];
    selectedSchoolId.value = preferred === undefined
      ? schools.value.length === 1 ? schools.value[0].id : ''
      : rows.has(preferred) ? preferred : '';
  } catch {
    if (isCurrent(attempt)) {
      schools.value = [];
      selectedSchoolId.value = '';
      schoolLookupFailed.value = true;
    }
    return;
  } finally {
    if (isCurrent(attempt)) checkingSchools.value = false;
  }
  if (openingAccount && schools.value.length) await checkPendingActor(attempt);
}

async function readGuide() {
  lifetime.abort();
  const attempt = lifetime = new window.AbortController();
  const {signal} = attempt;
  const schoolId = requestedSchool.value;
  checking.value = true;
  problem.value = '';
  schools.value = [];
  checkingSchools.value = false;
  schoolLookupFailed.value = false;
  selectedSchoolId.value = '';
  release.value = null;
  sectionPolicy.value = null;
  pendingActor.value = null;
  checkingActor.value = false;
  pendingActorProblem.value = false;
  downloading.value = false;
  downloadReview.value = '';
  notice.value = '';
  if (!screenAccountAccessAllowed()) {
    await router.replace('/');
    return;
  }
  try {
    if (!props.legacyEnabled) {
      void refreshDesktopAccess();
      const published = window.crypto?.subtle ? await getConsoleRelease(signal) : null;
      if (isCurrent(attempt)) release.value = published;
      return;
    }
    if (!props.handoffEnabled) {
      await router.replace(webTarget.value);
      return;
    }
    const status = await getInstanceSetupStatus({timeout: 4500, signal});
    if (!isCurrent(attempt)) return;
    if (status.state !== 'COMPLETED' || status.supportsDesktopSetup !== true) {
      problem.value = '当前 KV 尚未完成开通，或未报告桌面支持。请从网页版继续。';
      return;
    }
    const [rows, availableRelease] = await Promise.all([
      readSchools(signal),
      window.crypto?.subtle ? getConsoleRelease(signal) : null,
    ]);
    if (!isCurrent(attempt)) return;
    if (!rows.size) {
      problem.value = openingAccount ? '当前账号没有可管理的学校。请继续在网页版核对登录。' : '暂未核对到可选学校。请继续使用网页版。';
      return;
    }
    schools.value = [...rows.values()];
    selectedSchoolId.value = schoolId !== undefined
      ? rows.has(schoolId) ? schoolId : ''
      : schools.value.length === 1 ? schools.value[0].id : '';
    if (!availableRelease) {
      problem.value = '本站暂未提供可校验的 Windows x64 发行包。请继续使用网页版。';
    }
    release.value = availableRelease;
    try {
      const sections = await getAdminSectionPolicy(addresses, signal, () => status, availableRelease, {requireLegacyOptIn: true});
      if (!isCurrent(attempt)) return;
      sectionPolicy.value = sections;
      if (openingAccount && sections.retired.includes('terms')) await checkPendingActor(attempt);
    } catch {
      // The dedicated administrator route will recheck its own policy and can offer the compatibility choice.
    }
  } catch {
    if (isCurrent(attempt)) problem.value = '暂时无法核对学校和 KV 状态。请继续使用网页版。';
  } finally {
    if (isCurrent(attempt)) checking.value = false;
  }
}

async function reviewDownloadOptions(signal, currentDownload, checkingRelease) {
  if (!props.legacyEnabled) {
    notice.value = '正在重新核对本站的发行包…';
    let published;
    try {
      published = await getConsoleRelease(signal, {requireVerifiedRead: true});
    } catch {
      if (!currentDownload()) return false;
      downloadReview.value = 'unverified';
      notice.value = '暂时无法核对本站发行包。请重新检查，或使用已安装的管理端。';
      return false;
    }
    if (!currentDownload()) return false;
    release.value = published;
    downloadReview.value = 'verified';
    notice.value = !published ? '本站暂未提供可校验的安装包。请使用已安装的管理端或向学校获取。'
      : checkingRelease ? '已重新核对本站发行包，可以下载 Windows 管理端。'
        : '下载或文件校验未完成。可以重试，或使用已安装的管理端。';
    return Boolean(published);
  }
  downloadReview.value = 'checking';
  notice.value = checkingRelease ? '正在重新核对本站的发行包和办理入口…'
    : '下载或文件校验未完成。正在重新核对本站的办理入口…';
  const mode = {requireVerifiedRead: true, requireLegacyOptIn: true};
  const releaseCheck = getConsoleRelease(signal, mode);
  const [membership, policy, packageInfo] = await Promise.allSettled([
    readSchools(signal),
    releaseCheck.then(checked => getAdminSectionPolicy(addresses, signal, getInstanceSetupStatus, checked, mode)),
    releaseCheck,
  ]);
  if (!currentDownload()) return false;

  const packageVerified = packageInfo.status === 'fulfilled' && Boolean(packageInfo.value);
  if (policy.status === 'fulfilled') sectionPolicy.value = policy.value;
  if (packageInfo.status === 'fulfilled') release.value = packageInfo.value;
  if (membership.status === 'fulfilled') {
    schools.value = [...membership.value.values()];
  } else if ([401, 403].includes(membership.reason?.response?.status)) {
    schools.value = [];
  } else {
    downloadReview.value = 'school-unverified';
    notice.value = '下载未完成。暂时无法核对所选学校，请重试。';
    return false;
  }
  if (!selectedSchool.value) {
    selectedSchoolId.value = '';
    downloadReview.value = 'school-unverified';
    notice.value = '下载未完成。原学校已不可访问。请选择你可以管理的学校。';
    return false;
  }
  if (openingAccount && !pendingActor.value && sectionPolicy.value?.retired.includes('terms')) pendingActorProblem.value = true;
  if (policy.status === 'rejected') {
    downloadReview.value = 'policy-unverified';
    const retry = release.value ? '重试下载' : '重新检查发行包';
    notice.value = `暂时无法核对本站的网页版办理范围。可以${retry}，或使用已安装的 Console。`;
    return packageVerified;
  }
  downloadReview.value = 'verified';
  if (checkingRelease && release.value) {
    notice.value = '已重新核对本站发行包，可以下载 Windows 管理端。';
  } else if (portalRetired.value) {
    notice.value = '下载未完成。本站的网页版管理栏目均已停办。可以重试下载、使用已安装的 Console，或联系站点管理员恢复所需栏目。';
  } else {
    const retry = release.value ? '下载未完成。可以重试下载' : '本站暂未提供发行包。可以重新检查发行包';
    notice.value = `${retry}，或查看${selectedSchool.value.title}在本站仍可使用的网页版栏目。`;
  }
  return packageVerified;
}

async function download(checkingRelease = false) {
  const attempt = lifetime;
  const schoolId = selectedSchool.value?.id;
  if (!isCurrent(attempt) || props.legacyEnabled && !schoolId || !checkingRelease && !release.value || downloading.value) return;
  const request = downloadAttempt = new window.AbortController();
  const {signal} = request;
  const currentDownload = () => isCurrent(attempt) && !signal.aborted && (!props.legacyEnabled || schoolId === selectedSchool.value?.id);
  downloading.value = true;
  notice.value = '正在下载并核对文件…';
  try {
    if (checkingRelease || downloadReview.value) {
      const packageVerified = await reviewDownloadOptions(signal, currentDownload, true);
      if (checkingRelease || !packageVerified) return;
    }
    if (release.value && currentDownload() && await saveConsoleRelease(release.value, signal, currentDownload)) {
      downloadReview.value = '';
      notice.value = '文件校验通过。完整解压后打开 NPEduConsole.App.exe。';
    }
  } catch {
    if (!checkingRelease && currentDownload()) await reviewDownloadOptions(signal, currentDownload, false);
  } finally {
    if (downloadAttempt === request) {
      downloadAttempt = null;
      downloading.value = false;
    }
  }
}

watch([requestedSchool, requestedTerm], readGuide, {flush: 'sync'});
watch(selectedSchoolId, () => {
  if (!props.legacyEnabled) return;
  downloadAttempt?.abort();
  downloadAttempt = null;
  downloading.value = false;
  notice.value = '';
  downloadReview.value = '';
}, {flush: 'sync'});
onMounted(() => {
  void readGuide();
});
onBeforeUnmount(() => {
  lifetime.abort();
  downloadAttempt?.abort();
});
</script>

<style scoped>
.management-entry { display: grid; gap: 18px; padding: clamp(18px, 4vw, 36px); }
.management-entry__context { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; align-items: start; }
.management-entry__context > div { min-width: 0; }
.school-code-lookup { max-width: 420px; min-width: 0; }
dl { min-width: 0; padding: 12px 16px; border-radius: 12px; background: rgba(var(--v-theme-on-surface), .055); }
dt { font-weight: 600; }
dd + dt { margin-top: 8px; }
code { overflow-wrap: anywhere; user-select: all; }
.meta { color: rgba(var(--v-theme-on-surface), .76); font-size: .875rem; }
@media (max-width: 690px) { .management-entry__context { grid-template-columns: 1fr; } }
</style>
