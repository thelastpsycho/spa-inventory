-- User management: per-user, per-resource permission matrix.
--
-- Until now every authenticated user was trusted equally (see the comment in
-- the init migration). This introduces a real distinction, but only where it
-- has to be enforced in the database: the `profiles` table itself, since
-- anyone with a browser devtools console can call supabase-js directly and
-- bypass whatever the React app hides. Every other table keeps the
-- "any authenticated user can do anything" policies from the init
-- migration — permission checks for those stay in the frontend (nav/route
-- gating), matching the resource's `level` in `profiles.permissions`.
--
-- `permissions` shape: { "<resource>": { "level": "none" | "view" | "manage" } }
-- Resources: dashboard, calendar, therapists, rooms, treatments, products,
-- statistics, users.

alter table public.profiles add column if not exists permissions jsonb not null default '{}'::jsonb;

create or replace function public.profile_permission_level(p_profile_id uuid, p_resource text)
returns text language sql stable as $$
  select coalesce(permissions -> p_resource ->> 'level', 'none')
  from public.profiles where id = p_profile_id;
$$;

-- Backfill: give every existing account full access so nobody is locked out
-- by this migration. Going forward, only the bootstrap first user gets this
-- by default (see handle_new_user below) — everyone else starts minimal and
-- an admin/manager grants access via the Users page.
update public.profiles set permissions = jsonb_build_object(
  'dashboard', jsonb_build_object('level', 'manage'),
  'calendar', jsonb_build_object('level', 'manage'),
  'therapists', jsonb_build_object('level', 'manage'),
  'rooms', jsonb_build_object('level', 'manage'),
  'treatments', jsonb_build_object('level', 'manage'),
  'products', jsonb_build_object('level', 'manage'),
  'statistics', jsonb_build_object('level', 'manage'),
  'users', jsonb_build_object('level', 'manage')
)
where permissions = '{}'::jsonb;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_is_first_user boolean;
begin
  select not exists (select 1 from public.profiles) into v_is_first_user;

  insert into public.profiles (id, name, role, is_active, permissions)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)),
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
        'users', jsonb_build_object('level', 'manage')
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

-- Anyone can read anyone else's profile (needed for the Users list page);
-- only self-updates and manager-performed updates are allowed to write.
drop policy if exists "Users can view their own profile" on public.profiles;
create policy "Authenticated users can read all profiles" on public.profiles
  for select to authenticated using (true);

create policy "Users with users:manage permission can update any profile" on public.profiles
  for update to authenticated
  using (public.profile_permission_level((select auth.uid()), 'users') = 'manage')
  with check (true);

-- Belt-and-suspenders: a user without users:manage can still hit the "update
-- own profile" policy directly via supabase-js (bypassing the React UI
-- entirely), so this trigger pins role/permissions/is_active back to their
-- previous values on self-updates unless the actor already has users:manage.
create or replace function public.profiles_guard_self_update()
returns trigger language plpgsql as $$
begin
  if (select auth.uid()) = old.id
     and public.profile_permission_level((select auth.uid()), 'users') <> 'manage' then
    new.role := old.role;
    new.permissions := old.permissions;
    new.is_active := old.is_active;
  end if;
  return new;
end;
$$;

create trigger profiles_guard_self_update
  before update on public.profiles
  for each row execute function public.profiles_guard_self_update();
