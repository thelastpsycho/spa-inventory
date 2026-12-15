-- The guest-facing menu app (../menu) has no login — it reads as the
-- `anon` role, which every other table deliberately withholds read access
-- from (see CLAUDE.md's permissions section: business tables are
-- authenticated-only, gating is otherwise done in the frontend). Only
-- `treatments`, and only the columns the menu actually displays, need a
-- public policy; everything else (guest names, phone numbers, bookings,
-- staff schedules) must stay unreachable without a session.
create policy "Anonymous users can read active treatments" on public.treatments
  for select to anon
  using (deleted_at is null and is_active = true);
