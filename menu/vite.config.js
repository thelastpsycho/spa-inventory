import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  // Served from /treatments on the combined production domain (see the
  // root vercel.json + scripts/build.sh).
  base: process.env.NODE_ENV === 'production' ? '/treatments/' : '/',
  plugins: [react()],
  server: {
    port: 3001,
  },
})
