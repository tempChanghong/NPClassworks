import {createHash} from 'node:crypto';
import {mkdir, readdir, readFile, writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {dirname, join, relative} from 'node:path';
import subsetFont from 'subset-font';

const require = createRequire(import.meta.url);

// Include literals in data, feedback helpers and async pages, plus Vuetify's
// internal aliases. Keep icon choices as complete names, even in conditionals.
export async function collectIcons(root) {
  const src = join(root, 'src');
  const files = (await readdir(src, {recursive: true}))
    .filter(file => /\.(?:vue|[cm]?[jt]sx?|json|s?css)$/.test(file))
    .map(file => join(src, file));
  files.push(require.resolve('vuetify/iconsets/mdi'));
  const names = new Set();
  for (const file of files) {
    const source = await readFile(file, 'utf8');
    for (const name of source.match(/\bmdi-[a-z0-9-]+/g) || []) names.add(name);
  }
  return names;
}

export function selectIcons(css, names) {
  const missing = new Set(names);
  const glyphs = new Set();
  // Preserve the base .mdi styles and all utility classes (spin, size etc).
  const styles = css.replace(/\.(mdi-[a-z0-9-]+)::before\s*\{\s*content:\s*"\\([a-f0-9]+)";\s*\}/gi,
    (rule, name, hex) => {
      if (!names.has(name)) return '';
      missing.delete(name);
      glyphs.add(String.fromCodePoint(parseInt(hex, 16)));
      return rule;
    });
  if (missing.size || !glyphs.size) throw Error('Unknown MDI icons: ' + [...missing].join(', '));
  return {styles, glyphs: [...glyphs].join('')};
}

export function mdiSubset() {
  let config;
  return {
    name: 'npclassworks-mdi-subset',
    apply: 'build',
    enforce: 'pre',
    configResolved(resolved) { config = resolved; },
    async transform(source, id) {
      if (!id.endsWith('/@mdi/font/css/materialdesignicons.css')) return;
      const {styles, glyphs} = selectIcons(source, await collectIcons(config.root));
      const license = await readFile(join(dirname(id), '../LICENSE'), 'utf8');
      this.emitFile({type: 'asset', fileName: 'licenses/mdi.md',
        source: 'Material Design Icons (@mdi/font), subset and converted to WOFF2 for NPClassworks.\n\n' + license});
      const original = await readFile(join(dirname(id), '../fonts/materialdesignicons-webfont.ttf'));
      const font = await subsetFont(original, glyphs, {targetFormat: 'woff2'});
      // Let Vite fingerprint the separate font, independent of edits to app CSS.
      const dir = join(config.cacheDir, 'mdi', createHash('sha256').update(font).digest('hex').slice(0, 16));
      await mkdir(dir, {recursive: true});
      const path = join(dir, 'materialdesignicons-webfont.woff2');
      await writeFile(path, font);
      const url = relative(dirname(id), path).replaceAll('\\', '/');
      return styles.replace(/@font-face\s*\{[^}]+\}/, () =>
        '@font-face{font-family:"Material Design Icons";src:url("' + url + '") format("woff2");font-weight:normal;font-style:normal}');
    },
  };
}
