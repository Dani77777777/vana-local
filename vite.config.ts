import path from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const r = (p: string) => path.resolve(__dirname, p)

/**
 * A interface (menus do PC, apresentação, comando e ecrã do jogador) é uma só SPA,
 * servida pelo servidor local. Os aliases mantêm os imports dos ficheiros copiados
 * do site (`@/components/...`, `@/utils/...`, `@/lib/actions/...`, `next/...`).
 */
export default defineConfig({
  root: r('src/renderer'),
  publicDir: r('public'),
  base: '/',
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [
      { find: /^@\/components\/vana-quest\//, replacement: r('src/games/vana-quest/ui') + '/' },
      { find: /^@\/components\/vana-camp\//, replacement: r('src/games/vana-camp/ui') + '/' },
      { find: /^@\/components\/vana-espada\//, replacement: r('src/games/vana-espada/ui') + '/' },
      { find: /^@\/lib\/actions\/vana-espada$/, replacement: r('src/games/vana-espada/ui/actions.ts') },
      { find: /^@\/components\/vana-words\//, replacement: r('src/games/vana-words/ui') + '/' },
      { find: /^@\/lib\/actions\/vana-words$/, replacement: r('src/games/vana-words/ui/actions.ts') },
      { find: /^next\/font\/google$/, replacement: r('src/renderer/shims/next-font-google.ts') },
      { find: /^@\/lib\/actions\/vana-camp$/, replacement: r('src/games/vana-camp/ui/actions.ts') },
      { find: /^@\/types\//, replacement: r('src/shared/site-types') + '/' },
      { find: /^@\/utils\/supabase\/client$/, replacement: r('src/renderer/shims/supabase-client.ts') },
      { find: /^next\/image$/, replacement: r('src/renderer/shims/next-image.tsx') },
      { find: /^@\/lib\/actions\/vana-quest$/, replacement: r('src/games/vana-quest/ui/actions.ts') },
      { find: /^@\/utils\//, replacement: r('src/shared/utils') + '/' },
      { find: /^@\/components\//, replacement: r('src/renderer/components') + '/' },
      { find: /^@app\//, replacement: r('src') + '/' },
      { find: /^next\/navigation$/, replacement: r('src/renderer/shims/next-navigation.ts') },
      { find: /^next\/link$/, replacement: r('src/renderer/shims/next-link.tsx') },
    ],
  },
  build: {
    outDir: r('dist/renderer'),
    emptyOutDir: true,
    chunkSizeWarningLimit: 2000,
  },
})
