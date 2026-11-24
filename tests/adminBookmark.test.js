import assert from 'node:assert/strict';
import test from 'node:test';
import {readAdminBookmark} from '../src/utils/adminBookmark.js';

test('screen bookmarks carry the original classroom and binding to login', () => {
  const target = {section: 'screens', school: 'school-a', term: 'fall', classId: 'class-08', screen: 'rear'};
  const parsed = readAdminBookmark({...target, account: 'unrelated', from: '/settings'});
  assert.deepEqual(parsed.target, target);
  assert.deepEqual(parsed.objects, [{label: '班级编号', id: 'class-08'}, {label: '大屏绑定编号', id: 'rear'}]);
});

test('ambiguous bookmark identifiers never resolve to one of the supplied objects', () => {
  const {target, objects} = readAdminBookmark({section: 'accounts', account: ['first', 'second'], school: ['a', 'b']});
  assert.deepEqual(target, {section: 'accounts', account: '', school: ''});
  assert.deepEqual(objects, [{label: '账号编号', id: ''}]);
});

test('teaching bookmarks support both workspaces and teachers, and old NPEP aliases survive login', () => {
  for (const section of ['teachers', 'structure']) {
    const target = {section, space: 'group-a', subject: 'physics', teacher: 'teacher-2'};
    assert.deepEqual(readAdminBookmark(target).target, target);
  }
  for (const section of ['npep', 'npep-noise']) {
    assert.deepEqual(readAdminBookmark({section, screen: 'unrelated', school: 'a'}), {target: {section, school: 'a'}, objects: []});
  }
});
