// Compila o processo principal do Electron (src/main) para dist/main com o esbuild.
import { build } from 'esbuild'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const prod = process.argv.includes('--prod')

await build({
  entryPoints: {
    index: path.join(root, 'src/main/index.ts'),
    preload: path.join(root, 'src/main/preload.ts'),
  },
  outdir: path.join(root, 'dist/main'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  sourcemap: !prod,
  minify: false,
  // Dependências de execução ficam em node_modules (better-sqlite3 é nativo).
  external: ['electron', 'better-sqlite3', 'electron-updater', 'express', 'socket.io', 'vite'],
  logLevel: 'info',
})
