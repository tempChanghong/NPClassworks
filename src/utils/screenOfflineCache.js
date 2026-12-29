import {preparationOf} from "./homeworkPreparation.js";

const SESSION_KEY = "classworks-v2-screen-session-cache";
const FEED_PREFIX = "classworks-v2-screen-feed-cache:";
const SESSION_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const FEED_RETENTION_MS = 3 * 24 * 60 * 60 * 1000;
export const SCREEN_FEED_CACHE_MAX_ENTRIES = 30;
// Approximate UTF-16 storage cost, not the browser's total quota. Leave room for drafts/queues.
export const SCREEN_FEED_CACHE_MAX_BYTES = 1024 * 1024;
const OFFLINE_SERVER_OFFSET_TTL_MS = 6 * 60 * 60 * 1000;

const storedBytes = (key, raw) => (key.length + raw.length) * 2;
const expired = (cached, retention, now) => !Number.isFinite(cached?.savedAt)
  || now - cached.savedAt > retention || cached.value == null;

function storageOrNull(storage) {
  if (storage) return storage;
  return typeof window === "undefined" ? null : window.localStorage;
}

function readEntry(key, retention, storage) {
  try {
    const target = storageOrNull(storage);
    let cached;
    try { cached = JSON.parse(target?.getItem(key) || "null"); } catch { cached = null; }
    if (expired(cached, retention, Date.now())) {
      target?.removeItem(key);
      return null;
    }
    return cached;
  } catch {
    return null;
  }
}

function read(key, retention, storage) {
  return readEntry(key, retention, storage)?.value ?? null;
}

function write(key, value, storage) {
  try {
    storageOrNull(storage)?.setItem(key, JSON.stringify({savedAt: Date.now(), value}));
  } catch {
    // 缓存失败不影响在线使用。
  }
  return value;
}

function retainedFeeds(target, now) {
  // Snapshot keys before removing anything: Storage.key() indices shift on removal.
  const keys = Array.from({length: target.length}, (_, i) => target.key(i))
    .filter(key => typeof key === "string" && key.startsWith(FEED_PREFIX));
  const entries = [];
  for (const key of keys) {
    const raw = target.getItem(key);
    let cached;
    try { cached = JSON.parse(raw); } catch { cached = null; }
    if (expired(cached, FEED_RETENTION_MS, now)) target.removeItem(key);
    else entries.push({key, savedAt: cached.savedAt, bytes: storedBytes(key, raw)});
  }
  return entries.sort((a, b) => a.savedAt - b.savedAt || a.key.localeCompare(b.key));
}

function trimFeeds(target, entries, extraBytes = 0, extraCount = 0) {
  let bytes = entries.reduce((total, entry) => total + entry.bytes, extraBytes);
  while (entries.length && (entries.length + extraCount > SCREEN_FEED_CACHE_MAX_ENTRIES ||
    bytes > SCREEN_FEED_CACHE_MAX_BYTES)) {
    const oldest = entries[0];
    target.removeItem(oldest.key);
    entries.shift();
    bytes -= oldest.bytes;
  }
}

function pruneFeeds(storage) {
  try {
    const target = storageOrNull(storage);
    if (target) trimFeeds(target, retainedFeeds(target, Date.now()));
  } catch { /* Cache maintenance must not prevent offline startup. */ }
}

export function loadCachedScreenSession(storage) {
  pruneFeeds(storage);
  const session = read(SESSION_KEY, SESSION_RETENTION_MS, storage);
  return isScreenSession(session) ? session : null;
}

export function isScreenSession(session) {
  return typeof session?.binding?.id === "string" && Boolean(session.binding.id.trim()) &&
    (session.workspaces === undefined || Array.isArray(session.workspaces) &&
      session.workspaces.every(workspace => typeof workspace?.id === "string" && Boolean(workspace.id.trim())));
}

export function saveCachedScreenSession(session, storage) {
  return write(SESSION_KEY, session, storage);
}

export function clearCachedScreenSession(storage) {
  try {
    storageOrNull(storage)?.removeItem(SESSION_KEY);
  } catch {
    // Ignore unavailable storage.
  }
}

export function normalizeScreenFeedScope(scopeOrSession) {
  if (!scopeOrSession || typeof scopeOrSession !== "object") return null;
  const binding = scopeOrSession.binding && typeof scopeOrSession.binding === "object"
    ? scopeOrSession.binding
    : scopeOrSession;
  const bindingId = typeof binding.id === "string"
    ? binding.id.trim()
    : typeof scopeOrSession.bindingId === "string"
      ? scopeOrSession.bindingId.trim()
      : "";
  if (!bindingId) return null;
  const rawWorkspaceIds = Array.isArray(scopeOrSession.workspaceIds)
    ? scopeOrSession.workspaceIds
    : Array.isArray(scopeOrSession.workspaces)
      ? scopeOrSession.workspaces.map(workspace => workspace?.id)
      : [];
  const workspaceIds = [...new Set(
    rawWorkspaceIds
      .filter(id => typeof id === "string" && Boolean(id.trim()))
      .map(id => id.trim()),
  )].sort();
  const credentialVersion = Number.isSafeInteger(binding.credentialVersion) ? binding.credentialVersion : null;
  const bindingRevision = Number.isFinite(binding.npepBindingRevision)
    ? binding.npepBindingRevision
    : Number.isFinite(binding.bindingRevision)
      ? binding.bindingRevision
      : null;
  const administrativeClassId = typeof binding.administrativeClassId === "string" && binding.administrativeClassId.trim()
    ? binding.administrativeClassId.trim()
    : typeof binding.administrativeClass?.id === "string" && binding.administrativeClass.id.trim()
      ? binding.administrativeClass.id.trim()
      : null;
  return {
    bindingId,
    workspaceIds,
    credentialVersion,
    bindingRevision,
    administrativeClassId,
  };
}

export function screenFeedScopeMatches(storedScope, expectedScope) {
  const left = normalizeScreenFeedScope(storedScope);
  const right = normalizeScreenFeedScope(expectedScope);
  if (!left || !right) return false;
  return left.bindingId === right.bindingId
    && left.credentialVersion === right.credentialVersion
    && left.bindingRevision === right.bindingRevision
    && left.administrativeClassId === right.administrativeClassId
    && left.workspaceIds.length === right.workspaceIds.length
    && left.workspaceIds.every((id, index) => id === right.workspaceIds[index]);
}

export function clearCachedScreenFeeds(bindingId = null, storage = null, keepScope = null) {
  try {
    const target = storageOrNull(storage);
    if (!target) return;
    const prefix = bindingId ? `${FEED_PREFIX}${bindingId}:` : FEED_PREFIX;
    const expected = keepScope ? normalizeScreenFeedScope(keepScope) : null;
    const keys = Array.from({length: target.length}, (_, i) => target.key(i))
      .filter(key => typeof key === "string" && key.startsWith(prefix));
    for (const key of keys) {
      if (expected) {
        let cached;
        try { cached = JSON.parse(target.getItem(key) || "null"); } catch { cached = null; }
        if (screenFeedScopeMatches(cached?.scope, expected)) continue;
      }
      target.removeItem(key);
    }
  } catch {
    // Ignore unavailable storage.
  }
}

export function invalidateTrashCache(bindingId, op, storage = null) {
  if (!bindingId) return;
  try {
    const target = storageOrNull(storage);
    const prefix = screenFeedCacheKey(bindingId, "");
    for (let i = target.length - 1; i >= 0; i--) {
      const key = target.key(i);
      if (!key?.startsWith(prefix)) continue;
      if (key === prefix + op.boardDate || target.getItem(key)?.includes(JSON.stringify(op.publicationId))) {
        target.removeItem(key);
      }
    }
  } catch { /* Storage may be disabled. */ }
}

export function screenFeedCacheKey(bindingId, boardDate) {
  return `${FEED_PREFIX}${bindingId || "unbound"}:${boardDate}`;
}

function offlineEntryNow(entry, explicitNowMs = null, wallNow = Date.now()) {
  if (Number.isFinite(explicitNowMs)) return explicitNowMs;
  if (Number.isFinite(entry?.serverOffsetMs) && Number.isFinite(entry?.savedAt)) {
    const wallElapsed = wallNow - entry.savedAt;
    if (wallElapsed >= -60_000 && wallElapsed <= OFFLINE_SERVER_OFFSET_TTL_MS) {
      return wallNow + entry.serverOffsetMs;
    }
  }
  return wallNow;
}

export function readCachedScreenTimeOffset(bindingId, boardDate, storage) {
  const entry = readEntry(screenFeedCacheKey(bindingId, boardDate), FEED_RETENTION_MS, storage);
  if (!entry || !Number.isFinite(entry.serverOffsetMs) || !Number.isFinite(entry.savedAt)) return null;
  return {serverOffsetMs: entry.serverOffsetMs, savedAt: entry.savedAt};
}

export function loadCachedScreenFeed(
  bindingId,
  boardDate,
  storage,
  expectedScope = null,
  {nowMs = null} = {},
) {
  const key = screenFeedCacheKey(bindingId, boardDate);
  const entry = readEntry(key, FEED_RETENTION_MS, storage);
  const feed = entry?.value ?? null;
  if (!feed) return null;
  if (expectedScope) {
    const normalizedExpected = normalizeScreenFeedScope(expectedScope);
    if (!normalizedExpected || !screenFeedScopeMatches(entry.scope, normalizedExpected)) {
      try { storageOrNull(storage)?.removeItem(key); } catch { /* Ignore unavailable storage. */ }
      return null;
    }
  }
  if (!Array.isArray(feed?.items)) return feed;
  const now = offlineEntryNow(entry, nowMs);
  // A fresh display cache can contain notices whose individual lifetime has ended.
  // Keep stored data intact and leave homework/queued uploads out of this policy.
  const items = feed.items.filter(item => item.type !== "NOTICE" || !item.expiresAt
    || new Date(item.expiresAt).getTime() > now);
  const transitions = items.filter(item => item.type === "NOTICE").map(item => item.expiresAt);
  transitions.push(feed.nextTransitionAt);
  const future = transitions.filter(Boolean).map(value => new Date(value).getTime())
    .filter(time => Number.isFinite(time) && time > now);
  return {...feed, items, preparations: feed.preparations || items.filter(item => preparationOf(item)),
    nextTransitionAt: future.length ? new Date(Math.min(...future)).toISOString() : null};
}

export function saveCachedScreenFeed(bindingId, boardDate, feed, storage, scope = null) {
  try {
    const target = storageOrNull(storage);
    if (!target) return feed;
    const now = Date.now();
    const key = screenFeedCacheKey(bindingId, boardDate);
    const normalizedScope = normalizeScreenFeedScope(scope);
    const serverMs = feed?.generatedAt ? Date.parse(feed.generatedAt) : NaN;
    const serverOffsetMs = Number.isFinite(serverMs) ? serverMs - now : null;
    const raw = JSON.stringify({
      savedAt: now,
      ...(Number.isFinite(serverOffsetMs) ? {serverOffsetMs} : {}),
      ...(normalizedScope ? {scope: normalizedScope} : {}),
      value: feed,
    });
    const bytes = storedBytes(key, raw);
    const retained = retainedFeeds(target, now);
    if (bytes > SCREEN_FEED_CACHE_MAX_BYTES) {
      trimFeeds(target, retained);
      return feed;
    }
    const others = retained.filter(entry => entry.key !== key);
    trimFeeds(target, others, bytes, 1);
    while (true) {
      try { target.setItem(key, raw); break; } catch (error) {
        if (error?.name !== "QuotaExceededError" || !others.length) throw error;
        target.removeItem(others.shift().key);
      }
    }
  } catch { /* Display caching is best effort; pending uploads are never removed. */ }
  return feed;
}
