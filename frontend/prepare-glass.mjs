import { copyFile, mkdir } from 'node:fs/promises'
const source = '../scripts/glass-controls/components/liquid-glass/'
const output = 'src/generated/liquid-glass/'
await mkdir(output, { recursive: true })
const registryFiles = [
  'engine.ts',
  'dom-snapshot.ts',
  'glass-layer.tsx',
  'glass-lens.tsx',
  'glass-button.tsx',
  'glass-tabs.tsx',
  'glass-search.tsx',
  'glass-gather.ts',
  'glass-action-button.tsx',
  'glass-sweep.ts',
  'glass-wave-model.ts',
  'glass-wave-renderer.ts',
  'LICENSE',
]
await Promise.all(
  registryFiles.map((name) => copyFile(source + name, output + name)),
)
