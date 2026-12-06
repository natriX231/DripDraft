-- DripDraft database: accounts, cloud designs and share links, sticker library, print orders,
-- premium (plans, subscriptions, catalog) and the admin panel.
--
-- Security model
--   * Row Level Security on every table. Clients (the anon and authenticated roles) get the
--     minimum grants, down to single columns, and policies decide which rows they see.
--   * Nobody can promote themselves: role, plan, ban and moderation columns are not writable by
--     clients. They change only through the admin functions below, which check public.is_admin()
--     and write an audit log, or through the service role (payment webhooks).
--   * Public reads (gallery, share links) go through functions that return only public fields.
--   * Security-definer functions use an empty search_path and fully qualified names.

-- Works whether or not the project grants API access to new tables automatically: every grant the
-- API roles need is given explicitly below, and everything else is revoked.
grant usage on schema public to anon, authenticated, service_role;

-- ---------------------------------------------------------------- helpers

create or replace function public.new_slug() returns text
language sql volatile set search_path = '' as $$
  -- 16 url-safe characters (96 random bits): unguessable share links
  select left(translate(encode(decode(replace(gen_random_uuid()::text, '-', ''), 'hex'), 'base64'), '+/=', '-_'), 16)
$$;

-- ---------------------------------------------------------------- profiles

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text check (char_length(display_name) between 1 and 40),
  role text not null default 'user' check (role in ('user', 'admin')),
  plan text not null default 'free' check (plan in ('free', 'pro')),
  -- null with plan 'pro' means "no end date" (granted by an admin)
  plan_until timestamptz,
  banned boolean not null default false,
  created_at timestamptz not null default now()
);

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin' and not banned)
$$;

create or replace function public.is_banned() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select banned from public.profiles where id = auth.uid()), false)
$$;

create or replace function public.has_pro() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and plan = 'pro' and not banned and (plan_until is null or plan_until > now())
  )
$$;

alter table public.profiles enable row level security;
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (display_name) on public.profiles to authenticated;

create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin());
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- every new account gets a profile; no personal data is copied into it
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id) values (new.id);
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------- designs

create table public.designs (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  title text not null default 'Untitled' check (char_length(title) between 1 and 80),
  product text not null check (product in ('tee', 'hoodie', 'sneaker', 'photo')),
  model text not null default '' check (model ~ '^[a-z0-9-]{0,32}$'),
  -- the editor's saved state; validated again by the client (src/sanitize.ts) before rendering
  data jsonb not null check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 2000000),
  preview_path text check (preview_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9_-]{1,64}\.(png|webp|jpg)$'),
  -- private: owner only; link: anyone with the share link; public: also in the gallery once approved
  visibility text not null default 'private' check (visibility in ('private', 'link', 'public')),
  moderation text not null default 'none' check (moderation in ('none', 'pending', 'approved', 'rejected')),
  share_slug text not null unique default public.new_slug(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index designs_owner_idx on public.designs (owner, updated_at desc);
create index designs_gallery_idx on public.designs (created_at desc) where visibility = 'public' and moderation = 'approved';
create index designs_pending_idx on public.designs (updated_at) where moderation = 'pending';

alter table public.designs enable row level security;
revoke all on public.designs from anon, authenticated;
grant select, delete on public.designs to authenticated;
grant insert (title, product, model, data, preview_path, visibility) on public.designs to authenticated;
grant update (title, product, model, data, preview_path, visibility) on public.designs to authenticated;

create policy designs_select on public.designs for select to authenticated
  using (owner = auth.uid() or public.is_admin());
create policy designs_insert on public.designs for insert to authenticated
  with check (owner = auth.uid() and not public.is_banned());
create policy designs_update on public.designs for update to authenticated
  using (owner = auth.uid()) with check (owner = auth.uid() and not public.is_banned());
create policy designs_delete on public.designs for delete to authenticated
  using (owner = auth.uid() or public.is_admin());

-- quotas, server-controlled columns and re-moderation after edits
create or replace function public.designs_guard() returns trigger
language plpgsql set search_path = '' as $$
declare
  n int;
  quota int := case when public.has_pro() then 500 else 10 end;
begin
  if tg_op = 'INSERT' then
    select count(*) into n from public.designs where owner = new.owner;
    if n >= quota then
      raise exception 'design limit reached (%)', quota using errcode = 'P0001', hint = 'upgrade';
    end if;
    new.share_slug := public.new_slug();
    new.created_at := now();
    new.moderation := case when new.visibility = 'public' then 'pending' else 'none' end;
  else
    new.share_slug := old.share_slug;
    new.created_at := old.created_at;
    if new.visibility <> 'public' then
      new.moderation := 'none';
    elsif old.visibility <> 'public'
      or new.data is distinct from old.data
      or new.title is distinct from old.title
      or new.preview_path is distinct from old.preview_path then
      new.moderation := 'pending';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger designs_guard
  before insert or update of title, product, model, data, preview_path, visibility on public.designs
  for each row execute function public.designs_guard();

-- a design opened from a share link; only public fields
create or replace function public.get_shared_design(slug text)
returns table (id uuid, title text, product text, model text, data jsonb, author text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select d.id, d.title, d.product, d.model, d.data, p.display_name, d.created_at
  from public.designs d join public.profiles p on p.id = d.owner
  where d.share_slug = slug and d.visibility in ('link', 'public') and d.moderation <> 'rejected' and not p.banned
$$;

-- the public gallery: approved designs only, no design data
create or replace function public.gallery(lim int default 24, off int default 0)
returns table (slug text, title text, product text, model text, preview_path text, author text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select d.share_slug, d.title, d.product, d.model, d.preview_path, p.display_name, d.created_at
  from public.designs d join public.profiles p on p.id = d.owner
  where d.visibility = 'public' and d.moderation = 'approved' and not p.banned
  order by d.created_at desc
  limit least(greatest(lim, 1), 60) offset greatest(off, 0)
$$;

-- ---------------------------------------------------------------- sticker library

create table public.stickers (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  title text not null default '' check (char_length(title) <= 40),
  image_path text not null check (image_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9_-]{1,64}\.(png|webp)$'),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now()
);
create index stickers_status_idx on public.stickers (status, created_at desc);

alter table public.stickers enable row level security;
revoke all on public.stickers from anon, authenticated;
grant select on public.stickers to anon, authenticated;
grant delete on public.stickers to authenticated;
grant insert (title, image_path) on public.stickers to authenticated;

create policy stickers_select on public.stickers for select to anon, authenticated
  using (status = 'approved' or owner = auth.uid() or public.is_admin());
create policy stickers_insert on public.stickers for insert to authenticated
  with check (owner = auth.uid() and not public.is_banned() and split_part(image_path, '/', 1) = auth.uid()::text);
create policy stickers_delete on public.stickers for delete to authenticated
  using (owner = auth.uid() or public.is_admin());

create or replace function public.stickers_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (select count(*) from public.stickers where owner = new.owner and status = 'pending') >= 20 then
    raise exception 'too many stickers waiting for review' using errcode = 'P0001';
  end if;
  new.status := 'pending';
  new.created_at := now();
  return new;
end $$;

create trigger stickers_guard before insert on public.stickers
  for each row execute function public.stickers_guard();

-- ---------------------------------------------------------------- print orders ("Get it made")

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  design_id uuid references public.designs (id) on delete set null,
  product text not null check (product in ('tee', 'hoodie', 'sneaker')),
  model text not null default '' check (model ~ '^[a-z0-9-]{0,32}$'),
  size text not null check (size ~ '^[A-Z0-9]{1,4}$'),
  quantity int not null default 1 check (quantity between 1 and 20),
  note text check (char_length(note) <= 500),
  -- delivery details; readable only by the customer and admins
  shipping jsonb check (jsonb_typeof(shipping) = 'object' and octet_length(shipping::text) <= 2000),
  status text not null default 'new'
    check (status in ('new', 'in_review', 'sent_to_print', 'shipped', 'done', 'cancelled')),
  provider_ref text check (char_length(provider_ref) <= 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index orders_owner_idx on public.orders (owner, created_at desc);
create index orders_status_idx on public.orders (status, created_at);

alter table public.orders enable row level security;
revoke all on public.orders from anon, authenticated;
grant select on public.orders to authenticated;
grant insert (design_id, product, model, size, quantity, note, shipping) on public.orders to authenticated;

create policy orders_select on public.orders for select to authenticated
  using (owner = auth.uid() or public.is_admin());
create policy orders_insert on public.orders for insert to authenticated
  with check (
    owner = auth.uid() and not public.is_banned()
    and (design_id is null or exists (select 1 from public.designs d where d.id = design_id and d.owner = auth.uid()))
  );

create or replace function public.orders_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (select count(*) from public.orders where owner = new.owner and status in ('new', 'in_review')) >= 5 then
    raise exception 'too many open orders' using errcode = 'P0001';
  end if;
  new.status := 'new';
  new.provider_ref := null;
  new.created_at := now();
  new.updated_at := now();
  return new;
end $$;

create trigger orders_guard before insert on public.orders
  for each row execute function public.orders_guard();

create or replace function public.cancel_my_order(order_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.orders set status = 'cancelled', updated_at = now()
  where id = order_id and owner = auth.uid() and status = 'new';
  if not found then
    raise exception 'order cannot be cancelled' using errcode = 'P0001';
  end if;
end $$;

-- ---------------------------------------------------------------- premium: subscriptions and catalog

-- written only by the payment webhook (service role); the client can read its own rows
create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  provider text not null check (provider in ('paddle', 'stripe', 'manual')),
  provider_ref text not null unique check (char_length(provider_ref) <= 200),
  status text not null check (status in ('active', 'trialing', 'past_due', 'paused', 'canceled')),
  current_period_end timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index subscriptions_user_idx on public.subscriptions (user_id);

alter table public.subscriptions enable row level security;
revoke all on public.subscriptions from anon, authenticated;
grant select on public.subscriptions to authenticated;
create policy subscriptions_select on public.subscriptions for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- an active subscription extends the plan; it never shortens an open-ended admin grant
create or replace function public.subscriptions_sync() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('active', 'trialing') then
    update public.profiles
    set plan = 'pro',
        plan_until = case
          when plan = 'pro' and plan_until is null then null
          else greatest(coalesce(plan_until, now()), coalesce(new.current_period_end, now()) + interval '3 days')
        end
    where id = new.user_id;
  end if;
  return new;
end $$;

create trigger subscriptions_sync after insert or update on public.subscriptions
  for each row execute function public.subscriptions_sync();

-- premium models, sticker and brush packs, feature switches
create table public.catalog_items (
  id text primary key check (id ~ '^[a-z0-9:-]{1,64}$'),
  kind text not null check (kind in ('model', 'sticker_pack', 'brush_pack', 'feature')),
  title text not null check (char_length(title) between 1 and 80),
  premium boolean not null default false,
  active boolean not null default true,
  sort int not null default 0,
  meta jsonb not null default '{}' check (jsonb_typeof(meta) = 'object' and octet_length(meta::text) <= 20000),
  -- file in the private "premium" storage bucket, if any
  asset_path text check (asset_path ~ '^[a-z0-9][a-z0-9/_.-]{0,199}$'),
  updated_at timestamptz not null default now()
);

alter table public.catalog_items enable row level security;
revoke all on public.catalog_items from anon, authenticated;
grant select on public.catalog_items to anon, authenticated;
grant insert, update, delete on public.catalog_items to authenticated;
create policy catalog_select on public.catalog_items for select to anon, authenticated
  using (active or public.is_admin());
create policy catalog_admin_insert on public.catalog_items for insert to authenticated
  with check (public.is_admin());
create policy catalog_admin_update on public.catalog_items for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy catalog_admin_delete on public.catalog_items for delete to authenticated
  using (public.is_admin());

-- ---------------------------------------------------------------- admin audit log

create table public.admin_audit (
  id bigint generated always as identity primary key,
  admin_id uuid,
  action text not null,
  target text,
  details jsonb not null default '{}',
  at timestamptz not null default now()
);
create index admin_audit_at_idx on public.admin_audit (at desc);

alter table public.admin_audit enable row level security;
revoke all on public.admin_audit from anon, authenticated;
grant select on public.admin_audit to authenticated;
create policy admin_audit_select on public.admin_audit for select to authenticated using (public.is_admin());

create or replace function public.audit(action text, target text, details jsonb default '{}')
returns void language sql security definer set search_path = '' as $$
  insert into public.admin_audit (admin_id, action, target, details) values (auth.uid(), action, target, details)
$$;

create or replace function public.catalog_audit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.audit('catalog.' || lower(tg_op), coalesce(new.id, old.id),
    jsonb_build_object('premium', coalesce(new.premium, old.premium), 'active', coalesce(new.active, old.active)));
  return coalesce(new, old);
end $$;

create trigger catalog_audit after insert or update or delete on public.catalog_items
  for each row execute function public.catalog_audit();

-- ---------------------------------------------------------------- admin functions

create or replace function public.require_admin() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end $$;

create or replace function public.admin_list_users(search text default '', lim int default 50, off int default 0)
returns table (
  id uuid, email text, display_name text, role text, plan text, plan_until timestamptz,
  banned boolean, created_at timestamptz, designs bigint, orders bigint
)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_admin();
  return query
    select p.id, u.email::text, p.display_name, p.role, p.plan, p.plan_until, p.banned, p.created_at,
      (select count(*) from public.designs d where d.owner = p.id),
      (select count(*) from public.orders o where o.owner = p.id)
    from public.profiles p join auth.users u on u.id = p.id
    where search = '' or u.email ilike '%' || search || '%' or p.display_name ilike '%' || search || '%'
    order by p.created_at desc
    limit least(greatest(lim, 1), 200) offset greatest(off, 0);
end $$;

create or replace function public.admin_set_user(
  target uuid,
  new_role text default null,
  new_plan text default null,
  new_plan_until timestamptz default null,
  clear_plan_until boolean default false,
  new_banned boolean default null
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_admin();
  if target = auth.uid() and (new_role is not null or new_banned is not null) then
    raise exception 'admins cannot change their own role or ban themselves' using errcode = 'P0001';
  end if;
  update public.profiles set
    role = coalesce(new_role, role),
    plan = coalesce(new_plan, plan),
    plan_until = case when clear_plan_until then null else coalesce(new_plan_until, plan_until) end,
    banned = coalesce(new_banned, banned)
  where id = target;
  if not found then
    raise exception 'no such user' using errcode = 'P0002';
  end if;
  perform public.audit('user.update', target::text, jsonb_strip_nulls(jsonb_build_object(
    'role', new_role, 'plan', new_plan, 'plan_until', new_plan_until,
    'clear_plan_until', nullif(clear_plan_until, false), 'banned', new_banned)));
end $$;

create or replace function public.admin_moderate_design(design uuid, decision text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_admin();
  if decision not in ('approved', 'rejected') then
    raise exception 'decision must be approved or rejected' using errcode = '22023';
  end if;
  update public.designs set moderation = decision where id = design and visibility = 'public';
  if not found then
    raise exception 'no such public design' using errcode = 'P0002';
  end if;
  perform public.audit('design.' || decision, design::text);
end $$;

create or replace function public.admin_moderate_sticker(sticker uuid, decision text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_admin();
  if decision not in ('approved', 'rejected') then
    raise exception 'decision must be approved or rejected' using errcode = '22023';
  end if;
  update public.stickers set status = decision where id = sticker;
  if not found then
    raise exception 'no such sticker' using errcode = 'P0002';
  end if;
  perform public.audit('sticker.' || decision, sticker::text);
end $$;

create or replace function public.admin_set_order_status(order_id uuid, new_status text, new_provider_ref text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_admin();
  update public.orders
  set status = new_status, provider_ref = coalesce(new_provider_ref, provider_ref), updated_at = now()
  where id = order_id;
  if not found then
    raise exception 'no such order' using errcode = 'P0002';
  end if;
  perform public.audit('order.status', order_id::text,
    jsonb_strip_nulls(jsonb_build_object('status', new_status, 'provider_ref', new_provider_ref)));
end $$;

create or replace function public.admin_stats() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_admin();
  return jsonb_build_object(
    'users', (select count(*) from public.profiles),
    'users_7d', (select count(*) from public.profiles where created_at > now() - interval '7 days'),
    'users_30d', (select count(*) from public.profiles where created_at > now() - interval '30 days'),
    'pro_users', (select count(*) from public.profiles where plan = 'pro' and (plan_until is null or plan_until > now())),
    'banned', (select count(*) from public.profiles where banned),
    'designs', (select count(*) from public.designs),
    'designs_7d', (select count(*) from public.designs where created_at > now() - interval '7 days'),
    'shared', (select count(*) from public.designs where visibility <> 'private'),
    'designs_pending', (select count(*) from public.designs where moderation = 'pending'),
    'stickers_pending', (select count(*) from public.stickers where status = 'pending'),
    'orders_by_status', coalesce((select jsonb_object_agg(status, n) from
      (select status, count(*) n from public.orders group by status) s), '{}'),
    'active_subscriptions', (select count(*) from public.subscriptions where status in ('active', 'trialing'))
  );
end $$;

-- ---------------------------------------------------------------- account deletion (GDPR)

-- removes the account and, by cascade, the profile, designs, stickers, orders and subscriptions.
-- The client deletes the user's storage files first (Storage API), then calls this.
create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  delete from auth.users where id = auth.uid();
end $$;

-- ---------------------------------------------------------------- function privileges

-- functions are executable by PUBLIC by default; open only what each role needs
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function
  public.is_admin(), public.is_banned(), public.has_pro(), public.new_slug(),
  public.get_shared_design(text), public.gallery(int, int)
to anon, authenticated;

grant execute on function
  public.cancel_my_order(uuid), public.delete_my_account(),
  public.admin_list_users(text, int, int),
  public.admin_set_user(uuid, text, text, timestamptz, boolean, boolean),
  public.admin_moderate_design(uuid, text), public.admin_moderate_sticker(uuid, text),
  public.admin_set_order_status(uuid, text, text), public.admin_stats()
to authenticated;

-- the service role (the secret key, used only by server code such as the payment webhook) bypasses
-- Row Level Security but still needs table and function grants
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

-- ---------------------------------------------------------------- storage

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('previews', 'previews', true, 1048576, array['image/png', 'image/webp', 'image/jpeg']),
  ('stickers', 'stickers', true, 1048576, array['image/png', 'image/webp']),
  ('premium', 'premium', false, 52428800, array['model/gltf-binary', 'image/png', 'image/webp', 'application/json'])
on conflict (id) do nothing;

-- previews and stickers: each user writes only inside a folder named after their user id
create policy media_select_own on storage.objects for select to authenticated
  using (bucket_id in ('previews', 'stickers') and (storage.foldername(name))[1] = auth.uid()::text);
create policy media_insert_own on storage.objects for insert to authenticated
  with check (
    bucket_id in ('previews', 'stickers') and (storage.foldername(name))[1] = auth.uid()::text
    and not public.is_banned()
  );
create policy media_update_own on storage.objects for update to authenticated
  using (bucket_id in ('previews', 'stickers') and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id in ('previews', 'stickers') and (storage.foldername(name))[1] = auth.uid()::text);
create policy media_delete_own_or_admin on storage.objects for delete to authenticated
  using (
    bucket_id in ('previews', 'stickers')
    and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin())
  );

-- premium files: free items for everyone, premium items for Pro users; admins manage the bucket
create policy premium_read on storage.objects for select to anon, authenticated
  using (
    bucket_id = 'premium' and (
      public.is_admin() or exists (
        select 1 from public.catalog_items c
        where c.asset_path = objects.name and c.active and (not c.premium or public.has_pro())
      )
    )
  );
create policy premium_admin_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'premium' and public.is_admin());
create policy premium_admin_update on storage.objects for update to authenticated
  using (bucket_id = 'premium' and public.is_admin()) with check (bucket_id = 'premium' and public.is_admin());
create policy premium_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'premium' and public.is_admin());
