import {retireableAdminSections} from './consoleRelease.js';
import {adminEntrySection} from './schoolManagementEntry.js';

const teaching = {space: '教学空间编号', subject: '学科编号', teacher: '教师编号'};
const objectFields = new Map([
  ['accounts', {account: '账号编号'}],
  ['screens', {classId: '班级编号', screen: '大屏绑定编号'}],
  ['structure', teaching],
  ['teachers', teaching],
]);

export function adminBookmarkObjectId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,191}$/.test(value) ? value : '';
}

export function readAdminBookmark(query) {
  const target = {};
  const objects = [];
  const section = query.section;
  if (retireableAdminSections.includes(section) || [adminEntrySection, 'npep', 'npep-noise'].includes(section)) {
    target.section = section;
  }
  for (const key of ['school', 'term']) {
    if (query[key] !== undefined) target[key] = typeof query[key] === 'string' ? query[key] : '';
  }
  for (const [key, label] of Object.entries(objectFields.get(section) ?? {})) {
    if (query[key] === undefined) continue;
    const id = adminBookmarkObjectId(query[key]);
    target[key] = id;
    objects.push({label, id});
  }
  return {target, objects};
}
