import {configuredServerUrl} from '../src/utils/serverUrl.js';
import {retireableAdminSections} from '../src/utils/consoleRelease.js';

const filename = '.well-known/npclassworks-deployment.json';

export function deploymentDeclaration() {
  let json, releaseCommit;
  return {
    name: 'npclassworks-deployment-declaration',
    configResolved(config) {
      const apiBaseUrl = configuredServerUrl(config.env.DEV && config.env.VITE_SERVER_URL, config.env.VITE_DEFAULT_KV_SERVER);
      releaseCommit = config.env.VITE_FRONTEND_RELEASE_COMMIT;
      if (releaseCommit && !/^[a-f0-9]{40}$/.test(releaseCommit)) {
        throw new Error('前端发布提交必须是完整的 Git SHA。');
      }
      if (apiBaseUrl !== null) {
        const url = new URL(apiBaseUrl);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
          throw new Error('KV 服务地址须为公开的 HTTP(S) 地址，不能包含凭据、查询参数或片段。');
        }
      }
      const adminAuditNavigationPilot = config.env.VITE_ADMIN_AUDIT_NAVIGATION_PILOT === 'true';
      const adminManagementHandoffPilot = config.env.VITE_ADMIN_MANAGEMENT_HANDOFF_PILOT === 'true';
      const adminLegacyManagementEnabled = config.env.VITE_ADMIN_LEGACY_MANAGEMENT_ENABLED === 'true';
      const sections = new Set((config.env.VITE_ADMIN_RETIRED_SECTIONS ?? '').split(',').map(value => value.trim()).filter(Boolean));
      for (const section of sections) {
        if (!retireableAdminSections.includes(section)) throw new Error(`VITE_ADMIN_RETIRED_SECTIONS 有未知栏目：${section}`);
      }
      const adminRetiredSections = retireableAdminSections.filter(section => sections.has(section));
      json = JSON.stringify({schemaVersion: 1, apiBaseUrl, ...(releaseCommit && {releaseCommit}),
        ...(adminLegacyManagementEnabled && {adminLegacyManagementEnabled}),
        ...(adminAuditNavigationPilot && {adminAuditNavigationPilot}), ...(adminManagementHandoffPilot && {adminManagementHandoffPilot}),
        ...(adminRetiredSections.length && {adminRetiredSections})});
    },
    transformIndexHtml() {
      return releaseCommit ? [{tag: 'meta', attrs: {name: 'npclassworks-release-commit', content: releaseCommit}}] : [];
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.split('?')[0] !== '/' + filename) return next();
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(json);
      });
    },
    generateBundle() {
      this.emitFile({type: 'asset', fileName: filename, source: json});
    },
  };
}
