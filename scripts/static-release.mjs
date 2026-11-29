import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {readFile, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

export const publicSite = 'https://newfires.top';
export const publicApi = 'https://api.newfires.top';
export const declarationPath = '/.well-known/npclassworks-deployment.json';
const entryPages = ['/index.html', '/connection-check.html'];
const criticalPaths = [...entryPages, declarationPath, '/sw.js', '/registerSW.js', '/manifest.webmanifest'];
const isAssetPath = path => /^\/assets\/[\w.-]+\.(?:js|mjs|css)$/.test(path) || /^\/workbox-[a-f0-9]+\.js$/.test(path);
export const mustRevalidate = path => criticalPaths.includes(path);
const isSha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const isDigest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

async function fileDigest(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export function validateStaticManifest(manifest) {
  if (manifest?.schemaVersion !== 1 || !isSha(manifest.frontend) || !isSha(manifest.backend) ||
      !isDigest(manifest.archiveSha256) || manifest.site !== publicSite || manifest.api !== publicApi ||
      !manifest.files || !criticalPaths.every(path => isDigest(manifest.files[path])) ||
      !Object.entries(manifest.files).every(([path, digest]) =>
        (criticalPaths.includes(path) || isAssetPath(path)) && isDigest(digest)) ||
      !Object.keys(manifest.files).some(path => path.startsWith('/assets/') && path.endsWith('.js'))) {
    throw new Error('Expected a public static release manifest with immutable frontend/backend SHAs and file digests.');
  }
  return manifest;
}

export async function readStaticManifest(path) {
  return validateStaticManifest(JSON.parse(await readFile(path, 'utf8')));
}

async function seal(directory, archive, output, frontend, backend) {
  const declaration = JSON.parse(await readFile(join(directory, declarationPath.slice(1)), 'utf8'));
  if (declaration.schemaVersion !== 1 || declaration.releaseCommit !== frontend || declaration.apiBaseUrl !== publicApi) {
    throw new Error('The static build must declare its exact SHA and the explicit public KV address.');
  }
  const paths = new Set(criticalPaths);
  for (const path of entryPages) {
    const html = await readFile(join(directory, path.slice(1)), 'utf8');
    if (!/<script\b[^>]*\bsrc="\.?\/assets\/[\w.-]+\.js"/i.test(html)) {
      throw new Error(`Static entry page has no built module: ${path}`);
    }
    for (const [, asset] of html.matchAll(/\b(?:src|href)="\.?(\/assets\/[^"]+)"/g)) {
      if (isAssetPath(asset)) paths.add(asset);
    }
  }
  const worker = await readFile(join(directory, 'sw.js'), 'utf8');
  for (const [dependency] of worker.matchAll(/workbox-[a-f0-9]+(?:\.js)?/g)) {
    paths.add('/' + (dependency.endsWith('.js') ? dependency : dependency + '.js'));
  }
  const files = Object.fromEntries(await Promise.all([...paths].sort().map(async path =>
    [path, await fileDigest(join(directory, path.slice(1)))])));
  const manifest = validateStaticManifest({schemaVersion: 1, frontend, backend, site: publicSite, api: publicApi,
    archiveSha256: await fileDigest(archive), files});
  await writeFile(output, JSON.stringify(manifest, null, 2) + '\n', {flag: 'wx'});
}

async function verify(archive, manifestPath, expectedFrontend) {
  const manifest = await readStaticManifest(manifestPath);
  if (expectedFrontend && manifest.frontend !== expectedFrontend) throw new Error('Unexpected frontend baseline.');
  if (await fileDigest(archive) !== manifest.archiveSha256) throw new Error('Static release archive SHA-256 mismatch.');
  console.log(`Verified ${manifest.frontend} archive SHA-256 ${manifest.archiveSha256}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'seal' && args.length === 5) await seal(...args);
  else if (command === 'verify' && [2, 3].includes(args.length)) await verify(...args);
  else throw new Error('Use static-release.mjs seal <dist> <archive> <manifest> <frontend> <backend> or verify <archive> <manifest> [frontend].');
}
