import { defineConfig } from 'vite'

export default defineConfig({
  server: {
    // The server refuses a request whose Origin is not its Host, so the proxy must keep the Host of the page.
    proxy: { '/api': { target: process.env.API_URL || 'http://127.0.0.1:3200', changeOrigin: false } },
  },
  // The Content-Security-Policy allows no data: addresses.
  build: { assetsInlineLimit: 0 },
})
