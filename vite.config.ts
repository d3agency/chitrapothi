import { defineConfig } from 'vite'

export default defineConfig({
  build: { rollupOptions: { input: ['index.html', 'render.html'] } },
  server: {
    proxy: { '/api': 'http://127.0.0.1:3000', '/mcp': 'http://127.0.0.1:3000' },
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/data/**', '**/*.sqlite*', '**/*.db*'] },
    watch: { ignored: ['**/data/**', '**/test-results/**', '**/lab/dist/**'] },
  },
})
