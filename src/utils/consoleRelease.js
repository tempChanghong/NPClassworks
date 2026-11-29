const directory = '/downloads/npeduconsole/';
const manifestPath = directory + 'console-release.json';
const deploymentPath = '/.well-known/npclassworks-deployment.json';
const requestOptions = {mode: 'same-origin', redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer'};

export function setupAddresses(site, backend) {
  function normalize(value) {
    const url = new URL(value);
    const loopback = url.hostname === 'localhost' || url.hostname === '[::1]' || /^127\./.test(url.hostname) && /^[\d.]+$/.test(url.hostname);
    if (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:') || url.username || url.password || url.search || url.hash) throw Error();
    return url.href.replace(/\/+$/, '');
  }
  try {
    const website = normalize(site), api = normalize(backend);
    return {website, api, separate: website !== api};
  } catch {
    return null;
  }
}

export function parseConsoleRelease(value) {
  if (value?.schemaVersion !== 1 || value.platform !== 'win-x64' ||
    typeof value.version !== 'string' || !/^[0-9][A-Za-z0-9.+-]{0,63}$/.test(value.version) ||
    value.fileName !== `NPEduConsole-${value.version}-win-x64.zip` ||
    !Number.isSafeInteger(value.sizeBytes) || value.sizeBytes < 1 || value.sizeBytes > 256 * 1024 * 1024 ||
    typeof value.sha256 !== 'string' || !/^[a-f\d]{64}$/i.test(value.sha256)) return null;
  return {version: value.version, fileName: value.fileName, sizeBytes: value.sizeBytes,
    sha256: value.sha256.toLowerCase(), path: directory + value.fileName};
}

async function readLimited(response, maxBytes) {
  const reader = response.body.getReader(), chunks = [];
  let size = 0;
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw Error('文件大小与发行信息不符。');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new Blob(chunks);
}

// Link the page lifetime to a bounded request on browsers that predate AbortSignal.any.
export async function withRequestTimeout(signal, milliseconds, action) {
  const controller = new globalThis.AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, {once: true});
  const timer = globalThis.setTimeout(abort, milliseconds);
  try {
    return await action(controller.signal);
  } finally {
    globalThis.clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

function isZipResponse(response, release) {
  const type = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  const length = response.headers.get('Content-Length');
  return response.status === 200 && ['application/zip', 'application/octet-stream', 'application/x-zip-compressed'].includes(type) &&
    (length === null || response.headers.has('Content-Encoding') || Number(length) === release.sizeBytes);
}

// Earlier frontends may have no declaration. A published declaration identifies the API for this site.
export async function checkSetupDeployment(addresses, signal) {
  if (!addresses) throw Error('网页或 KV 地址无效，请联系部署人员核对。');
  return withRequestTimeout(signal, 4500, deadline => readSetupDeclaration(addresses, deadline));
}

async function readSetupDeclaration(addresses, signal) {
  const response = await fetch(deploymentPath, {...requestOptions, signal});
  if ([401, 403, 404, 410].includes(response.status) || response.ok &&
    response.headers.get('Content-Type')?.toLowerCase().startsWith('text/html')) return false;
  if (!response.ok) throw Error('暂时无法核对网页部署地址，请重试。');
  let declared;
  try {
    const info = JSON.parse(await (await readLimited(response, 16384)).text());
    if (info?.schemaVersion === 1 && (typeof info.apiBaseUrl === 'string' || info.apiBaseUrl === null)) {
      declared = setupAddresses(addresses.website, info.apiBaseUrl ?? addresses.website)?.api;
    }
  } catch { /* Display a public configuration error, independently of the response body. */ }
  if (!declared) throw Error('学校网页的部署声明无效，请联系部署人员核对。');
  if (declared !== addresses.api) throw Error(`此网页版本使用 ${addresses.api}，本站当前声明 ${declared}。请更新或刷新网页后重开首次配置。`);
  return true;
}

async function readConsoleManifest(signal) {
  const response = await fetch(manifestPath, {...requestOptions, signal});
  if ([404, 410].includes(response.status)) return null;
  if (response.status !== 200 || response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    throw Error('无法核对本站的发行清单。');
  const release = parseConsoleRelease(JSON.parse(await (await readLimited(response, 4096)).text()));
  if (!release) throw Error('无法核对本站的发行清单。');
  return release;
}

export async function getConsoleRelease(signal, {requireVerifiedRead = false} = {}) {
  try {
    return await withRequestTimeout(signal, 3500, async deadline => {
      const release = await readConsoleManifest(deadline);
      if (!release) return null;
      const archive = await fetch(release.path, {...requestOptions, signal: deadline, method: 'HEAD'});
      if ([404, 410].includes(archive.status)) return null;
      if (!isZipResponse(archive, release)) throw Error('无法核对本站的发行包。');
      return release;
    });
  } catch (error) {
    if (requireVerifiedRead) throw error;
    return null;
  }
}

async function readPublicDeployment(signal) {
  try {
    return await fetchPublicDeployment(signal);
  } catch {
    return null;
  }
}

function fetchPublicDeployment(signal) {
  return withRequestTimeout(signal, 3500, async deadline => {
    const response = await fetch(deploymentPath, {...requestOptions, signal: deadline});
    const type = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
    // Pre-declaration sites either return a missing resource or the SPA entry page.
    if ([404, 410].includes(response.status) || response.status === 200 && type === 'text/html') return null;
    if (response.status !== 200 || type !== 'application/json') throw Error();
    const declaration = JSON.parse(await (await readLimited(response, 16384)).text());
    if (declaration?.schemaVersion !== 1) throw Error();
    return declaration;
  });
}

export const retireableAdminSections = ['audit', 'students', 'npep-seating', 'npep-study', 'organization', 'migration', 'terms', 'accounts', 'structure', 'teachers', 'screens', 'npep-devices', 'overview'];

function legacyManagementAllowed(declaration, addresses) {
  if (declaration?.adminLegacyManagementEnabled !== true || !addresses) return false;
  const api = declaration.apiBaseUrl;
  return (typeof api === 'string' || api === null) && setupAddresses(addresses.website, api ?? addresses.website)?.api === addresses.api;
}

export async function getAdminPortalSettings(addresses, signal) {
  const declaration = await readPublicDeployment(signal);
  const legacyEnabled = legacyManagementAllowed(declaration, addresses);
  return {legacyEnabled, handoffEnabled: legacyEnabled && declaration.adminManagementHandoffPilot === true};
}

function supportsRelease(release, minimumPatch) {
  const version = /^(\d+)\.(\d+)\.(\d+)$/.exec(release?.version);
  if (!version) return false;
  const [, major, minor, patch] = version.map(Number);
  return major > 0 || minor > 1 || minor === 1 && patch >= minimumPatch;
}

export async function getAdminSectionPolicy(addresses, signal, readSetupStatus, checkedRelease,
  {requireVerifiedRead = false, requireLegacyOptIn = false} = {}) {
  const declaration = await fetchPublicDeployment(signal);
  if (requireLegacyOptIn && !legacyManagementAllowed(declaration, addresses))
    throw Error('本站未确认启用网页学校管理兼容。');
  const configured = declaration?.adminRetiredSections;
  if (configured !== undefined && !Array.isArray(configured)) throw Error();
  const retired = retireableAdminSections.filter(section => configured?.includes(section));
  if (retired.length) {
    const api = declaration.apiBaseUrl;
    const declared = addresses && (typeof api === 'string' || api === null)
      ? setupAddresses(addresses.website, api ?? addresses.website)?.api : null;
    if (!declared || declared !== addresses.api) throw Error();
  }
  const auditNavigationPilot = declaration?.adminAuditNavigationPilot === true;
  const needsSetupStatus = retired.some(section => ['organization', 'migration', 'terms', 'accounts', 'structure', 'teachers', 'screens', 'npep-devices', 'overview'].includes(section));
  if (!retired.includes('npep-study') && !needsSetupStatus) return {retired, auditNavigationPilot};
  const release = checkedRelease === undefined ? await getConsoleRelease(signal, {requireVerifiedRead}) : checkedRelease;
  const studyRelease = retired.includes('npep-study') && supportsRelease(release, 7) ? release : null;
  let organizationRelease = null;
  let migrationRelease = null;
  let termsRelease = null;
  let accountsRelease = null;
  let structureRelease = null;
  let teachersRelease = null;
  let screensRelease = null;
  let deviceConnectionsRelease = null;
  let overviewRelease = null;
  if (needsSetupStatus && supportsRelease(release, 8) && readSetupStatus) {
    try {
      const status = await readSetupStatus({signal, timeout: 3500});
      if (requireVerifiedRead && !['NEW', 'CONFIGURING', 'COMPLETED'].includes(status?.state))
        throw Error('无法核对 KV 是否支持桌面办理。');
      if (status.state === 'COMPLETED') {
        if (retired.includes('organization') && status.supportsOrganizationRetirement === true) organizationRelease = release;
        if (retired.includes('migration') && status.supportsSchoolMigrationExport === true) migrationRelease = release;
        if (retired.includes('terms') && status.supportsDesktopTermManagement === true) termsRelease = release;
        if (retired.includes('accounts') && supportsRelease(release, 9) && status.supportsDesktopManagementAccounts === true) accountsRelease = release;
        if (retired.includes('structure') && supportsRelease(release, 10) && status.supportsDesktopStructure === true) structureRelease = release;
        if (retired.includes('teachers') && supportsRelease(release, 11) && status.supportsDesktopTeacherAllocation === true) teachersRelease = release;
        if (retired.includes('screens') && supportsRelease(release, 11) && status.supportsDesktopScreenDutyHistory === true) screensRelease = release;
        if (retired.includes('npep-devices') && supportsRelease(release, 12) && status.supportsDesktopDeviceConnections === true) deviceConnectionsRelease = release;
        if (retired.includes('overview') && supportsRelease(release, 13) && status.supportsDesktopManagementOverview === true) overviewRelease = release;
      }
    } catch (error) {
      if (requireVerifiedRead) throw error;
      // Keep the compatibility entry on a first visit when the target cannot confirm desktop support.
    }
  }
  return {retired: retired.filter(section => (section !== 'npep-study' || studyRelease) &&
    (section !== 'organization' || organizationRelease) && (section !== 'migration' || migrationRelease) &&
    (section !== 'terms' || termsRelease) && (section !== 'accounts' || accountsRelease) &&
    (section !== 'structure' || structureRelease) && (section !== 'teachers' || teachersRelease) &&
    (section !== 'screens' || screensRelease) && (section !== 'npep-devices' || deviceConnectionsRelease) &&
    (section !== 'overview' || overviewRelease)), auditNavigationPilot,
  ...(studyRelease && {studyRelease}), ...(organizationRelease && {organizationRelease}), ...(migrationRelease && {migrationRelease}),
  ...(termsRelease && {termsRelease}), ...(accountsRelease && {accountsRelease}), ...(structureRelease && {structureRelease}),
  ...(teachersRelease && {teachersRelease}), ...(screensRelease && {screensRelease}),
  ...(deviceConnectionsRelease && {deviceConnectionsRelease}), ...(overviewRelease && {overviewRelease})};
}

export async function downloadConsoleRelease(release, signal) {
  const response = await fetch(release.path, {...requestOptions, signal});
  if (!isZipResponse(response, release)) throw Error('发行包暂时不可用。');
  const blob = await readLimited(response, release.sizeBytes);
  if (blob.size !== release.sizeBytes) throw Error('下载的文件不完整。');
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
  const actual = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  if (actual !== release.sha256) throw Error('下载内容与公布的 SHA-256 不一致。');
  if (signal.aborted) throw Error('下载已取消。');
  return blob;
}

export async function saveConsoleRelease(release, signal, canSave = () => true) {
  async function requireCurrentRelease() {
    const current = await withRequestTimeout(signal, 3500, readConsoleManifest);
    if (!current || current.path !== release.path || current.sizeBytes !== release.sizeBytes || current.sha256 !== release.sha256)
      throw Error('本站的发行包已撤下或变更。请重新检查。');
  }
  await requireCurrentRelease();
  if (signal.aborted || !canSave()) return false;
  const blob = await withRequestTimeout(signal, 300000, deadline => downloadConsoleRelease(release, deadline));
  if (signal.aborted || !canSave()) return false;
  await requireCurrentRelease();
  if (signal.aborted || !canSave()) return false;
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = release.fileName;
    link.click();
    return true;
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
}
