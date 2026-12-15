# Sakanti Spa — Guest Menu

Public, read-only treatment menu for guests. Reads the same `treatments`
table as the admin app (`../admin`) via Supabase, but as an unauthenticated
visitor — see `supabase/migrations/*_menu_public_read.sql` for the RLS
policy that grants `anon` read access to `treatments`.

Deployed separately from the admin app (own Vercel project, own domain) even
though it lives in the same repo — see the root `CLAUDE.md` for the overall
repo layout.

## Commands

```bash
npm install
npm run dev       # Vite dev server on http://localhost:3001
npm run build     # production build to dist/
npm run preview   # serve the production build locally
```

## Environment

`.env` (gitignored, see `.env.example`) — same Supabase project as `../admin`:

```
VITE_SUPABASE_URL=
VITE_SUPABASE_PUBLISHABLE_KEY=
```
