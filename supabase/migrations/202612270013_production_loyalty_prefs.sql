-- Phase 8: Production readiness — Functional Loyalty Program (earn, claim achievements, redeem to wallet),
-- persistent notification preferences, card-order verified reviews, live wallet Realtime, and query indexes.
-- Run after 202612270012_admin_platform.sql.
begin;

-- 1. Persistent user notification preferences & ensure loyalty columns exist safely.
alter table public.profiles
  add column if not exists notification_preferences jsonb not null default '{}'::jsonb,
  add column if not exists loyalty_points integer not null default 0,
  add column if not exists loyalty_tier text not null default 'bronze',
  add column if not exists created_at timestamptz not null default now();

-- Keep notification_preferences private (read only via my_marketplace_profile) and protect loyalty columns from direct client writes.
revoke select (notification_preferences) on public.profiles from public, anon, authenticated;
revoke insert (loyalty_points, loyalty_tier), update (loyalty_points, loyalty_tier)
  on public.profiles from public, anon, authenticated;

-- Update my_marketplace_profile() to include notification_preferences for the signed-in owner.
create or replace function public.my_marketplace_profile() returns jsonb
language sql stable security definer set search_path='' as $$
  select (select jsonb_object_agg(key,value) from jsonb_each(to_jsonb(p))
    where key in ('id','username','email','role','avatar_url','bio','created_at','verified_seller',
      'kyc_verified','kyc_provider','loyalty_points','loyalty_tier','trust_score','total_sales',
      'completed_orders','rating','banned','delivery_time','vacation_mode','paypal_email',
      'binance_usdt','bank_name','bank_account','skrill_email','notification_preferences'))
  from public.profiles p where p.id=auth.uid()
    and exists(select 1 from auth.sessions s where s.user_id=p.id and s.id::text=auth.jwt()->>'session_id'
      and (s.not_after is null or s.not_after>now()))
    and (auth.jwt()->>'aal'='aal2' or (auth.jwt()->>'aal'='aal1' and not exists(
      select 1 from auth.mfa_factors where user_id=p.id and status='verified')))
$$;
revoke all on function public.my_marketplace_profile() from public, anon;
grant execute on function public.my_marketplace_profile() to authenticated;

-- 2. Publish public.wallets to Supabase Realtime (already protected by RLS + verified_session + own_wallet).
do $$
begin
  if exists (select 1 from pg_catalog.pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_catalog.pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'wallets'
     ) then
    alter publication supabase_realtime add table public.wallets;
  end if;
end $$;

-- 3. Allow verified reviews for BOTH wallet-paid AND Stripe card-paid completed orders!
drop policy if exists verified_buyer_review on public.reviews;
create policy verified_buyer_review on public.reviews as restrictive for insert to authenticated
  with check (
    reviewer_id = auth.uid()
    and reviewer_id <> seller_id
    and rating in (1, 2, 3, 4, 5)
    and length(coalesce(comment, '')) <= 2000
    and exists (
      select 1 from public.orders o
      where o.id = reviews.order_id
        and o.buyer_id = auth.uid()
        and o.listing_id = reviews.listing_id
        and o.seller_id = reviews.seller_id
        and o.status = 'completed'
        and o.escrow_status = 'released'
        and o.checkout_key is not null
        and o.payment_method in ('wallet', 'card')
    )
    and public.marketplace_account_active()
  );

-- 4. Server-authoritative Loyalty Program tables & RPCs.
create table if not exists public.loyalty_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  points_delta integer not null,
  kind text not null check (kind in ('order_earned', 'achievement', 'redemption', 'admin_adjustment')),
  reference text,
  description text not null,
  created_at timestamptz not null default now()
);
create index if not exists loyalty_ledger_user_idx on public.loyalty_ledger(user_id, created_at desc);
create unique index if not exists loyalty_ledger_order_once_idx
  on public.loyalty_ledger(user_id, reference)
  where kind = 'order_earned' and reference is not null;

create table if not exists public.loyalty_achievements (
  user_id uuid not null,
  achievement_id text not null,
  points_awarded integer not null check (points_awarded > 0),
  claimed_at timestamptz not null default now(),
  primary key (user_id, achievement_id)
);

alter table public.loyalty_ledger enable row level security;
alter table public.loyalty_achievements enable row level security;
revoke all on public.loyalty_ledger, public.loyalty_achievements from public, anon, authenticated;
grant select on public.loyalty_ledger, public.loyalty_achievements to authenticated;

drop policy if exists verified_session on public.loyalty_ledger;
create policy verified_session on public.loyalty_ledger as restrictive for all to authenticated
  using ((select public.arcane_session_valid()))
  with check ((select public.arcane_session_valid()));

drop policy if exists own_loyalty_ledger on public.loyalty_ledger;
create policy own_loyalty_ledger on public.loyalty_ledger for select to authenticated
  using (user_id = auth.uid());

drop policy if exists verified_session on public.loyalty_achievements;
create policy verified_session on public.loyalty_achievements as restrictive for all to authenticated
  using ((select public.arcane_session_valid()))
  with check ((select public.arcane_session_valid()));

drop policy if exists own_loyalty_achievements on public.loyalty_achievements;
create policy own_loyalty_achievements on public.loyalty_achievements for select to authenticated
  using (user_id = auth.uid());

-- Tier calculation helper (private schema).
create or replace function arcane_admin.compute_loyalty_tier(p_points integer)
returns text
language sql immutable as $$
  select case
    when coalesce(p_points, 0) >= 5000 then 'elite'
    when coalesce(p_points, 0) >= 2000 then 'diamond'
    when coalesce(p_points, 0) >= 500 then 'gold'
    when coalesce(p_points, 0) >= 100 then 'silver'
    else 'bronze'
  end
$$;

-- Helper computing live achievement progress for any user.
create or replace function arcane_admin.loyalty_achievement_metrics(p_user uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  reviews_written int := 0;
  completed_orders int := 0;
  month_orders int := 0;
  distinct_categories int := 0;
  distinct_games int := 0;
  total_spent numeric := 0;
  account_days int := 0;
  has_game_col boolean := false;
begin
  select count(*)::int into reviews_written
    from public.reviews where reviewer_id = p_user;

  select count(*)::int,
         count(*) filter (where coalesce(updated_at, payment_date, now()) >= now() - interval '30 days')::int,
         coalesce(sum(amount), 0)
    into completed_orders, month_orders, total_spent
    from public.orders
    where buyer_id = p_user and status = 'completed' and escrow_status = 'released';

  select count(distinct lc.type)::int into distinct_categories
    from public.orders o
    join public.listings l on l.id = o.listing_id
    join public.listing_categories lc on lc.id = l.category_id
    where o.buyer_id = p_user and o.status = 'completed' and o.escrow_status = 'released';

  select exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'listings' and column_name = 'game_id'
  ) into has_game_col;

  if has_game_col then
    execute 'select count(distinct l.game_id)::int
      from public.orders o join public.listings l on l.id = o.listing_id
      where o.buyer_id = $1 and o.status = ''completed'' and o.escrow_status = ''released'' and l.game_id is not null'
      into distinct_games using p_user;
  end if;

  select greatest(0, floor(extract(epoch from (now() - coalesce(created_at, now()))) / 86400))::int
    into account_days
    from public.profiles where id = p_user;

  return jsonb_build_object(
    'critic', jsonb_build_object('progress', reviews_written, 'target', 1, 'points', 300),
    'trader', jsonb_build_object('progress', completed_orders, 'target', 2, 'points', 400),
    'speed', jsonb_build_object('progress', month_orders, 'target', 2, 'points', 500),
    'explorer', jsonb_build_object('progress', distinct_categories, 'target', 2, 'points', 400),
    'collector', jsonb_build_object('progress', distinct_games, 'target', 5, 'points', 600),
    'veteran', jsonb_build_object('progress', account_days, 'target', 180, 'points', 500),
    'spender', jsonb_build_object('progress', floor(total_spent)::int, 'target', 500, 'points', 1000)
  );
end $$;

-- Read complete loyalty state (points, tier, achievements progress, history ledger).
create or replace function public.get_loyalty_summary()
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  prof record;
  metrics jsonb;
  claimed_ids text[];
  ledger_rows jsonb;
begin
  perform arcane_safety.require_session();
  select loyalty_points, loyalty_tier into prof from public.profiles where id = uid;
  if not found then raise exception 'Account unavailable'; end if;

  metrics := arcane_admin.loyalty_achievement_metrics(uid);
  select coalesce(array_agg(achievement_id), '{}'::text[]) into claimed_ids
    from public.loyalty_achievements where user_id = uid;

  select coalesce(jsonb_agg(to_jsonb(l) order by l.created_at desc), '[]'::jsonb) into ledger_rows
    from (
      select id, points_delta, kind, reference, description, created_at
      from public.loyalty_ledger
      where user_id = uid
      order by created_at desc
      limit 40
    ) l;

  return jsonb_build_object(
    'points', coalesce(prof.loyalty_points, 0),
    'tier', arcane_admin.compute_loyalty_tier(coalesce(prof.loyalty_points, 0)),
    'points_per_dollar', 1000,
    'metrics', metrics,
    'claimed', to_jsonb(claimed_ids),
    'ledger', ledger_rows
  );
end $$;

-- Claim a completed loyalty achievement (server-verified, idempotent).
create or replace function public.claim_loyalty_achievement(p_achievement_id text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  metrics jsonb;
  entry jsonb;
  prog int;
  tgt int;
  award int;
  next_pts int;
  next_tier text;
begin
  perform arcane_safety.require_session();
  if not public.marketplace_account_active() then
    raise exception 'Account unavailable';
  end if;

  perform 1 from public.profiles where id = uid for update;
  metrics := arcane_admin.loyalty_achievement_metrics(uid);
  entry := metrics -> p_achievement_id;
  if entry is null then
    raise exception 'Unknown achievement';
  end if;

  prog := (entry->>'progress')::int;
  tgt := (entry->>'target')::int;
  award := (entry->>'points')::int;

  if prog < tgt then
    raise exception 'Achievement requirements not yet met';
  end if;

  insert into public.loyalty_achievements(user_id, achievement_id, points_awarded)
    values (uid, p_achievement_id, award)
    on conflict (user_id, achievement_id) do nothing;
  if not found then
    raise exception 'Achievement already claimed';
  end if;

  update public.profiles
    set loyalty_points = coalesce(loyalty_points, 0) + award,
        loyalty_tier = arcane_admin.compute_loyalty_tier(coalesce(loyalty_points, 0) + award)
    where id = uid
    returning loyalty_points, loyalty_tier into next_pts, next_tier;

  insert into public.loyalty_ledger(user_id, points_delta, kind, reference, description)
    values (uid, award, 'achievement', p_achievement_id, 'Claimed achievement: ' || p_achievement_id);

  insert into public.notifications(user_id, title, message, type, link, read)
    values (uid, 'Achievement Unlocked!', format('You earned +%s Loyalty Points.', award), 'order', '/dashboard/loyalty', false);

  return jsonb_build_object('awarded', award, 'points', next_pts, 'tier', next_tier);
end $$;

-- Redeem loyalty points directly into wallet store credit (1,000 pts = $1.00 USD).
create or replace function public.redeem_loyalty_points(
  p_points integer,
  p_mode text default 'live'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  mode text := case when p_mode = 'sandbox' then 'sandbox' else 'live' end;
  cur_pts int;
  next_pts int;
  next_tier text;
  credit_usd numeric(12,2);
  w_id uuid;
  new_bal numeric(12,2);
begin
  perform arcane_safety.require_session();
  if not public.marketplace_account_active() then
    raise exception 'Account unavailable';
  end if;
  if p_points is null or p_points < 1000 or p_points % 1000 <> 0 or p_points > 500000 then
    raise exception 'Redeem in multiples of 1,000 points (minimum 1,000)';
  end if;

  select coalesce(loyalty_points, 0) into cur_pts from public.profiles where id = uid for update;
  if cur_pts < p_points then
    raise exception 'Insufficient loyalty points';
  end if;

  credit_usd := round((p_points::numeric / 1000.0), 2);
  next_pts := cur_pts - p_points;
  next_tier := arcane_admin.compute_loyalty_tier(next_pts);

  update public.profiles
    set loyalty_points = next_pts,
        loyalty_tier = next_tier
    where id = uid;

  insert into public.wallets(user_id, balance, sandbox_balance, frozen_balance, reserved_balance, updated_at)
    values (uid, 0, 0, 0, 0, now())
    on conflict (user_id) do nothing;

  if mode = 'sandbox' then
    update public.wallets
      set sandbox_balance = coalesce(sandbox_balance, 0) + credit_usd, updated_at = now()
      where user_id = uid
      returning id, sandbox_balance into w_id, new_bal;
  else
    update public.wallets
      set balance = coalesce(balance, 0) + credit_usd, updated_at = now()
      where user_id = uid
      returning id, balance into w_id, new_bal;
  end if;

  insert into public.wallet_transactions(wallet_id, amount, type, status, reference, payment_mode)
    values (w_id, credit_usd, 'refund', 'completed', 'loyalty_redeem:' || p_points::text, mode);

  insert into public.loyalty_ledger(user_id, points_delta, kind, reference, description)
    values (uid, -p_points, 'redemption', w_id::text, format('Redeemed %s pts for $%s store credit', p_points, to_char(credit_usd, 'FM999990.00')));

  insert into public.notifications(user_id, title, message, type, link, read)
    values (uid, 'Loyalty Credit Added', format('$%s USD added to your wallet from %s loyalty points.', to_char(credit_usd, 'FM999990.00'), p_points), 'order', '/dashboard/wallet', false);

  return jsonb_build_object(
    'redeemed_points', p_points,
    'credited_usd', credit_usd,
    'points', next_pts,
    'tier', next_tier,
    'new_wallet_balance', new_bal,
    'mode', mode
  );
end $$;

revoke all on function
  public.get_loyalty_summary(),
  public.claim_loyalty_achievement(text),
  public.redeem_loyalty_points(integer, text)
from public, anon;

grant execute on function
  public.get_loyalty_summary(),
  public.claim_loyalty_achievement(text),
  public.redeem_loyalty_points(integer, text)
to authenticated;

revoke all on function
  arcane_admin.compute_loyalty_tier(integer),
  arcane_admin.loyalty_achievement_metrics(uuid)
from public, anon, authenticated;

-- 5. Automatically award buyer loyalty points (10 pts per $1 USD) when an order completes & escrow releases.
create or replace function arcane_admin.award_order_loyalty()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  pts int;
  next_pts int;
begin
  if new.status = 'completed' and new.escrow_status = 'released'
     and (old.status is distinct from 'completed' or old.escrow_status is distinct from 'released')
     and new.buyer_id is not null then
    pts := greatest(10, floor(coalesce(new.amount, 0) * 10)::int);
    insert into public.loyalty_ledger(user_id, points_delta, kind, reference, description)
      values (new.buyer_id, pts, 'order_earned', new.id::text, format('Completed Order #%s', left(new.id::text, 8)))
      on conflict do nothing;
    if found then
      update public.profiles
        set loyalty_points = coalesce(loyalty_points, 0) + pts,
            loyalty_tier = arcane_admin.compute_loyalty_tier(coalesce(loyalty_points, 0) + pts)
        where id = new.buyer_id
        returning loyalty_points into next_pts;

      insert into public.notifications(user_id, title, message, type, link, read)
        values (
          new.buyer_id,
          format('+%s Loyalty Points Earned', pts),
          format('Order #%s completed! You now have %s loyalty points.', left(new.id::text, 8), coalesce(next_pts, pts)),
          'order',
          '/dashboard/loyalty',
          false
        );
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_award_loyalty_on_order_complete on public.orders;
create trigger trg_award_loyalty_on_order_complete
  after update on public.orders
  for each row
  execute function arcane_admin.award_order_loyalty();

-- 6. Performance indexes for fast rendering across storefront, dashboards & admin console.
create index if not exists idx_orders_buyer_recent on public.orders(buyer_id, updated_at desc);
create index if not exists idx_orders_seller_recent on public.orders(seller_id, updated_at desc);
create index if not exists idx_orders_status_escrow on public.orders(status, escrow_status);
create index if not exists idx_listings_active_catalog on public.listings(status, approval_status, price);
create index if not exists idx_notifications_user_read on public.notifications(user_id, read);
create index if not exists idx_reviews_seller_recent on public.reviews(seller_id, rating);

commit;
