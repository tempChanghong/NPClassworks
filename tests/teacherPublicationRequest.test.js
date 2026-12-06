import test from "node:test";
import assert from "node:assert/strict";
import {
  clearPendingTeacherCreateRequest,
  isAmbiguousPublishError,
  markTeacherCreateRequestAttempted,
  prepareTeacherCreateRequest,
  teacherPublicationPayloadSignature,
} from "../src/utils/teacherPublicationRequest.js";

function fakeStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

test("teacher create requests reuse clientRequestId for identical payloads and ignore allowDuplicate and target order", () => {
  const storage = fakeStorage();
  const input = {
    type: "NOTICE",
    status: "PUBLISHED",
    title: "通知",
    content: "今天放学前打扫卫生",
    targetWorkspaceIds: ["ws-b", "ws-a"],
  };
  const first = prepareTeacherCreateRequest("teacher-1", input, storage);
  assert.match(first.clientRequestId, /^[a-zA-Z0-9_-]{1,100}$/);
  assert.equal(first.isRetry, false);

  markTeacherCreateRequestAttempted("teacher-1", first.clientRequestId, storage);
  const retry = prepareTeacherCreateRequest("teacher-1", {
    ...input,
    allowDuplicate: true,
    targetWorkspaceIds: ["ws-a", "ws-b"],
  }, storage);
  assert.equal(retry.clientRequestId, first.clientRequestId);
  assert.equal(retry.isRetry, true);

  // Modified content rotates to a fresh ID without clobbering the earlier pending request.
  const modified = prepareTeacherCreateRequest("teacher-1", {...input, content: "明天放学前打扫卫生"}, storage);
  assert.notEqual(modified.clientRequestId, first.clientRequestId);
  assert.equal(modified.isRetry, false);
  clearPendingTeacherCreateRequest("teacher-1", modified.clientRequestId, storage);

  const resumed = prepareTeacherCreateRequest("teacher-1", input, storage);
  assert.equal(resumed.clientRequestId, first.clientRequestId);
  assert.equal(resumed.isRetry, true);
});

test("teacher create requests are isolated per account, expire after 24h, and tolerate storage errors", () => {
  const storage = fakeStorage();
  const base = {type: "NOTICE", status: "PUBLISHED", content: "集合通知", targetWorkspaceIds: ["ws-a"]};
  const a = prepareTeacherCreateRequest("teacher-a", base, storage);
  const b = prepareTeacherCreateRequest("teacher-b", base, storage);
  assert.notEqual(a.clientRequestId, b.clientRequestId);

  clearPendingTeacherCreateRequest("teacher-a", a.clientRequestId, storage);
  assert.equal(prepareTeacherCreateRequest("teacher-b", base, storage).clientRequestId, b.clientRequestId);

  const now = Date.now();
  const raw = JSON.parse(storage.getItem("classworks-v2-teacher-create-request:teacher-b"));
  storage.setItem("classworks-v2-teacher-create-request:teacher-b", JSON.stringify(
    raw.map((item) => ({...item, createdAt: now - 25 * 60 * 60 * 1000})),
  ));
  const expired = prepareTeacherCreateRequest("teacher-b", base, storage);
  assert.notEqual(expired.clientRequestId, b.clientRequestId);

  assert.equal(
    teacherPublicationPayloadSignature({content: "A", targetWorkspaceIds: ["2", "1"], allowDuplicate: true}),
    teacherPublicationPayloadSignature({content: "A", targetWorkspaceIds: ["1", "2"]}),
  );

  const brokenStorage = {
    getItem() { throw new Error("denied"); },
    setItem() { throw new Error("denied"); },
    removeItem() { throw new Error("denied"); },
  };
  const fallback = prepareTeacherCreateRequest("teacher-a", base, brokenStorage);
  assert.match(fallback.clientRequestId, /^[a-zA-Z0-9_-]{1,100}$/);
  markTeacherCreateRequestAttempted("teacher-a", fallback.clientRequestId, brokenStorage);
  clearPendingTeacherCreateRequest("teacher-a", fallback.clientRequestId, brokenStorage);
});

test("isAmbiguousPublishError classifies dropped responses, timeouts, and 5xx as retryable while treating 4xx as definitive", () => {
  assert.equal(isAmbiguousPublishError(new Error("Network Error")), true);
  assert.equal(isAmbiguousPublishError({code: "ECONNABORTED", response: {status: 400}}), true);
  assert.equal(isAmbiguousPublishError({response: {status: 408}}), true);
  assert.equal(isAmbiguousPublishError({response: {status: 502}}), true);
  assert.equal(isAmbiguousPublishError({response: {status: 409}}), false);
  assert.equal(isAmbiguousPublishError({response: {status: 422}}), false);
});
