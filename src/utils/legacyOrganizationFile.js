export async function readLegacyOrganizationFile(file) {
  if (file.size > 2_000_000) throw new Error('文件过大，请按一个年级拆分。');
  let document;
  try { document = JSON.parse(await file.text()); }
  catch { throw new Error('无法读取组织 JSON，请核对文件格式。'); }
  if (Array.isArray(document) || document?.assignments)
    throw new Error('这是教师分配文件，请从教师账号的批量分配入口办理。');
  if (document?.teachers) throw new Error('这是完整师资文件，请从教师与岗位的完整师资入口办理。');
  if (document?.format || document?.ciphertext) throw new Error('整校迁移包请从首次配置的恢复入口办理。');
  if (!document?.grade || !('administrativeClasses' in document || 'courseGroups' in document))
    throw new Error('请选择单年级组织 JSON。');
  if (document.school?.teacherAuth && typeof document.school.teacherAuth === 'object') delete document.school.teacherAuth.sharedPassword;
  if (document.school && typeof document.school === 'object') {
    delete document.school.sharedPassword;
    delete document.school.teacherSharedPassword;
  }
  return document;
}
