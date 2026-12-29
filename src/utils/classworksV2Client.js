import axios from "axios";
import {createOAuthVerifier, oauthChallenge} from "./oauthHandoff.js";
import {completePublicationFeed} from "./completePublicationFeed.js";
import {splitPreparationFeed} from "./homeworkPreparation.js";
import {getServerUrl, setSocketCredentialProvider, refreshSocketCredentials} from "@/utils/socketClient";
import {recordDiagnosticEvent, sanitizeDiagnosticEndpoint} from "@/utils/localDiagnostics";
import {endScreenTemporaryExit, readScreenTemporaryExit, screenAccountAccessAllowed, screenAccountContext} from "@/utils/screenTemporaryExit";
import {clearCachedScreenFeeds, clearCachedScreenSession, isScreenSession} from "./screenOfflineCache.js";

const ACCESS_TOKEN_KEY = "classworks-v2-access-token";
const REFRESH_TOKEN_KEY = "classworks-v2-refresh-token";
const OAUTH_RETURN_KEY = "classworks-v2-oauth-return";
const OAUTH_ERROR_KEY = "classworks-v2-oauth-error";
const OAUTH_SCREEN_CONTEXT_KEY = "classworks-v2-oauth-screen-context";
const OAUTH_VERIFIER_KEY = "classworks-v2-oauth-verifier";
const SCREEN_TOKEN_KEY = "classworks-v2-screen-token";
const SETUP_TOKEN_KEY = "classworks-v2-setup-token";
const SETUP_STATUS_PATH = "/api/v2/setup/status";
const INVALID_SETUP_STATUS = "该地址没有返回 KV 安装状态，请检查网页版本和 /api 网关转发。";
const accountSessionListeners = new Set();

const client = axios.create({
  timeout: 15000,
  headers: {Accept: "application/json"},
});

export const ACCOUNT_REFRESH_TIMEOUT_MS = 10000;
let accountSessionVersion = 0;
let refreshingSession = null;
setSocketCredentialProvider(() => ({accessToken: getAccountTokens().accessToken, screenToken: getClassroomScreenToken()}));

function accountSession() {
  return {...getAccountTokens(), version: accountSessionVersion, server: baseUrl()};
}

function isCurrentAccountSession(session) {
  return session && session.version === accountSessionVersion
    && session.refreshToken === getAccountTokens().refreshToken && session.server === baseUrl();
}

function staleAccountRequest() {
  return new axios.CanceledError("账号已切换，已忽略旧会话请求");
}

function baseUrl() {
  return getServerUrl().replace(/\/$/, "");
}

function unwrap(response) {
  return response.data?.data ?? response.data;
}

function invalidApiResponse(response, code, message) {
  recordDiagnosticEvent({category: "API", severity: "ERROR", code, message, context: {
    method: response.config.method?.toUpperCase(),
    endpoint: sanitizeDiagnosticEndpoint(response.config.url),
    status: response.status,
  }});
  return new Error(message);
}

const hasId = value => typeof value?.id === "string" && Boolean(value.id.trim());

function readExpected(response, label, validate) {
  const value = unwrap(response);
  if (!validate(value)) {
    throw invalidApiResponse(response, "INVALID_API_PAYLOAD", `${label}返回异常，请稍后重试。`);
  }
  return value;
}

function readList(response, label, validateItem = hasId) {
  return readExpected(response, label, value => Array.isArray(value) && value.every(validateItem));
}

function rawAccountTokens() {
  return {
    accessToken: localStorage.getItem(ACCESS_TOKEN_KEY) || "",
    refreshToken: localStorage.getItem(REFRESH_TOKEN_KEY) || "",
  };
}

export function getAccountTokens() {
  if (!screenAccountAccessAllowed()) {
    if (rawAccountTokens().accessToken || rawAccountTokens().refreshToken) void endLocalAccountSession();
    return {accessToken: "", refreshToken: ""};
  }
  return rawAccountTokens();
}

// Refreshing an access token leaves the refresh token (and the operator) unchanged.
export function watchAccountSessionChange(callback) {
  const identity = () => {
    const {refreshToken, accessToken} = rawAccountTokens();
    return refreshToken || accessToken;
  };
  let previous = identity();
  function changed(external) {
    const next = identity();
    if (next === previous) return;
    const wasSignedIn = Boolean(previous);
    previous = next;
    callback({wasSignedIn, external});
  }
  function onStorage(event) {
    if (event.storageArea === window.localStorage &&
      (event.key === null || event.key === ACCESS_TOKEN_KEY || event.key === REFRESH_TOKEN_KEY)) changed(true);
  }
  accountSessionListeners.add(changed);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener("storage", onStorage);
    accountSessionListeners.delete(changed);
  };
}

function assertScreenAccountContext(context = screenAccountContext()) {
  if (!screenAccountAccessAllowed() || context !== screenAccountContext()) {
    throw new axios.CanceledError("大屏临时退出已结束，请重新验证 PIN 后登录");
  }
}

export function endLocalAccountSession() {
  const tokens = rawAccountTokens();
  const server = baseUrl();
  clearAccountTokens();
  if (!tokens.accessToken) return Promise.resolve();
  // Captured credentials only: local locking must not wait for the network, or revoke a later login.
  return axios.post(`${server}/accounts/logout`, {}, {
    headers: {Authorization: `Bearer ${tokens.accessToken}`}, timeout: 5000,
  }).catch(() => {});
}

export function saveAccountTokens({accessToken, refreshToken}) {
  assertScreenAccountContext();
  // A token pair represents a login; access-token renewal keeps the same session.
  if (refreshToken) accountSessionVersion += 1;
  if (accessToken) localStorage.setItem(ACCESS_TOKEN_KEY, accessToken);
  if (refreshToken) localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
  for (const changed of accountSessionListeners) changed(false);
  refreshSocketCredentials();
}

export function clearAccountTokens() {
  accountSessionVersion += 1;
  localStorage.removeItem(ACCESS_TOKEN_KEY);
  localStorage.removeItem(REFRESH_TOKEN_KEY);
  for (const changed of accountSessionListeners) changed(false);
  refreshSocketCredentials();
}

export function getClassroomScreenToken() {
  return localStorage.getItem(SCREEN_TOKEN_KEY) || "";
}

export function saveClassroomScreenToken(token) {
  if (token && token !== getClassroomScreenToken()) {
    endScreenTemporaryExit();
    void endLocalAccountSession();
    clearCachedScreenSession();
    clearCachedScreenFeeds();
    localStorage.setItem(SCREEN_TOKEN_KEY, token);
  }
}

export function clearClassroomScreenToken() {
  endScreenTemporaryExit();
  void endLocalAccountSession();
  clearCachedScreenSession();
  clearCachedScreenFeeds();
  localStorage.removeItem(SCREEN_TOKEN_KEY);
}

export function clearSetupToken() {
  sessionStorage.removeItem(SETUP_TOKEN_KEY);
}

function setupHeaders() {
  return {"X-Classworks-Setup-Token": sessionStorage.getItem(SETUP_TOKEN_KEY) || ""};
}

export async function getInstanceSetupStatus({timeout, signal} = {}) {
  const status = unwrap(await client.get(SETUP_STATUS_PATH, {
    signal,
    ...(Number.isFinite(timeout) && timeout > 0 ? {timeout} : {}),
  }));
  if (!["NEW", "CONFIGURING", "COMPLETED"].includes(status?.state)) {
    throw new Error(INVALID_SETUP_STATUS);
  }
  return status;
}

export async function createInstanceSetupSession(setupKey) {
  const result = unwrap(await client.post("/api/v2/setup/session", {setupKey}));
  // A validated setup session belongs to a new/uninitialized instance, not the old screen binding.
  if (getClassroomScreenToken()) clearClassroomScreenToken();
  sessionStorage.setItem(SETUP_TOKEN_KEY, result.token);
  return result;
}

export async function initializeInstanceCore(input) {
  const result = unwrap(await client.post("/api/v2/setup/initialize", input, {headers: setupHeaders()}));
  saveAccountTokens({accessToken: result.access_token, refreshToken: result.refresh_token});
  return result;
}

export async function getInstanceSetupContext() {
  return unwrap(await client.get("/api/v2/setup/context", {headers: setupHeaders()}));
}

export async function getInstanceSetupOrganizationTemplate() {
  return unwrap(await client.get("/api/v2/setup/organization/template", {headers: setupHeaders()}));
}

export async function getInstanceSetupStaffConfigurationTemplate() {
  return unwrap(await client.get("/api/v2/setup/staff-configuration/template", {headers: setupHeaders()}));
}

export async function importInstanceSetupOrganization(organization, dryRun = true) {
  return unwrap(await client.post("/api/v2/setup/organization/import", organization, {
    headers: setupHeaders(),
    params: {dryRun},
  }));
}

export async function importInstanceSetupTeachers(assignmentPlan, dryRun = true) {
  return unwrap(await client.post("/api/v2/setup/teachers/import", assignmentPlan, {
    headers: setupHeaders(),
    params: {dryRun},
    timeout: 120000,
  }));
}

export async function importInstanceSetupStaffConfiguration(staffConfiguration, dryRun = true) {
  return unwrap(await client.post("/api/v2/setup/staff-configuration/import", staffConfiguration, {
    headers: setupHeaders(),
    params: {dryRun},
    timeout: 120000,
  }));
}

export async function createInstanceSetupScreen(input) {
  return unwrap(await client.post("/api/v2/setup/screens", input, {headers: setupHeaders()}));
}

export async function verifyInstanceSetupLogin(input) {
  return unwrap(await client.post("/api/v2/setup/verify-login", input, {headers: setupHeaders()}));
}

export async function completeInstanceSetup(schoolId) {
  const path = schoolId ? "/api/v2/setup/desktop-complete" : "/api/v2/setup/complete";
  const result = unwrap(await client.post(path, schoolId ? {schoolId} : {}, {headers: setupHeaders()}));
  clearSetupToken();
  return result;
}

export async function previewInstanceMigration(file, passphrase) {
  return unwrap(await client.post("/api/v2/setup/migration/preview", file, {
    headers: {
      ...setupHeaders(),
      "Content-Type": "application/vnd.npclassworks.transfer+json",
      ...migrationPassphraseHeaders(passphrase),
    },
    timeout: 180000,
  }));
}

export async function importInstanceMigration(file, passphrase, previewToken) {
  return unwrap(await client.post("/api/v2/setup/migration/import", file, {
    headers: {
      ...setupHeaders(),
      "Content-Type": "application/vnd.npclassworks.transfer+json",
      ...migrationPassphraseHeaders(passphrase),
      ...(previewToken ? {"X-NPClassworks-Migration-Preview": previewToken} : {}),
    },
    timeout: 180000,
  }));
}

function migrationPassphraseHeaders(passphrase) {
  if (/^[\x20-\x7E]+$/.test(passphrase)) return {"X-NPClassworks-Migration-Passphrase": passphrase};
  const bytes = new globalThis.TextEncoder().encode(passphrase);
  return {"X-NPClassworks-Migration-Passphrase-B64": btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")};
}

export async function readInstanceMigrationReceipt(migrationId) {
  return unwrap(await client.get(`/api/v2/setup/migration/receipts/${encodeURIComponent(migrationId)}`, {headers: setupHeaders()}));
}

function screenHeaders(extra = {}) {
  return {
    ...extra,
    "X-Classworks-Screen-Token": getClassroomScreenToken(),
  };
}

export async function captureOAuthCallback() {
  const url = new URL(window.location.href);
  const success = url.searchParams.get("success");
  const code = url.searchParams.get("oauth_code");
  if (success !== "true" && success !== "false" && !code && !url.searchParams.has("access_token")) return false;
  const verifier = sessionStorage.getItem(OAUTH_VERIFIER_KEY);
  sessionStorage.removeItem(OAUTH_VERIFIER_KEY);
  const returnPath = sessionStorage.getItem(OAUTH_RETURN_KEY) || "/";
  sessionStorage.removeItem(OAUTH_RETURN_KEY);
  window.history.replaceState({}, "", returnPath);
  const context = screenAccountContext();
  const sessionVersion = accountSessionVersion;

  const expectedScreenContext = sessionStorage.getItem(OAUTH_SCREEN_CONTEXT_KEY);
  sessionStorage.removeItem(OAUTH_SCREEN_CONTEXT_KEY);
  const screenAllowed = screenAccountAccessAllowed()
    && (!readScreenTemporaryExit().bound || expectedScreenContext === screenAccountContext());
  if (success === "true" && code && verifier && screenAllowed) {
    try {
      const response = await client.post("/accounts/oauth/exchange", {code, verifier});
      assertScreenAccountContext(context);
      if (accountSessionVersion !== sessionVersion) throw staleAccountRequest();
      const result = unwrap(response);
      if (!result.access_token || !result.refresh_token) throw new Error("登录响应无效");
      saveAccountTokens({accessToken: result.access_token, refreshToken: result.refresh_token});
      sessionStorage.removeItem(OAUTH_ERROR_KEY);
    } catch {
      sessionStorage.setItem(OAUTH_ERROR_KEY, "登录交接已过期或授权已结束，请重新登录");
    }
  } else {
    sessionStorage.setItem(
      OAUTH_ERROR_KEY,
      !screenAllowed ? "大屏临时退出已结束，请重新验证 PIN 后登录" : url.searchParams.get("error") || "教师账户登录失败",
    );
  }

  return true;
}

export function consumeOAuthError() {
  const error = sessionStorage.getItem(OAUTH_ERROR_KEY) || "";
  sessionStorage.removeItem(OAUTH_ERROR_KEY);
  return error;
}

async function refreshAccountToken(session) {
  if (!isCurrentAccountSession(session)) throw staleAccountRequest();
  if (!refreshingSession || refreshingSession.version !== session.version
    || refreshingSession.refreshToken !== session.refreshToken || refreshingSession.server !== session.server) {
    const pending = {...session};
    pending.promise = axios.post(`${session.server}/accounts/refresh`, {
      refresh_token: session.refreshToken,
    }, {timeout: ACCOUNT_REFRESH_TIMEOUT_MS}).then((response) => {
      if (!isCurrentAccountSession(session)) throw staleAccountRequest();
      const data = unwrap(response);
      if (typeof data.access_token !== "string" || !data.access_token) {
        throw new Error("登录续期响应无效，请稍后重试");
      }
      saveAccountTokens({accessToken: data.access_token});
      return data.access_token;
    }).finally(() => {
      if (refreshingSession === pending) refreshingSession = null;
    });
    refreshingSession = pending;
  }
  return refreshingSession.promise;
}

client.interceptors.request.use((config) => {
  if (config._v2Retried && !isCurrentAccountSession(config._accountSession)) throw staleAccountRequest();
  config.baseURL = baseUrl();
  config._diagnosticStartedAt = Date.now();
  const {accessToken} = getAccountTokens();
  const screenRequest = config.headers?.["X-Classworks-Screen-Token"];
  const publicRequest = config.url?.startsWith("/api/v2/catalog/") || config.url?.startsWith("/api/v2/setup/") || [
    "/api/v2/publications/feed", "/accounts/oauth/providers", "/accounts/local/status",
    "/api/v2/setup/status", "/api/v2/classroom-screens/login",
  ].includes(config.url);
  if (!screenRequest && !publicRequest) assertScreenAccountContext();
  const nativeScreenRequest = screenRequest && config.url?.startsWith('/api/v2/npep/screen/');
  if (accessToken && !nativeScreenRequest && config.url !== "/accounts/oauth/exchange") config.headers.Authorization = `Bearer ${accessToken}`;
  else delete config.headers.Authorization;
  config._accountSession = accountSession();
  config._screenAccountContext = screenAccountContext();
  return config;
});

client.interceptors.response.use((response) => {
  if (response.config.url?.startsWith("/api/v2/npep/") && !response.config.headers?.["X-Classworks-Screen-Token"] && !isCurrentAccountSession(response.config._accountSession)) throw staleAccountRequest();
  if (!response.config.headers?.["X-Classworks-Screen-Token"]
    && response.config._screenAccountContext !== screenAccountContext()) throw staleAccountRequest();
  const responseType = response.config.responseType;
  if (responseType !== "blob" && responseType !== "arraybuffer" &&
    (/^text\/html(?:\s*;|$)/i.test(response.headers["content-type"] || "") ||
    typeof response.data === "string" && /^\s*<(?:!doctype\s+html|html\b)/i.test(response.data))) {
    const message = response.config.url === SETUP_STATUS_PATH ? INVALID_SETUP_STATUS : "收到网页，无法读取学校数据，请稍后重试。";
    throw invalidApiResponse(response, "API_RETURNED_HTML", message);
  }
  if (response.data?.success === false)
    throw invalidApiResponse(response, "API_RETURNED_FAILURE", "学校服务返回失败，请稍后重试。");
  const renewedToken = response.headers["x-new-access-token"];
  if (renewedToken && isCurrentAccountSession(response.config._accountSession)
    && response.config._accountSession.accessToken === getAccountTokens().accessToken) {
    saveAccountTokens({accessToken: renewedToken});
  }
  return response;
}, async (error) => {
  const original = error.config;
  const session = original?._accountSession;
  if (session && !isCurrentAccountSession(session)) return Promise.reject(staleAccountRequest());
  const accountAuthenticated = session?.accessToken && !original?.headers?.["X-Classworks-Screen-Token"]
    && !["/accounts/local/login", "/accounts/local/bootstrap", "/accounts/local/recover-owner", "/accounts/oauth/exchange"].includes(original?.url);
  if (error.response?.status === 401 && !original?._v2Retried && accountAuthenticated && session.refreshToken) {
    original._v2Retried = true;
    try {
      const token = getAccountTokens().accessToken !== session.accessToken
        ? getAccountTokens().accessToken : await refreshAccountToken(session);
      if (!isCurrentAccountSession(session)) throw staleAccountRequest();
      original.headers.Authorization = `Bearer ${token}`;
      return client(original);
    } catch (refreshError) {
      if (!isCurrentAccountSession(session)) return Promise.reject(staleAccountRequest());
      if ([401, 403].includes(refreshError.response?.status)) clearAccountTokens();
      // Propagate the refresh failure, not the original 401: temporary outages must
      // not be interpreted as an expired login by the store.
      return Promise.reject(refreshError);
    }
  }
  if (error.code !== "ERR_CANCELED" && !original?._diagnosticRecorded) {
    if (original) original._diagnosticRecorded = true;
    const status = Number(error.response?.status) || null;
    const endpoint = sanitizeDiagnosticEndpoint(original?.url);
    // 心跳包含更有用的大屏同步上下文，由 store 单独记录，避免同一故障重复两次。
    if (endpoint !== "/api/v2/classroom-screens/heartbeat" && !original?.url?.startsWith("/api/v2/npep/")) {
      recordDiagnosticEvent({
        category: "API",
        severity: !status || status >= 500 ? "ERROR" : "WARNING",
        code: error.response?.data?.code || error.code || (status ? `HTTP_${status}` : "NETWORK_ERROR"),
        message: describeApiError(error, "接口请求失败"),
        context: {
          method: String(original?.method || "GET").toUpperCase(),
          endpoint,
          status,
          durationMs: original?._diagnosticStartedAt ? Date.now() - original._diagnosticStartedAt : null,
          online: typeof navigator === "undefined" ? null : navigator.onLine,
        },
      });
    }
  }
  return Promise.reject(error);
});

export function describeApiError(error, fallback = "请求失败") {
  if (error?.response?.data?.code === "HOMEWORK_TRASH_HISTORY") {
    return "旧版本包含已删除的班组，无法直接恢复。请在作业回收站核对该班组。";
  }
  const data = error?.response?.data;
  const validation = data?.details?.errors?.[0];
  return validation?.message || data?.message || error?.message || fallback;
}

// Web uses administrator or screen credentials, never native device secrets.
// Short pairing codes are displayed transiently, never persisted here.
async function npepAdminRequest(method, path, {body, signal, params, version = "0.1", requestId = globalThis.crypto.randomUUID()} = {}) {
  const session = ["0.14", "0.15", "0.17"].includes(version) ? accountSession() : null;
  let response;
  try {
    response = await client.request({method, url: `/api/v2/npep${path}`, signal, params, timeout: 10000,
      headers: {"X-NPEP-Version": version, ...(method === "get" || version === "0.14" || version === "0.15" ? {"X-Request-Id": requestId} : {})},
      ...(body ? {data: {...body, requestId}} : {}),
    });
  } catch (error) {
    if (session && !isCurrentAccountSession(session)) throw staleAccountRequest();
    throw error;
  }
  if (session && !isCurrentAccountSession(session)) throw staleAccountRequest();
  const value = response.data;
  if (value?.protocolVersion !== version || value.requestId !== requestId || !Number.isFinite(Date.parse(value.serverTime)) || !value.data) {
    throw new Error("互联服务响应不兼容，请刷新后重试");
  }
  return value;
}
const npepSchoolPath = schoolId => `/schools/${encodeURIComponent(schoolId)}`;
const runtimePath = (school, device) => `${npepSchoolPath(school)}/devices/${encodeURIComponent(device)}`;
export const npepNoiseScheduleApi = {
  async screen(body, {signal} = {}) {
    const token = getClassroomScreenToken(), server = baseUrl();
    if (!token) throw new Error('大屏尚未绑定');
    const requestId = body?.requestId || globalThis.crypto.randomUUID();
    const response = await client.request({method:body?'post':'get',url:`/api/v2/npep/screen/noise-schedule${body?'/resume':''}`,timeout:8000,signal,
      headers:screenHeaders({'X-NPEP-Version':'0.7','X-Request-Id':requestId}),...(body?{data:{...body,requestId}}:{})});
    if (token !== getClassroomScreenToken() || server !== baseUrl()) throw staleAccountRequest();
    const v=response.data;
    if(v?.protocolVersion!=='0.7'||v.requestId!==requestId||!v.data) throw new Error('排程接口响应不兼容');
    return v.data;
  },
  management:(school,device,options)=>npepAdminRequest('get',`${runtimePath(school,device)}/noise-schedule`,{...options,version:'0.7'}),
  list: (school, termId, options) => npepAdminRequest('get', `${npepSchoolPath(school)}/noise-schedules`,
    {...options, version: '0.7', params: termId ? {termId} : {}}),
  preview: (school, body, options) => npepAdminRequest('post', `${npepSchoolPath(school)}/noise-schedules/preview`, {...options, version: '0.7', body}),
  save: (school, body, options) => npepAdminRequest('post', `${npepSchoolPath(school)}/noise-schedules`,
    {...options, version: '0.7', body, requestId: body.requestId}),
};
export const npepStudySettingsApi = {
  resume: (school, device, body, options) => npepAdminRequest('post', `${runtimePath(school, device)}/study-settings/resume`,
    {...options, version: '0.11', body, requestId: body.requestId}),
  management: (school, device, options) => npepAdminRequest('get', `${runtimePath(school, device)}/study-settings`, {...options, version: '0.10'}),
  list: (school, termId, options) => npepAdminRequest('get', `${npepSchoolPath(school)}/study-settings`,
    {...options, version: '0.10', params: termId ? {termId} : {}}),
  preview: (school, body, options) => npepAdminRequest('post', `${npepSchoolPath(school)}/study-settings/preview`,
    {...options, version: '0.10', body, requestId: body.requestId}),
  save: (school, body, options) => npepAdminRequest('post', `${npepSchoolPath(school)}/study-settings`,
    {...options, version: '0.10', body, requestId: body.requestId}),
};
export const npepNoiseDisplayApi = {
  async screen(body, {signal} = {}) {
    const token = getClassroomScreenToken(), server = baseUrl();
    if (!token) throw new Error('大屏尚未绑定');
    const requestId = body?.requestId || globalThis.crypto.randomUUID();
    const response = await client.request({method: body ? 'post' : 'get',
      url: `/api/v2/npep/screen/noise-display${body ? '/return' : ''}`, timeout: 8000, signal,
      headers: screenHeaders({'X-NPEP-Version': '0.8', 'X-Request-Id': requestId}),
      ...(body ? {data: {...body, requestId}} : {})});
    if (token !== getClassroomScreenToken() || server !== baseUrl()) throw staleAccountRequest();
    const value = response.data;
    if (value?.protocolVersion !== '0.8' || value.requestId !== requestId || !value.data)
      throw new Error('定时展示接口响应不兼容');
    return value.data;
  },
  settings: (school, termId, options) => npepAdminRequest('get', `${npepSchoolPath(school)}/noise-display-settings`,
    {...options, version: '0.8', params: termId ? {termId} : undefined}),
  saveSetting: (school, body, options) => npepAdminRequest('post', `${npepSchoolPath(school)}/noise-display-settings`,
    {...options, version: '0.8', body}),
};
export const npepNoiseDisplayPresenceApi = {
  async report(body, {signal} = {}) {
    const token = getClassroomScreenToken(), server = baseUrl();
    if (!token) throw new Error('大屏尚未绑定');
    const requestId = body.requestId || globalThis.crypto.randomUUID();
    const response = await client.post('/api/v2/npep/screen/noise-display/presence',
      {...body, requestId}, {timeout: 8000, signal,
        headers: screenHeaders({'X-NPEP-Version': '0.9', 'X-Request-Id': requestId})});
    if (token !== getClassroomScreenToken() || server !== baseUrl()) throw staleAccountRequest();
    const value = response.data;
    if (value?.protocolVersion !== '0.9' || value.requestId !== requestId || !value.data?.accepted)
      throw new Error('展示心跳接口响应不兼容');
    return value.data;
  },
};
export const npepNoiseManagementApi = {
  async stop(pin, status, {signal} = {}) {
    const token = getClassroomScreenToken(), server = baseUrl();
    if (!token) throw new Error('大屏尚未绑定');
    const requestId = globalThis.crypto.randomUUID();
    const response = await client.post('/api/v2/npep/screen/noise-management/commands', {
      requestId, command: {action: 'STOP', instanceId: status.instanceId, revision: status.revision,
        sessionId: status.sessionId, durationSeconds: 10800}, pin,
    }, {timeout: 8000, signal, headers: screenHeaders({'X-NPEP-Version': '0.8', 'X-Request-Id': requestId})});
    if (token !== getClassroomScreenToken() || server !== baseUrl()) throw staleAccountRequest();
    const value = response.data;
    if (value?.protocolVersion !== '0.8' || value.requestId !== requestId || !value.data)
      throw new Error('定时监测管理接口响应不兼容');
    return value.data;
  },
};
export const npepNoiseApi = {
  async screen(body, {signal} = {}) {
    const token = getClassroomScreenToken(), server = baseUrl();
    if (!token) throw new Error('大屏尚未绑定');
    const requestId = body?.requestId || globalThis.crypto.randomUUID();
    const response = await client.request({method: body ? 'post' : 'get',
      url: `/api/v2/npep/screen/noise${body ? '/commands' : ''}`, timeout: 8000, signal,
      headers: screenHeaders({'X-NPEP-Version': '0.6', 'X-Request-Id': requestId}),
      ...(body ? {data: {...body, requestId}} : {}),
    });
    if (token !== getClassroomScreenToken() || server !== baseUrl()) throw staleAccountRequest();
    const value = response.data;
    if (value?.protocolVersion !== '0.6' || value.requestId !== requestId || !value.data) throw new Error('噪音接口响应不兼容');
    return value.data;
  },
  management: (school, device, options) => npepAdminRequest('get', `${runtimePath(school, device)}/noise`, {...options, version: '0.6'}),
};
export const npepRuntimeApi = {
  status: (school, device, options) => npepAdminRequest("get", `${runtimePath(school, device)}/runtime-status`, {...options, version: "0.4"}),
  operations: (school, device, options) => npepAdminRequest("get", `${runtimePath(school, device)}/runtime-operations`, {...options, version: "0.4"}),
  create: (school, device, body, options) => npepAdminRequest("post", `${runtimePath(school, device)}/runtime-operations`, {...options, version: "0.4", body}),
  cancel: (school, device, operation, options) => npepAdminRequest("post", `${runtimePath(school, device)}/runtime-operations/${encodeURIComponent(operation)}/cancel`, {...options, version: "0.4", body: {}}),
};
const examPlanPath = (school, device) => `${runtimePath(school, device)}/exam-plans`;
export const npepExamPlanApi = {
  status: (school, device, options) => npepAdminRequest('get', examPlanPath(school, device), {...options, version: '0.5'}),
  create: (school, device, body, options) => npepAdminRequest('post', examPlanPath(school, device), {...options, version: '0.5', body}),
  start: (school, device, operation, body, options) => npepAdminRequest('post', `${examPlanPath(school, device)}/${encodeURIComponent(operation)}/start`, {...options, version: '0.5', body}),
  cancel: (school, device, operation, options) => npepAdminRequest('post', `${examPlanPath(school, device)}/${encodeURIComponent(operation)}/cancel`, {...options, version: '0.5', body: {}}),
};
export const npepAdminApi = {
  studySessions: (school, options) => npepAdminRequest("get", `${npepSchoolPath(school)}/study-sessions`, {...options,version:"0.17"}),
  classManagement: (school,binding,options) => npepAdminRequest('get',`${npepSchoolPath(school)}/class-management/${encodeURIComponent(binding)}`,{...options,version:'0.16'}),
  setClassManagement: (school,binding,body,options) => npepAdminRequest('post',`${npepSchoolPath(school)}/class-management/${encodeURIComponent(binding)}`,{...options,version:'0.16',body,requestId:body.requestId}),
  equipment: (school,device,options) => npepAdminRequest('get',`${npepSchoolPath(school)}/devices/${encodeURIComponent(device)}/equipment`,{...options,version:'0.16'}),
  setEquipment: (school,device,body,options) => npepAdminRequest('post',`${npepSchoolPath(school)}/devices/${encodeURIComponent(device)}/equipment`,{...options,version:'0.16',body,requestId:body.requestId}),
  overview: (schoolId, options) => npepAdminRequest('get', `${npepSchoolPath(schoolId)}/device-overview`, options),
  previewPairingAccessBatch: (schoolId, body, options) => npepAdminRequest('post', `${npepSchoolPath(schoolId)}/pairing-access/preview`, {...options, body, requestId: body.requestId}),
  setPairingAccessBatch: (schoolId, body, options) => npepAdminRequest('post', `${npepSchoolPath(schoolId)}/pairing-access/batch`, {...options, body, requestId: body.requestId}),
  pairingAccess: (schoolId, options) => npepAdminRequest('get', `${npepSchoolPath(schoolId)}/pairing-access`, options),
  setPairingAccess: (schoolId, bindingId, body, options) => npepAdminRequest('post', `${npepSchoolPath(schoolId)}/screen-bindings/${encodeURIComponent(bindingId)}/pairing-access`, {...options, body, requestId: body.requestId}),
  info: options => npepAdminRequest("get", "/info", options),
  devices: (schoolId, options) => npepAdminRequest("get", `${npepSchoolPath(schoolId)}/devices`, options),
  resolve: (schoolId, userCode, options) => npepAdminRequest("post", `${npepSchoolPath(schoolId)}/pairings/resolve`, {...options, body: {userCode}}),
  approve: (schoolId, pairingId, screenBindingId, options) => npepAdminRequest("post", `${npepSchoolPath(schoolId)}/pairings/${encodeURIComponent(pairingId)}/approve`, {...options, body: {screenBindingId, capabilities: ["device.status"]}}),
  cancel: (schoolId, pairingId, options) => npepAdminRequest("post", `${npepSchoolPath(schoolId)}/pairings/${encodeURIComponent(pairingId)}/cancel`, {...options, body: {}}),
  revoke: (schoolId, device, options) => npepAdminRequest("post", `${npepSchoolPath(schoolId)}/devices/${encodeURIComponent(device.deviceId)}/revoke`, {...options, body: {expectedBindingRevision: device.bindingRevision}}),
};

export const npepScreenPairingApi = {
  async request(body, {signal} = {}) {
    const token = getClassroomScreenToken(), server = baseUrl();
    if (!token) throw new Error('请先登录班级大屏');
    const requestId = body?.requestId || globalThis.crypto.randomUUID();
    const response = await client.request({method: body ? 'post' : 'get', url: '/api/v2/npep/screen/pairing', signal, timeout: 10000,
      headers: screenHeaders({'X-NPEP-Version': '0.1', 'X-Request-Id': requestId}), ...(body ? {data: {...body, requestId}} : {})});
    if (token !== getClassroomScreenToken() || server !== baseUrl()) throw staleAccountRequest();
    const value = response.data;
    if (value?.protocolVersion !== '0.1' || value.requestId !== requestId || !Number.isFinite(Date.parse(value.serverTime)) || !value.data) throw new Error('配对服务响应不兼容');
    const data = value.data;
    const compatible = body
      ? /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/.test(data.userCode) && data.state === 'READY' && Number.isFinite(Date.parse(data.expiresAt))
      : typeof data.enabled === 'boolean' && typeof data.occupied === 'boolean' &&
        ['screenBindingId', 'schoolName', 'administrativeClassName', 'screenBindingName'].every(key => typeof data[key] === 'string' && data[key].length > 0);
    if (!compatible) throw new Error('配对服务响应不兼容');
    return {...value.data, serverTime: value.serverTime, origin: new URL(server, window.location.href).origin};
  },
};

export async function getOAuthProviders() {
  return unwrap(await client.get("/accounts/oauth/providers"));
}

export async function getLocalAuthStatus() {
  return unwrap(await client.get("/accounts/local/status"));
}

export async function loginWithSchoolAccount({schoolCode, username, password}, isCurrent = () => true) {
  const version = accountSessionVersion;
  const context = screenAccountContext();
  assertScreenAccountContext(context);
  const {getVisitorId} = await import("@/utils/visitorId");
  const deviceId = await getVisitorId();
  assertScreenAccountContext(context);
  if (!isCurrent() || version !== accountSessionVersion) throw staleAccountRequest();
  const result = unwrap(await client.post("/accounts/local/login", {
    schoolCode,
    username,
    password,
  }, {headers: {"X-Classworks-Device-ID": deviceId}}));
  assertScreenAccountContext(context);
  if (!isCurrent() || version !== accountSessionVersion) throw staleAccountRequest();
  saveAccountTokens({
    accessToken: result.access_token,
    refreshToken: result.refresh_token,
  });
  return result.account;
}

export async function bootstrapSchoolAdministrator(input) {
  const result = unwrap(await client.post("/accounts/local/bootstrap", input));
  saveAccountTokens({
    accessToken: result.access_token,
    refreshToken: result.refresh_token,
  });
  return result.account;
}

export async function recoverSchoolOwner(input) {
  return unwrap(await client.post("/accounts/local/recover-owner", input));
}

export async function startOAuthLogin(provider, returnPath = "/") {
  assertScreenAccountContext();
  const context = screenAccountContext();
  const verifier = createOAuthVerifier();
  const challenge = await oauthChallenge(verifier);
  assertScreenAccountContext(context);
  sessionStorage.setItem(OAUTH_VERIFIER_KEY, verifier);
  sessionStorage.setItem(OAUTH_SCREEN_CONTEXT_KEY, screenAccountContext());
  sessionStorage.setItem(OAUTH_RETURN_KEY, returnPath);
  const redirectUri = `${window.location.origin}${returnPath}`;
  window.location.assign(
    `${baseUrl()}/accounts/oauth/${encodeURIComponent(provider)}?redirect_uri=${encodeURIComponent(redirectUri)}&handoff_challenge=${challenge}`,
  );
}

function trashEndpoint(mode) {
  return mode === "screen" ? "/api/v2/classroom-screens/publications" : "/api/v2/publications";
}

export const classworksV2Api = {
  async trashList(mode, workspaceId) {
    return unwrap(await client.get(trashEndpoint(mode) + "/trash", {
      headers: mode === "screen" ? screenHeaders() : {}, params: {workspaceId},
    }));
  },
  async trashReceipt(mode, requestId) {
    return unwrap(await client.get(trashEndpoint(mode) + "/trash-requests/" + encodeURIComponent(requestId), {
      headers: mode === "screen" ? screenHeaders() : {},
    }));
  },
  async changeTrash(mode, operation, reviewToken) {
    const {action, publicationId, trashId, subjectId, boardDate, workspaceId, clientRequestId, revision} = operation;
    const remove = action === "TRASH";
    const route = remove ? "/" + encodeURIComponent(publicationId) + "/trash"
      : "/trash/" + encodeURIComponent(trashId) + "/restore";
    const headers = {"If-Match": JSON.stringify(String(revision))};
    return unwrap(await client.post(trashEndpoint(mode) + route, {
      workspaceId, clientRequestId, ...(remove ? {subjectId, boardDate} : {reviewToken}),
    }, {headers: mode === "screen" ? screenHeaders(headers) : headers}));
  },
  async schools({signal} = {}) {
    return readList(await client.get("/api/v2/catalog/schools", {signal}), "学校列表");
  },
  async currentTerm(schoolId) {
    return readExpected(await client.get("/api/v2/catalog/terms/current", {params: {schoolId}}), "当前学期", hasId);
  },
  async grades(termId) {
    return readList(await client.get("/api/v2/catalog/grades", {params: {termId}}), "年级列表");
  },
  async subjects(schoolId) {
    return readList(await client.get("/api/v2/catalog/subjects", {params: {schoolId}}), "学科列表");
  },
  async publicSchoolHomeworkSettings(schoolId) {
    return unwrap(await client.get(`/api/v2/catalog/schools/${schoolId}/homework-settings`));
  },
  async workspaces(params) {
    return readList(await client.get("/api/v2/catalog/workspaces", {params}), "教学空间列表");
  },
  async courseOptions(administrativeClassId) {
    const response = await client.get(
      `/api/v2/catalog/administrative-classes/${administrativeClassId}/course-options`,
    );
    return readExpected(response, "走班选项", value =>
      value?.administrativeClass?.id === administrativeClassId && Array.isArray(value.subjects) &&
      value.subjects.every(item => hasId(item?.subject) && Array.isArray(item.courseGroups) && item.courseGroups.every(hasId)));
  },
  async validateStudentSelection(administrativeClassId, input) {
    return unwrap(await client.post(
      `/api/v2/catalog/administrative-classes/${administrativeClassId}/student-selection/validate`,
      input,
    ));
  },
  async feed(workspaceIds, boardDate, {isCurrent = () => true, signal, studentIndex = false} = {}) {
    const server = baseUrl();
    return splitPreparationFeed(await completePublicationFeed(async page => unwrap(await client.get("/api/v2/publications/feed", {
      params: {workspaceIds: workspaceIds.join(","), boardDate, includePreparations: true,
        ...(studentIndex ? {studentView: "summary"} : {}), ...page},
      signal,
    })), {isCurrent: () => !signal?.aborted && isCurrent() && baseUrl() === server}), boardDate);
  },
  async studentFeedDetails(workspaceIds, boardDate, ids, signal) {
    return unwrap(await client.get("/api/v2/publications/feed", {
      params: {workspaceIds: workspaceIds.join(","), boardDate, detailIds: ids.join(",")}, signal,
    }));
  },
  async publicationWeek(workspaceIds, params, {screen = false, signal} = {}) {
    return unwrap(await client.get(screen ? "/api/v2/classroom-screens/feed" : "/api/v2/publications/feed", {
      params: {...params, ...(screen ? {} : {workspaceIds: workspaceIds.join(",")})},
      ...(screen ? {headers: screenHeaders()} : {}), signal,
    }));
  },
  async homeworkCorrections(id, workspaceIds, params, {screen = false, signal} = {}) {
    return unwrap(await client.get(`${screen ? "/api/v2/classroom-screens" : "/api/v2/publications"}/feed/${encodeURIComponent(id)}/corrections`, {
      params: {...params, ...(screen ? {} : {workspaceIds: workspaceIds.join(",")})},
      ...(screen ? {headers: screenHeaders()} : {}), signal,
    }));
  },
  async profile({signal} = {}) {
    return readExpected(await client.get("/accounts/profile", {signal}), "账号资料", hasId);
  },
  async logout() {
    return unwrap(await client.post("/accounts/logout"));
  },
  async changeLocalPin(input) {
    return unwrap(await client.post("/accounts/local/change-pin", input));
  },
  async homeworkTemplates() {
    return unwrap(await client.get("/accounts/preferences/homework-templates"));
  },
  async createHomeworkTemplate(input) {
    return unwrap(await client.post("/accounts/preferences/homework-templates", input));
  },
  async updateHomeworkTemplate(id, input) {
    return unwrap(await client.put(`/accounts/preferences/homework-templates/${encodeURIComponent(id)}`, input));
  },
  async deleteHomeworkTemplate(id, expectedRevision) {
    return unwrap(await client.delete(`/accounts/preferences/homework-templates/${encodeURIComponent(id)}`, {data: {expectedRevision}}));
  },
  async teacherTargetPreferences() {
    return unwrap(await client.get("/accounts/preferences/teacher-targets"));
  },
  async saveTeacherTargetPreferences(preferences, {expectedRevision} = {}) {
    const payload = Number.isSafeInteger(expectedRevision)
      ? {preferences, expectedRevision}
      : {preferences};
    return unwrap(await client.put("/accounts/preferences/teacher-targets", payload));
  },
  async myWorkspaces() {
    return readList(await client.get("/api/v2/me/workspaces"), "任课空间列表",
      membership => hasId(membership?.workspace) && hasId(membership.workspace.term?.school));
  },
  async mySchools({signal} = {}) {
    // 权限上下文不能复用浏览器、代理或旧版 Service Worker 的缓存。
    // 时间戳也保证首次升级到新缓存策略前，旧 SW 不会命中历史响应。
    return readList(await client.get("/api/v2/me/schools", {
      signal,
      params: {_permissionsAt: Date.now()},
    }), "所在学校列表", membership => hasId(membership?.school));
  },
  async loginClassroomScreen(input) {
    const response = await client.post("/api/v2/classroom-screens/login", input);
    const result = readExpected(response, "大屏登录", value => typeof value?.token === "string" && Boolean(value.token.trim()));
    saveClassroomScreenToken(result.token);
    return result;
  },
  async unlockClassroomScreen(pin) {
    return unwrap(await client.post(
      "/api/v2/classroom-screens/unlock",
      {pin},
      {headers: screenHeaders()},
    ));
  },
  async classroomScreenSession() {
    return readExpected(await client.get("/api/v2/classroom-screens/session", {
      headers: screenHeaders(),
    }), "大屏绑定", isScreenSession);
  },
  async classroomScreenHeartbeat(status) {
    return unwrap(await client.post("/api/v2/classroom-screens/heartbeat", status, {
      headers: screenHeaders(),
    }));
  },
  async acknowledgeClassroomScreenCommand(commandId, input) {
    return unwrap(await client.post(
      `/api/v2/classroom-screens/commands/${commandId}/ack`,
      input,
      {headers: screenHeaders()},
    ));
  },
  async classroomScreenFeed(boardDate, {isCurrent = () => true, signal} = {}) {
    const server = baseUrl(), token = getClassroomScreenToken();
    return splitPreparationFeed(await completePublicationFeed(async page => unwrap(await client.get("/api/v2/classroom-screens/feed", {
      params: {boardDate, includePreparations: true, ...page},
      headers: screenHeaders(), signal,
    })), {isCurrent: () => !signal?.aborted && isCurrent() && baseUrl() === server && getClassroomScreenToken() === token}), boardDate);
  },
  async acknowledgeScreenNotifications(items) {
    return unwrap(await client.post(
      "/api/v2/classroom-screens/notification-deliveries",
      {items},
      {headers: screenHeaders()},
    ));
  },
  async copyClassroomScreenBoard(sourceBoardDate, targetBoardDate) {
    return unwrap(await client.post(
      "/api/v2/classroom-screens/board/copy",
      {sourceBoardDate, targetBoardDate},
      {headers: screenHeaders()},
    ));
  },
  async classroomStudents() {
    const response = await client.get("/api/v2/classroom-screens/students", {
      headers: screenHeaders(),
    });
    const students = unwrap(response);
    Object.defineProperty(students, "rosterRevision", {value: response.data.rosterRevision || null});
    return students;
  },
  async replaceClassroomStudents(students, expectedRevision) {
    const response = await client.put(
      "/api/v2/classroom-screens/students",
      {students, expectedRevision},
      {headers: screenHeaders()},
    );
    const saved = unwrap(response);
    Object.defineProperty(saved, "rosterRevision", {value: response.data.rosterRevision || null});
    return saved;
  },
  async managedClassRoster(schoolId, classId) {
    return unwrap(await client.get(`/api/v2/admin/schools/${schoolId}/administrative-classes/${classId}/students`));
  },
  async saveManagedClassRoster(schoolId, classId, students, expectedRevision) {
    return unwrap(await client.put(`/api/v2/admin/schools/${schoolId}/administrative-classes/${classId}/students`, {students, expectedRevision}));
  },
  async classroomAttendance(date) {
    return unwrap(await client.get(`/api/v2/classroom-screens/attendance/${date}`, {
      headers: screenHeaders(),
    }));
  },
  async saveClassroomAttendance(date, attendance) {
    return unwrap(await client.put(
      `/api/v2/classroom-screens/attendance/${date}`,
      attendance,
      {headers: screenHeaders()},
    ));
  },
  async createScreenPublication(input) {
    return unwrap(await client.post("/api/v2/classroom-screens/publications", input, {
      headers: screenHeaders(),
    }));
  },
  async updateScreenPublication(publication, input) {
    return unwrap(await client.patch(
      `/api/v2/classroom-screens/publications/${publication.id}`,
      input,
      {headers: screenHeaders({"If-Match": `"${publication.revision}"`})},
    ));
  },
  async screenPublication(publicationId) {
    return unwrap(await client.get(
      `/api/v2/classroom-screens/publications/${publicationId}`,
      {headers: screenHeaders()},
    ));
  },
  async screenPublicationRevisions(publicationId, page) {
    return unwrap(await client.get(
      `/api/v2/classroom-screens/publications/${publicationId}/revisions`,
      {headers: screenHeaders(), params: page},
    ));
  },
  async restoreScreenPublication(publication, sourceRevision) {
    return unwrap(await client.post(
      `/api/v2/classroom-screens/publications/${publication.id}/restore`,
      {sourceRevision},
      {headers: screenHeaders({"If-Match": `"${publication.revision}"`})},
    ));
  },
  async organizationTemplate() {
    return unwrap(await client.get("/api/v2/admin/organization/template"));
  },
  async importOrganization(organization, dryRun = true) {
    return unwrap(await client.post("/api/v2/admin/organization/import", organization, {
      params: {dryRun},
    }));
  },
  async archivedOrganizationCatalog(schoolId, termId) {
    return unwrap(await client.get(`/api/v2/admin/schools/${encodeURIComponent(schoolId)}/organization-import`, {
      params: {termId, archivedCorrection: true},
    }));
  },
  async previewArchivedOrganization(schoolId, draft) {
    return unwrap(await client.post(`/api/v2/admin/schools/${encodeURIComponent(schoolId)}/organization-import/preview`, draft));
  },
  async commitArchivedOrganization(schoolId, draft) {
    return unwrap(await client.post(`/api/v2/admin/schools/${encodeURIComponent(schoolId)}/organization-import`, draft));
  },
  async archivedOrganizationReceipt(schoolId, requestId) {
    return unwrap(await client.get(
      `/api/v2/admin/schools/${encodeURIComponent(schoolId)}/organization-import/receipts/${encodeURIComponent(requestId)}`,
    ));
  },
  async workspaceMemberships(schoolId, termId) {
    return unwrap(await client.get(
      `/api/v2/admin/schools/${schoolId}/workspace-memberships`,
      {params: termId ? {termId} : {}},
    ));
  },
  async managedAcademicStructure(schoolId, termId) {
    return unwrap(await client.get(
      `/api/v2/admin/schools/${schoolId}/academic-structure`,
      {params: {termId}},
    ));
  },
  async managedSchoolProfile(schoolId) {
    return unwrap(await client.get(`/api/v2/admin/schools/${schoolId}/profile`));
  },
  async updateManagedSchoolProfile(schoolId, input) {
    return unwrap(await client.patch(`/api/v2/admin/schools/${schoolId}/profile`, input));
  },
  async previewManagedSchoolProfile(schoolId, input) {
    return unwrap(await client.post(`/api/v2/admin/schools/${schoolId}/profile/preview`, input));
  },
  async managedSchoolProfileReceipt(schoolId, requestId) {
    return unwrap(await client.get(`/api/v2/admin/schools/${schoolId}/profile/requests/${encodeURIComponent(requestId)}`));
  },
  async createManagedSubject(schoolId, input) {
    return unwrap(await client.post(`/api/v2/admin/schools/${schoolId}/subjects`, input));
  },
  async updateManagedSubject(schoolId, subjectId, input) {
    return unwrap(await client.patch(`/api/v2/admin/schools/${schoolId}/subjects/${subjectId}`, input));
  },
  async createManagedGrade(schoolId, input) {
    return unwrap(await client.post(`/api/v2/admin/schools/${schoolId}/grades`, input));
  },
  async updateManagedGrade(schoolId, gradeId, input) {
    return unwrap(await client.patch(`/api/v2/admin/schools/${schoolId}/grades/${gradeId}`, input));
  },
  async createManagedAdministrativeClass(schoolId, input) {
    return unwrap(await client.post(`/api/v2/admin/schools/${schoolId}/administrative-classes`, input));
  },
  async createManagedAdministrativeClassesBatch(schoolId, input) {
    return unwrap(await client.post(
      `/api/v2/admin/schools/${schoolId}/administrative-classes/batch`,
      input,
    ));
  },
  async updateManagedAdministrativeClass(schoolId, administrativeClassId, input) {
    return unwrap(await client.patch(
      `/api/v2/admin/schools/${schoolId}/administrative-classes/${administrativeClassId}`,
      input,
    ));
  },
  async workspaceChangeImpact(schoolId, workspaceId) {
    return unwrap(await client.get(
      `/api/v2/admin/schools/${schoolId}/workspaces/${workspaceId}/change-impact`,
    ));
  },
  async teachingRelationships(schoolId, termId, gradeId = "") {
    return unwrap(await client.get(
      `/api/v2/admin/schools/${schoolId}/teaching-relationships`,
      {params: {termId, ...(gradeId ? {gradeId} : {})}},
    ));
  },
  async staffResponsibilities(schoolId, termId) {
    return unwrap(await client.get(
      `/api/v2/admin/schools/${schoolId}/staff-responsibilities`,
      {params: {termId}},
    ));
  },
  async saveGradeLeadership(schoolId, input) {
    return unwrap(await client.put(`/api/v2/admin/schools/${schoolId}/grade-leaderships`, input));
  },
  async removeGradeLeadership(schoolId, leadershipId) {
    return unwrap(await client.delete(
      `/api/v2/admin/schools/${schoolId}/grade-leaderships/${leadershipId}`,
    ));
  },
  async saveClassLeadership(schoolId, input) {
    return unwrap(await client.put(`/api/v2/admin/schools/${schoolId}/class-leaderships`, input));
  },
  async removeClassLeadership(schoolId, leadershipId) {
    return unwrap(await client.delete(
      `/api/v2/admin/schools/${schoolId}/class-leaderships/${leadershipId}`,
    ));
  },
  async staffResponsibilityPolicy(schoolId, termId) {
    return unwrap(await client.get(`/api/v2/admin/schools/${schoolId}/staff-responsibility-policy`, {params: {termId}}));
  },
  async previewStaffResponsibilityPolicy(schoolId, input) {
    return unwrap(await client.post(`/api/v2/admin/schools/${schoolId}/staff-responsibility-policy/preview`, input));
  },
  async staffResponsibilityPolicyReceipt(schoolId, requestId) {
    return unwrap(await client.get(`/api/v2/admin/schools/${schoolId}/staff-responsibility-policy/receipts/${requestId}`));
  },
  async updateStaffResponsibilityPolicy(schoolId, input) {
    return unwrap(await client.put(
      `/api/v2/admin/schools/${schoolId}/staff-responsibility-policy`,
      input,
    ));
  },
  async saveTeachingAssignment(schoolId, input) {
    return unwrap(await client.put(
      `/api/v2/admin/schools/${schoolId}/teaching-assignments`,
      input,
    ));
  },
  async saveTeachingAssignmentsBulk(schoolId, input) {
    return unwrap(await client.put(
      `/api/v2/admin/schools/${schoolId}/teaching-assignments/bulk`,
      input,
    ));
  },
  async removeTeachingAssignment(schoolId, assignmentId) {
    return unwrap(await client.delete(
      `/api/v2/admin/schools/${schoolId}/teaching-assignments/${assignmentId}`,
    ));
  },
  async replaceAdministrativeClassSubjectRules(schoolId, administrativeClassId, input) {
    return unwrap(await client.put(
      `/api/v2/admin/schools/${schoolId}/administrative-classes/${administrativeClassId}/subject-rules`,
      input,
    ));
  },
  async classSubjectRules(schoolId, administrativeClassId, termId) {
    return unwrap(await client.get(
      `/api/v2/admin/schools/${schoolId}/administrative-classes/${administrativeClassId}/subject-rules`, {params: {termId}},
    ));
  },
  async previewClassSubjectRules(schoolId, administrativeClassId, input) {
    return unwrap(await client.post(
      `/api/v2/admin/schools/${schoolId}/administrative-classes/${administrativeClassId}/subject-rules/preview`, input,
    ));
  },
  async classSubjectRuleReceipt(schoolId, administrativeClassId, requestId) {
    return unwrap(await client.get(
      `/api/v2/admin/schools/${schoolId}/administrative-classes/${administrativeClassId}/subject-rules/receipts/${requestId}`,
    ));
  },
  async createManagedCourseGroup(schoolId, input) {
    return unwrap(await client.post(`/api/v2/admin/schools/${schoolId}/course-groups`, input));
  },
  async updateManagedCourseGroup(schoolId, courseGroupId, input) {
    return unwrap(await client.patch(
      `/api/v2/admin/schools/${schoolId}/course-groups/${courseGroupId}`,
      input,
    ));
  },
  async importWorkspaceMemberships(input, dryRun = true) {
    return unwrap(await client.post("/api/v2/admin/workspace-memberships/import", input, {
      params: {dryRun},
    }));
  },
  async importLocalTeachers(input, dryRun = true) {
    return unwrap(await client.post("/api/v2/admin/local-teachers/import", input, {
      params: {dryRun},
    }));
  },
  async localAccounts(schoolId) {
    return unwrap(await client.get(`/api/v2/admin/schools/${schoolId}/local-accounts`));
  },
  async createLocalAdministrator(schoolId, input) {
    return unwrap(await client.post(`/api/v2/admin/schools/${schoolId}/local-admins`, input));
  },
  async updateLocalAccount(schoolId, accountId, input) {
    return unwrap(await client.patch(
      `/api/v2/admin/schools/${schoolId}/local-accounts/${accountId}`,
      input,
    ));
  },
  async deactivateLocalAccount(schoolId, accountId) {
    return unwrap(await client.delete(
      `/api/v2/admin/schools/${schoolId}/local-accounts/${accountId}`,
    ));
  },
  async classroomScreens(schoolId, {signal} = {}) {
    return unwrap(await client.get(`/api/v2/admin/schools/${schoolId}/classroom-screens`, {signal}));
  },
  async issueClassroomScreenCommand(schoolId, bindingId, type, payload = undefined) {
    return unwrap(await client.post(
      `/api/v2/admin/schools/${schoolId}/classroom-screens/${bindingId}/commands`,
      {type, payload},
    ));
  },
  async auditLogs(schoolId, params = {}, signal) {
    return unwrap(await client.get(`/api/v2/admin/schools/${schoolId}/audit-logs`, {params, signal}));
  },
  async schoolMigrationReadiness(schoolId, {signal} = {}) {
    return unwrap(await client.get(`/api/v2/admin/schools/${schoolId}/migration/readiness`, {
      signal, timeout: 120000,
    }));
  },
  async beginSchoolMigrationReauthentication(schoolId, requestId, {signal} = {}) {
    const started = unwrap(await client.post(`/api/v2/admin/schools/${schoolId}/migration/reauth`, {requestId}, {signal}));
    if (!/^[A-Za-z0-9_-]{43}$/.test(started?.reauthId) || started.browserPath !== `accounts/oauth/migration/${started.reauthId}`)
      throw new Error("服务器返回的迁移认证地址无效");
    return {...started, uri: new URL(started.browserPath, `${baseUrl()}/`).href};
  },
  async schoolMigrationReauthenticationState(schoolId, reauthId, {signal} = {}) {
    return unwrap(await client.get(`/api/v2/admin/schools/${schoolId}/migration/reauth/${encodeURIComponent(reauthId)}`, {signal}));
  },
  async exportSchoolMigration(schoolId, input, {signal} = {}) {
    try {
      const response = await client.post(`/api/v2/admin/schools/${schoolId}/migration/export`, input, {
        signal, responseType: "blob",
        timeout: 180000,
      });
      const mediaType = response.headers["content-type"]?.split(";")[0].trim().toLowerCase();
      if (mediaType !== "application/vnd.npclassworks.transfer+json" || !response.data || response.data.size === 0) {
        throw invalidApiResponse(response, "INVALID_MIGRATION_PACKAGE", "学校迁移包返回异常，未保存文件，请稍后重试。");
      }
      const disposition = response.headers["content-disposition"] || "";
      const filename = disposition.match(/filename="([^"]+)"/)?.[1] || `NPClassworks-${Date.now()}.npcw-transfer`;
      return {blob: response.data, filename};
    } catch (error) {
      const BlobConstructor = globalThis.Blob;
      if (BlobConstructor
        && error.response?.data instanceof BlobConstructor
        && error.response.data.type.includes("json")) {
        try {
          error.response.data = JSON.parse(await error.response.data.text());
        } catch {
          // Keep the original network error when a proxy returned malformed JSON.
        }
      }
      throw error;
    }
  },
  async schoolHomeworkSettings(schoolId) {
    return unwrap(await client.get(`/api/v2/admin/schools/${schoolId}/homework-settings`));
  },
  async updateSchoolHomeworkSettings(schoolId, input) {
    return unwrap(await client.put(`/api/v2/admin/schools/${schoolId}/homework-settings`, input));
  },
  async schoolHomeworkSettingsReceipt(schoolId, requestId) {
    return unwrap(await client.get(`/api/v2/admin/schools/${schoolId}/homework-settings/receipts/${requestId}`));
  },
  async createClassroomScreenAccount(schoolId, input) {
    return unwrap(await client.post(
      `/api/v2/admin/schools/${schoolId}/classroom-screen-accounts`,
      input,
    ));
  },
  async updateClassroomScreenAccount(schoolId, bindingId, input) {
    return unwrap(await client.patch(
      `/api/v2/admin/schools/${schoolId}/classroom-screens/${bindingId}`,
      input,
    ));
  },
  async resetClassroomScreenDevice(schoolId, bindingId) {
    return unwrap(await client.post(
      `/api/v2/admin/schools/${schoolId}/classroom-screens/${bindingId}/reset-device`,
    ));
  },
  async schoolMembers(schoolId) {
    return unwrap(await client.get(`/api/v2/admin/schools/${schoolId}/members`));
  },
  async managementOverview(schoolId, termId, {signal} = {}) {
    const session = accountSession();
    const result = unwrap(await client.get(`/api/v2/admin/schools/${encodeURIComponent(schoolId)}/management-overview`, {
      signal, params: {termId, _permissionsAt: Date.now()},
    }));
    if (!isCurrentAccountSession(session)) throw staleAccountRequest();
    if (result?.school?.id !== schoolId || result?.term?.id !== termId || !result.summary || !Array.isArray(result.diagnostics))
      throw new Error("服务器未返回原学校和学期的总览，请重新核对。");
    return result;
  },
  async setTermStatus(termId, status) {
    return unwrap(await client.post(`/api/v2/admin/terms/${termId}/status`, {status}));
  },
  async previewTermStatus(schoolId, termId, input) {
    return unwrap(await client.post(`/api/v2/admin/schools/${schoolId}/term-preparation/terms/${termId}/status-preview`, input));
  },
  async commitTermStatus(schoolId, termId, input) {
    return unwrap(await client.post(`/api/v2/admin/schools/${schoolId}/term-preparation/terms/${termId}/status`, input));
  },
  async termStatusReceipt(schoolId, requestId) {
    return unwrap(await client.get(`/api/v2/admin/schools/${schoolId}/term-preparation/status-receipts/${requestId}`));
  },
  async cloneTerm(termId, input) {
    return unwrap(await client.post(`/api/v2/admin/terms/${termId}/clone`, input));
  },
  async previewTermTransition(termId, input) {
    return unwrap(await client.post(`/api/v2/admin/terms/${termId}/transition/preview`, input));
  },
  async createTermTransition(termId, input) {
    return unwrap(await client.post(`/api/v2/admin/terms/${termId}/transition`, input));
  },
  async termTransitionReadiness(termId) {
    return unwrap(await client.get(`/api/v2/admin/terms/${termId}/transition-readiness`));
  },
  async activateTermTransition(termId, input = {}) {
    return unwrap(await client.post(`/api/v2/admin/terms/${termId}/activate`, input));
  },
  async removeWorkspaceMember(workspaceId, accountId) {
    await client.delete(`/api/v2/admin/workspaces/${workspaceId}/members/${accountId}`);
  },
  async removeWorkspaceInvitation(workspaceId, invitationId) {
    await client.delete(`/api/v2/admin/workspaces/${workspaceId}/invitations/${invitationId}`);
  },
  async publications(params = {}) {
    return unwrap(await client.get("/api/v2/publications", {params}));
  },
  async actionRequiredPublications(params = {}) {
    return unwrap(await client.get("/api/v2/publications/action-required", {params}));
  },
  async createPublication(input) {
    return unwrap(await client.post("/api/v2/publications", input));
  },
  async publicationReceipt(clientRequestId) {
    return unwrap(await client.get(`/api/v2/publications/receipts/${encodeURIComponent(clientRequestId)}`));
  },
  async publication(id) {
    return unwrap(await client.get(`/api/v2/publications/${id}`));
  },
  async publicationRevisions(id, page) {
    return unwrap(await client.get(`/api/v2/publications/${id}/revisions`, {params: page}));
  },
  async notificationScreenDeliveries(id) {
    return unwrap(await client.get(`/api/v2/publications/${id}/screen-deliveries`));
  },
  async certifyPublication(publication) {
    return unwrap(await client.post(
      `/api/v2/publications/${publication.id}/certify`,
      {},
      {headers: {"If-Match": `"${publication.revision}"`}},
    ));
  },
  async restorePublication(publication, sourceRevision) {
    return unwrap(await client.post(
      `/api/v2/publications/${publication.id}/restore`,
      {sourceRevision},
      {headers: {"If-Match": `"${publication.revision}"`}},
    ));
  },
  async updatePublication(id, revision, input) {
    return unwrap(await client.patch(`/api/v2/publications/${id}`, input, {
      headers: {"If-Match": `"${revision}"`},
    }));
  },
  async withdrawPublication(id, revision) {
    return unwrap(await client.post(`/api/v2/publications/${id}/withdraw`, {}, {
      headers: {"If-Match": `"${revision}"`},
    }));
  },
  async clonePublication(id, input = {}) {
    return unwrap(await client.post(`/api/v2/publications/${id}/clone`, input));
  },
};

export default client;

export const npepSeatingApi = {
  catalog: (school, termId, options) => npepAdminRequest('get', `${npepSchoolPath(school)}/seating/catalog`, {...options, version: '0.14', params: termId ? {termId} : {}}),
  list: (school, params, options) => npepAdminRequest('get', `${npepSchoolPath(school)}/seating`, {...options, version: '0.14', params}),
  image: (school, params, options) => npepAdminRequest('get', `${npepSchoolPath(school)}/seating/image`, {...options, version: '0.14', params}),
  publish: (school, body, options) => npepAdminRequest('post', `${npepSchoolPath(school)}/seating`, {...options, version: '0.14', body, requestId: body.requestId}),
};
export const npepStudyPhotosApi = {
  exitEvents: (school, params, options) => npepAdminRequest('get', `${npepSchoolPath(school)}/study-exit-events`, {...options, version: '0.15', params}),
  list: (school, params, options) => npepAdminRequest('get', `${npepSchoolPath(school)}/study-photos`, {...options, version: '0.15', params}),
  remove: (school, id, options) => npepAdminRequest('post', `${npepSchoolPath(school)}/study-photos/${encodeURIComponent(id)}/delete`,
    {...options, version: '0.15', body: {requestId: globalThis.crypto.randomUUID()}}),
  async image(school, id, {signal, download = false} = {}) {
    const session = accountSession();
    const response = await client.request({method: 'get', url: `/api/v2/npep${npepSchoolPath(school)}/study-photos/${encodeURIComponent(id)}/image`,
      signal, timeout: 10000, responseType: 'arraybuffer', params: download ? {download: '1'} : {},
      headers: {'X-NPEP-Version': '0.15', 'X-Request-Id': globalThis.crypto.randomUUID()}});
    if (!isCurrentAccountSession(session)) throw staleAccountRequest();
    if (!response.headers['content-type']?.startsWith('image/jpeg') || !response.data) throw new Error('照片响应不兼容');
    if (!Number.isInteger(response.data.byteLength) || response.data.byteLength <= 0 || response.data.byteLength > 262144) throw new Error('照片体积不符合限制');
    return new Blob([response.data], {type: 'image/jpeg'});
  },
};
