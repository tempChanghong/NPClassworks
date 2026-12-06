const PENDING_KEY_PREFIX = "classworks-v2-teacher-create-request:";
const PENDING_RETENTION_MS = 24 * 60 * 60 * 1000;
const MAX_PENDING_ENTRIES = 20;

function storageOrNull(storage) {
  if (storage) return storage;
  return typeof window === "undefined" ? null : window.localStorage;
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    const entries = Object.keys(value)
      .sort()
      .filter((key) => value[key] !== undefined)
      .map((key) => [key, canonical(value[key])]);
    return Object.fromEntries(entries);
  }
  return value;
}

export function teacherPublicationPayloadSignature(input) {
  const {clientRequestId, allowDuplicate, ...payload} = input || {};
  void clientRequestId;
  void allowDuplicate;
  if (Array.isArray(payload.targetWorkspaceIds) && payload.targetWorkspaceIds.every((item) => typeof item === "string")) {
    payload.targetWorkspaceIds = [...new Set(payload.targetWorkspaceIds)].sort();
  }
  return JSON.stringify(canonical(payload));
}

function generateClientRequestId() {
  const random = typeof globalThis.crypto?.randomUUID === "function"
    ? globalThis.crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `tpub-${random}`.slice(0, 100);
}

function pendingKey(accountId) {
  return `${PENDING_KEY_PREFIX}${accountId}`;
}

function isValidRecord(record, now) {
  return Boolean(record
    && typeof record.clientRequestId === "string"
    && /^[a-zA-Z0-9_-]{1,100}$/.test(record.clientRequestId)
    && typeof record.signature === "string"
    && Number.isFinite(record.createdAt)
    && now - record.createdAt <= PENDING_RETENTION_MS);
}

function readPendingRecords(accountId, storage) {
  if (!accountId) return [];
  try {
    const target = storageOrNull(storage);
    const raw = target?.getItem(pendingKey(accountId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    const now = Date.now();
    const list = Array.isArray(parsed) ? parsed : [parsed];
    const valid = list.filter((item) => isValidRecord(item, now));
    if (valid.length === 0) {
      target?.removeItem(pendingKey(accountId));
      return [];
    }
    if (valid.length !== list.length || !Array.isArray(parsed)) {
      target?.setItem(pendingKey(accountId), JSON.stringify(valid.slice(-MAX_PENDING_ENTRIES)));
    }
    return valid;
  } catch {
    return [];
  }
}

function writePendingRecords(accountId, records, storage) {
  const target = storageOrNull(storage);
  if (!target) return;
  if (!records.length) {
    target.removeItem(pendingKey(accountId));
    return;
  }
  target.setItem(pendingKey(accountId), JSON.stringify(records.slice(-MAX_PENDING_ENTRIES)));
}

export function prepareTeacherCreateRequest(accountId, input, storage = null) {
  if (!accountId) return null;
  const signature = teacherPublicationPayloadSignature(input);
  const records = readPendingRecords(accountId, storage);
  const existing = records.find((item) => item.signature === signature);
  if (existing) {
    return {
      clientRequestId: existing.clientRequestId,
      isRetry: existing.attempted === true,
    };
  }
  const clientRequestId = generateClientRequestId();
  try {
    const next = [...records, {
      clientRequestId,
      signature,
      createdAt: Date.now(),
      attempted: false,
    }];
    writePendingRecords(accountId, next, storage);
  } catch {
    // Storage failures must not prevent teacher publishing.
  }
  return {clientRequestId, isRetry: false};
}

export function markTeacherCreateRequestAttempted(accountId, clientRequestId, storage = null) {
  if (!accountId || !clientRequestId) return;
  try {
    const records = readPendingRecords(accountId, storage);
    if (!records.some((item) => item.clientRequestId === clientRequestId)) return;
    const next = records.map((item) => (
      item.clientRequestId === clientRequestId ? {...item, attempted: true} : item
    ));
    writePendingRecords(accountId, next, storage);
  } catch {
    // Ignore unavailable storage.
  }
}

export function clearPendingTeacherCreateRequest(accountId, clientRequestId = null, storage = null) {
  if (!accountId) return;
  try {
    const target = storageOrNull(storage);
    if (!target) return;
    if (!clientRequestId) {
      target.removeItem(pendingKey(accountId));
      return;
    }
    const records = readPendingRecords(accountId, target);
    const next = records.filter((item) => item.clientRequestId !== clientRequestId);
    writePendingRecords(accountId, next, target);
  } catch {
    // Ignore unavailable storage.
  }
}

export function isAmbiguousPublishError(error) {
  if (!error?.response) return true;
  if (error?.code === "ECONNABORTED" || error?.code === "ERR_NETWORK") return true;
  const status = error.response.status;
  return status === 408 || status >= 500;
}
