import {isNoHomework} from "./noHomework.js";

const STORAGE_KEY = "classworks-v2-student-homework-completions";
const MAX_RECORDS = 500;
const RETENTION_MS = 180 * 24 * 60 * 60 * 1000;

// Keep only failed changes, including cancellations, across feed remounts.
// Always re-read the other marks before retrying so another tab's work survives.
const pendingByStorage = new WeakMap();
const pageStorage = {
  getItem: key => window.localStorage.getItem(key),
  setItem: (key, value) => window.localStorage.setItem(key, value),
};

export function hasPendingCompletions(storage) {
  return pendingByStorage.has(storage || pageStorage);
}

export function sanitizeStudentHomeworkCompletions(value, now = Date.now()) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value)
    .filter(([id, record]) => (
      id
      && record
      && Number.isInteger(record.revision)
      && record.revision > 0
      && Number.isFinite(record.completedAt)
      && record.completedAt <= now + 60_000
      && now - record.completedAt <= RETENTION_MS
    ))
    .sort(([, left], [, right]) => right.completedAt - left.completedAt)
    .slice(0, MAX_RECORDS));
}

function readCompletions(target, now) {
  let records = {};
  let readable = true;
  try {
    records = sanitizeStudentHomeworkCompletions(JSON.parse(target.getItem(STORAGE_KEY) || "{}"), now);
  } catch (error) {
    // Malformed JSON can be replaced on the next mark. A failed storage
    // read may still hide valid marks, so do not write over them.
    readable = error instanceof SyntaxError;
  }
  const pending = pendingByStorage.get(target);
  if (!pending) return {records, readable};
  for (const [id, change] of pending) {
    if (records[id]?.revision > change.revision) continue;
    if (change.completedAt === null) delete records[id];
    else records[id] = change;
  }
  return {records: sanitizeStudentHomeworkCompletions(records, now), readable};
}

export function loadStudentHomeworkCompletions(storage) {
  return readCompletions(storage || pageStorage, Date.now()).records;
}

export function isStudentHomeworkCompleted(publication, records) {
  if (isNoHomework(publication)) return false;
  if (!publication?.id || publication.type !== "ASSIGNMENT") return false;
  return records?.[publication.id]?.revision === publication.revision;
}

export function isStudentHomeworkUpdatedAfterCompletion(publication, records) {
  if (isNoHomework(publication)) return false;
  if (!publication?.id || publication.type !== "ASSIGNMENT") return false;
  const completedRevision = records?.[publication.id]?.revision;
  return Number.isInteger(completedRevision)
    && completedRevision > 0
    && completedRevision < publication.revision;
}

export function setStudentHomeworkCompleted(publication, completed, storage, now = Date.now()) {
  storage ||= pageStorage;
  const {records, readable} = readCompletions(storage, now);
  if (!publication?.id || publication.type !== "ASSIGNMENT" || isNoHomework(publication)) return records;
  if (records[publication.id]?.revision > publication.revision) return records;
  const change = {revision: publication.revision, completedAt: completed ? now : null};
  if (completed) {
    records[publication.id] = change;
  } else {
    delete records[publication.id];
  }
  const sanitized = sanitizeStudentHomeworkCompletions(records, now);
  if (readable) {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(sanitized));
      pendingByStorage.delete(storage);
      return sanitized;
    } catch { /* Retry on the next change. */ }
  }
  const pending = pendingByStorage.get(storage) || new Map();
  pending.delete(publication.id);
  pending.set(publication.id, change);
  if (pending.size > MAX_RECORDS) pending.delete(pending.keys().next().value);
  pendingByStorage.set(storage, pending);
  return sanitized;
}

export function studentHomeworkCompletionStats(publications, records) {
  const assignments = (publications || []).filter((item) => item.type === "ASSIGNMENT" && !isNoHomework(item));
  return {
    total: assignments.length,
    completed: assignments.filter((item) => isStudentHomeworkCompleted(item, records)).length,
    updated: assignments.filter((item) => isStudentHomeworkUpdatedAfterCompletion(item, records)).length,
  };
}
