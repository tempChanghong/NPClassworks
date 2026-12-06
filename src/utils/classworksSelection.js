export function sanitizeCourseGroupIds(courseOptions, candidate = {}) {
  const sanitized = {};
  for (const item of courseOptions?.subjects || []) {
    if (!item?.requiresCourseGroupSelection || !item.subject?.id) continue;
    const selectedId = candidate?.[item.subject.id];
    if (!selectedId) continue;
    const isAvailable = (item.courseGroups || []).some((group) => group.id === selectedId
      && group.isActive !== false && group.isStudentSelectable !== false);
    if (isAvailable) sanitized[item.subject.id] = selectedId;
  }
  return sanitized;
}

export function publicationTransitionDelay(nextTransitionAt, now = Date.now(), {
  repeatCount = 0,
  maxBackoffMs = 60_000,
} = {}) {
  if (!nextTransitionAt) return null;
  const timestamp = new Date(nextTransitionAt).getTime();
  if (Number.isNaN(timestamp)) return null;
  // 留出少量余量，避免客户端与数据库时钟边界造成提前请求。
  const baseDelay = Math.max(timestamp - now + 250, 250);
  const effectiveDelay = repeatCount > 0
    ? Math.max(baseDelay, Math.min(1000 * (2 ** Math.min(repeatCount - 1, 6)), maxBackoffMs))
    : baseDelay;
  return Math.min(effectiveDelay, 2_147_483_647);
}
