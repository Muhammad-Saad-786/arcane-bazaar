-- Phase 5: Seller Stripe Connect Express accounts, crash-safe payout withdrawals,
-- commission tracking, and mode-isolated payout ledger.
-- Run after 202612270009_stripe_refunds.sql.
begin;

-- Mode-isolated Stripe Connect onboarding state per seller (sandbox vs live never mix!).
create table if not exists public.seller_payout_accounts (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null,
  payment_mode text not null check (payment_mode in ('sandbox', 'live')),
  stripe_account_id text not null unique,
  details_submitted boolean not null default false,
  charges_enabled boolean not null default false,
  payouts_enabled boolean not null default false,
  requirements_due jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (seller_id, payment_mode)
);

alter table public.seller_payout_accounts enable row level security;
revoke all on public.seller_payout_accounts from public, anon, authenticated;
grant select (
  id, seller_id, payment_mode, details_submitted, charges_enabled,
  payouts_enabled, requirements_due, created_at, updated_at
) on public.seller_payout_accounts to authenticated;

drop policy if exists read_own_payout_account on public.seller_payout_accounts;
create policy read_own_payout_account on public.seller_payout_accounts
  for select to authenticated using (seller_id = auth.uid());

drop policy if exists own_payout_account on public.seller_payout_accounts;
create policy own_payout_account on public.seller_payout_accounts as restrictive
  for select to authenticated using (seller_id = auth.uid());

drop policy if exists verified_session on public.seller_payout_accounts;
create policy verified_session on public.seller_payout_accounts as restrictive
  for all to authenticated
  using ((select public.arcane_session_valid()))
  with check ((select public.arcane_session_valid()));

-- Mode-isolated seller payout / withdrawal tracking ledger.
create table if not exists public.seller_payouts (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null,
  payment_mode text not null check (payment_mode in ('sandbox', 'live')),
  method text not null check (method in ('stripe_connect', 'paypal', 'bank', 'crypto', 'skrill')),
  amount_cents integer not null check (amount_cents >= 1000),
  amount_usd numeric(12,2) not null check (amount_usd >= 10),
  currency text not null default 'USD' check (currency = 'USD'),
  status text not null default 'processing' check (
    status in ('pending', 'processing', 'in_transit', 'paid', 'failed', 'reversed', 'cancelled')
  ),
  stripe_account_id text,
  stripe_transfer_id text unique,
  stripe_payout_id text unique,
  failure_message text,
  requested_at timestamptz not null default now(),
  completed_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists seller_payouts_seller_idx
  on public.seller_payouts(seller_id, requested_at desc);
create unique index if not exists seller_payouts_one_processing_idx
  on public.seller_payouts(seller_id, payment_mode)
  where status = 'processing';

alter table public.seller_payouts enable row level security;
revoke all on public.seller_payouts from public, anon, authenticated;
grant select (
  id, seller_id, payment_mode, method, amount_usd, currency, status,
  stripe_transfer_id, stripe_payout_id, failure_message, requested_at, completed_at
) on public.seller_payouts to authenticated;

drop policy if exists read_own_seller_payouts on public.seller_payouts;
create policy read_own_seller_payouts on public.seller_payouts
  for select to authenticated using (seller_id = auth.uid());

drop policy if exists own_seller_payouts on public.seller_payouts;
create policy own_seller_payouts on public.seller_payouts as restrictive
  for select to authenticated using (seller_id = auth.uid());

drop policy if exists verified_session on public.seller_payouts;
create policy verified_session on public.seller_payouts as restrictive
  for all to authenticated
  using ((select public.arcane_session_valid()))
  with check ((select public.arcane_session_valid()));

-- Verify seller KYC/verification eligibility for Stripe Connect onboarding & payouts.
create or replace function arcane_payments.assert_verified_seller(p_seller uuid) returns void
language plpgsql set search_path = '' as $$
begin
  if p_seller is null or not exists (
    select 1 from public.profiles
    where id = p_seller
      and banned is not true
      and (role = 'admin' or (role = 'seller' and verified_seller and kyc_verified and kyc_provider = 'persona'))
  ) then
    raise exception 'Seller verification required';
  end if;
end $$;

create or replace function public.payments_upsert_connect_account(
  p_seller uuid,
  p_mode text,
  p_stripe_account_id text,
  p_details_submitted boolean default false,
  p_charges_enabled boolean default false,
  p_payouts_enabled boolean default false,
  p_requirements_due jsonb default '[]'::jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  rec public.seller_payout_accounts%rowtype;
begin
  perform arcane_payments.assert_trusted_caller();
  if p_mode not in ('sandbox', 'live') or p_stripe_account_id is null then
    raise exception 'Invalid Connect account';
  end if;
  perform arcane_payments.assert_verified_seller(p_seller);

  insert into public.seller_payout_accounts (
    seller_id, payment_mode, stripe_account_id,
    details_submitted, charges_enabled, payouts_enabled, requirements_due, updated_at
  ) values (
    p_seller, p_mode, p_stripe_account_id,
    coalesce(p_details_submitted, false),
    coalesce(p_charges_enabled, false),
    coalesce(p_payouts_enabled, false),
    coalesce(p_requirements_due, '[]'::jsonb),
    now()
  )
  on conflict (seller_id, payment_mode) do update
    set stripe_account_id = excluded.stripe_account_id,
        details_submitted = excluded.details_submitted,
        charges_enabled = excluded.charges_enabled,
        payouts_enabled = excluded.payouts_enabled,
        requirements_due = excluded.requirements_due,
        updated_at = now()
  returning * into rec;

  return to_jsonb(rec);
end $$;

create or replace function public.payments_sync_connect_account_webhook(
  p_stripe_account_id text,
  p_mode text,
  p_details_submitted boolean,
  p_charges_enabled boolean,
  p_payouts_enabled boolean,
  p_requirements_due jsonb default '[]'::jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  rec public.seller_payout_accounts%rowtype;
begin
  perform arcane_payments.assert_trusted_caller();
  update public.seller_payout_accounts
    set details_submitted = coalesce(p_details_submitted, details_submitted),
        charges_enabled = coalesce(p_charges_enabled, charges_enabled),
        payouts_enabled = coalesce(p_payouts_enabled, payouts_enabled),
        requirements_due = coalesce(p_requirements_due, requirements_due),
        updated_at = now()
    where stripe_account_id = p_stripe_account_id
      and payment_mode = p_mode
    returning * into rec;

  if not found then
    return jsonb_build_object('found', false);
  end if;

  if rec.payouts_enabled then
    insert into public.notifications(user_id, title, message, type, link, read)
      values (
        rec.seller_id,
        'Stripe payout account ready',
        'Your Stripe Connect payout account is verified and ready for withdrawals.',
        'order',
        '/seller-dashboard/revenue',
        false
      );
  end if;

  return jsonb_build_object('found', true, 'seller_id', rec.seller_id, 'payouts_enabled', rec.payouts_enabled);
end $$;

-- Step 1 of crash-safe seller payout: lock wallet, verify seller + no chargeback holds,
-- immediately reserve (debit) the mode-isolated balance, and record processing payout.
create or replace function public.payments_reserve_seller_payout(
  p_seller uuid,
  p_amount_usd numeric,
  p_mode text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  acct public.seller_payout_accounts%rowtype;
  wallet_id_value uuid;
  clean_amount numeric(12,2);
  cents integer;
  payout_rec public.seller_payouts%rowtype;
begin
  perform arcane_payments.assert_trusted_caller();

  if p_mode not in ('sandbox', 'live') then
    raise exception 'Invalid payout mode';
  end if;
  perform arcane_payments.assert_verified_seller(p_seller);

  if p_amount_usd is null or p_amount_usd < 10 or p_amount_usd >= 'Infinity'::numeric
     or round(p_amount_usd, 2) <> p_amount_usd then
    raise exception 'Invalid payout amount';
  end if;

  clean_amount := round(p_amount_usd, 2);
  cents := round(clean_amount * 100)::integer;

  perform pg_advisory_xact_lock(hashtextextended('seller_payout:' || p_seller::text || ':' || p_mode, 0));

  select * into acct
    from public.seller_payout_accounts
    where seller_id = p_seller and payment_mode = p_mode
    for share;
  if not found or acct.payouts_enabled is not true then
    raise exception 'Stripe payout onboarding incomplete';
  end if;

  -- Block payout if seller currently has any active Stripe chargeback hold in this mode.
  if exists (
    select 1 from public.orders
    where seller_id = p_seller
      and coalesce(payment_mode, 'live') = p_mode
      and stripe_dispute_status in (
        'needs_response', 'under_review', 'warning_needs_response', 'warning_under_review'
      )
  ) then
    raise exception 'Chargeback hold active';
  end if;

  if exists (
    select 1 from public.seller_payouts
    where seller_id = p_seller and payment_mode = p_mode and status = 'processing'
  ) then
    raise exception 'Withdrawal already pending';
  end if;

  -- Atomically debit the mode-isolated wallet balance (prevents concurrent double-withdrawal).
  if p_mode = 'sandbox' then
    update public.wallets
      set sandbox_balance = sandbox_balance - clean_amount,
          updated_at = now()
      where user_id = p_seller and sandbox_balance >= clean_amount
      returning id into wallet_id_value;
  else
    update public.wallets
      set balance = balance - clean_amount,
          updated_at = now()
      where user_id = p_seller and balance >= clean_amount
      returning id into wallet_id_value;
  end if;

  if not found or wallet_id_value is null then
    raise exception 'Insufficient wallet balance';
  end if;

  insert into public.seller_payouts (
    seller_id, payment_mode, method, amount_cents, amount_usd, currency,
    status, stripe_account_id
  ) values (
    p_seller, p_mode, 'stripe_connect', cents, clean_amount, 'USD',
    'processing', acct.stripe_account_id
  ) returning * into payout_rec;

  return jsonb_build_object(
    'payout_id', payout_rec.id,
    'wallet_id', wallet_id_value,
    'stripe_account_id', acct.stripe_account_id,
    'amount_cents', cents,
    'amount_usd', clean_amount,
    'payment_mode', p_mode
  );
end $$;

-- Step 2 of crash-safe seller payout: record Stripe Transfer ID and finalize ledger entries.
create or replace function public.payments_finalize_seller_payout(
  p_payout_id uuid,
  p_stripe_transfer_id text,
  p_status text default 'paid'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  rec public.seller_payouts%rowtype;
  wallet_id_value uuid;
begin
  perform arcane_payments.assert_trusted_caller();
  if p_status not in ('in_transit', 'paid') then
    raise exception 'Invalid payout status';
  end if;

  select * into rec from public.seller_payouts where id = p_payout_id for update;
  if not found then
    raise exception 'Payout unavailable';
  end if;
  if rec.status in ('paid', 'in_transit') then
    return jsonb_build_object('payout_id', rec.id, 'status', rec.status, 'already_finalized', true);
  end if;

  select id into wallet_id_value from public.wallets where user_id = rec.seller_id;

  update public.seller_payouts
    set status = p_status,
        stripe_transfer_id = coalesce(p_stripe_transfer_id, stripe_transfer_id),
        completed_at = now(),
        updated_at = now()
    where id = p_payout_id;

  if wallet_id_value is not null then
    insert into public.wallet_transactions(wallet_id, amount, type, status, reference, payment_mode)
      values (wallet_id_value, -rec.amount_usd, 'purchase', 'completed', 'payout:' || p_payout_id::text, rec.payment_mode);
  end if;

  insert into public.transactions(
    seller_id, amount, type, status, description, payment_mode, stripe_transfer_id, net_amount
  ) values (
    rec.seller_id,
    -rec.amount_usd,
    'withdrawal',
    'completed',
    'Stripe Connect payout (' || rec.payment_mode || ') #' || left(p_payout_id::text, 8),
    rec.payment_mode,
    p_stripe_transfer_id,
    rec.amount_usd
  );

  insert into public.notifications(user_id, title, message, type, link, read)
    values (
      rec.seller_id,
      'Payout sent via Stripe Connect',
      '$' || to_char(rec.amount_usd, 'FM999999990.00') || ' USD transferred to your connected payout account.',
      'order',
      '/seller-dashboard/revenue',
      false
    );

  return jsonb_build_object(
    'payout_id', rec.id,
    'status', p_status,
    'stripe_transfer_id', p_stripe_transfer_id,
    'amount_usd', rec.amount_usd
  );
end $$;

-- Rollback reserved payout if Stripe transfer fails -> restores seller's mode-isolated wallet atomically!
create or replace function public.payments_fail_seller_payout(
  p_payout_id uuid,
  p_error text
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  rec public.seller_payouts%rowtype;
begin
  perform arcane_payments.assert_trusted_caller();

  select * into rec from public.seller_payouts where id = p_payout_id for update;
  if not found or rec.status <> 'processing' then
    return false;
  end if;

  if rec.payment_mode = 'sandbox' then
    update public.wallets
      set sandbox_balance = sandbox_balance + rec.amount_usd,
          updated_at = now()
      where user_id = rec.seller_id;
  else
    update public.wallets
      set balance = balance + rec.amount_usd,
          updated_at = now()
      where user_id = rec.seller_id;
  end if;

  update public.seller_payouts
    set status = 'failed',
        failure_message = left(coalesce(p_error, 'Payout transfer failed'), 500),
        completed_at = now(),
        updated_at = now()
    where id = p_payout_id;

  return true;
end $$;

-- Webhook sync for transfer.reversed / payout.failed / payout.paid updates.
create or replace function public.payments_sync_payout_webhook(
  p_stripe_transfer_id text default null,
  p_stripe_payout_id text default null,
  p_status text default 'paid',
  p_failure_message text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  rec public.seller_payouts%rowtype;
begin
  perform arcane_payments.assert_trusted_caller();
  if p_status not in ('in_transit', 'paid', 'failed', 'reversed') then
    raise exception 'Invalid payout webhook status';
  end if;

  select * into rec
    from public.seller_payouts
    where (p_stripe_transfer_id is not null and stripe_transfer_id = p_stripe_transfer_id)
       or (p_stripe_payout_id is not null and stripe_payout_id = p_stripe_payout_id)
    for update;

  if not found then
    return jsonb_build_object('found', false);
  end if;

  update public.seller_payouts
    set status = p_status,
        stripe_payout_id = coalesce(p_stripe_payout_id, stripe_payout_id),
        failure_message = coalesce(left(p_failure_message, 500), failure_message),
        completed_at = case when p_status in ('paid', 'failed', 'reversed') then coalesce(completed_at, now()) else completed_at end,
        updated_at = now()
    where id = rec.id;

  if p_status in ('failed', 'reversed') then
    insert into public.notifications(user_id, title, message, type, link, read)
      values (
        rec.seller_id,
        'Payout status update',
        'Payout #' || left(rec.id::text, 8) || ' marked ' || p_status || '. Contact support if needed.',
        'security',
        '/seller-dashboard/revenue',
        false
      );
  end if;

  return jsonb_build_object('found', true, 'payout_id', rec.id, 'status', p_status);
end $$;

revoke all on function
  public.payments_upsert_connect_account(uuid, text, text, boolean, boolean, boolean, jsonb),
  public.payments_sync_connect_account_webhook(text, text, boolean, boolean, boolean, jsonb),
  public.payments_reserve_seller_payout(uuid, numeric, text),
  public.payments_finalize_seller_payout(uuid, text, text),
  public.payments_fail_seller_payout(uuid, text),
  public.payments_sync_payout_webhook(text, text, text, text)
from public, anon, authenticated;

do $$
begin
  if to_regrole('service_role') is not null then
    grant execute on function
      public.payments_upsert_connect_account(uuid, text, text, boolean, boolean, boolean, jsonb),
      public.payments_sync_connect_account_webhook(text, text, boolean, boolean, boolean, jsonb),
      public.payments_reserve_seller_payout(uuid, numeric, text),
      public.payments_finalize_seller_payout(uuid, text, text),
      public.payments_fail_seller_payout(uuid, text),
      public.payments_sync_payout_webhook(text, text, text, text)
    to service_role;
  end if;
end $$;

commit;
