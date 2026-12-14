-- Per-booking discount, applied to the treatment price. Stored as the raw
-- type/amount the staff entered (not a pre-computed final price) so editing
-- the discount later is just an update, and so revenue reporting can derive
-- the discounted price consistently in one place.

alter table public.bookings add column if not exists discount_type text
  check (discount_type in ('percentage', 'nominal'));
alter table public.bookings add column if not exists discount_amount numeric(10, 2) not null default 0
  check (discount_amount >= 0);
alter table public.bookings add constraint bookings_discount_percentage_check
  check (discount_type is distinct from 'percentage' or discount_amount <= 100);

create or replace function public.booking_price(p_treatment_price numeric, p_discount_type text, p_discount_amount numeric)
returns numeric language sql immutable as $$
  select greatest(0, case
    when p_discount_type = 'percentage' then p_treatment_price * (1 - coalesce(p_discount_amount, 0) / 100)
    when p_discount_type = 'nominal' then p_treatment_price - coalesce(p_discount_amount, 0)
    else p_treatment_price
  end);
$$;

-- Revenue everywhere in get_statistics() now runs through booking_price()
-- instead of summing raw treatment price, so discounts are reflected in
-- reporting (previously the only place price was used at all).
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

  select coalesce(sum(public.booking_price(t.price, b.discount_type, b.discount_amount)), 0), coalesce(sum(t.duration), 0)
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
        'total_bookings', count(b.id),
        'total_hours', round(coalesce(sum(t.duration), 0) / 60.0, 2),
        'total_revenue', round(coalesce(sum(public.booking_price(t.price, b.discount_type, b.discount_amount)), 0), 2),
        'average_booking_value', case when count(b.id) > 0
          then round(coalesce(sum(public.booking_price(t.price, b.discount_type, b.discount_amount)), 0) / count(b.id), 2)
          else 0 end
      ) as row,
      coalesce(sum(public.booking_price(t.price, b.discount_type, b.discount_amount)), 0) as sort_revenue,
      th.id as th_id
    from public.therapists th
    left join public.bookings b on b.therapist_id = th.id and b.deleted_at is null
      and b.start_time >= v_range_start and b.start_time < v_range_end and b.status in ('confirmed', 'completed')
    left join public.treatments t on t.id = b.treatment_id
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
      select coalesce(sum(public.booking_price(tr.price, b.discount_type, b.discount_amount)), 0) as revenue_for_treatment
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
        'total_revenue', round(coalesce(sum(public.booking_price(tr.price, b.discount_type, b.discount_amount)), 0), 2),
        'revenue_percentage', case when v_total_treatment_revenue > 0
          then round((coalesce(sum(public.booking_price(tr.price, b.discount_type, b.discount_amount)), 0) / v_total_treatment_revenue) * 100, 2)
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
