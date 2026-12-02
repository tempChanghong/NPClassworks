export function nativeNoticeLengthIssue(record) {
  const issue = record?.nativeNoticeDelivery;
  if (issue?.status !== "UNAVAILABLE" || issue.reason !== "NOTICE_ITEM_LIMIT_EXCEEDED") return null;
  return issue;
}
