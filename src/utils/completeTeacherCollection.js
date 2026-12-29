export const teacherPageSize = 20;

// New servers explicitly mark a filtered page. A legacy response must still
// be collected in full before computing local counts and filtering.
export async function teacherPage(fetchPage, {filters = {}, skip = 0, cursor, isCurrent, actions = false}) {
  const first = await fetchPage({...filters, view: "teacher", limit: teacherPageSize, skip, ...(cursor && {cursor})});
  if (!isCurrent()) return null;
  if (first?.view !== "teacher") {
    const reusable = !skip && !cursor && Object.keys(filters).every(key => key === "boardDate" && actions);
    return completeTeacherCollection(params => {
      if (!reusable) return fetchPage(params);
      if (!params.skip) return first;
      return fetchPage({...params, limit: 100 - (params.skip % 100)});
    }, {isCurrent});
  }
  const {items, total, limit, stats, options, summary} = first;
  // A concurrent insertion/deletion moved the old cursor. Re-anchor once
  // without it so the page number and its aggregate counts agree.
  if (cursor && first.position != null && first.position !== skip) {
    return teacherPage(fetchPage, {filters, skip, isCurrent, actions});
  }
  const count = actions ? summary?.total : stats?.all;
  if (!Number.isSafeInteger(total) || total < 0 || !Number.isSafeInteger(count) || count < total ||
    !Array.isArray(items) || items.some(item => !item?.id) || new Set(items.map(item => item.id)).size !== items.length ||
    first.skip !== skip || limit !== teacherPageSize || items.length !== Math.min(limit, Math.max(0, total - skip)) ||
    (!actions && (!Array.isArray(options?.subjects) || !Array.isArray(options?.workspaces) ||
      (skip + limit < total && (typeof first.nextCursor !== "string" || !first.nextCursor))))) {
    throw new Error("分页数据已变化，请刷新后重试");
  }
  if (skip && !items.length) return teacherPage(fetchPage, {filters, isCurrent, actions});
  return {...first, filters};
}

// Keep partial legacy pages private so a failed refresh never replaces known data.
export async function completeTeacherCollection(fetchPage, {isCurrent = () => true} = {}) {
  const items = [];
  const ids = new Set();
  let expectedTotal;
  let summary;
  for (let pageIndex = 0; pageIndex < 1000; pageIndex++) {
    if (!isCurrent()) return null;
    let page;
    try {
      page = await fetchPage({limit: 100, skip: items.length});
    } catch (error) {
      if (!isCurrent()) return null;
      throw error;
    }
    if (!isCurrent()) return null;
    if (!Array.isArray(page?.items)) throw new Error("教师列表返回异常，请重新刷新");
    if (page.total !== undefined && (!Number.isInteger(page.total) || page.total < 0)) {
      throw new Error("教师列表总数异常，请重新刷新");
    }
    if (pageIndex === 0) {
      expectedTotal = page.total;
      summary = JSON.stringify(page.summary);
    } else if (page.total !== expectedTotal || JSON.stringify(page.summary) !== summary) {
      throw new Error("教师列表在加载期间发生变化，请重新刷新");
    }
    for (const item of page.items) {
      if (!item?.id || ids.has(item.id)) throw new Error("教师列表分页发生重复或缺失，请重新刷新");
      ids.add(item.id);
      items.push(item);
    }
    // Some older endpoints return an unpaginated collection without a total.
    if (expectedTotal === undefined || items.length === expectedTotal) {
      return {...page, items, total: items.length, skip: 0, limit: items.length};
    }
    if (!page.items.length || items.length > expectedTotal) throw new Error("教师列表未完整返回，请重新刷新");
  }
  throw new Error("教师列表过大，本次未完整加载，请稍后重试");
}
