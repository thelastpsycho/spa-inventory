-- profiles never carried email (it lives on auth.users, which the client
-- can't query directly under anon/authenticated RLS), so the Users page
-- table and edit modal always rendered it blank for every row except the
-- logged-in user's own session (which AuthContext special-cased by hand).
-- Denormalize it onto profiles, same as name/role, and keep it in sync.

alter table public.profiles add column if not exists email text;

update public.profiles p
set email = u.email
from auth.users u
where u.id = p.id
  and p.email is distinct from u.email;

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

-- Keep it in sync if an email is ever changed via Supabase Auth directly
-- (dashboard, or a future "change email" flow this app doesn't have yet).
create or replace function public.handle_user_email_update()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.profiles set email = new.email where id = new.id;
  return new;
end;
$$;

drop trigger if exists on_auth_user_email_updated on auth.users;
create trigger on_auth_user_email_updated
  after update of email on auth.users
  for each row execute function public.handle_user_email_update();

revoke execute on function public.handle_user_email_update() from public, anon, authenticated;
