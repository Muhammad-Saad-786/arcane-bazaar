-- Phase 1: Stripe Sandbox foundation, direct card checkout, mode isolation & webhook idempotency.
-- Run after 202612240005_article_access.sql.
begin;

-- Private payment internals schema (never exposed to PostgREST / browser clients).
create schema if not exists arcane_payments;
revoke all on schema arcane_payments from public, anon, authenticated;

-- Separate sandbox & production wallet balances and mode-tagged ledgers.
alter table public.wallets
  add column if not exists sandbox_balance numeric(12,2) not null default 0;
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.wallets'::regclass and conname = 'wallets_sandbox_balance_nonneg'
  ) then
    alter table public.wallets
      add constraint wallets_sandbox_balance_nonneg check (sandbox_balance >= 0);
  end if;
end $$;

alter table public.orders
  add column if not exists payment_mode text not null default 'live',
  add column if not exists stripe_checkout_session_id text,
  add column if not exists stripe_payment_intent_id text,
  add column if not exists stripe_charge_id text,
  add column if not exists stripe_refund_id text,
  add column if not exists platform_fee_rate numeric(5,4) not null default 0,
  add column if not exists platform_fee_amount numeric(12,2) not null default 0,
  add column if not exists seller_net_amount numeric(12,2),
  add column if not exists three_d_secure_status text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.orders'::regclass and conname = 'orders_payment_mode_valid'
  ) then
    alter table public.orders
      add constraint orders_payment_mode_valid check (payment_mode in ('sandbox', 'live'));
  end if;
end $$;

create unique index if not exists orders_stripe_session_once
  on public.orders(stripe_checkout_session_id)
  where stripe_checkout_session_id is not null;
create unique index if not exists orders_stripe_pi_once
  on public.orders(stripe_payment_intent_id)
  where stripe_payment_intent_id is not null;

alter table public.wallet_transactions
  add column if not exists payment_mode text not null default 'live',
  add column if not exists stripe_payment_intent_id text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.wallet_transactions'::regclass and conname = 'wallet_tx_payment_mode_valid'
  ) then
    alter table public.wallet_transactions
      add constraint wallet_tx_payment_mode_valid check (payment_mode in ('sandbox', 'live'));
  end if;
end $$;

create unique index if not exists wallet_tx_stripe_pi_type_once
  on public.wallet_transactions(stripe_payment_intent_id, type)
  where stripe_payment_intent_id is not null;

alter table public.transactions
  add column if not exists payment_mode text not null default 'live',
  add column if not exists stripe_transfer_id text,
  add column if not exists stripe_payout_id text,
  add column if not exists fee_amount numeric(12,2) not null default 0,
  add column if not exists net_amount numeric(12,2);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.transactions'::regclass and conname = 'transactions_payment_mode_valid'
  ) then
    alter table public.transactions
      add constraint transactions_payment_mode_valid check (payment_mode in ('sandbox', 'live'));
  end if;
end $$;

-- Re-revoke any implicit write privileges on financial columns.
do $$
declare col record;
begin
  for col in select table_name, column_name from information_schema.columns
    where table_schema = 'public'
      and table_name in ('orders', 'wallets', 'wallet_transactions', 'transactions') loop
    execute format('revoke insert (%I), update (%I) on public.%I from public, anon, authenticated',
      col.column_name, col.column_name, col.table_name);
  end loop;
end $$;

-- Track Stripe Checkout / PaymentIntent sessions with strict idempotency.
create table if not exists public.payment_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  kind text not null check (kind in ('order', 'deposit')),
  payment_mode text not null check (payment_mode in ('sandbox', 'live')),
  checkout_key uuid not null,
  listing_id uuid,
  package_index integer,
  package_label text,
  order_id uuid references public.orders(id) on delete set null,
  amount_cents integer not null check (amount_cents > 0),
  amount_usd numeric(12,2) not null check (amount_usd > 0),
  currency text not null default 'USD' check (currency = 'USD'),
  stripe_checkout_session_id text,
  stripe_payment_intent_id text,
  stripe_charge_id text,
  status text not null default 'created' check (
    status in ('created', 'pending', 'requires_action', 'succeeded', 'failed', 'cancelled', 'expired', 'refunded', 'disputed')
  ),
  three_d_secure_status text,
  failure_code text,
  failure_message text,
  risk_score integer,
  risk_level text,
  fraud_flags jsonb not null default '[]'::jsonb,
  ip_hash text,
  user_agent_hash text,
  expires_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists payment_sessions_key_once
  on public.payment_sessions(user_id, kind, checkout_key);
create unique index if not exists payment_sessions_stripe_session_once
  on public.payment_sessions(stripe_checkout_session_id)
  where stripe_checkout_session_id is not null;
create unique index if not exists payment_sessions_stripe_pi_once
  on public.payment_sessions(stripe_payment_intent_id)
  where stripe_payment_intent_id is not null;
create index if not exists payment_sessions_user_recent_idx
  on public.payment_sessions(user_id, created_at desc);
create index if not exists payment_sessions_listing_active_idx
  on public.payment_sessions(listing_id, user_id)
  where kind = 'order' and status in ('created', 'pending', 'requires_action');

alter table public.payment_sessions enable row level security;
revoke all on public.payment_sessions from public, anon, authenticated;
grant select (
  id, user_id, kind, payment_mode, checkout_key, listing_id, package_index, package_label,
  order_id, amount_cents, amount_usd, currency, status, three_d_secure_status,
  failure_message, expires_at, completed_at, created_at, updated_at
) on public.payment_sessions to authenticated;

drop policy if exists read_own_payment_sessions on public.payment_sessions;
create policy read_own_payment_sessions on public.payment_sessions
  for select to authenticated using (user_id = auth.uid());

drop policy if exists own_payment_sessions on public.payment_sessions;
create policy own_payment_sessions on public.payment_sessions as restrictive
  for select to authenticated using (user_id = auth.uid());

drop policy if exists verified_session on public.payment_sessions;
create policy verified_session on public.payment_sessions as restrictive
  for all to authenticated
  using ((select public.arcane_session_valid()))
  with check ((select public.arcane_session_valid()));

-- Webhook deduplication & audit log (strictly private).
create table if not exists arcane_payments.webhook_events (
  stripe_event_id text primary key,
  payment_mode text not null check (payment_mode in ('sandbox', 'live')),
  event_type text not null,
  status text not null default 'processing' check (status in ('processing', 'processed', 'failed', 'ignored')),
  payload_hash text not null,
  error text,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);
create index if not exists webhook_events_received_idx
  on arcane_payments.webhook_events(received_at desc);

-- Allow verified buyers who paid by Stripe card (in addition to wallet) to leave reviews once released.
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

-- Defense-in-depth guard: only trusted server (service_role / postgres) may execute payment RPCs.
create or replace function arcane_payments.assert_trusted_caller() returns void
language plpgsql set search_path = '' as $$
begin
  if session_user in ('anon', 'authenticated')
     or coalesce(current_setting('request.jwt.claim.role', true), '') in ('anon', 'authenticated') then
    raise exception 'Forbidden';
  end if;
end $$;

-- Verify user session, MFA AAL2 requirement, and non-banned status from Node API endpoints.
create or replace function public.payments_verify_actor_session(
  p_user uuid,
  p_session_id text,
  p_aal text
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  prof record;
  session_ok boolean;
  mfa_enrolled boolean;
  aal_ok boolean;
begin
  perform arcane_payments.assert_trusted_caller();
  if p_user is null or p_session_id is null or length(trim(p_session_id)) = 0 then
    return jsonb_build_object('valid', false, 'reason', 'Verification required');
  end if;

  select id, role, banned, username, email
    into prof
    from public.profiles
    where id = p_user;
  if not found then
    return jsonb_build_object('valid', false, 'reason', 'Account unavailable');
  end if;
  if prof.banned is true then
    return jsonb_build_object('valid', false, 'reason', 'Account suspended');
  end if;

  select exists (
    select 1 from auth.sessions s
    where s.user_id = p_user
      and s.id::text = p_session_id
      and (s.not_after is null or s.not_after > now())
  ) into session_ok;
  if not session_ok then
    return jsonb_build_object('valid', false, 'reason', 'Verification required');
  end if;

  select exists (
    select 1 from auth.mfa_factors f
    where f.user_id = p_user and f.status = 'verified'
  ) into mfa_enrolled;

  aal_ok := (p_aal = 'aal2') or (p_aal = 'aal1' and not mfa_enrolled);
  if not aal_ok then
    return jsonb_build_object('valid', false, 'reason', 'Verification required', 'mfa_required', true);
  end if;

  return jsonb_build_object(
    'valid', true,
    'user_id', prof.id,
    'role', prof.role,
    'username', prof.username,
    'email', prof.email,
    'aal', p_aal,
    'mfa_enrolled', mfa_enrolled
  );
end $$;

-- Atomically validate a direct card checkout and register/return an idempotent payment_sessions row.
create or replace function public.payments_prepare_card_checkout(
  p_buyer uuid,
  p_listing uuid,
  p_package integer,
  p_label text,
  p_expected_price numeric,
  p_checkout_key uuid,
  p_mode text,
  p_ip_hash text default null,
  p_ua_hash text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  existing_session public.payment_sessions%rowtype;
  existing_order_id uuid;
  product public.listings%rowtype;
  category_kind text;
  option_data jsonb;
  price_usd numeric(12,2);
  cents integer;
  created_session public.payment_sessions%rowtype;
begin
  perform arcane_payments.assert_trusted_caller();

  if p_buyer is null or p_listing is null or p_checkout_key is null
     or p_mode not in ('sandbox', 'live') then
    raise exception 'Invalid checkout request';
  end if;

  if not exists (
    select 1 from public.profiles where id = p_buyer and banned is not true
  ) then
    raise exception 'Account unavailable';
  end if;

  -- Serialize retries per buyer + checkout key to prevent duplicate Stripe sessions.
  perform pg_advisory_xact_lock(hashtextextended('card_checkout:' || p_buyer::text || ':' || p_checkout_key::text, 0));

  select id into existing_order_id
    from public.orders
    where buyer_id = p_buyer and checkout_key = p_checkout_key;
  if found then
    return jsonb_build_object(
      'state', 'already_ordered',
      'order_id', existing_order_id
    );
  end if;

  select * into existing_session
    from public.payment_sessions
    where user_id = p_buyer and kind = 'order' and checkout_key = p_checkout_key
    for update;
  if found then
    if existing_session.status = 'succeeded' and existing_session.order_id is not null then
      return jsonb_build_object(
        'state', 'already_ordered',
        'session_record_id', existing_session.id,
        'order_id', existing_session.order_id
      );
    end if;
    if existing_session.status in ('created', 'pending', 'requires_action')
       and (existing_session.expires_at is null or existing_session.expires_at > now()) then
      return jsonb_build_object(
        'state', 'existing_session',
        'session_record_id', existing_session.id,
        'stripe_checkout_session_id', existing_session.stripe_checkout_session_id,
        'amount_usd', existing_session.amount_usd,
        'amount_cents', existing_session.amount_cents,
        'currency', existing_session.currency,
        'listing_id', existing_session.listing_id,
        'package_label', existing_session.package_label
      );
    end if;
    raise exception 'Checkout session already closed';
  end if;

  -- Serialize against concurrent suspension or listing modification.
  select * into product
    from public.listings
    where id = p_listing and status = 'active' and approval_status = 'approved'
    for share;
  if not found or product.seller_id = p_buyer then
    raise exception 'Offer unavailable';
  end if;

  if not exists (
    select 1 from public.profiles
    where id = product.seller_id
      and banned is not true
      and (role = 'admin' or (role = 'seller' and verified_seller and kyc_verified and kyc_provider = 'persona'))
  ) then
    raise exception 'Offer unavailable';
  end if;

  if exists (
    select 1 from arcane_safety.blocks b
    where (b.actor = product.seller_id and b.peer = p_buyer)
       or (b.actor = p_buyer and b.peer = product.seller_id)
  ) then
    raise exception 'Offer unavailable';
  end if;

  if not exists (
    select 1 from public.wallets where user_id = product.seller_id and balance is not null
  ) then
    raise exception 'Seller wallet unavailable';
  end if;

  select type into category_kind from public.listing_categories where id = product.category_id;
  if category_kind is null or category_kind not in ('account', 'items', 'topup', 'currency', 'boosting') then
    raise exception 'Offer unavailable';
  end if;

  price_usd := product.price;
  if category_kind in ('topup', 'currency') and jsonb_array_length(coalesce(to_jsonb(product.amount_options), '[]'::jsonb)) > 0 then
    if p_package is null or p_package < 0 then
      raise exception 'Package changed';
    end if;
    option_data := to_jsonb(product.amount_options) -> p_package;
    if option_data is null or p_label is null or option_data->>'amount' is distinct from p_label then
      raise exception 'Package changed';
    end if;
    price_usd := (option_data->>'price')::numeric;
  elsif p_label is not null then
    raise exception 'Package changed';
  end if;

  if price_usd is null or price_usd < 0.50 or price_usd >= 'Infinity'::numeric
     or round(price_usd, 2) <> price_usd then
    raise exception 'Price changed';
  end if;
  if p_expected_price is not null and price_usd is distinct from p_expected_price then
    raise exception 'Price changed';
  end if;

  if category_kind = 'account' then
    if exists (select 1 from public.orders where listing_id = p_listing and status <> 'cancelled') then
      raise exception 'Offer unavailable';
    end if;
    -- Prevent the same buyer opening duplicate parallel checkouts for the same exclusive account.
    select * into existing_session
      from public.payment_sessions ps
      where ps.user_id = p_buyer
        and ps.listing_id = p_listing
        and ps.kind = 'order'
        and ps.payment_mode = p_mode
        and ps.status in ('created', 'pending', 'requires_action')
        and (ps.expires_at is null or ps.expires_at > now())
      order by ps.created_at desc
      limit 1;
    if found then
      return jsonb_build_object(
        'state', 'existing_session',
        'session_record_id', existing_session.id,
        'stripe_checkout_session_id', existing_session.stripe_checkout_session_id,
        'amount_usd', existing_session.amount_usd,
        'amount_cents', existing_session.amount_cents,
        'currency', existing_session.currency,
        'listing_id', existing_session.listing_id,
        'package_label', existing_session.package_label
      );
    end if;
  elsif category_kind = 'items' then
    if coalesce(product.quantity, 0) < 1 then
      raise exception 'Out of stock';
    end if;
  end if;

  cents := round(price_usd * 100)::integer;

  insert into public.payment_sessions (
    user_id, kind, payment_mode, checkout_key, listing_id, package_index, package_label,
    amount_cents, amount_usd, currency, status, ip_hash, user_agent_hash, expires_at
  ) values (
    p_buyer, 'order', p_mode, p_checkout_key, p_listing,
    case when option_data is not null then p_package else null end,
    option_data->>'amount',
    cents, price_usd, 'USD', 'created', p_ip_hash, p_ua_hash, now() + interval '35 minutes'
  ) returning * into created_session;

  return jsonb_build_object(
    'state', 'new_session',
    'session_record_id', created_session.id,
    'checkout_key', created_session.checkout_key,
    'listing_id', p_listing,
    'listing_title', product.title,
    'seller_id', product.seller_id,
    'category_kind', category_kind,
    'package_label', option_data->>'amount',
    'amount_usd', price_usd,
    'amount_cents', cents,
    'currency', 'USD'
  );
end $$;

create or replace function public.payments_attach_stripe_session(
  p_session_record_id uuid,
  p_stripe_session_id text,
  p_stripe_payment_intent_id text default null,
  p_expires_at timestamptz default null
) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform arcane_payments.assert_trusted_caller();
  update public.payment_sessions
    set stripe_checkout_session_id = p_stripe_session_id,
        stripe_payment_intent_id = coalesce(p_stripe_payment_intent_id, stripe_payment_intent_id),
        status = case when status = 'created' then 'pending' else status end,
        expires_at = coalesce(p_expires_at, expires_at),
        updated_at = now()
    where id = p_session_record_id
      and (stripe_checkout_session_id is null or stripe_checkout_session_id = p_stripe_session_id);
  return found;
end $$;

create or replace function public.payments_record_webhook_event(
  p_event_id text,
  p_mode text,
  p_event_type text,
  p_payload_hash text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  inserted_id text;
  existing_status text;
begin
  perform arcane_payments.assert_trusted_caller();
  if p_event_id is null or p_mode not in ('sandbox', 'live') then
    raise exception 'Invalid webhook event';
  end if;

  insert into arcane_payments.webhook_events(stripe_event_id, payment_mode, event_type, status, payload_hash)
    values (p_event_id, p_mode, p_event_type, 'processing', p_payload_hash)
    on conflict (stripe_event_id) do nothing
    returning stripe_event_id into inserted_id;

  if inserted_id is not null then
    return jsonb_build_object('duplicate', false, 'status', 'processing');
  end if;

  select status into existing_status
    from arcane_payments.webhook_events
    where stripe_event_id = p_event_id;
  return jsonb_build_object('duplicate', true, 'status', existing_status);
end $$;

create or replace function public.payments_complete_webhook_event(
  p_event_id text,
  p_status text,
  p_error text default null
) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform arcane_payments.assert_trusted_caller();
  update arcane_payments.webhook_events
    set status = p_status,
        error = left(p_error, 2000),
        processed_at = now()
    where stripe_event_id = p_event_id;
  return found;
end $$;

-- Atomically finalize a verified Stripe Checkout card payment into a held escrow order.
-- If inventory disappeared during checkout, flags refund_required so the webhook auto-refunds immediately.
create or replace function public.payments_finalize_card_order(
  p_stripe_session_id text,
  p_payment_intent_id text,
  p_charge_id text,
  p_amount_cents integer,
  p_currency text,
  p_mode text,
  p_3ds_status text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  sess public.payment_sessions%rowtype;
  product public.listings%rowtype;
  category_kind text;
  result_id uuid;
begin
  perform arcane_payments.assert_trusted_caller();

  if p_stripe_session_id is null or p_mode not in ('sandbox', 'live') then
    raise exception 'Invalid payment confirmation';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('finalize_stripe:' || p_stripe_session_id, 0));

  select * into sess
    from public.payment_sessions
    where stripe_checkout_session_id = p_stripe_session_id
    for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;

  if sess.kind <> 'order' then
    raise exception 'Payment session kind mismatch';
  end if;

  if sess.payment_mode <> p_mode then
    raise exception 'Payment mode mismatch';
  end if;

  -- Idempotent replay check.
  if sess.order_id is not null then
    update public.payment_sessions
      set stripe_payment_intent_id = coalesce(p_payment_intent_id, stripe_payment_intent_id),
          stripe_charge_id = coalesce(p_charge_id, stripe_charge_id),
          three_d_secure_status = coalesce(p_3ds_status, three_d_secure_status),
          updated_at = now()
      where id = sess.id;
    return jsonb_build_object(
      'status', 'already_completed',
      'order_id', sess.order_id,
      'buyer_id', sess.user_id
    );
  end if;

  -- Verify Stripe paid amount and currency exactly match server-authorized session.
  if p_amount_cents is distinct from sess.amount_cents or upper(coalesce(p_currency, '')) <> sess.currency then
    update public.payment_sessions
      set status = 'failed',
          stripe_payment_intent_id = coalesce(p_payment_intent_id, stripe_payment_intent_id),
          stripe_charge_id = coalesce(p_charge_id, stripe_charge_id),
          failure_code = 'amount_mismatch',
          failure_message = 'Verified payment amount did not match the authorized order total.',
          updated_at = now()
      where id = sess.id;
    return jsonb_build_object(
      'status', 'refund_required',
      'reason', 'amount_mismatch',
      'payment_intent_id', p_payment_intent_id,
      'session_record_id', sess.id
    );
  end if;

  -- Check if an order already exists for this checkout_key or payment_intent_id.
  select id into result_id
    from public.orders
    where (buyer_id = sess.user_id and checkout_key = sess.checkout_key)
       or (p_payment_intent_id is not null and stripe_payment_intent_id = p_payment_intent_id)
    limit 1;
  if found then
    update public.payment_sessions
      set status = 'succeeded',
          order_id = result_id,
          stripe_payment_intent_id = coalesce(p_payment_intent_id, stripe_payment_intent_id),
          stripe_charge_id = coalesce(p_charge_id, stripe_charge_id),
          three_d_secure_status = coalesce(p_3ds_status, three_d_secure_status),
          completed_at = coalesce(completed_at, now()),
          updated_at = now()
      where id = sess.id;
    return jsonb_build_object(
      'status', 'already_completed',
      'order_id', result_id,
      'buyer_id', sess.user_id
    );
  end if;

  -- Lock listing and verify availability right before reserving inventory.
  select * into product
    from public.listings
    where id = sess.listing_id
      and status = 'active'
      and approval_status = 'approved'
    for update;

  if not found or product.seller_id = sess.user_id then
    update public.payment_sessions
      set status = 'failed',
          stripe_payment_intent_id = coalesce(p_payment_intent_id, stripe_payment_intent_id),
          stripe_charge_id = coalesce(p_charge_id, stripe_charge_id),
          three_d_secure_status = coalesce(p_3ds_status, three_d_secure_status),
          failure_code = 'inventory_unavailable',
          failure_message = 'This listing became unavailable during checkout. An automatic refund has been initiated.',
          updated_at = now()
      where id = sess.id;
    return jsonb_build_object(
      'status', 'refund_required',
      'reason', 'inventory_unavailable',
      'payment_intent_id', p_payment_intent_id,
      'session_record_id', sess.id
    );
  end if;

  select type into category_kind from public.listing_categories where id = product.category_id;

  if category_kind = 'account' then
    if exists (select 1 from public.orders where listing_id = sess.listing_id and status <> 'cancelled') then
      update public.payment_sessions
        set status = 'failed',
            stripe_payment_intent_id = coalesce(p_payment_intent_id, stripe_payment_intent_id),
            stripe_charge_id = coalesce(p_charge_id, stripe_charge_id),
            failure_code = 'inventory_unavailable',
            failure_message = 'This account was already purchased by another buyer. An automatic refund has been initiated.',
            updated_at = now()
        where id = sess.id;
      return jsonb_build_object(
        'status', 'refund_required',
        'reason', 'inventory_unavailable',
        'payment_intent_id', p_payment_intent_id,
        'session_record_id', sess.id
      );
    end if;
    update public.listings set status = 'sold' where id = sess.listing_id;
  elsif category_kind = 'items' then
    if coalesce(product.quantity, 0) < 1 then
      update public.payment_sessions
        set status = 'failed',
            stripe_payment_intent_id = coalesce(p_payment_intent_id, stripe_payment_intent_id),
            stripe_charge_id = coalesce(p_charge_id, stripe_charge_id),
            failure_code = 'out_of_stock',
            failure_message = 'This item sold out during checkout. An automatic refund has been initiated.',
            updated_at = now()
        where id = sess.id;
      return jsonb_build_object(
        'status', 'refund_required',
        'reason', 'out_of_stock',
        'payment_intent_id', p_payment_intent_id,
        'session_record_id', sess.id
      );
    end if;
    update public.listings set quantity = quantity - 1 where id = sess.listing_id;
    if product.quantity = 1 then
      update public.listings set status = 'sold' where id = sess.listing_id;
    end if;
  end if;

  insert into public.orders (
    buyer_id, seller_id, listing_id, amount, currency, status, escrow_status,
    payment_method, payment_mode, payment_date, checkout_key, package_details, reserved_type,
    stripe_checkout_session_id, stripe_payment_intent_id, stripe_charge_id, three_d_secure_status
  ) values (
    sess.user_id, product.seller_id, sess.listing_id, sess.amount_usd, 'USD', 'pending', 'held',
    'card', p_mode, now(), sess.checkout_key, sess.package_label, category_kind,
    p_stripe_session_id, p_payment_intent_id, p_charge_id, p_3ds_status
  ) returning id into result_id;

  insert into public.escrow_transactions(order_id, action, performed_by, details)
    values (
      result_id,
      'payment_held',
      sess.user_id,
      'Verified Stripe ' || p_mode || ' card payment held in escrow' ||
        case when p_3ds_status is not null then ' (3DS: ' || p_3ds_status || ')' else '' end
    );

  insert into public.notifications(user_id, title, message, type, link, read)
    values
      (product.seller_id, 'New order', product.title, 'order', '/seller-dashboard/orders', false),
      (sess.user_id, 'Payment verified', 'Order #' || left(result_id::text, 8) || ' is protected in escrow.', 'order', '/dashboard/orders', false);

  insert into public.messages(sender_id, receiver_id, order_id, listing_id, content, read)
    values (
      sess.user_id,
      product.seller_id,
      result_id,
      sess.listing_id,
      'Order #' || left(result_id::text, 8) || ' placed via verified card payment for ' || product.title,
      false
    );

  update public.payment_sessions
    set status = 'succeeded',
        order_id = result_id,
        stripe_payment_intent_id = coalesce(p_payment_intent_id, stripe_payment_intent_id),
        stripe_charge_id = coalesce(p_charge_id, stripe_charge_id),
        three_d_secure_status = coalesce(p_3ds_status, three_d_secure_status),
        completed_at = now(),
        updated_at = now()
    where id = sess.id;

  return jsonb_build_object(
    'status', 'completed',
    'order_id', result_id,
    'buyer_id', sess.user_id,
    'seller_id', product.seller_id,
    'amount_usd', sess.amount_usd,
    'listing_title', product.title
  );
end $$;

create or replace function public.payments_mark_session_status(
  p_stripe_session_id text default null,
  p_payment_intent_id text default null,
  p_status text default 'failed',
  p_failure_code text default null,
  p_failure_message text default null,
  p_3ds_status text default null
) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform arcane_payments.assert_trusted_caller();
  if p_status not in ('requires_action', 'failed', 'cancelled', 'expired', 'refunded', 'disputed') then
    raise exception 'Invalid session status';
  end if;

  update public.payment_sessions
    set status = p_status,
        stripe_payment_intent_id = coalesce(p_payment_intent_id, stripe_payment_intent_id),
        failure_code = coalesce(left(p_failure_code, 120), failure_code),
        failure_message = coalesce(left(p_failure_message, 500), failure_message),
        three_d_secure_status = coalesce(p_3ds_status, three_d_secure_status),
        updated_at = now()
    where (
      (p_stripe_session_id is not null and stripe_checkout_session_id = p_stripe_session_id)
      or (p_payment_intent_id is not null and stripe_payment_intent_id = p_payment_intent_id)
    )
    and (
      status not in ('succeeded', 'refunded')
      or p_status in ('refunded', 'disputed')
    );
  return found;
end $$;

-- Lock down all service-role payment functions: NEVER callable by anon or authenticated!
revoke all on all tables in schema arcane_payments from public, anon, authenticated;
revoke all on all functions in schema arcane_payments from public, anon, authenticated;
revoke all on function
  public.payments_verify_actor_session(uuid, text, text),
  public.payments_prepare_card_checkout(uuid, uuid, integer, text, numeric, uuid, text, text, text),
  public.payments_attach_stripe_session(uuid, text, text, timestamptz),
  public.payments_record_webhook_event(text, text, text, text),
  public.payments_complete_webhook_event(text, text, text),
  public.payments_finalize_card_order(text, text, text, integer, text, text, text),
  public.payments_mark_session_status(text, text, text, text, text, text)
from public, anon, authenticated;

do $$
begin
  if to_regrole('service_role') is not null then
    grant usage on schema arcane_payments to service_role;
    grant execute on function
      public.payments_verify_actor_session(uuid, text, text),
      public.payments_prepare_card_checkout(uuid, uuid, integer, text, numeric, uuid, text, text, text),
      public.payments_attach_stripe_session(uuid, text, text, timestamptz),
      public.payments_record_webhook_event(text, text, text, text),
      public.payments_complete_webhook_event(text, text, text),
      public.payments_finalize_card_order(text, text, text, integer, text, text, text),
      public.payments_mark_session_status(text, text, text, text, text, text)
    to service_role;
  end if;
end $$;

commit;
