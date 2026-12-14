-- Opening hours, per day of week, with hard DB enforcement — same
-- no-app-server rationale as double-booking and block enforcement.
-- day_of_week follows JS Date.getDay(): 0 = Sunday .. 6 = Saturday.

create table public.business_hours (
  day_of_week smallint primary key check (day_of_week between 0 and 6),
  is_closed boolean not null default false,
  open_time time not null default '09:00',
  close_time time not null default '21:00',
  updated_at timestamptz not null default now(),
  constraint business_hours_time_check check (close_time > open_time)
);
create trigger business_hours_set_updated_at
  before update on public.business_hours
  for each row execute function public.set_updated_at();

insert into public.business_hours (day_of_week, is_closed, open_time, close_time)
values (0, false, '09:00', '21:00'),
       (1, false, '09:00', '21:00'),
       (2, false, '09:00', '21:00'),
       (3, false, '09:00', '21:00'),
       (4, false, '09:00', '21:00'),
       (5, false, '09:00', '21:00'),
       (6, false, '09:00', '21:00');

alter table public.business_hours enable row level security;
create policy "Authenticated users can read business hours" on public.business_hours
  for select to authenticated using (true);
create policy "Users with settings:manage can update business hours" on public.business_hours
  for update to authenticated
  using (public.profile_permission_level((select auth.uid()), 'settings') = 'manage')
  with check (true);

-- Extend the booking trigger to also reject a booking outside that day's
-- opening hours (hotel-local time — this app already assumes the browser's
-- local time zone is hotel time, see calendarUtils.js; business_hours is
-- authored and enforced in the same Asia/Makassar zone).
create or replace function public.bookings_before_write()
returns trigger language plpgsql as $$
declare
  treatment_duration integer;
  conflict_count integer;
  block_count integer;
  local_start timestamp;
  local_end timestamp;
  hours record;
begin
  if new.duration is null then
    select duration into treatment_duration from public.treatments where id = new.treatment_id;
    new.duration := treatment_duration;
  end if;

  new.end_time := new.start_time + (new.duration || ' minutes')::interval;

  if new.status in ('confirmed', 'tentative') then
    select count(*) into conflict_count
    from public.bookings b
    where b.deleted_at is null
      and b.id is distinct from new.id
      and b.status in ('confirmed', 'tentative')
      and (
        (b.therapist_id = new.therapist_id and (
          b.start_time between new.start_time and new.end_time
          or b.end_time between new.start_time and new.end_time
          or (b.start_time < new.start_time and b.end_time > new.end_time)
        ))
        or
        (b.room_id = new.room_id and (
          b.start_time between new.start_time and new.end_time
          or b.end_time between new.start_time and new.end_time
          or (b.start_time < new.start_time and b.end_time > new.end_time)
        ))
      );

    if conflict_count > 0 then
      raise exception 'This therapist or room already has a booking during the selected time'
        using errcode = '23P01';
    end if;

    select count(*) into block_count
    from public.blocks bl
    where bl.deleted_at is null
      and (
        (bl.room_id = new.room_id and (
          bl.start_time between new.start_time and new.end_time
          or bl.end_time between new.start_time and new.end_time
          or (bl.start_time < new.start_time and bl.end_time > new.end_time)
        ))
        or
        (bl.therapist_id = new.therapist_id and (
          bl.start_time between new.start_time and new.end_time
          or bl.end_time between new.start_time and new.end_time
          or (bl.start_time < new.start_time and bl.end_time > new.end_time)
        ))
      );

    if block_count > 0 then
      raise exception 'This therapist or room is blocked during the selected time'
        using errcode = '23P01';
    end if;

    local_start := new.start_time at time zone 'Asia/Makassar';
    local_end := new.end_time at time zone 'Asia/Makassar';
    select * into hours from public.business_hours where day_of_week = extract(dow from local_start);

    if hours.is_closed
       or local_end::date <> local_start::date
       or local_start::time < hours.open_time
       or local_end::time > hours.close_time then
      raise exception 'Booking time is outside opening hours' using errcode = '23P01';
    end if;
  end if;

  return new;
end;
$$;

-- Give existing full-access accounts (anyone who already has users:manage,
-- the signal used elsewhere for "this is an admin/manager") manage access
-- to the new settings resource too, so this migration doesn't lock anyone
-- out of the Settings page they'd otherwise expect to already have.
update public.profiles
set permissions = jsonb_set(permissions, '{settings}', '{"level": "manage"}'::jsonb)
where permissions -> 'users' ->> 'level' = 'manage';

-- Bootstrap-admin branch of handle_new_user() should include it too.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_is_first_user boolean;
begin
  select not exists (select 1 from public.profiles) into v_is_first_user;

  insert into public.profiles (id, name, email, role, is_active, permissions)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)),
    new.email,
    case when v_is_first_user then 'admin' else 'staff' end,
    true,
    case when v_is_first_user then
      jsonb_build_object(
        'dashboard', jsonb_build_object('level', 'manage'),
        'calendar', jsonb_build_object('level', 'manage'),
        'therapists', jsonb_build_object('level', 'manage'),
        'rooms', jsonb_build_object('level', 'manage'),
        'treatments', jsonb_build_object('level', 'manage'),
        'products', jsonb_build_object('level', 'manage'),
        'statistics', jsonb_build_object('level', 'manage'),
        'users', jsonb_build_object('level', 'manage'),
        'settings', jsonb_build_object('level', 'manage')
      )
    else
      jsonb_build_object(
        'dashboard', jsonb_build_object('level', 'view'),
        'calendar', jsonb_build_object('level', 'view')
      )
    end
  );
  return new;
end;
$$;
