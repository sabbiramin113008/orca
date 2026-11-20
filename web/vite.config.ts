import path from 'node:path'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/**
 * Orca ships `style-src 'self'` (PROJECT.md §7.5): no inline styles. Two dependencies still create
 * `<style>` tags at runtime, which the browser would block (and log errors for):
 *  - sonner injects its stylesheet. We import `sonner/dist/styles.css` as a normal file instead.
 *  - react-style-singleton (used by Radix's scroll lock) injects a rule that sets `overflow: hidden` on
 *    <body>. Orca's layout never scrolls the body, so dropping it changes nothing.
 * The build fails if a dependency upgrade changes the code these patches match, so this cannot rot silently.
 */
function noInlineStyleInjection(): Plugin {
  const patches = [
    { file: /node_modules\/sonner\/dist\/index\.mjs$/, from: 'function __insertCSS(code) {', to: 'function __insertCSS(code) { return;' },
    { file: /react-style-singleton\/.*singleton\.js$/, from: /function makeStyleTag\(\) \{/, to: 'function makeStyleTag() { return null;' },
  ]
  const applied = new Set<number>()
  return {
    name: 'orca:no-inline-style-injection',
    apply: 'build',
    enforce: 'pre',
    transform(code, id) {
      let out = code
      patches.forEach((p, i) => {
        if (!p.file.test(id.split('?')[0]!)) return
        const next = out.replace(p.from, p.to)
        if (next === out) this.error(`orca:no-inline-style-injection: patch ${i} did not match ${id}`)
        out = next
        applied.add(i)
      })
      return out === code ? null : { code: out, map: null }
    },
    buildEnd() {
      for (const i of [0, 1]) {
        if (!applied.has(i)) this.error(`orca:no-inline-style-injection: patch ${i} was never applied (is the dependency still used?)`)
      }
    },
  }
}

export default defineConfig({
  plugins: [tanstackRouter({ target: 'react', autoCodeSplitting: true }), react(), tailwindcss(), noInlineStyleInjection()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
})
