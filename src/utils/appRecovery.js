import {reactive, readonly} from "vue";
import {appReloadBlockReason, requestAppReload} from "./appReloadProtection.js";

const RESOURCE_CACHE_PATTERN = /^(?:workbox-precache-v\d+(?:-.*)?|(?:npclassworks-)?(?:assets|pwa|sound|uaf|js|css|html|images|cdn-cgi)-cache|other-resources|external-resources)$/i;

const recoveryState = reactive({
  visible: false,
  kind: "application",
  title: "页面遇到问题",
  message: "可以重新加载页面；如果问题仍然存在，请清理资源缓存后重试。",
  detail: "",
  occurredAt: "",
});

export const appRecoveryState = readonly(recoveryState);

export function isApplicationResourceCache(name) {
  return RESOURCE_CACHE_PATTERN.test(String(name || ""));
}

export function showAppRecovery({kind = "application", title, message, detail} = {}) {
  recoveryState.kind = kind;
  recoveryState.title = title || (kind === "resource" ? "新版页面资源载入失败" : "页面遇到问题");
  recoveryState.message = message || "可以重新加载页面；如果问题仍然存在，请清理资源缓存后重试。";
  recoveryState.detail = String(detail || "").slice(0, 500);
  recoveryState.occurredAt = new Date().toISOString();
  recoveryState.visible = true;
}

export function dismissAppRecovery() {
  recoveryState.visible = false;
}

export function showResourceRecovery(detail, online = globalThis.navigator?.onLine) {
  showAppRecovery({
    kind: "resource",
    title: "新版页面资源载入失败",
    message: online === false
      ? "此功能的资源尚未下载。请先返回原页面，联网后再重新加载。"
      : "页面资源可能已更新。请先保存正在编辑的内容，再重新加载。",
    detail,
  });
}

export async function clearApplicationResourceCaches(cacheStorage = globalThis.caches, {keepPrecache = false} = {}) {
  if (!cacheStorage?.keys || !cacheStorage?.delete) return [];
  const names = await cacheStorage.keys();
  const targets = names.filter(name => isApplicationResourceCache(name) && !(keepPrecache && /precache/i.test(name)));
  await Promise.all(targets.map((name) => cacheStorage.delete(name)));
  return targets;
}

export function reloadApplication(location = globalThis.location) {
  const reason = requestAppReload(location);
  if (reason) showAppRecovery({title: "暂时不能刷新", message: reason});
}

export async function clearResourcesAndReload({cacheStorage = globalThis.caches, location = globalThis.location,
  online = globalThis.navigator?.onLine} = {}) {
  if (appReloadBlockReason()) { reloadApplication(location); return []; }
  if (online === false) {
    showAppRecovery({kind: "resource", title: "离线时暂不能清理资源",
      message: "当前处于离线状态，已保留可用的页面资源。请联网后再试。"});
    return [];
  }
  const cleared = await clearApplicationResourceCaches(cacheStorage);
  reloadApplication(location);
  return cleared;
}
