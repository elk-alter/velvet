import { build } from 'esbuild'
import ts from 'typescript'
import { createHash } from 'node:crypto'
import { mkdir, copyFile, readFile, readdir, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
// Catch accidental edits to the upstream WebGL implementation.
for (const file of await readdir('src/generated/liquid-glass')) {
  const [vendor, original] = await Promise.all([
    readFile('src/generated/liquid-glass/' + file),
    readFile('../scripts/glass-controls/components/liquid-glass/' + file),
  ])
  if (!vendor.equals(original))
    throw Error('Liquid Glass source mismatch: ' + file)
}
await mkdir('dist/assets', { recursive: true })
// Read only the public distribution's literal shader strings. Refuse a
// changed upstream format instead of compiling a stale local copy.
const engine = ts.createSourceFile(
  'engine.ts',
  await readFile('src/generated/liquid-glass/engine.ts', 'utf8'),
  ts.ScriptTarget.Latest,
)
const define = {}
for (const statement of engine.statements) {
  if (!ts.isVariableStatement(statement)) continue
  for (const { name, initializer } of statement.declarationList.declarations) {
    if (
      ts.isIdentifier(name) &&
      ['VERTEX', 'FRAGMENT'].includes(name.text) &&
      initializer &&
      ts.isNoSubstitutionTemplateLiteral(initializer)
    )
      define[name.text] = JSON.stringify(initializer.text)
  }
}
if (!define.VERTEX || !define.FRAGMENT)
  throw Error('Check upstream shader format')
await build({
  entryPoints: ['src/warm-glass.ts'],
  define,
  bundle: true,
  minify: true,
  outfile: 'dist/assets/warm-glass.js',
  target: 'es2022',
})
const bundle = await build({
  metafile: true,
  entryPoints: ['src/main.tsx'],
  bundle: true,
  splitting: true,
  format: 'esm',
  outdir: 'dist/assets',
  minify: true,
  target: 'es2022',
  define: {
    'process.env.NODE_ENV': '"production"',
    __VELVET_VERSION__: JSON.stringify(
      (await readFile('../VERSION', 'utf8')).trim(),
    ),
  },
})
execFileSync(
  process.execPath,
  [
    require
      .resolve('@tailwindcss/cli/package.json')
      .replace(/package\.json$/, 'dist/index.mjs'),
    '-i',
    'src/theme.css',
    '-o',
    'dist/assets/theme.css',
    '--minify',
  ],
  { stdio: 'inherit' },
)
// Only assets emitted by this build enter the review archive. A live
// preview may still have old chunks open, so do not clean the served tree.
await Promise.all([
  copyFile('../web/headset.js', 'dist/assets/headset.js'),
  copyFile(
    'src/generated/liquid-glass/LICENSE',
    'dist/assets/liquid-glass-license.txt',
  ),
])
const names = [
  ...Object.keys(bundle.metafile.outputs).map((file) =>
    file.replaceAll('\\', '/').replace(/^dist\//, ''),
  ),
  'assets/theme.css',
  'assets/headset.js',
  'assets/warm-glass.js',
  'assets/liquid-glass-license.txt',
].sort()
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const entries = await Promise.all(
  names.map(async (name) => [name, digest(await readFile('dist/' + name))]),
)
// Preload only the static import graph. Management workflows stay lazy.
const initial = new Set()
function preload(file) {
  for (const dep of bundle.metafile.outputs[file].imports) {
    if (
      dep.kind !== 'import-statement' ||
      dep.external ||
      initial.has(dep.path)
    )
      continue
    initial.add(dep.path)
    preload(dep.path)
  }
}
preload('dist/assets/main.js')
const links = [...initial]
  .map((path) => '<link rel="modulepreload" href="' + path.slice(4) + '" />')
  .join('\n    ')
const source = (await readFile('index.html', 'utf8')).replace(
  '</head>',
  links + '\n  </head>',
)
const id = digest(JSON.stringify([source, ...entries])).slice(0, 16)
const page = source.replace(
  '<head>',
  '<head>\n    <meta name="velvet-build" content="' + id + '" />',
)
const manifest = {
  id,
  files: Object.fromEntries([...entries, ['index.html', digest(page)]]),
}
await writeFile('dist/manifest.json', JSON.stringify(manifest, null, 2))
await writeFile('dist/index.html', page)
console.log('Velvet review ' + id + ' · ' + entries.length + ' assets')
