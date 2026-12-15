import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  // Served from /backoffice on the combined production domain (see the
  // root vercel.json + scripts/build.sh) — dev stays at the plain root
  // since there's nothing else running on :3000 locally.
  base: process.env.NODE_ENV === 'production' ? '/backoffice/' : '/',
  plugins: [react()],
  server: {
    port: 3000,
  },
})
