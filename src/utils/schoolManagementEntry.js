export const schoolManagementEntryPath = '/school-management';
export const legacySchoolManagementPath = '/classworks-admin';
export const adminEntrySection = 'entry';

export function termOperationStorageKey(server, actor, school) {
  return server && actor && school ? `npclassworks:web-term-operation:${JSON.stringify([server, actor, school])}` : '';
}

export function readWebTermOperation(key, school) {
  if (!key) return null;
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) || 'null');
    return saved && saved.school === school && typeof saved.term === 'string' && typeof saved.label === 'string' &&
      (saved.kind === 'legacy' || saved.kind === 'status' && typeof saved.body?.requestId === 'string') ? saved : null;
  } catch { return null; }
}

export function isSchoolManagementPath(path) {
  const normalized = path.replace(/\/+$/, '').toLowerCase();
  return normalized === schoolManagementEntryPath || normalized === legacySchoolManagementPath;
}
