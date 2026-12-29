import {publicationDisplayState, SCHEDULE_DISPLAY_TOLERANCE_MS} from "./publicationStatus.js";
import {optionalHomeworkOf} from "./homeworkInstructions.js";

const STATE_ORDER = Object.freeze({pending: 0, changed: 0, draft: 1, scheduled: 2, published: 3, expired: 4, withdrawn: 5});

export function teacherPublicationState(publication, options) {
  return publicationDisplayState(publication, options);
}

// The scheduled badge changes before the actual publication instant. Deletion
// must still wait for the exact instant, including for uncertified assignments.
export function nextTeacherPublicationChange(publications, now) {
  let next = Infinity;
  for (const item of publications) {
    if (item.status !== "PUBLISHED") continue;
    const publish = Date.parse(item.publishAt);
    const badge = publish - SCHEDULE_DISPLAY_TOLERANCE_MS;
    if (badge > now) next = Math.min(next, badge);
    if (publish > now) next = Math.min(next, publish);
    if (item.type === "NOTICE") {
      const expires = Date.parse(item.expiresAt);
      if (expires > now) next = Math.min(next, expires);
    }
  }
  return Number.isFinite(next) ? next : null;
}

export function teacherPublicationStats(publications = [], options) {
  const stats = {all: publications.length, pending: 0, draft: 0, scheduled: 0, published: 0, expired: 0, withdrawn: 0};
  for (const publication of publications) {
    const {key} = teacherPublicationState(publication, options);
    stats[key] = (stats[key] || 0) + 1;
  }
  return stats;
}

export function teacherPublicationFilterOptions(publications = []) {
  const subjects = new Map();
  const workspaces = new Map();
  for (const publication of publications) {
    if (publication.subject?.id) {
      subjects.set(publication.subject.id, {title: publication.subject.name, value: publication.subject.id});
    }
    for (const target of publication.targets || []) {
      if (target.workspace?.id) {
        workspaces.set(target.workspace.id, {
          title: target.workspace.name,
          value: target.workspace.id,
          type: target.workspace.type,
        });
      }
    }
  }
  const byTitle = (left, right) => left.title.localeCompare(right.title, "zh-CN", {numeric: true});
  return {
    subjects: [...subjects.values()].sort(byTitle),
    workspaces: [...workspaces.values()].sort((left, right) => {
      if (left.type !== right.type) return left.type === "ADMIN_CLASS" ? -1 : 1;
      return byTitle(left, right);
    }),
  };
}

function searchableText(publication) {
  return [
    publication.title,
    publication.content,
    optionalHomeworkOf(publication),
    publication.subject?.name,
    publication.author?.name,
    ...(publication.targets || []).map((target) => target.workspace?.name),
  ].filter(Boolean).join(" ").toLocaleLowerCase("zh-CN");
}

export function filterTeacherPublications(publications = [], filters = {}) {
  const query = String(filters.query || "").trim().toLocaleLowerCase("zh-CN");
  const options = {...filters, now: filters.now ?? new Date()};
  return publications
    .filter((publication) => !filters.type || publication.type === filters.type)
    .filter((publication) => !filters.subjectId || publication.subjectId === filters.subjectId)
    .filter((publication) => !filters.workspaceId || publication.targets?.some(
      (target) => target.workspaceId === filters.workspaceId,
    ))
    .filter((publication) => !filters.boardDate || (
      publication.type === "ASSIGNMENT" && String(publication.boardDate || "").slice(0, 10) === filters.boardDate
    ))
    .filter((publication) => !query || searchableText(publication).includes(query))
    .map(publication => ({
      publication,
      key: teacherPublicationState(publication, options).key,
      updated: new Date(publication.updatedAt || publication.publishAt || 0).getTime(),
    }))
    .filter(item => !filters.state || item.key === filters.state)
    .sort((left, right) => STATE_ORDER[left.key] - STATE_ORDER[right.key] || right.updated - left.updated)
    .map(item => item.publication);
}
