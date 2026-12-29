<template>
  <v-container
    v-if="!settings"
    class="py-8"
    aria-label="学校管理办理去向"
    role="region"
  >
    <p role="status">
      正在核对本站的学校管理配置…
    </p>
  </v-container>
  <LegacySchoolManagement
    v-else-if="legacyRoute && (settings.legacyEnabled || route.query.access === '1' || returningFromLogin && !Object.keys(route.query).length)"
    :legacy-enabled="settings.legacyEnabled"
  />
  <SchoolManagementEntry
    v-else
    :legacy-enabled="settings.legacyEnabled"
    :handoff-enabled="settings.handoffEnabled"
  />
</template>

<script setup>
import {defineAsyncComponent, onBeforeUnmount, onMounted, ref} from 'vue';
import {useRoute, useRouter} from 'vue-router';
import {getAccountTokens} from '@/utils/classworksV2Client.js';
import {getAdminPortalSettings, setupAddresses} from '@/utils/consoleRelease.js';
import {adminScopeReturn} from '@/utils/schoolManagementEntry.js';
import {screenAccountAccessAllowed} from '@/utils/screenTemporaryExit.js';
import {getServerUrl} from '@/utils/serverUrl.js';
import SchoolManagementEntry from './SchoolManagementEntry.vue';
import SchoolManagementLoadError from './SchoolManagementLoadError.vue';

defineProps({legacyRoute: Boolean});
const LegacySchoolManagement = defineAsyncComponent({
  loader: () => import('./LegacySchoolManagement.vue'),
  errorComponent: SchoolManagementLoadError,
});
const route = useRoute();
const router = useRouter();
const settings = ref(null);
const lifetime = new window.AbortController();
const returningFromLogin = Boolean(getAccountTokens().accessToken && adminScopeReturn());

onMounted(async () => {
  if (!screenAccountAccessAllowed()) {
    await router.replace('/');
    return;
  }
  const result = await getAdminPortalSettings(setupAddresses(window.location.origin, getServerUrl()), lifetime.signal);
  if (!lifetime.signal.aborted && screenAccountAccessAllowed()) settings.value = result;
});
onBeforeUnmount(() => lifetime.abort());
</script>
