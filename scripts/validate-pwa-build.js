import fs from 'node:fs';
import path from 'node:path';
import {gzipSync} from 'node:zlib';

// Keep the default for CI/store builds, while allowing isolated local outputs.
const args = process.argv.slice(2);
if (args.length !== 0 && (args.length !== 2 || args[0] !== '--dist' || !args[1].trim())) {
  console.error('用法：node scripts/validate-pwa-build.js [--dist <构建目录>]');
  process.exit(2);
}
const distDir = path.resolve(args[1] || 'dist');
const manifestPath = path.join(distDir, 'manifest.webmanifest');
const indexPath = path.join(distDir, 'index.html');
const serviceWorkerPath = path.join(distDir, 'sw.js');

const errors = [];

function fail(message) {
  errors.push(message);
}

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    fail(`无法读取或解析 ${path.relative(process.cwd(), filePath)}: ${error.message}`);
    return null;
  }
}

function fileExistsFromManifest(src) {
  const normalized = src.replace(/^\.?\//, '').split('?')[0];
  return fs.existsSync(path.join(distDir, normalized));
}

if (!fs.existsSync(distDir)) {
  fail('dist 目录不存在，请先运行构建。');
}

const manifest = fs.existsSync(manifestPath) ? readJson(manifestPath) : null;
if (!manifest) {
  fail('dist/manifest.webmanifest 不存在。');
} else {
  for (const field of ['id', 'name', 'short_name', 'description', 'start_url', 'scope', 'display', 'theme_color', 'background_color']) {
    if (!manifest[field]) {
      fail(`manifest 缺少 ${field}。`);
    }
  }

  if (manifest.id !== '7C24F2B3.ClassworksPWA') {
    fail('manifest.id 必须是 7C24F2B3.ClassworksPWA。');
  }

  if (!['standalone', 'fullscreen', 'minimal-ui'].includes(manifest.display)) {
    fail('manifest.display 应为 standalone、fullscreen 或 minimal-ui。');
  }

  const icons = Array.isArray(manifest.icons) ? manifest.icons : [];
  const has192 = icons.some((icon) => icon.sizes?.includes('192x192') && fileExistsFromManifest(icon.src));
  const has512 = icons.some((icon) => icon.sizes?.includes('512x512') && fileExistsFromManifest(icon.src));
  const hasMaskable = icons.some((icon) => icon.sizes?.includes('512x512') && icon.purpose?.includes('maskable') && fileExistsFromManifest(icon.src));

  if (!has192) fail('manifest 缺少可访问的 192x192 图标。');
  if (!has512) fail('manifest 缺少可访问的 512x512 图标。');
  if (!hasMaskable) fail('manifest 缺少可访问的 512x512 maskable 图标。');

  if (!Array.isArray(manifest.categories) || manifest.categories.length === 0) {
    fail('manifest 缺少 categories，Microsoft Store/PWABuilder 会降低质量评分。');
  }

  const screenshots = Array.isArray(manifest.screenshots) ? manifest.screenshots : [];
  if (screenshots.length === 0) {
    fail('manifest 缺少 screenshots。');
  }

  for (const screenshot of screenshots) {
    if (!screenshot.src || !screenshot.sizes || !screenshot.type) {
      fail(`截图条目不完整: ${JSON.stringify(screenshot)}`);
    } else if (!fileExistsFromManifest(screenshot.src)) {
      fail(`截图文件不存在: ${screenshot.src}`);
    }
  }

  const fileHandlers = Array.isArray(manifest.file_handlers) ? manifest.file_handlers : [];
  const fileExtensions = new Set(
    fileHandlers.flatMap((handler) => Object.values(handler.accept || {}).flat())
  );
  if (!fileExtensions.has('.csb') || !fileExtensions.has('.csi')) {
    fail('manifest.file_handlers 必须允许 .csb 和 .csi。');
  }

  const protocolHandlers = Array.isArray(manifest.protocol_handlers) ? manifest.protocol_handlers : [];
  if (!protocolHandlers.some((handler) => handler.protocol === 'cs' && handler.url?.includes('%s'))) {
    fail('manifest.protocol_handlers 必须声明 cs:// 协议处理。');
  }

  if (manifest.edge_side_panel) {
    fail('manifest 不应声明 edge_side_panel。');
  }
}

if (!fs.existsSync(indexPath)) {
  fail('dist/index.html 不存在。');
} else {
  const html = fs.readFileSync(indexPath, 'utf8');
  const iconFontPreloads = [...html.matchAll(/<link\b[^>]*>/g)]
    .filter(([tag]) => /rel=["']preload["']/.test(tag) && tag.includes('materialdesignicons-webfont'));
  if (iconFontPreloads.length) {
    fail('图标字体应由 CSS 选择格式，不应在 HTML 中预加载所有格式。');
  }
  if (!html.includes('rel="manifest"')) {
    fail('index.html 缺少 manifest 链接。');
  }
  if (!html.includes('apple-touch-icon')) {
    fail('index.html 缺少 apple-touch-icon。');
  }
  if (!html.includes('msapplication-TileImage')) {
    fail('index.html 缺少 Windows tile 图标声明。');
  }
}

if (!fs.existsSync(serviceWorkerPath)) {
  fail('dist/sw.js 不存在，PWA 离线能力未生成。');
} else {
  const sw = fs.readFileSync(serviceWorkerPath, 'utf8');
  if (!sw.includes('sw-cache-manager.js')) {
    fail('sw.js 未导入 sw-cache-manager.js。');
  }
  if (!sw.includes('index.html')) {
    fail('sw.js 未包含导航回退，离线打开应用可能失败。');
  }

  const precacheStart = sw.indexOf('precacheAndRoute(');
  const precacheEnd = precacheStart >= 0 ? sw.indexOf('],', precacheStart) : -1;
  const precacheManifest = precacheStart >= 0 && precacheEnd > precacheStart
    ? sw.slice(precacheStart, precacheEnd + 1)
    : '';
  if (!precacheManifest) {
    fail('sw.js 中未找到 Workbox precache 清单。');
  } else if (/url:\s*["'](?:\.\/)?sounds\//.test(precacheManifest)) {
    fail('声音资源不应进入 precache，应由 sound-cache 按需缓存。');
  }
  if (/url:\s*["'](?:\.\/)?banner\.png["']/.test(precacheManifest)) {
    fail('未被当前应用引用的旧 banner.png 不应进入 precache。');
  }
  if (/url:\s*["'](?:\.\/)?backgrounds\//.test(precacheManifest)) {
    fail('背景图片不应进入 precache，应在查看或选择后按需下载。');
  }
  if (/url:\s*["'](?:\.\/)?handwriting\//.test(precacheManifest)) {
    fail('手写模型和运行库不应进入 precache，应在用户识别时按需准备。');
  }
  const paths = new Set([...precacheManifest.matchAll(/url:\s*["'](?:\.\/)?([^"']+)["']/g)].map(match => match[1]));
  if (!paths.has('index.html')) fail('预缓存缺少离线入口 index.html。');
  let raw = 0, compressed = 0;
  for (const name of paths) {
    if (/^assets\/(?:LegacySchoolManagement|Npep[A-Z]\w*)-/.test(name)) fail('学校管理模块应按需加载 ' + name);
    const file = path.resolve(distDir, name);
    if (!file.startsWith(distDir + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      fail('预缓存文件无效 ' + name);
      continue;
    }
    const bytes = fs.readFileSync(file);
    raw += bytes.length;
    compressed += /\.(js|css|html|svg|webmanifest|json|txt)$/.test(name) ? gzipSync(bytes).length : bytes.length;
    if (/materialdesignicons.*\.woff2$/.test(name) && bytes.length > 64 * 1024) fail('图标字体超过 64 KiB，请检查字体子集。');
  }
  console.log('预缓存文件数 %d，原始 %d B，按文件 gzip 估算 %d B', paths.size, raw, compressed);
  if (raw > 2.5 * 1024 * 1024 || compressed > 1024 * 1024) fail('预缓存超过 2.5 MiB 原始或 1 MiB 压缩预算。');
}

if (!fs.existsSync(path.join(distDir, 'sw-cache-manager.js'))) {
  fail('dist/sw-cache-manager.js 不存在。');
}

if (fs.existsSync(distDir)) {
  const assetDir = path.join(distDir, 'assets');
  const assetNames = fs.existsSync(assetDir) ? fs.readdirSync(assetDir) : [];
  const legacyChunkPattern = /^(?:authorize(?:callback)?|CacheManagement|cses2wakeup|dataProvider)-/;
  for (const name of assetNames.filter((entry) => legacyChunkPattern.test(entry))) {
    fail(`生产包不应包含 Classworks 1 页面或数据层: assets/${name}`);
  }

  const forbiddenRuntimePatterns = [
    ['Classworks 1 云端地址', /kv-service\.(?:houlang\.cloud|wuyuan\.dev)/],
    ['Classworks 1 自动授权接口', /\/apps\/auth\/token/],
    ['开发机后端地址', /localhost:3031/],
  ];
  for (const name of assetNames.filter((entry) => entry.endsWith('.js'))) {
    const source = fs.readFileSync(path.join(assetDir, name), 'utf8');
    for (const [label, pattern] of forbiddenRuntimePatterns) {
      if (pattern.test(source)) fail(`生产包 assets/${name} 仍包含${label}。`);
    }
  }
}

if (process.env.VITE_ENABLE_ANALYTICS !== 'true' && fs.existsSync(path.join(distDir, 'assets'))) {
  const assetDir = path.join(distDir, 'assets');
  for (const name of fs.readdirSync(assetDir).filter((entry) => entry.endsWith('.js'))) {
    const source = fs.readFileSync(path.join(assetDir, name), 'utf8');
    if (/rhp8uqoc3l|clarity\.ms|FingerprintJS\.load|fp\.esm/i.test(source)) {
      fail(`生产包 assets/${name} 仍包含默认关闭的分析或设备指纹代码。`);
    }
  }
}

if (errors.length > 0) {
  console.error('PWA 构建校验失败:');
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

console.log('PWA 构建校验通过。');
