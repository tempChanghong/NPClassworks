export const STUDENT_PAGE_SIZE = 24;

export function studentPageItems(organized, limit) {
  return [...organized.notices, ...organized.assignmentGroups.flatMap(group => group.publications)].slice(0, limit);
}

// Keep a single revision per visible snapshot. Omissions can mean a withdrawal
// or expiry, and must never turn into blank homework or be marked complete.
export async function resolveStudentPage(items, fetchDetails, isCurrent) {
  const pending = items.filter(item => item.summaryOnly);
  const resolved = new Map();
  for (let offset = 0; offset < pending.length; offset += STUDENT_PAGE_SIZE) {
    if (!isCurrent()) throw new Error("班级或日期已切换");
    const batch = pending.slice(offset, offset + STUDENT_PAGE_SIZE);
    const response = await fetchDetails(batch.map(row => row.id));
    if (!isCurrent()) throw new Error("作业已更新，请重试");
    const rows = new Map(response.items?.map(row => [row.id, row]));
    for (const index of batch) {
      const row = rows.get(index.id);
      if (!row || row.summaryOnly || row.revision !== index.revision || row.type !== index.type ||
        row.status !== "PUBLISHED" || row.updatedAt !== index.updatedAt || typeof row.content !== "string") {
        throw new Error("作业已变化，请刷新后查看");
      }
      resolved.set(row.id, row);
    }
  }
  return items.map(item => resolved.get(item.id) || item);
}
