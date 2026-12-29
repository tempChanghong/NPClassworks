// 旧版本曾把跨域部署的后端响应误存入 external-resources。该缓存的
// key 不包含 Authorization，升级 Service Worker 时必须完整清除，避免
// 管理员/教师切换账号后读到其他会话的权限响应。
self.addEventListener('activate', (event) => {
  // UAF 已移除，升级时释放旧版本按需下载的字体与 WASM 缓存。
  event.waitUntil(Promise.all([
    caches.delete('external-resources'),
    caches.delete('uaf-cache'),
    caches.delete('other-resources'),
  ]));
});

// Older settings tabs can still send cleanup messages. Only manage
// disposable runtime assets, never the app shell, prepared models or user data.
const disposable = new Set(['assets-cache', 'sound-cache', 'pwa-cache', 'other-resources']);
self.addEventListener('message', event => {
  const port = event.ports?.[0];
  const {type, cacheName, url} = event.data || {};
  if (!port || !['CACHE_KEYS', 'CACHE_CONTENT', 'CLEAR_CACHE', 'CLEAR_URL', 'CLEAR_ALL_CACHES'].includes(type)) return;
  event.waitUntil((async () => {
    const cacheNames = (await caches.keys()).filter(name => disposable.has(name));
    if (type === 'CACHE_KEYS') return port.postMessage({cacheNames});
    if (type === 'CLEAR_ALL_CACHES') {
      await Promise.all(cacheNames.map(name => caches.delete(name)));
      return port.postMessage({success: true});
    }
    if (!cacheNames.includes(cacheName)) return port.postMessage({success: false, cacheName, urls: []});
    if (type === 'CLEAR_CACHE') return port.postMessage({success: await caches.delete(cacheName), cacheName});
    const cache = await caches.open(cacheName);
    if (type === 'CLEAR_URL') return port.postMessage({success: await cache.delete(url), cacheName, url});
    port.postMessage({cacheName, urls: (await cache.keys()).map(request => request.url)});
  })().catch(() => port.postMessage({success: false})));
});
