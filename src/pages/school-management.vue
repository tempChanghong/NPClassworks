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
        <template v-else-if="release">
          <p>在 Windows 打开 NPEduConsole 并填写服务器地址。用短账号和 PIN 登录时填写下方学校代码。若使用浏览器登录，认证后选择同一所学校。</p>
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
            <dl>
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
            :color="problem ? 'primary' : undefined"
            :variant="problem ? 'flat' : 'outlined'"
            :to="webTarget"
          >
            继续使用网页版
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
import {computed, onBeforeUnmount, onMounted, ref} from 'vue';
import {useRouter} from 'vue-router';
import {classworksV2Api, getAccountTokens, getInstanceSetupStatus} from '@/utils/classworksV2Client.js';
import {getConsoleRelease, getSchoolManagementHandoffPolicy, saveConsoleRelease, setupAddresses, withRequestTimeout} from '@/utils/consoleRelease.js';
import {getServerUrl} from '@/utils/serverUrl.js';
import {screenAccountAccessAllowed} from '@/utils/screenTemporaryExit.js';
import {legacySchoolManagementPath} from '@/utils/schoolManagementEntry.js';

const router = useRouter();
const lifetime = new window.AbortController();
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
const addressRows = addresses?.separate ? [
  {label: 'Console 登录用 KV 服务地址', value: addresses.api},
  {label: '师生网页地址', value: addresses.website},
] : addresses ? [{label: '服务器地址（网页与 KV 共用）', value: addresses.api}] : [];
const webTarget = computed(() => ({path: legacySchoolManagementPath,
  ...(selectedSchool.value ? {query: {school: selectedSchool.value.id}} : {})}));

function isCurrent() {
  return !lifetime.signal.aborted && screenAccountAccessAllowed() && accountKey() === openingAccount;
}

function leaveIfAccountChanged() {
  if (!lifetime.signal.aborted && screenAccountAccessAllowed() && accountKey() !== openingAccount)
    void router.replace(legacySchoolManagementPath);
}

async function readGuide() {
  if (!screenAccountAccessAllowed()) {
    await router.replace('/');
    return;
  }
  try {
    const policy = await getSchoolManagementHandoffPolicy(addresses, lifetime.signal);
    if (!isCurrent()) return;
    if (policy === 'OFF') {
      await router.replace(legacySchoolManagementPath);
      return;
    }
    if (policy === 'ADDRESS_UNVERIFIED') {
      problem.value = '本站的部署声明与网页使用的 KV 地址无法核对。请联系部署人员确认，再使用学校管理。';
      return;
    }
    const status = await getInstanceSetupStatus({timeout: 4500, signal: lifetime.signal});
    if (!isCurrent()) return;
    if (status.state !== 'COMPLETED' || status.supportsDesktopSetup !== true) {
      problem.value = '当前 KV 尚未完成开通，或未报告桌面支持。请从网页版继续。';
      return;
    }
    const [source, availableRelease] = await Promise.all([
      withRequestTimeout(lifetime.signal, 4500, signal => openingAccount ? classworksV2Api.mySchools({signal}) : classworksV2Api.schools({signal})),
      window.crypto?.subtle ? getConsoleRelease(lifetime.signal) : null,
    ]);
    if (!isCurrent()) return;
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
    if (!availableRelease) {
      problem.value = '本站暂未提供可校验的 Windows x64 发行包。请继续使用网页版。';
      return;
    }
    schools.value = [...rows.values()];
    selectedSchoolId.value = schools.value.length === 1 ? schools.value[0].id : '';
    release.value = availableRelease;
  } catch {
    if (isCurrent()) problem.value = '暂时无法核对学校和 KV 状态。请继续使用网页版。';
  } finally {
    if (!lifetime.signal.aborted) {
      checking.value = false;
      leaveIfAccountChanged();
    }
  }
}

async function download() {
  if (!isCurrent() || !selectedSchool.value || !release.value || downloading.value) return;
  downloading.value = true;
  notice.value = '正在下载并核对文件…';
  try {
    if (await saveConsoleRelease(release.value, lifetime.signal, isCurrent))
      notice.value = '文件校验通过。完整解压后打开 NPEduConsole.App.exe。';
  } catch {
    if (isCurrent()) notice.value = '下载或文件校验未完成。可以重试，也可以继续使用网页版。';
  } finally {
    if (isCurrent()) downloading.value = false;
  }
}

onMounted(() => {
  window.addEventListener('storage', leaveIfAccountChanged);
  void readGuide();
});
onBeforeUnmount(() => {
  lifetime.abort();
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
