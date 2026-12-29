import {sanitizeScreenHomeworkDraft} from "./screenHomeworkDraft.js";

const PREFIX = "classworks-v2-screen-";
const QUEUE = PREFIX + "publication-queue:";
const DRAFT = PREFIX + "homework-draft:";
const REMOVE = ["token", "session-cache", "temporary-exit", "exit-epoch"].map(key => PREFIX + key);
const REMOVE_PREFIXES = ["feed-cache:", "oobe:", "display:"].map(key => PREFIX + key);

function keys(storage) {
  return Array.from({length: storage.length}, (_, i) => storage.key(i)).filter(Boolean);
}

export function retireBrowserScreen(storage, endTemporarySession) {
  try {
    storage ||= window.localStorage;
    // Credentials from a temporary unlock must not become a persistent teacher login.
    if (storage.getItem(PREFIX + "temporary-exit")) endTemporarySession();
    for (const key of keys(storage)) {
      if (key.startsWith("classworks-v2-classroom-tools:") || REMOVE.includes(key) || REMOVE_PREFIXES.some(prefix => key.startsWith(prefix))) storage.removeItem(key);
    }
    const role = "classworks-v2-oobe";
    if (JSON.parse(storage.getItem(role))?.roleHint === "screen") storage.removeItem(role);
  } catch {
    // Never clear unrelated data or block startup on a corrupt record.
  }
}

export function hasRetiredWork(storage) {
  try {
    storage ||= window.localStorage;
    return keys(storage).some(key => key.startsWith(DRAFT)
      || (key.startsWith(QUEUE) && storage.getItem(key)?.trim() !== "[]"));
  } catch {
    return false;
  }
}

// Only the binding returned by KV may be used. Preserve source records and
// avoid the old loaders' TTL pruning, retries and draft migration side effects.
export function recoveryRecords(bindingId, storage = window.localStorage) {
  if (typeof bindingId !== "string" || !bindingId || bindingId === "unbound" || bindingId.includes(":")) throw new Error("绑定无效");
  const records = [];
  let damaged = 0, unbound = false;
  for (const key of keys(storage)) {
    if (key === QUEUE + "unbound" || key.startsWith(DRAFT + "unbound:")) unbound = true;
    const queued = key === QUEUE + bindingId;
    if (!queued && !key.startsWith(DRAFT + bindingId + ":")) continue;
    let value;
    try {
      value = JSON.parse(storage.getItem(key));
    } catch {
      damaged++;
      continue;
    }
    if (queued && !Array.isArray(value)) {
      damaged++;
      continue;
    }
    for (const item of queued ? value : [value]) {
      const input = queued ? item?.input : item;
      if (!input || typeof input !== "object" || Array.isArray(input)) {
        damaged++;
        continue;
      }
      const requestId = input.clientRequestId || item.id;
      records.push({
        source: queued ? "待核对" : "草稿",
        ...sanitizeScreenHomeworkDraft(input),
        ...(queued && typeof requestId === "string" ? {clientRequestId: requestId} : {}),
        ...(queued && Number.isFinite(item.queuedAt) ? {queuedAt: item.queuedAt} : {}),
      });
    }
  }
  return {records, damaged, unbound};
}
