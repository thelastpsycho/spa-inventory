# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Spa booking and inventory management, plus a public guest treatment menu —
one React SPA talking directly to a Supabase (Postgres) backend, no
application server. The repo used to have a Laravel API (`backend/`); it
was removed and its business logic was ported into Postgres
triggers/functions.

One `react-router-dom` tree, two sides gated by path prefix:

- **`/backoffice/*`** — the staff booking/inventory admin (this is what
  most of this file documents). Authenticated users only.
- **`/treatments`** — a public, read-only guest treatment menu
  (`src/pages/Menu.jsx`). No login; reads `treatments` as the Supabase
  `anon` role (see "Menu page" below).

`App.jsx` renders `/treatments` before the auth/loading gate so a guest
never depends on an authenticated session; everything else lives under
`/backoffice`, gated by `AuthContext`. `/` redirects to `/backoffice`.
Because it's one router with no `basename`, every internal admin link
(`Layout.jsx`'s nav, `Dashboard.jsx`'s shortcuts, post-login/-register
redirects) is written as an absolute `/backoffice/...` path rather than a
bare `/...` one — if you add a new admin route or a `<Link>`/`navigate()`
call, prefix it the same way.

## Commands

```bash
npm install
npm run dev       # Vite dev server on http://localhost:3000
npm run build     # production build to dist/
npm run preview   # serve the production build locally
npm run lint      # eslint — note: no eslint config file exists yet, this currently errors out of the box
```

There is no test suite in this repo.

Database changes live in `supabase/migrations/*.sql`, applied either by
pasting them into the Supabase Dashboard SQL Editor, or via the Supabase CLI:

```bash
supabase link --project-ref <project-ref>
supabase db push
```

## Menu page

`src/pages/Menu.jsx` is a public guest-facing treatment menu at
`/treatments` — no auth, no booking actions, just
`treatments.{name, description, duration, price}` rendered read-only.
Because the person viewing it never logs in, it reads Postgres as the
Supabase `anon` role, which every other table deliberately withholds read
access from (see "Permissions" below — business tables are
authenticated-only; access is otherwise gated in the frontend, not RLS).
`supabase/migrations/20261215100000_menu_public_read.sql` adds the one RLS
policy this needs: `anon` can `select` from `treatments` where
`deleted_at is null and is_active = true`. If the menu ever needs another
table (e.g. room photos), it needs its own narrowly-scoped anon policy the
same way — never widen an existing authenticated-only policy to cover it.

## Architecture

**No backend server.** The frontend (`src`) talks straight to
Supabase via `@supabase/supabase-js`. Anything that used to be
application-layer logic in the old Laravel app now lives either in
`src/services/api.js` or directly in Postgres
(`supabase/migrations/20261112120000_init_schema.sql`):

- **`bookings_before_write()`** trigger (BEFORE INSERT/UPDATE on `bookings`) —
  derives `duration`/`end_time` from the treatment when not supplied, and
  raises an exception if the booking would double-book a therapist or room
  while in an active status (`confirmed`/`tentative`). This is the only real
  enforcement of "no double bookings" — there's no app server to gate writes,
  so the constraint has to live in the database.
- **`check_booking_conflicts(...)`** RPC — non-blocking conflict *preview*
  used by the booking form while a user is still filling it in (separate from
  the hard enforcement above). Also surfaces overlapping `blocks` rows, not
  just other bookings.
- **`blocks`** table (`supabase/migrations/20261214030000_blocks.sql`) — a
  room and/or therapist unavailability window (cleaning, a therapist's day
  off, etc.), soft-deleted like everything else. Enforced the same
  no-app-server way as double-booking: `blocks_before_write()` rejects a
  block created over an active booking, and `bookings_before_write()` was
  extended to reject a booking created over a block — both directions are
  hard DB constraints, not just a UI warning. `src/components/calendar/BlockModal.jsx`
  is the bulk-create UI (pick rooms/therapists, a date range, all-day or a
  specific time, one row per resource per day unless "all day" — then one
  continuous row per resource spanning the whole range); `TimeGrid.jsx`'s
  grid also supports drag-selecting an empty time range to open it
  pre-filled. A block only renders inside a grid cell when it has a
  `room_id` (Day view's columns are rooms, Week view's are days); a
  therapist-only block with no room shows as a banner above the grid instead
  since Day view has no column to anchor it to.
- **`business_hours`** table (`supabase/migrations/20261214040000_business_hours.sql`)
  — one row per day of week (`day_of_week` 0=Sunday..6=Saturday, matching JS
  `Date.getDay()`), `is_closed`/`open_time`/`close_time`. `bookings_before_write()`
  was extended to reject a booking outside that day's hours, converting
  `start_time`/`end_time` to local time with `at time zone 'Asia/Makassar'`
  (hardcoded — this app already assumes hotel time = browser-local time
  elsewhere, see `calendarUtils.js`). `BookingModal` in `Calendar.jsx` mirrors
  this check client-side to warn before hitting the DB's hard rejection.
  Editing hours needs `settings: manage`, enforced via RLS using the same
  `profile_permission_level()` helper the `profiles` guard uses.
- **`booking_products_deduct/restore/adjust()`** triggers on
  `booking_products` — keep `products.quantity` in sync whenever products are
  attached to / detached from a booking.
- **`delete_booking(id)`** RPC — soft-deletes a booking (sets `deleted_at`)
  and restores any inventory it had reserved. Bookings/therapists/rooms/
  treatments/products are all soft-deleted (`deleted_at` column), never hard
  DELETE'd — every read filters `deleted_at is null`.
- **`get_statistics(start_date, end_date)`** RPC — the full aggregate powering
  the Statistics page (revenue, occupancy, per-therapist/room/treatment
  breakdowns). This replaces what used to be a large PHP controller; changes
  to the report shape should be made here, not by pulling raw rows into JS.
- **Booking discounts**: `bookings.discount_type` (`'percentage'` | `'nominal'`
  | null) and `discount_amount` store what was entered at booking time (not a
  pre-computed final price), so editing a discount later is just a column
  update. `public.booking_price(treatment_price, discount_type,
  discount_amount)` is the one place the discounted price is derived —
  `get_statistics()` runs every revenue sum through it instead of raw
  `treatments.price`. The frontend mirrors this in
  `calendarUtils.js`'s `effectivePrice()` (keep both in sync if the discount
  math ever changes) — used by `BookingModal`'s live price preview,
  `BookingPanel`'s price row, and the Statistics CSV export.
- **`bookings.room_number`** — the *guest's hotel room* for in-room service,
  a free-text field like guest phone/email. Unrelated to `room_id`, which is
  which of the spa's own treatment rooms was used; a booking can have both
  (e.g. an in-room massage still gets assigned a spa room for
  inventory/equipment tracking) or neither. Included in the Calendar page's
  search box (guest name or room number) and in `TimeGrid`'s block subtitle
  when present.
- **CSV export**: `src/utils/csv.js` (`bookingsToCsvRows`/`toCsvContent`/
  `downloadCsv`) is shared by the Statistics page's date-range export and the
  Calendar page's export button, which exports whatever's currently visible
  there — respecting the status chips, therapist/room filters, and search box
  all at once, not just the date range.
- **Pax / second therapist**: `bookings.pax` (1 or 2) — a treatment room can
  hold up to 2 pax serviced simultaneously, which needs two therapists.
  `bookings.therapist_id` stays the first pax's therapist (unchanged, so
  every existing single-therapist query keeps working); a second pax's
  therapist lives in `booking_therapists` (`supabase/migrations/20261214070000_booking_pax.sql`),
  attached in a follow-up request right after the booking itself is
  created/updated (see `bookingAPI.create/update` in `api.js`, which pulls
  `therapist_id_2` off the payload and syncs it there — deleting and
  re-inserting on every update rather than diffing, since there's at most
  one row). Both the no-double-booking trigger and its non-blocking preview
  were extended to treat a booking's `booking_therapists` rows exactly like
  its primary `therapist_id` — `booking_therapists_before_write()` guards
  inserts into that table the same way `bookings_before_write()` guards
  `bookings` itself, and the latter also now loops over primary + any
  already-attached secondary therapist on every insert/update so moving or
  resizing a 2-pax booking re-validates both. Price for a multi-pax booking
  is the per-pax discounted treatment price × `pax` (mirrored in
  `effectivePrice()`'s now-optional 4th argument); `get_statistics()`'s
  therapist_performance instead unions primary + secondary as "assignments"
  so each therapist gets credit for their own (un-multiplied) pax rather than
  splitting or double-counting the booking's total.
- **Calendar Day view grouping**: a "By room" / "By therapist" toggle next
  to the view tabs (`Calendar.jsx`'s `GROUP_BY`, `groupBy` state) rebuilds
  `dayColumns` from `therapists` instead of `rooms` and re-keys
  `bookingsByCol`/`blocksByCol` off `therapistId` instead of `roomId` — only
  Day view has this, Week/Month stay room-agnostic. `TimeGrid` itself didn't
  need to know which grouping is active: a column just optionally carries
  `roomId` or `therapistId`, and drag-to-move reads whichever is present to
  decide if it should update `room_id` or `therapist_id`. A 2-pax booking
  has no single therapist column, so in "By therapist" mode it renders
  (and is draggable) under its primary therapist's column, plus a read-only
  echo under its secondary's (`__dupSecondary` — locked the same way a
  cancelled booking is, click-to-select only) so that therapist's column
  still reflects it. The Therapist/Room filter dropdowns and the drag-select
  block-creation shortcut each hide/retarget themselves to match whichever
  grouping would make them redundant or ambiguous. `TimeGrid`'s `colorBy`
  prop ('therapist' | 'room') flips with it: grouped by room, a booking's
  color still encodes its therapist; grouped by therapist, the column
  already says who, so the color instead encodes the room (a separate
  palette in `calendarUtils.js` so the two schemes are never visually
  confused) — that's the thing you'd otherwise have to read off each
  booking to know. The header's color-key legend and each block's
  sub-label text flip the same way. Colors are assigned by stable list
  position (`therapistColorMap()`/`roomColorMap()`, sorted by id, built
  once per `Calendar.jsx` render and passed down as `colorMap`), not by
  hashing the id into the palette — hashing a handful of ids into an
  8-10 color palette collides often (birthday paradox), which is exactly
  what an earlier version of this did (two rooms rendered identically).
  That same legend row is clickable — `hiddenTherapists`/`hiddenRooms`
  state (`toggleTherapist`/`toggleRoom`) hide a resource's bookings from
  `visible` exactly like the status chips' `hidden` map already does for
  statuses (dashed/line-through when off, count badge unaffected by the
  toggle since it's read off `bookings`, not `scoped`/`visible`) — a
  separate, combinable mechanism from the single-select Therapist/Room
  filter dropdowns above it.
- **Auth**: Supabase Auth + a `profiles` table (`id` = `auth.users.id`).
  `handle_new_user()` auto-creates a profile row on signup via a trigger on
  `auth.users`. Row Level Security is enabled on every table; all business
  tables (therapists, rooms, treatments, products, bookings, booking_products)
  are still readable/writable by any `authenticated` user — permission
  checks for *those* live entirely in the frontend (see below), not in RLS.
- **Permissions**: `profiles.permissions` is a jsonb matrix,
  `{ "<resource>": { "level": "none" | "view" | "manage" } }`, for resources
  `calendar`, `therapists`, `rooms`, `treatments`, `products`, `statistics`,
  `users`, `settings` (Dashboard has no gate — every authenticated user lands
  there).
  `src/utils/permissions.js` defines the resource list and
  `hasPermission(user, resource, level)`; `AuthContext` exposes it as
  `can(resource, level)`. `App.jsx` gates routes with it and `Layout.jsx`
  filters the sidebar with it — this is UI-only enforcement, consistent with
  the business tables above.
  `profiles` itself is the one place this *is* enforced in the database,
  since UI gating alone can't stop someone from calling supabase-js directly:
  any authenticated user can read all profiles, but only someone with
  `users: manage` can update another user's row (RLS policy), and a
  `profiles_guard_self_update` trigger pins `role`/`permissions`/`is_active`
  back to their prior values if a user without `users: manage` updates their
  own row (closing the gap where the "update own profile" policy would
  otherwise let anyone self-escalate). New signups default to minimal
  permissions (`dashboard`/`calendar` view only) except the very first user
  ever created, who bootstraps as a full-access admin — see
  `handle_new_user()` in
  `supabase/migrations/20261214000000_user_permissions.sql`.
- **Admin user actions (create / reset password)**: creating another user's
  account or setting their password outright needs `auth.admin.createUser` /
  `auth.admin.updateUserById`, which require the service_role key — the
  frontend only ever holds the anon/publishable key. These two actions are
  proxied through a Supabase Edge Function,
  `supabase/functions/admin-users/index.ts`, which re-checks the caller's
  `users: manage` permission itself (never trust the frontend gate alone)
  before using a service-role client for the privileged call. Deploy/update
  it with `supabase functions deploy admin-users` — `SUPABASE_URL`,
  `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are injected
  automatically by the Edge Functions runtime, no manual secret needed.
  `src/services/api.js`'s `adminUserAPI` wraps `supabase.functions.invoke`
  for this; `Users.jsx`'s "Create User" button and the "Reset password…"
  control in its edit modal are the only callers. Self-service password
  changes (any user changing their *own* password) don't need any of this —
  `authAPI.updatePassword` just calls `supabase.auth.updateUser({ password })`
  with the anon key, used by `src/pages/Profile.jsx` (reachable by clicking
  your own avatar in the sidebar), which also lets a user edit their own
  name and see (read-only) their permission matrix.

**`src/services/api.js`** wraps `supabase-js` calls behind the same
shape the old axios client used (`{ data }` on success, thrown `Error` with
`.response.data.message` on failure). This was intentional so the page
components didn't need to change when the backend did — keep that contract
if you touch this file, since every page's error handling (`error.response?.data?.message`)
depends on it.

**`src/contexts/AuthContext.jsx`** wraps Supabase Auth
(`signInWithPassword`/`signUp`/`signOut`) and additionally checks
`profiles.is_active`, signing the user back out if their account has been
deactivated — Supabase Auth alone doesn't know about that flag.

## Frontend structure

- `src/pages/` — one file per route (Calendar, Dashboard, Products,
  Statistics, Users, Profile, Login, Register, Menu — the last being the
  one public, non-`/backoffice` page), wired up in `App.jsx`.
  `Settings.jsx` is one route (`/settings`) with client-side tabs, not
  separate routes — Opening Hours (new), plus Therapists/Rooms/Treatments
  rendered as tabs by importing those still-standalone page components
  directly; each tab is only shown if `can(resource, 'view')` for its own
  resource, so the granular per-resource permissions still apply even
  though there's one shared nav entry and route now.
  `Calendar.jsx` contains the calendar page (state, data fetching, move/resize
  confirmations) and the booking create/edit modal. The calendar itself is
  hand-built — no calendar library — in `src/components/calendar/`:
  `TimeGrid.jsx` (Day-by-room and Week views, pointer-event drag to move /
  resize, click-to-create), `MonthGrid.jsx` (month overview, HTML5 drag onto
  another day), `BookingPanel.jsx` (selected-booking details + quick actions)
  and `calendarUtils.js` (date helpers, status colours, overlap lanes).
- `src/services/api.js` — all Supabase data access, grouped by resource
  (`bookingAPI`, `therapistAPI`, `roomAPI`, `treatmentAPI`, `productAPI`,
  `statisticsAPI`, `authAPI`).
- `src/lib/supabaseClient.js` — the single `supabase-js` client instance,
  configured from `VITE_SUPABASE_URL` / `VITE_SUPABASE_PUBLISHABLE_KEY`.
- `src/contexts/AuthContext.jsx` — session state + login/register/logout,
  consumed via the `useAuth()` hook.

## Environment

`.env` (gitignored, see `.env.example`):

```
VITE_SUPABASE_URL=
VITE_SUPABASE_PUBLISHABLE_KEY=
```
