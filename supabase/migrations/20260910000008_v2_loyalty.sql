-- ============================================================================
-- Backend v2 — Migration 08: loyalty & favorites
-- ============================================================================
-- loyalty_memberships / loyalty_rewards / loyalty_transactions /
-- reward_redemptions / customer_favorites + RPCs.
--
-- v2 changes:
--   * customer_favorites.customer_id RENAMED to customer_user_id — the one
--     approved mechanical frontend edit (v1 had customer_id here while every
--     other table used customer_user_id).
--   * loyalty_transactions.related_order_id gets its missing FK.
--   * The referALL system (referrals table + 4 profile columns + reward RPCs)
--     is NOT rebuilt — all four RPCs were dropped in v1 (2026-05) and nothing
--     in src/ references the columns. The 'referral' reward_kind enum value
--     stays (types + data compatibility).
--   * customer_visits UNIQUE is (customer_id, cafe_id, login_session_id)
--     (defined in migration 06).
-- ============================================================================

create table public.loyalty_memberships (
  id uuid default gen_random_uuid() not null,
  cafe_id uuid not null,
  customer_user_id uuid not null,
  loyalty_points integer default 0 not null,
  total_visits integer default 0 not null,
  last_visit_at timestamptz,
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null,
  constraint loyalty_memberships_pkey primary key (id),
  constraint loyalty_memberships_cafe_customer_key unique (cafe_id, customer_user_id),
  constraint loyalty_memberships_cafe_id_fkey
    foreign key (cafe_id) references public.cafes(id) on delete cascade,
  constraint loyalty_memberships_customer_user_id_fkey
    foreign key (customer_user_id) references auth.users(id) on delete cascade
);

create table public.loyalty_rewards (
  id uuid default gen_random_uuid() not null,
  cafe_id uuid not null,
  title text not null,
  description text,
  required_points integer default 100 not null,
  kind public.reward_kind default 'points' not null,
  metadata jsonb default '{}' not null,
  active boolean default true not null,
  created_at timestamptz default now() not null,
  updated_at timestamptz default now() not null,
  constraint loyalty_rewards_pkey primary key (id),
  constraint loyalty_rewards_cafe_id_fkey
    foreign key (cafe_id) references public.cafes(id) on delete cascade
);

create table public.loyalty_transactions (
  id uuid default gen_random_uuid() not null,
  cafe_id uuid not null,
  customer_user_id uuid not null,
  points integer not null,
  type public.loyalty_txn_type default 'earned' not null,
  note text,
  related_order_id uuid,
  created_at timestamptz default now() not null,
  constraint loyalty_transactions_pkey primary key (id),
  constraint loyalty_transactions_cafe_id_fkey
    foreign key (cafe_id) references public.cafes(id) on delete cascade,
  constraint loyalty_transactions_customer_user_id_fkey
    foreign key (customer_user_id) references auth.users(id) on delete cascade,
  -- v1 had no FK here; added:
  constraint loyalty_transactions_related_order_id_fkey
    foreign key (related_order_id) references public.orders(id) on delete set null
);

create index idx_loyalty_txn_customer on public.loyalty_transactions (cafe_id, customer_user_id, created_at desc);

create table public.reward_redemptions (
  id uuid default gen_random_uuid() not null,
  cafe_id uuid not null,
  customer_user_id uuid not null,
  reward_id uuid not null,
  reward_title text not null,
  points_spent integer not null,
  code text not null,
  status public.redemption_status default 'pending' not null,
  created_at timestamptz default now() not null,
  redeemed_at timestamptz,
  constraint reward_redemptions_pkey primary key (id),
  constraint reward_redemptions_cafe_id_fkey
    foreign key (cafe_id) references public.cafes(id) on delete cascade,
  constraint reward_redemptions_customer_user_id_fkey
    foreign key (customer_user_id) references auth.users(id) on delete cascade,
  constraint reward_redemptions_reward_id_fkey
    foreign key (reward_id) references public.loyalty_rewards(id) on delete cascade
);

-- customer_favorites: RENAMED column customer_id → customer_user_id (v2).
create table public.customer_favorites (
  id uuid default gen_random_uuid() not null,
  customer_user_id uuid not null,
  cafe_id uuid not null,
  menu_item_id uuid not null,
  added_at timestamptz default now() not null,
  notes text,
  constraint customer_favorites_pkey primary key (id),
  constraint customer_favorites_customer_cafe_item_key
    unique (customer_user_id, cafe_id, menu_item_id),
  constraint customer_favorites_customer_user_id_fkey
    foreign key (customer_user_id) references auth.users(id) on delete cascade,
  constraint customer_favorites_cafe_id_fkey
    foreign key (cafe_id) references public.cafes(id) on delete cascade,
  constraint customer_favorites_menu_item_id_fkey
    foreign key (menu_item_id) references public.menu_items(id) on delete cascade
);

-- ─── RPCs ─────────────────────────────────────────────────────────────────

create or replace function public.redeem_reward(_reward_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare _user uuid := auth.uid(); _reward record; _points integer; _code text; _redemption_id uuid;
begin
  if _user is null then raise exception 'Not signed in'; end if;
  select id, cafe_id, title, required_points, active into _reward
  from public.loyalty_rewards where id = _reward_id;
  if not found or _reward.active = false then raise exception 'Reward not available'; end if;
  select loyalty_points into _points from public.loyalty_memberships
  where cafe_id = _reward.cafe_id and customer_user_id = _user for update;
  if _points is null or _points < _reward.required_points then raise exception 'Not enough points'; end if;
  update public.loyalty_memberships set loyalty_points = loyalty_points - _reward.required_points,
    updated_at = now()
  where cafe_id = _reward.cafe_id and customer_user_id = _user;
  _code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
  insert into public.reward_redemptions (cafe_id, customer_user_id, reward_id, reward_title, points_spent, code, status)
  values (_reward.cafe_id, _user, _reward.id, _reward.title, _reward.required_points, _code, 'pending')
  returning id into _redemption_id;
  insert into public.loyalty_transactions (cafe_id, customer_user_id, points, type, note)
  values (_reward.cafe_id, _user, -_reward.required_points, 'redeemed', _reward.title);
  return jsonb_build_object('id', _redemption_id, 'code', _code, 'points_spent', _reward.required_points);
end $$;

create or replace function public.approve_redemption(_redemption_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare _cafe uuid;
begin
  select cafe_id into _cafe from public.reward_redemptions where id = _redemption_id;
  if _cafe is null then raise exception 'Redemption not found'; end if;
  if not public.is_cafe_owner(auth.uid(), _cafe) then raise exception 'Not authorised'; end if;
  update public.reward_redemptions set status = 'redeemed', redeemed_at = now()
  where id = _redemption_id and status = 'pending';
end $$;

create or replace function public.adjust_loyalty_points(
  _cafe_id uuid, _customer_user_id uuid, _points integer, _note text default null
)
returns void
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $$
declare _current integer; _new integer;
begin
  if not public.is_cafe_owner(auth.uid(), _cafe_id) then raise exception 'Not authorised'; end if;
  select loyalty_points into _current from public.loyalty_memberships
  where cafe_id = _cafe_id and customer_user_id = _customer_user_id for update;
  if not found then
    insert into public.loyalty_memberships (cafe_id, customer_user_id, loyalty_points)
    values (_cafe_id, _customer_user_id, greatest(0, _points));
  else
    _new := greatest(0, _current + _points);
    update public.loyalty_memberships set loyalty_points = _new,
      last_visit_at = case when _points > 0 then now() else last_visit_at end,
      updated_at = now()
    where cafe_id = _cafe_id and customer_user_id = _customer_user_id;
  end if;
  insert into public.loyalty_transactions (cafe_id, customer_user_id, points, type, note)
  values (_cafe_id, _customer_user_id, _points, 'manual', coalesce(_note, 'Manual adjustment'));
end $$;

-- p_ prefix PRESERVED (frontend contract quirk: customerFavoritesService).
create or replace function public.get_customer_favorites(p_customer_id uuid, p_cafe_id uuid default null)
returns table(
  favorite_id uuid, menu_item_id uuid, item_name text, item_description text,
  item_price numeric, item_image_url text, category text,
  added_at timestamptz, notes text
)
language plpgsql
stable
security definer
set search_path to 'public', 'extensions'
as $$
begin
  if p_customer_id <> (select auth.uid())
     and not public.is_active_cafe_staff((select auth.uid()), p_cafe_id) then
    raise exception 'Unauthorized' using errcode = 'insufficient_privilege';
  end if;

  return query select cf.id, mi.id, mi.name, mi.description, mi.price, mi.image_url, mi.category, cf.added_at, cf.notes
  from public.customer_favorites cf join public.menu_items mi on cf.menu_item_id = mi.id
  where cf.customer_user_id = p_customer_id
    and (p_cafe_id is null or cf.cafe_id = p_cafe_id)
  order by cf.added_at desc;
end $$;

-- Redemption notification trigger.
create or replace function public.notify_owner_reward_redeemed()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'extensions'
as $$
declare _owner uuid;
begin
  if new.type <> 'redeemed' then return new; end if;
  select owner_user_id into _owner from public.cafes where id = new.cafe_id;
  if _owner is null then return new; end if;
  insert into public.notifications (owner_user_id, cafe_id, kind, title, body, related_id)
  values (_owner, new.cafe_id, 'reward_redeemed', 'Reward redeemed',
    abs(new.points)::text || ' points redeemed', new.id);
  return new;
end $$;

create trigger trg_notify_reward
after insert on public.loyalty_transactions
for each row execute function public.notify_owner_reward_redeemed();

-- ─── RLS ──────────────────────────────────────────────────────────────────

alter table public.loyalty_memberships enable row level security;
alter table public.loyalty_rewards enable row level security;
alter table public.loyalty_transactions enable row level security;
alter table public.reward_redemptions enable row level security;
alter table public.customer_favorites enable row level security;

create policy "Customer own membership" on public.loyalty_memberships
  for select using (customer_user_id = (select auth.uid()));

create policy "Owner reads memberships" on public.loyalty_memberships
  for select using (public.is_cafe_owner((select auth.uid()), cafe_id));

create policy "Public read active rewards" on public.loyalty_rewards
  for select using (active = true);

create policy "Owner manage rewards" on public.loyalty_rewards
  for all using (public.is_cafe_owner((select auth.uid()), cafe_id))
  with check (public.is_cafe_owner((select auth.uid()), cafe_id));

create policy "Customer own transactions" on public.loyalty_transactions
  for select using (customer_user_id = (select auth.uid()));

create policy "Owner reads transactions" on public.loyalty_transactions
  for select using (public.is_cafe_owner((select auth.uid()), cafe_id));

create policy "Customer own redemptions" on public.reward_redemptions
  for select using (customer_user_id = (select auth.uid()));

create policy "Owner reads redemptions" on public.reward_redemptions
  for select using (public.is_cafe_owner((select auth.uid()), cafe_id));

create policy "Own favorites" on public.customer_favorites
  for all using (customer_user_id = (select auth.uid()))
  with check (customer_user_id = (select auth.uid()));

-- ─── Triggers ─────────────────────────────────────────────────────────────

create trigger trg_loyalty_memberships_set_updated_at
before update on public.loyalty_memberships
for each row execute function public.set_updated_at();

create trigger trg_loyalty_rewards_set_updated_at
before update on public.loyalty_rewards
for each row execute function public.set_updated_at();

notify pgrst, 'reload schema';
