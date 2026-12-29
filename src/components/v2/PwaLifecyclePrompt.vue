<template>
  <v-snackbar
    v-if="!updateVisible"
    v-model="installVisible"
    color="surface"
    class="pwa-lifecycle-prompt"
    location="bottom"
    :timeout="-1"
  >
    <div class="font-weight-bold">
      安装 NPClassworks 作业板
    </div>
    <div class="text-caption">
      安装后可从桌面直接打开，并获得更稳定的全屏体验。
    </div>
    <template #actions>
      <v-btn
        color="primary"
        variant="text"
        @click="install"
      >
        安装
      </v-btn>
      <v-btn
        variant="text"
        @click="dismissInstall"
      >
        稍后
      </v-btn>
    </template>
  </v-snackbar>

  <v-snackbar
    v-model="updateVisible"
    color="primary"
    class="pwa-lifecycle-prompt"
    location="bottom"
    :timeout="-1"
  >
    {{ reloadError || "新版本已经准备好，刷新后立即使用。" }}
    <template #actions>
      <v-btn
        variant="text"
        @click="updateVisible = false"
      >
        稍后
      </v-btn>
      <v-btn
        variant="text"
        @click="reload"
      >
        立即刷新
      </v-btn>
    </template>
  </v-snackbar>
</template>

<script setup>
import {onMounted, onUnmounted, ref} from "vue";
import {requestAppReload} from "@/utils/appReloadProtection";

const INSTALL_DISMISS_KEY = "classworks-pwa-install-dismissed-at";
const installVisible = ref(false);
const updateVisible = ref(false);
const reloadError = ref("");
let hadController = false;
let lastUpdateCheck = -Infinity;
let updateCheckInFlight = false;
let updateTimer;

function installPromptReady() {
  const dismissedAt = Number(localStorage.getItem(INSTALL_DISMISS_KEY));
  const dismissedRecently = Number.isFinite(dismissedAt)
    && Date.now() - dismissedAt < 7 * 24 * 60 * 60 * 1000;
  installVisible.value = Boolean(window.deferredPwaPrompt && !dismissedRecently);
}

async function install() {
  const prompt = window.deferredPwaPrompt;
  if (!prompt) return;
  await prompt.prompt();
  const choice = await prompt.userChoice;
  window.deferredPwaPrompt = null;
  installVisible.value = false;
  if (choice?.outcome !== "accepted") {
    localStorage.setItem(INSTALL_DISMISS_KEY, String(Date.now()));
  }
}

function dismissInstall() {
  localStorage.setItem(INSTALL_DISMISS_KEY, String(Date.now()));
  installVisible.value = false;
}

function installed() {
  installVisible.value = false;
  localStorage.removeItem(INSTALL_DISMISS_KEY);
}

function controllerChanged() {
  if (hadController && navigator.serviceWorker.controller) {
    reloadError.value = "";
    updateVisible.value = true;
  }
  hadController = true;
}

async function checkForUpdate() {
  const now = window.performance.now();
  if (document.visibilityState === "hidden" || navigator.onLine === false ||
    updateCheckInFlight || now - lastUpdateCheck < 60_000) return;
  lastUpdateCheck = now;
  updateCheckInFlight = true;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    await registration?.update();
  } catch {
    // The browser keeps using the current worker until a later check succeeds.
  } finally {
    updateCheckInFlight = false;
  }
}

function reload() {
  reloadError.value = requestAppReload(window.location);
}

onMounted(() => {
  installPromptReady();
  window.addEventListener("pwa-prompt-ready", installPromptReady);
  window.addEventListener("pwa-installed", installed);
  if ("serviceWorker" in navigator) {
    hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener("controllerchange", controllerChanged);
    window.addEventListener("focus", checkForUpdate);
    window.addEventListener("online", checkForUpdate);
    document.addEventListener("visibilitychange", checkForUpdate);
    updateTimer = window.setInterval(checkForUpdate, 15 * 60_000);
  }
});

onUnmounted(() => {
  window.removeEventListener("pwa-prompt-ready", installPromptReady);
  window.removeEventListener("pwa-installed", installed);
  navigator.serviceWorker?.removeEventListener("controllerchange", controllerChanged);
  window.removeEventListener("focus", checkForUpdate);
  window.removeEventListener("online", checkForUpdate);
  document.removeEventListener("visibilitychange", checkForUpdate);
  window.clearInterval(updateTimer);
});
</script>

<style>
/* Keep the persistent prompt clear of the publisher's sticky save actions. */
.v-snackbar.pwa-lifecycle-prompt { margin-bottom: calc(72px + env(safe-area-inset-bottom, 0px)); }
.pwa-lifecycle-prompt .v-snackbar__wrapper { min-width: min(344px, 100%); }
.pwa-lifecycle-prompt .v-btn { min-height: 44px; }
</style>
