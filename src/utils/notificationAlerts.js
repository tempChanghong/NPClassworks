import {defaultSingleSound, defaultUrgentSound} from "./soundList.js";
import {publicationPriorityMeta} from "./publicationStatus.js";
import {
  GENTLE_NOTIFICATION_GAIN,
  playProminentNotificationSound,
  PROMINENT_NOTIFICATION_GAIN,
} from "./prominentNotificationSound.js";

const CLAIM_TTL_MS = 30_000;
const CLAIM_CLEANUP_INTERVAL_MS = 5 * 60_000;

export function notificationAlertKey(notice) {
  return `${notice?.id || "unknown"}:${notice?.revision || 0}`;
}

export function alertableScreenNotifications(publications = []) {
  return publications.filter((publication) => publication?.type === "NOTICE");
}

export function screenNotificationPopupEnabled(notice) {
  return notice?.type === "NOTICE"
    && (notice.priority !== "MINOR" || notice.contentJson?.popupEnabled === true);
}

function backgroundPopupAllowed(notice) {
  return notice?.type
    ? screenNotificationPopupEnabled(notice)
    : (notice?.priority !== "MINOR" || notice?.contentJson?.popupEnabled === true);
}

export function screenNotificationSoundProfile(notice, {
  singleSound = defaultSingleSound,
  urgentSound = defaultUrgentSound,
} = {}) {
  if (notice?.priority === "MINOR") {
    return {filename: "Teams 默认.mp3", gainValue: GENTLE_NOTIFICATION_GAIN};
  }
  return notice?.priority === "URGENT"
    ? {filename: urgentSound, gainValue: PROMINENT_NOTIFICATION_GAIN}
    : {filename: singleSound, gainValue: GENTLE_NOTIFICATION_GAIN};
}

export function selectNotificationForAlert(notices = []) {
  const rank = {URGENT: 3, IMPORTANT: 2, NORMAL: 1, MINOR: 0};
  return notices.reduce((selected, notice) => (
    !selected || (rank[notice?.priority] || 0) > (rank[selected?.priority] || 0)
      ? notice
      : selected
  ), null);
}

export function notificationSeenStorageKey(scopeId) {
  return `classworks-v2-notification-alerts-seen:${scopeId || "unbound"}`;
}

export function notificationAcknowledgedStorageKey(scopeId) {
  return `classworks-v2-notification-acknowledged:${scopeId || "unbound"}`;
}

export function readAcknowledgedNotificationKeys(scopeId, storage = localStorage, notices = []) {
  return notificationMemory(storage, notificationAcknowledgedStorageKey(scopeId), notices).keys;
}

export function rememberAcknowledgedNotification(notice, scopeId, storage = localStorage) {
  return notificationMemory(storage, notificationAcknowledgedStorageKey(scopeId), [notice], true).keys;
}

function notificationMemory(storage, storageKey, notices, remember = false) {
  // Keep the existing string-array format readable by earlier clients. Expiry
  // metadata is separate; missing/legacy metadata never causes eviction.
  let saved = [], writable = true;
  try {
    saved = JSON.parse(storage.getItem(storageKey) || "[]");
    if (!Array.isArray(saved) || !saved.every(key => typeof key === "string")) {
      saved = []; writable = false;
    }
  } catch { writable = false; }
  const keys = new Set(saved);
  const expiryKey = `${storageKey}:expires`;
  let expiries, rawExpiry;
  try { rawExpiry = storage.getItem(expiryKey); } catch { writable = false; }
  try { expiries = JSON.parse(rawExpiry); } catch { /* Unknown lifetimes retain keys. */ }
  const known = new Map(expiries && typeof expiries === "object" && !Array.isArray(expiries)
    ? Object.entries(expiries).filter(([, time]) => Number.isFinite(time)) : []);
  const unseen = notices.filter(notice => !keys.has(notificationAlertKey(notice)));
  for (const notice of notices) {
    const key = notificationAlertKey(notice);
    if (remember) keys.add(key);
    if (!keys.has(key)) continue;
    const expiresAt = notice.expiresAt ? new Date(notice.expiresAt).getTime() : NaN;
    if (Number.isFinite(expiresAt)) known.set(key, expiresAt);
    else known.delete(key);
  }
  const now = Date.now();
  for (const [key, time] of known) {
    if (time <= now) keys.delete(key);
    if (!keys.has(key)) known.delete(key);
  }
  try {
    if (!writable) return {keys, unseen};
    // Metadata first: a failed write must not invent a lifetime for saved keys.
    const metadata = JSON.stringify(Object.fromEntries(known));
    if (storage.getItem(expiryKey) !== metadata) storage.setItem(expiryKey, metadata);
    const encoded = JSON.stringify([...keys]);
    if (storage.getItem(storageKey) !== encoded) storage.setItem(storageKey, encoded);
  } catch { /* The server receipt still works when local storage is unavailable. */ }
  return {keys, unseen};
}

export function findUnseenNotifications(notices, scopeId, storage = localStorage) {
  return notificationMemory(storage, notificationSeenStorageKey(scopeId), notices, true).unseen;
}

function claimStorageKey(scopeId, alertKey) {
  return `classworks-v2-notification-alert-claim:${scopeId || "unbound"}:${alertKey}`;
}

export async function pruneExpiredNotificationClaims(scopeId, storage = globalThis.localStorage,
  navigatorRef = globalThis.navigator, now = Date.now()) {
  // Cleanup shares the writer's per-notice lock. Without Web Locks, retain the
  // tiny records rather than race another tab renewing a claim.
  if (!navigatorRef?.locks?.request || !storage?.key || !storage?.removeItem) return 0;
  const prefix = claimStorageKey(scopeId, "");
  const expired = raw => {
    try {
      const claimedAt = JSON.parse(raw)?.claimedAt;
      return Number.isFinite(claimedAt) && now - claimedAt >= CLAIM_TTL_MS;
    } catch { return false; }
  };
  let removed = 0;
  try {
    const candidates = [];
    for (let index = 0; index < storage.length && candidates.length < 200; index++) {
      const key = storage.key(index);
      if (key?.startsWith(prefix) && expired(storage.getItem(key))) candidates.push(key);
    }
    for (const key of candidates) {
      await withBrowserAlertLock(scopeId, key.slice(prefix.length), () => {
        if (expired(storage.getItem(key))) { storage.removeItem(key); removed++; }
      }, navigatorRef);
    }
  } catch { /* Cleanup failure must not prevent a new alert. */ }
  return removed;
}

export function claimNotificationAlert(scopeId, alertKey, storage = localStorage, now = Date.now()) {
  const key = claimStorageKey(scopeId, alertKey);
  try {
    const existing = JSON.parse(storage.getItem(key));
    if (existing?.claimedAt && now - existing.claimedAt < CLAIM_TTL_MS) return false;
    storage.setItem(key, JSON.stringify({claimedAt: now}));
    return true;
  } catch {
    return true;
  }
}

function pageIsBackgrounded(documentRef) {
  return Boolean(documentRef?.hidden || (documentRef?.hasFocus && !documentRef.hasFocus()));
}

export function systemNotificationTag(notice, scopeId = "") {
  const prefix = scopeId ? `classworks-notice-${scopeId}` : "classworks-notice";
  return `${prefix}:${notice?.id || "unknown"}`;
}

export function showSystemNotification(
  notice,
  NotificationApi = globalThis.Notification,
  windowRef = globalThis.window,
  {scopeId = ""} = {},
) {
  if (!NotificationApi || NotificationApi.permission !== "granted") return null;
  const label = publicationPriorityMeta(notice.priority).label;
  const notification = new NotificationApi(notice.title || `NPClassworks ${label}通知`, {
    body: notice.content || `收到一条新的${label}通知`,
    icon: "/pwa/image/pwa-192x192.png",
    badge: "/pwa/image/badge-64x64.png",
    tag: systemNotificationTag(notice, scopeId),
    renotify: true,
    requireInteraction: true,
  });
  notification.onclick = () => {
    windowRef?.focus?.();
    notification.close();
  };
  return notification;
}

async function withBrowserAlertLock(scopeId, alertKey, callback, navigatorRef) {
  if (!navigatorRef?.locks?.request) return callback();
  return navigatorRef.locks.request(
    `classworks-notification-alert:${scopeId}:${alertKey}`,
    {mode: "exclusive", ifAvailable: true},
    (lock) => lock ? callback() : false,
  );
}

export function createNotificationAlertController({
  scopeId,
  storage = globalThis.localStorage,
  documentRef = globalThis.document,
  windowRef = globalThis.window,
  navigatorRef = globalThis.navigator,
  NotificationApi = globalThis.Notification,
  play = (filename, options) => playProminentNotificationSound(filename, options),
  now = () => Date.now(),
} = {}) {
  let lastCleanupAt = null;
  let epoch = 0;
  let authoritativeSnapshot = null;
  const activeSystemNotifications = new Map();
  const inFlightKeysByNoticeId = new Map();
  const cancelledKeys = new Set();

  function closeTracked(noticeId) {
    const inFlightKey = inFlightKeysByNoticeId.get(noticeId);
    if (inFlightKey) cancelledKeys.add(inFlightKey);
    const entry = activeSystemNotifications.get(noticeId);
    if (!entry) return false;
    activeSystemNotifications.delete(noticeId);
    try { entry.notification?.close?.(); } catch { /* Ignore closed notification handles. */ }
    return true;
  }

  function reconcile(notices = [], {authoritative = false} = {}) {
    if (!authoritative) return 0;
    const activeById = new Map();
    for (const item of Array.isArray(notices) ? notices : []) {
      if (item?.id) activeById.set(item.id, item);
    }
    authoritativeSnapshot = activeById;
    let closed = 0;
    for (const [noticeId, entry] of [...activeSystemNotifications.entries()]) {
      const current = activeById.get(noticeId);
      if (!current || (current.revision || 0) !== entry.revision || !backgroundPopupAllowed(current)) {
        if (closeTracked(noticeId)) closed += 1;
      }
    }
    return closed;
  }

  function dispose() {
    epoch += 1;
    authoritativeSnapshot = null;
    inFlightKeysByNoticeId.clear();
    cancelledKeys.clear();
    for (const noticeId of [...activeSystemNotifications.keys()]) {
      closeTracked(noticeId);
    }
  }

  async function alert(notices, {
    authoritative = false,
    soundEnabled = true,
    soundFile = defaultUrgentSound,
    soundProfile = null,
    systemNotificationEnabled = true,
  } = {}) {
    const callEpoch = epoch;
    if (authoritative) {
      reconcile(notices, {authoritative: true});
    }
    if (!storage || !Array.isArray(notices) || !notices.length) return false;
    const currentTime = now();
    if (lastCleanupAt === null || currentTime - lastCleanupAt >= CLAIM_CLEANUP_INTERVAL_MS) {
      lastCleanupAt = currentTime;
      await pruneExpiredNotificationClaims(scopeId, storage, navigatorRef, currentTime);
      if (callEpoch !== epoch) return false;
    }
    const unseen = findUnseenNotifications(notices, scopeId, storage);
    if (!unseen.length) return false;

    // A feed refresh can introduce several notices together. Alert once and show
    // the newest/current notice instead of producing a burst of overlapping audio.
    const notice = selectNotificationForAlert(unseen);
    const key = notificationAlertKey(notice);
    inFlightKeysByNoticeId.set(notice.id, key);
    cancelledKeys.delete(key);
    try {
      return await withBrowserAlertLock(scopeId, key, () => {
        if (callEpoch !== epoch || cancelledKeys.has(key)) return false;
        if (authoritativeSnapshot) {
          const current = authoritativeSnapshot.get(notice.id);
          if (!current || (current.revision || 0) !== (notice.revision || 0)) return false;
        }
        if (!claimNotificationAlert(scopeId, key, storage)) return false;
        if (soundEnabled) {
          const profile = typeof soundProfile === "function"
            ? soundProfile(notice)
            : {filename: soundFile};
          play(profile?.filename || soundFile, {gainValue: profile?.gainValue});
        }
        if (systemNotificationEnabled && pageIsBackgrounded(documentRef)
          && backgroundPopupAllowed(notice)) {
          closeTracked(notice.id);
          const notification = showSystemNotification(notice, NotificationApi, windowRef, {scopeId});
          if (notification) {
            const prevOnClose = notification.onclose;
            notification.onclose = (...args) => {
              if (activeSystemNotifications.get(notice.id)?.notification === notification) {
                activeSystemNotifications.delete(notice.id);
              }
              prevOnClose?.(...args);
            };
            activeSystemNotifications.set(notice.id, {
              notification,
              revision: notice.revision || 0,
              key,
            });
          }
        }
        return true;
      }, navigatorRef);
    } finally {
      if (inFlightKeysByNoticeId.get(notice.id) === key) {
        inFlightKeysByNoticeId.delete(notice.id);
      }
      cancelledKeys.delete(key);
    }
  }

  return {alert, reconcile, closeNotice: closeTracked, dispose};
}
