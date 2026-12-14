-- Pax (number of guests on one booking) and multi-therapist support.
-- A treatment room can hold up to 2 pax at once, serviced simultaneously by
-- two different therapists. `bookings.therapist_id` stays the first pax's
-- therapist (every existing query keeps working); a second pax's therapist
-- lives in the new `booking_therapists` table. Price for a multi-pax booking
-- is the (discounted) treatment price × pax — see booking_price() callers.

alter table public.bookings add column if not exists pax smallint not null default 1
  check (pax between 1 and 2);

create table public.booking_therapists (
  id bigint generated always as identity primary key,
  booking_id bigint not null references public.bookings (id) on delete cascade,
  therapist_id bigint not null references public.therapists (id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (booking_id, therapist_id)
);
create index booking_therapists_booking_idx on public.booking_therapists (booking_id);
create index booking_therapists_therapist_idx on public.booking_therapists (therapist_id);

-- A second (or later) therapist attached to a booking needs the exact same
-- hard double-booking / block guard that the primary therapist already gets
-- in bookings_before_write() below — otherwise attaching one here could
-- silently double-book someone. booking_therapists rows are written in a
-- second request right after the booking itself (see api.js), so this has
-- to be its own trigger rather than folded into bookings_before_write.
create or replace function public.booking_therapists_before_write()
returns trigger language plpgsql as $$
declare
  v_booking record;
  conflict_count integer;
  block_count integer;
begin
  select id, start_time, end_time, status
    into v_booking
    from public.bookings
    where id = new.booking_id;

  if v_booking.status in ('confirmed', 'tentative') then
    select count(*) into conflict_count
    from public.bookings b
    where b.deleted_at is null
      and b.id is distinct from v_booking.id
      and b.status in ('confirmed', 'tentative')
      and b.therapist_id = new.therapist_id
      and (
        b.start_time between v_booking.start_time and v_booking.end_time
        or b.end_time between v_booking.start_time and v_booking.end_time
        or (b.start_time < v_booking.start_time and b.end_time > v_booking.end_time)
      );

    if conflict_count = 0 then
      select count(*) into conflict_count
      from public.booking_therapists bt
      join public.bookings b on b.id = bt.booking_id
      where b.deleted_at is null
        and b.id is distinct from v_booking.id
        and b.status in ('confirmed', 'tentative')
        and bt.therapist_id = new.therapist_id
        and bt.id is distinct from new.id
        and (
          b.start_time between v_booking.start_time and v_booking.end_time
          or b.end_time between v_booking.start_time and v_booking.end_time
          or (b.start_time < v_booking.start_time and b.end_time > v_booking.end_time)
        );
    end if;

    if conflict_count > 0 then
      raise exception 'This therapist already has a booking during the selected time'
        using errcode = '23P01';
    end if;

    select count(*) into block_count
    from public.blocks bl
    where bl.deleted_at is null
      and bl.therapist_id = new.therapist_id
      and (
        bl.start_time between v_booking.start_time and v_booking.end_time
        or bl.end_time between v_booking.start_time and v_booking.end_time
        or (bl.start_time < v_booking.start_time and bl.end_time > v_booking.end_time)
      );

    if block_count > 0 then
      raise exception 'This therapist is blocked during the selected time'
        using errcode = '23P01';
    end if;
  end if;

  return new;
end;
$$;

create trigger trg_booking_therapists_before_write
  before insert or update on public.booking_therapists
  for each row execute function public.booking_therapists_before_write();

-- Extend the main booking guard so that (a) a new/moved booking's primary
-- therapist is also checked against OTHER bookings' secondary therapists,
-- and (b) if this booking already has a secondary therapist attached (e.g.
-- it's being moved/resized), that therapist is re-checked against the new
-- time too. On INSERT there's never a booking_therapists row yet (it's
-- attached in a second request right after), so this loop is a no-op extra
-- check there and only does real work on UPDATE.
create or replace function public.bookings_before_write()
returns trigger language plpgsql as $$
declare
  treatment_duration integer;
  conflict_count integer;
  block_count integer;
  local_start timestamp;
  local_end timestamp;
  hours record;
  v_therapist_ids bigint[];
  v_tid bigint;
begin
  if new.duration is null then
    select duration into treatment_duration from public.treatments where id = new.treatment_id;
    new.duration := treatment_duration;
  end if;

  new.end_time := new.start_time + (new.duration || ' minutes')::interval;

  if new.status in ('confirmed', 'tentative') then
    select array_agg(distinct tid) into v_therapist_ids
    from (
      select new.therapist_id as tid
      union
      select therapist_id from public.booking_therapists where booking_id = new.id
    ) t;

    foreach v_tid in array v_therapist_ids loop
      select count(*) into conflict_count
      from public.bookings b
      where b.deleted_at is null
        and b.id is distinct from new.id
        and b.status in ('confirmed', 'tentative')
        and (
          b.therapist_id = v_tid
          or exists (
            select 1 from public.booking_therapists bt
            where bt.booking_id = b.id and bt.therapist_id = v_tid
          )
        )
        and (
          b.start_time between new.start_time and new.end_time
          or b.end_time between new.start_time and new.end_time
          or (b.start_time < new.start_time and b.end_time > new.end_time)
        );

      if conflict_count > 0 then
        raise exception 'This therapist or room already has a booking during the selected time'
          using errcode = '23P01';
      end if;

      select count(*) into block_count
      from public.blocks bl
      where bl.deleted_at is null
        and bl.therapist_id = v_tid
        and (
          bl.start_time between new.start_time and new.end_time
          or bl.end_time between new.start_time and new.end_time
          or (bl.start_time < new.start_time and bl.end_time > new.end_time)
        );

      if block_count > 0 then
        raise exception 'This therapist or room is blocked during the selected time'
          using errcode = '23P01';
      end if;
    end loop;

    select count(*) into conflict_count
    from public.bookings b
    where b.deleted_at is null
      and b.id is distinct from new.id
      and b.status in ('confirmed', 'tentative')
      and b.room_id = new.room_id
      and (
        b.start_time between new.start_time and new.end_time
        or b.end_time between new.start_time and new.end_time
        or (b.start_time < new.start_time and b.end_time > new.end_time)
      );

    if conflict_count > 0 then
      raise exception 'This therapist or room already has a booking during the selected time'
        using errcode = '23P01';
    end if;

    select count(*) into block_count
    from public.blocks bl
    where bl.deleted_at is null
      and bl.room_id = new.room_id
      and (
        bl.start_time between new.start_time and new.end_time
        or bl.end_time between new.start_time and new.end_time
        or (bl.start_time < new.start_time and bl.end_time > new.end_time)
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

-- Extend the non-blocking preview to take a second therapist and to also
-- treat other bookings' booking_therapists rows as occupying that therapist,
-- matching the hard enforcement above.
create or replace function public.check_booking_conflicts(
  p_therapist_id bigint default null,
  p_room_id bigint default null,
  p_start_time timestamptz default null,
  p_end_time timestamptz default null,
  p_exclude_booking_id bigint default null,
  p_therapist_id_2 bigint default null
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
  select distinct b.id, b.guest_name, b.status, b.start_time, b.end_time,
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
      (
        p_therapist_id is not null
        and (b.therapist_id = p_therapist_id or exists (
          select 1 from public.booking_therapists bt where bt.booking_id = b.id and bt.therapist_id = p_therapist_id
        ))
        and (
          b.start_time between p_start_time and p_end_time
          or b.end_time between p_start_time and p_end_time
          or (b.start_time < p_start_time and b.end_time > p_end_time)
        )
      )
      or
      (
        p_therapist_id_2 is not null
        and (b.therapist_id = p_therapist_id_2 or exists (
          select 1 from public.booking_therapists bt where bt.booking_id = b.id and bt.therapist_id = p_therapist_id_2
        ))
        and (
          b.start_time between p_start_time and p_end_time
          or b.end_time between p_start_time and p_end_time
          or (b.start_time < p_start_time and b.end_time > p_end_time)
        )
      )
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
      (p_therapist_id_2 is not null and bl.therapist_id = p_therapist_id_2 and (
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

alter table public.booking_therapists enable row level security;
create policy "Authenticated users can read booking_therapists" on public.booking_therapists for select to authenticated using (true);
create policy "Authenticated users can write booking_therapists" on public.booking_therapists for insert to authenticated with check (true);
create policy "Authenticated users can update booking_therapists" on public.booking_therapists for update to authenticated using (true) with check (true);
create policy "Authenticated users can delete booking_therapists" on public.booking_therapists for delete to authenticated using (true);

-- Revenue/performance now account for pax: total/treatment revenue is the
-- (discounted) treatment price × pax, since that's what's actually charged;
-- therapist_performance is keyed off "assignments" (primary + secondary
-- therapist rows) rather than bookings, so a second pax's therapist gets
-- their own credit for the (un-multiplied) treatment price rather than the
-- booking's full pax-multiplied total.
create or replace function public.get_statistics(
  p_start_date date default null,
  p_end_date date default null
)
returns jsonb
language plpgsql stable as $$
declare
  v_start date := coalesce(p_start_date, date_trunc('month', current_date)::date);
  v_end date := coalesce(p_end_date, (date_trunc('month', current_date) + interval '1 month - 1 day')::date);
  v_range_start timestamptz := v_start;
  v_range_end timestamptz := v_end + interval '1 day';
  v_total_bookings integer;
  v_confirmed integer;
  v_completed integer;
  v_tentative integer;
  v_waiting integer;
  v_cancelled integer;
  v_total_therapists integer;
  v_active_therapists integer;
  v_total_rooms integer;
  v_total_capacity integer;
  v_total_treatments integer;
  v_active_treatments integer;
  v_total_revenue numeric;
  v_total_minutes numeric;
  v_avg_booking_value numeric;
  v_active_bookings_count integer;
  v_occupancy_rate numeric;
  v_total_products integer;
  v_low_stock_products integer;
  v_total_inventory_value numeric;
  v_therapist_performance jsonb;
  v_room_utilization jsonb;
  v_treatment_popularity jsonb;
  v_total_treatment_revenue numeric;
  v_most_popular jsonb;
begin
  select count(*) into v_total_bookings from public.bookings
    where deleted_at is null and start_time >= v_range_start and start_time < v_range_end;
  select count(*) into v_confirmed from public.bookings
    where deleted_at is null and start_time >= v_range_start and start_time < v_range_end and status = 'confirmed';
  select count(*) into v_completed from public.bookings
    where deleted_at is null and start_time >= v_range_start and start_time < v_range_end and status = 'completed';
  select count(*) into v_tentative from public.bookings
    where deleted_at is null and start_time >= v_range_start and start_time < v_range_end and status = 'tentative';
  select count(*) into v_waiting from public.bookings
    where deleted_at is null and start_time >= v_range_start and start_time < v_range_end and status = 'waiting_list';
  select count(*) into v_cancelled from public.bookings
    where deleted_at is null and start_time >= v_range_start and start_time < v_range_end and status = 'cancelled';

  select count(*), coalesce(sum(capacity), 0) into v_total_rooms, v_total_capacity
    from public.rooms where deleted_at is null;
  select count(*) into v_total_therapists from public.therapists where deleted_at is null;
  select count(*) into v_active_therapists from public.therapists where deleted_at is null and is_active;
  select count(*) into v_total_treatments from public.treatments where deleted_at is null;
  select count(*) into v_active_treatments from public.treatments where deleted_at is null and is_active;

  select coalesce(sum(public.booking_price(t.price, b.discount_type, b.discount_amount) * b.pax), 0), coalesce(sum(t.duration), 0)
    into v_total_revenue, v_total_minutes
    from public.bookings b join public.treatments t on t.id = b.treatment_id
    where b.deleted_at is null and b.start_time >= v_range_start and b.start_time < v_range_end
      and b.status in ('confirmed', 'completed');

  v_active_bookings_count := v_confirmed + v_completed;
  v_avg_booking_value := case when v_active_bookings_count > 0 then v_total_revenue / v_active_bookings_count else 0 end;
  v_occupancy_rate := case when v_total_capacity > 0
    then round(((v_total_minutes / 60) / (v_total_capacity * 8 * 30)) * 100, 2)
    else 0 end;

  select count(*), count(*) filter (where quantity <= reorder_level), coalesce(sum(quantity * coalesce(cost, 0)), 0)
    into v_total_products, v_low_stock_products, v_total_inventory_value
    from public.products where deleted_at is null;

  select coalesce(jsonb_agg(row order by sort_revenue desc, th_id asc), '[]'::jsonb) into v_therapist_performance from (
    select
      jsonb_build_object(
        'id', th.id,
        'name', th.name,
        'email', th.email,
        'total_bookings', count(a.booking_id),
        'total_hours', round(coalesce(sum(t.duration), 0) / 60.0, 2),
        'total_revenue', round(coalesce(sum(public.booking_price(t.price, a.discount_type, a.discount_amount)), 0), 2),
        'average_booking_value', case when count(a.booking_id) > 0
          then round(coalesce(sum(public.booking_price(t.price, a.discount_type, a.discount_amount)), 0) / count(a.booking_id), 2)
          else 0 end
      ) as row,
      coalesce(sum(public.booking_price(t.price, a.discount_type, a.discount_amount)), 0) as sort_revenue,
      th.id as th_id
    from public.therapists th
    left join (
      select b.id as booking_id, b.therapist_id, b.treatment_id, b.discount_type, b.discount_amount, b.status, b.start_time
      from public.bookings b
      where b.deleted_at is null
      union all
      select bt.booking_id, bt.therapist_id, b.treatment_id, b.discount_type, b.discount_amount, b.status, b.start_time
      from public.booking_therapists bt
      join public.bookings b on b.id = bt.booking_id
      where b.deleted_at is null
    ) a on a.therapist_id = th.id
      and a.start_time >= v_range_start and a.start_time < v_range_end and a.status in ('confirmed', 'completed')
    left join public.treatments t on t.id = a.treatment_id
    where th.deleted_at is null
    group by th.id, th.name, th.email
  ) ranked;

  select coalesce(jsonb_agg(row order by sort_bookings desc, r_id asc), '[]'::jsonb) into v_room_utilization from (
    select
      jsonb_build_object(
        'id', r.id,
        'name', r.name,
        'capacity', r.capacity,
        'total_bookings', count(b.id),
        'total_hours', round(coalesce(sum(t.duration), 0) / 60.0, 2),
        'utilization_percentage', case when coalesce(sum(t.duration), 0) > 0
          then round((coalesce(sum(t.duration), 0) / 60.0 / (r.capacity * 8 * 30)) * 100, 2)
          else 0 end
      ) as row,
      count(b.id) as sort_bookings,
      r.id as r_id
    from public.rooms r
    left join public.bookings b on b.room_id = r.id and b.deleted_at is null
      and b.start_time >= v_range_start and b.start_time < v_range_end and b.status in ('confirmed', 'completed')
    left join public.treatments t on t.id = b.treatment_id
    where r.deleted_at is null
    group by r.id, r.name, r.capacity
  ) ranked;

  select coalesce(sum(revenue_for_treatment), 0) into v_total_treatment_revenue
    from public.treatments tr
    left join lateral (
      select coalesce(sum(public.booking_price(tr.price, b.discount_type, b.discount_amount) * b.pax), 0) as revenue_for_treatment
      from public.bookings b
      where b.treatment_id = tr.id and b.deleted_at is null
        and b.start_time >= v_range_start and b.start_time < v_range_end and b.status in ('confirmed', 'completed')
    ) counted on true
    where tr.deleted_at is null;

  select coalesce(jsonb_agg(row order by sort_count desc, tr_id asc), '[]'::jsonb) into v_treatment_popularity from (
    select
      jsonb_build_object(
        'id', tr.id,
        'name', tr.name,
        'duration', tr.duration,
        'price', round(tr.price, 2),
        'booking_count', count(b.id),
        'total_revenue', round(coalesce(sum(public.booking_price(tr.price, b.discount_type, b.discount_amount) * b.pax), 0), 2),
        'revenue_percentage', case when v_total_treatment_revenue > 0
          then round((coalesce(sum(public.booking_price(tr.price, b.discount_type, b.discount_amount) * b.pax), 0) / v_total_treatment_revenue) * 100, 2)
          else 0 end
      ) as row,
      count(b.id) as sort_count,
      tr.id as tr_id
    from public.treatments tr
    left join public.bookings b on b.treatment_id = tr.id and b.deleted_at is null
      and b.start_time >= v_range_start and b.start_time < v_range_end and b.status in ('confirmed', 'completed')
    where tr.deleted_at is null
    group by tr.id, tr.name, tr.duration, tr.price
  ) ranked;

  v_most_popular := case when (v_treatment_popularity -> 0 ->> 'booking_count')::int > 0 then
    jsonb_build_object(
      'name', v_treatment_popularity -> 0 ->> 'name',
      'count', (v_treatment_popularity -> 0 ->> 'booking_count')::int,
      'revenue', (v_treatment_popularity -> 0 ->> 'total_revenue')::numeric
    )
  else null end;

  return jsonb_build_object(
    'period', jsonb_build_object('start_date', v_start, 'end_date', v_end),
    'overview', jsonb_build_object(
      'total_bookings', v_total_bookings,
      'confirmed_bookings', v_confirmed,
      'completed_bookings', v_completed,
      'tentative_bookings', v_tentative,
      'waiting_list_bookings', v_waiting,
      'cancelled_bookings', v_cancelled,
      'total_revenue', round(v_total_revenue, 2),
      'total_treatment_hours', round(v_total_minutes, 2),
      'average_booking_value', round(v_avg_booking_value, 2),
      'occupancy_rate', v_occupancy_rate,
      'most_popular_treatment', v_most_popular
    ),
    'resources', jsonb_build_object(
      'total_therapists', v_total_therapists,
      'active_therapists', v_active_therapists,
      'total_rooms', v_total_rooms,
      'total_capacity', v_total_capacity,
      'total_treatments', v_total_treatments,
      'active_treatments', v_active_treatments
    ),
    'inventory', jsonb_build_object(
      'total_products', v_total_products,
      'low_stock_products', v_low_stock_products,
      'total_inventory_value', round(v_total_inventory_value, 2)
    ),
    'therapist_performance', v_therapist_performance,
    'room_utilization', v_room_utilization,
    'treatment_popularity', v_treatment_popularity
  );
end;
$$;
