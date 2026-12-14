-- The guest's hotel room (for in-room service) — unrelated to room_id,
-- which is which of the spa's own treatment rooms was used.
alter table public.bookings add column if not exists room_number text;
