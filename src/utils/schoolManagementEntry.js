export const schoolManagementEntryPath = '/school-management';
export const legacySchoolManagementPath = '/classworks-admin';

export function isSchoolManagementPath(path) {
  const normalized = path.replace(/\/+$/, '').toLowerCase();
  return normalized === schoolManagementEntryPath || normalized === legacySchoolManagementPath;
}
