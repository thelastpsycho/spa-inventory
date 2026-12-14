-- Room/therapist unavailability blocks (cleaning, maintenance, a therapist's
-- day off, etc.). Enforced the same way double-booking already is: a hard
-- DB constraint via trigger, not just a UI warning, since there's no app
-- server to gate writes.

create table public.blocks (
  id bigint generated always as identity primary key,
  room_id bigint references public.rooms (id) on delete cascade,
  therapist_id bigint references public.therapists (id) on delete cascade,
  start_time timestamptz not null,
  end_time timestamptz not null,
  reason text,
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint blocks_target_check check (room_id is not null or therapist_id is not null),
  constraint blocks_time_check check (end_time > start_time)
);
create index blocks_room_time_idx on public.blocks (room_id, start_time, end_time) where deleted_at is null;
create index blocks_therapist_time_idx on public.blocks (therapist_id, start_time, end_time) where deleted_at is null;
create trigger blocks_set_updated_at before update on public.blocks for each row execute function public.set_updated_at();

-- A block can't be created over an existing active booking for the same
-- room/therapist — move or cancel the booking first.
create or replace function public.blocks_before_write()
returns trigger language plpgsql as $$
declare
  conflict_count integer;
begin
  select count(*) into conflict_count
  from public.bookings b
  where b.deleted_at is null
    and b.status in ('confirmed', 'tentative')
    and (
      (new.room_id is not null and b.room_id = new.room_id and (
        b.start_time between new.start_time and new.end_time
        or b.end_time between new.start_time and new.end_time
        or (b.start_time < new.start_time and b.end_time > new.end_time)
      ))
      or
      (new.therapist_id is not null and b.therapist_id = new.therapist_id and (
        b.start_time between new.start_time and new.end_time
        or b.end_time between new.start_time and new.end_time
        or (b.start_time < new.start_time and b.end_time > new.end_time)
      ))
    );

  if conflict_count > 0 then
    raise exception 'This room or therapist already has a booking during the selected time'
      using errcode = '23P01';
  end if;

  return new;
end;
$$;

create trigger trg_blocks_before_write
  before insert or update on public.blocks
  for each row execute function public.blocks_before_write();

-- Extend the existing double-booking guard so a booking can't be created
-- over a block either (same overlap logic, now checked against both
-- other bookings and blocks).
create or replace function public.bookings_before_write()
returns trigger language plpgsql as $$
declare
  treatment_duration integer;
  conflict_count integer;
  block_count integer;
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
  end if;

  return new;
end;
$$;

-- Extend the non-blocking preview (used while the booking form is still
-- being filled in) to also surface block conflicts, not just other bookings.
create or replace function public.check_booking_conflicts(
  p_therapist_id bigint default null,
  p_room_id bigint default null,
  p_start_time timestamptz default null,
  p_end_time timestamptz default null,
  p_exclude_booking_id bigint default null
)
returns table (
  id bigint,
  guest_name text,
  status text,
  start_time timestamptz,
  end_time timestamptz,
  treatment jsonb,
  therapist jsonb,
  room jsonb
)
language sql stable as $$
  select b.id, b.guest_name, b.status, b.start_time, b.end_time,
         jsonb_build_object('id', t.id, 'name', t.name, 'duration', t.duration, 'price', t.price) as treatment,
         jsonb_build_object('id', th.id, 'name', th.name) as therapist,
         jsonb_build_object('id', r.id, 'name', r.name) as room
  from public.bookings b
  join public.treatments t on t.id = b.treatment_id
  join public.therapists th on th.id = b.therapist_id
  join public.rooms r on r.id = b.room_id
  where b.deleted_at is null
    and b.status in ('confirmed', 'tentative')
    and b.id is distinct from p_exclude_booking_id
    and p_start_time is not null and p_end_time is not null
    and (
      (p_therapist_id is not null and b.therapist_id = p_therapist_id and (
        b.start_time between p_start_time and p_end_time
        or b.end_time between p_start_time and p_end_time
        or (b.start_time < p_start_time and b.end_time > p_end_time)
      ))
      or
      (p_room_id is not null and b.room_id = p_room_id and (
        b.start_time between p_start_time and p_end_time
        or b.end_time between p_start_time and p_end_time
        or (b.start_time < p_start_time and b.end_time > p_end_time)
      ))
    )
  union all
  select bl.id, 'Blocked'::text as guest_name, 'blocked'::text as status, bl.start_time, bl.end_time,
         jsonb_build_object('name', coalesce(bl.reason, 'Blocked')) as treatment,
         jsonb_build_object('name', th.name) as therapist,
         jsonb_build_object('name', r.name) as room
  from public.blocks bl
  left join public.therapists th on th.id = bl.therapist_id
  left join public.rooms r on r.id = bl.room_id
  where bl.deleted_at is null
    and p_start_time is not null and p_end_time is not null
    and (
      (p_therapist_id is not null and bl.therapist_id = p_therapist_id and (
        bl.start_time between p_start_time and p_end_time
        or bl.end_time between p_start_time and p_end_time
        or (bl.start_time < p_start_time and bl.end_time > p_end_time)
      ))
      or
      (p_room_id is not null and bl.room_id = p_room_id and (
        bl.start_time between p_start_time and p_end_time
        or bl.end_time between p_start_time and p_end_time
        or (bl.start_time < p_start_time and bl.end_time > p_end_time)
      ))
    );
$$;

alter table public.blocks enable row level security;
create policy "Authenticated users can read blocks" on public.blocks for select to authenticated using (true);
create policy "Authenticated users can write blocks" on public.blocks for insert to authenticated with check (true);
create policy "Authenticated users can update blocks" on public.blocks for update to authenticated using (true) with check (true);
create policy "Authenticated users can delete blocks" on public.blocks for delete to authenticated using (true);
