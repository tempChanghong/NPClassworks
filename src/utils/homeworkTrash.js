export function independentSpace(space) {
  return space.type === "ADMIN_CLASS" || (space.type === "COURSE_GROUP" && space.sourceClasses?.length === 1);
}

export function screenTrashCandidate(item, session) {
  const source = item?.latestScreenBindingId || item?.latestScreenBinding?.id;
  return Boolean(item?.id && item.type === "ASSIGNMENT" && item.status === "PUBLISHED" &&
    !item.isCertified && !item.authorAccountId && !item.author && item.latestActorType !== "ACCOUNT" &&
    session?.publicationTrash === true && (!source || source === session.binding?.id) &&
    trashTargets(item, session.workspaces || []).some(independentSpace));
}

export function trashTargets(item, spaces) {
  const targets = new Set(item?.targets?.map(target => target.workspaceId));
  return spaces.filter(space => targets.has(space.id));
}

export function trashScope(server, mode, account, binding) {
  const identity = mode === "screen"
    ? [binding?.id, binding?.schoolId, binding?.administrativeClassId, binding?.administrativeClass?.termId]
    : [account?.id];
  return identity[0] && ["teacher", "screen"].includes(mode)
    ? "classworks:trash:v1:" + JSON.stringify([server, mode, ...identity]) + ":" : "";
}

// Never persist homework, credentials, or a restore confirmation.
export function trashOperation(item, workspaceId, clientRequestId) {
  return {
    action: item.trashId ? "RESTORE" : "TRASH", clientRequestId, workspaceId,
    publicationId: item.publicationId || item.id, trashId: item.trashId,
    revision: item.deletedRevision ?? item.revision, subjectId: item.subjectId,
    boardDate: String(item.boardDate).slice(0, 10),
  };
}

export function matchesReceipt(op, result) {
  if (!result?.trashId || !result.publicationId || !Number.isFinite(Date.parse(result.expiresAt)) ||
    !["action", "clientRequestId", "workspaceId", "subjectId", "boardDate"].every(key => op[key] === result[key])) return false;
  const same = result.publicationId === op.publicationId;
  if (op.action === "TRASH") {
    return same && result.deletedRevision === op.revision + 1 && result.acceptedRevision === result.deletedRevision;
  }
  return op.action === "RESTORE" && result.trashId === op.trashId && result.deletedRevision === op.revision &&
    result.acceptedRevision === (same ? op.revision + 1 : 1);
}

export function matchesPeer(op, expected, item) {
  return Number.isSafeInteger(expected.revision) && expected.revision > 0 && item?.id === expected.id && item.revision === expected.revision && item.status === "PUBLISHED" &&
    item.type === "ASSIGNMENT" && item.subjectId === op.subjectId &&
    String(item.boardDate).slice(0, 10) === op.boardDate &&
    item.targets?.some(target => target.workspaceId === op.workspaceId);
}

export function pendingTrash(storage, scope) {
  if (!scope) return null;
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key?.startsWith(scope)) {
      let op;
      try { op = JSON.parse(storage.getItem(key)); } catch { /* Return the key for explicit dismissal. */ }
      if (op?.clientRequestId && key === scope + op.clientRequestId && op.workspaceId && op.publicationId &&
        ["TRASH", "RESTORE"].includes(op.action) && Number.isSafeInteger(op.revision)) return op;
      return {damagedKey: key};
    }
  }
  return null;
}

export function rememberTrash(storage, scope, op) {
  if (!scope || pendingTrash(storage, scope)) throw new Error("请先查询上次操作的结果。");
  const key = scope + op.clientRequestId, value = JSON.stringify(op);
  storage.setItem(key, value);
  if (storage.getItem(key) !== value) throw new Error("无法保存请求号，操作已取消。");
}

export function nextBeijingMidnight(ms) {
  return Math.floor((ms + 28800000) / 86400000 + 1) * 86400000 - 28800000;
}
