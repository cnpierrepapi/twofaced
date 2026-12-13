import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { nodePolyfills } from 'vite-plugin-node-polyfills'

// Solana and MagicBlock libraries expect Node's Buffer/process in the browser.
export default defineConfig({
  plugins: [react(), nodePolyfills({ include: ['buffer', 'process', 'crypto', 'stream', 'util'], globals: { Buffer: true, process: true } })],
  server: { port: 5173, proxy: { '/api': { target: 'http://127.0.0.1:8790', changeOrigin: true } } },
  // the landing (twofaced.fun), the app (app.twofaced.fun) and the admin move page (approve.html); lab.html is dev-only
  build: { rollupOptions: { input: { index: 'index.html', app: 'app.html', approve: 'approve.html' } } },
})
