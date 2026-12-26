-- Phase 4: Crash-safe two-phase Stripe refunds for eligible cancellations, card disputes,
-- admin refund management, and Stripe charge.refunded webhook reconciliation.
-- Run after 202612270008_stripe_escrow_integration.sql.
begin;

-- Private audit & idempotency ledger for all Stripe refunds.
create table if not exists arcane_payments.refunds (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  payment_mode text not null check (payment_mode in ('sandbox', 'live')),
  kind text not null check (kind in ('cancel', 'dispute_refund', 'admin_refund', 'auto_refund', 'webhook_sync')),
  stripe_payment_intent_id text,
  stripe_refund_id text unique,
  amount_cents integer not null check (amount_cents > 0),
  amount_usd numeric(12,2) not null check (amount_usd > 0),
  currency text not null default 'USD',
  status text not null default 'processing' check (status in ('processing', 'succeeded', 'failed')),
  reason text,
  requested_by uuid,
  error text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create unique index if not exists refunds_active_per_order_once
  on arcane_payments.refunds(order_id)
  where status in ('processing', 'succeeded');
create index if not exists refunds_recent_idx
  on arcane_payments.refunds(created_at desc);

-- Step 1 of two-phase Stripe refund: lock order, validate authorization & state, reserve refund row.
create or replace function public.payments_reserve_card_refund(
  p_order uuid,
  p_actor uuid,
  p_actor_role text,
  p_kind text,
  p_reason text,
  p_seen_statements integer default null,
  p_mode text default 'sandbox'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  trade public.orders%rowtype;
  existing_refund arcane_payments.refunds%rowtype;
  clean_reason text;
  cents integer;
  refund_rec_id uuid;
begin
  perform arcane_payments.assert_trusted_caller();

  if p_order is null or p_actor is null or p_kind not in ('cancel', 'dispute_refund', 'admin_refund')
     or p_mode not in ('sandbox', 'live') then
    raise exception 'Invalid refund request';
  end if;

  clean_reason := btrim(coalesce(p_reason, ''));
  if length(clean_reason) = 0 then
    raise exception 'Reason required';
  end if;
  if p_kind in ('dispute_refund', 'admin_refund') and length(clean_reason) < 10 then
    raise exception 'Decision required';
  end if;

  if not exists (
    select 1 from public.profiles where id = p_actor and banned is not true
  ) then
    raise exception 'Account unavailable';
  end if;

  select * into trade from public.orders where id = p_order for update;
  if not found then
    raise exception 'Order unavailable';
  end if;

  if trade.payment_method <> 'card' or trade.stripe_payment_intent_id is null then
    raise exception 'Order is not a Stripe card payment';
  end if;

  if coalesce(trade.payment_mode, 'live') <> p_mode then
    raise exception 'Payment mode mismatch';
  end if;

  -- Check if already refunded or currently processing.
  select * into existing_refund
    from arcane_payments.refunds
    where order_id = p_order and status in ('processing', 'succeeded')
    limit 1;
  if found then
    if existing_refund.status = 'succeeded' then
      return jsonb_build_object(
        'state', 'already_refunded',
        'stripe_refund_id', existing_refund.stripe_refund_id,
        'order_id', p_order
      );
    end if;
    raise exception 'Refund already in progress';
  end if;

  if trade.escrow_status is distinct from 'held' then
    raise exception 'Order requires review';
  end if;

  -- Never issue a Stripe refund on top of an active Stripe chargeback (prevents double loss).
  if trade.stripe_dispute_status in (
    'needs_response', 'under_review', 'warning_needs_response', 'warning_under_review', 'lost'
  ) then
    raise exception 'Chargeback hold active';
  end if;

  -- Verify funding record exists in payment_sessions.
  if not exists (
    select 1 from public.payment_sessions ps
    where ps.order_id = p_order
      and ps.stripe_payment_intent_id = trade.stripe_payment_intent_id
      and ps.amount_usd = trade.amount
      and ps.payment_mode = p_mode
      and ps.status in ('succeeded', 'disputed')
  ) then
    raise exception 'Funding review required';
  end if;

  -- Role & state checks by refund kind.
  if p_kind = 'cancel' then
    if p_actor not in (trade.buyer_id, trade.seller_id) then
      raise exception 'Order unavailable';
    end if;
    if trade.status <> 'pending' then
      raise exception 'Order state changed';
    end if;
  elsif p_kind = 'dispute_refund' then
    if p_actor_role <> 'admin' or p_actor in (trade.buyer_id, trade.seller_id) then
      raise exception 'Review unavailable';
    end if;
    if trade.status <> 'disputed' then
      raise exception 'Case changed';
    end if;
    if p_seen_statements is not null
       and (select count(*) from arcane_safety.statements where order_id = p_order) is distinct from p_seen_statements then
      raise exception 'Case changed';
    end if;
    if not exists (
      select 1 from public.disputes where order_id = p_order and status = 'open'
    ) then
      raise exception 'Case changed';
    end if;
  elsif p_kind = 'admin_refund' then
    if p_actor_role <> 'admin' or p_actor in (trade.buyer_id, trade.seller_id) then
      raise exception 'Review unavailable';
    end if;
    if trade.status not in ('pending', 'accepted', 'delivered', 'disputed') then
      raise exception 'Order state changed';
    end if;
  end if;

  cents := round(trade.amount * 100)::integer;
  if cents <= 0 then
    raise exception 'Funding review required';
  end if;

  insert into arcane_payments.refunds (
    order_id, payment_mode, kind, stripe_payment_intent_id,
    amount_cents, amount_usd, currency, status, reason, requested_by
  ) values (
    p_order, p_mode, p_kind, trade.stripe_payment_intent_id,
    cents, trade.amount, 'USD', 'processing', left(clean_reason, 1000), p_actor
  ) returning id into refund_rec_id;

  return jsonb_build_object(
    'state', 'reserved',
    'refund_record_id', refund_rec_id,
    'order_id', p_order,
    'payment_intent_id', trade.stripe_payment_intent_id,
    'charge_id', trade.stripe_charge_id,
    'amount_cents', cents,
    'amount_usd', trade.amount,
    'payment_mode', p_mode,
    'buyer_id', trade.buyer_id,
    'seller_id', trade.seller_id
  );
end $$;

-- Step 2 of two-phase Stripe refund: finalize DB state after Stripe confirms refund creation.
create or replace function public.payments_finalize_card_refund(
  p_order uuid,
  p_stripe_refund_id text,
  p_actor uuid,
  p_kind text,
  p_reason text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  trade public.orders%rowtype;
  clean_reason text := left(btrim(coalesce(p_reason, 'Refunded')), 1000);
  recipient uuid;
  notice text;
begin
  perform arcane_payments.assert_trusted_caller();

  select * into trade from public.orders where id = p_order for update;
  if not found then
    raise exception 'Order unavailable';
  end if;

  if trade.escrow_status = 'refunded' and trade.stripe_refund_id is not null then
    return jsonb_build_object(
      'status', 'already_refunded',
      'order_id', p_order,
      'stripe_refund_id', trade.stripe_refund_id
    );
  end if;

  update arcane_payments.refunds
    set status = 'succeeded',
        stripe_refund_id = coalesce(p_stripe_refund_id, stripe_refund_id),
        completed_at = now()
    where order_id = p_order and status = 'processing';

  if p_kind = 'dispute_refund' then
    update public.disputes
      set status = 'resolved',
          safety_outcome = 'refund',
          safety_note = clean_reason,
          safety_reviewer = p_actor,
          safety_closed_at = now()
      where order_id = p_order and status = 'open';
  elsif p_kind = 'admin_refund' then
    update public.disputes
      set status = 'resolved',
          safety_outcome = 'refund',
          safety_note = clean_reason,
          safety_reviewer = p_actor,
          safety_closed_at = now()
      where order_id = p_order and status = 'open';
  end if;

  update arcane_payments.escrow_holds
    set status = 'refunded',
        resolved_by = p_actor,
        resolved_at = now()
    where order_id = p_order and status = 'active';

  insert into public.escrow_transactions(order_id, action, performed_by, details)
    values (
      p_order,
      'refunded',
      coalesce(p_actor, trade.buyer_id),
      'Stripe card refund ' || coalesce(p_stripe_refund_id, '') || ' · ' || left(clean_reason, 300)
    );

  update public.orders
    set status = 'cancelled',
        escrow_status = 'refunded',
        escrow_hold_reason = null,
        stripe_refund_id = coalesce(p_stripe_refund_id, stripe_refund_id),
        cancellation_reason = case
          when p_kind = 'dispute_refund' then 'Dispute refund (Stripe)'
          when p_kind = 'admin_refund' then 'Admin refund (Stripe)'
          else left(clean_reason, 500)
        end,
        dispute_outcome = case when p_kind in ('dispute_refund', 'admin_refund') and trade.status = 'disputed' then 'refund' else dispute_outcome end,
        dispute_summary = case when p_kind in ('dispute_refund', 'admin_refund') and trade.status = 'disputed' then clean_reason else dispute_summary end,
        updated_at = now()
    where id = p_order;

  update public.payment_sessions
    set status = 'refunded',
        updated_at = now()
    where order_id = p_order;

  -- Only restore inventory on pre-acceptance cancellations (never auto-relist disputed/delivered goods).
  if p_kind = 'cancel' then
    if trade.reserved_type = 'items' then
      update public.listings set quantity = quantity + 1 where id = trade.listing_id;
    end if;
    if trade.reserved_type in ('account', 'items') then
      update public.listings set status = 'active' where id = trade.listing_id and status = 'sold';
    end if;
    recipient := case when p_actor = trade.buyer_id then trade.seller_id else trade.buyer_id end;
    insert into public.notifications(user_id, title, message, type, link, read) values
      (recipient, 'Order cancelled and card refunded', 'Order #' || left(p_order::text, 8), 'order',
        case when recipient = trade.seller_id then '/seller-dashboard/orders' else '/dashboard/orders' end, false),
      (trade.buyer_id, 'Card refund initiated', 'Refund for Order #' || left(p_order::text, 8) || ' has been sent to your card.', 'order', '/dashboard/orders', false);
  else
    notice := case when p_kind = 'dispute_refund' then 'Dispute resolved · Card refunded' else 'Order refunded to card' end;
    insert into public.notifications(user_id, title, message, type, link, read) values
      (trade.buyer_id, notice, 'Order #' || left(p_order::text, 8), 'order', '/dashboard/orders', false),
      (trade.seller_id, notice, 'Order #' || left(p_order::text, 8), 'order', '/seller-dashboard/orders', false);
  end if;

  return jsonb_build_object(
    'status', 'refunded',
    'order_id', p_order,
    'stripe_refund_id', p_stripe_refund_id,
    'buyer_id', trade.buyer_id,
    'seller_id', trade.seller_id,
    'amount_usd', trade.amount
  );
end $$;

-- Roll back a failed Stripe refund attempt so the user/admin can safely retry.
create or replace function public.payments_fail_card_refund(
  p_order uuid,
  p_error text
) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform arcane_payments.assert_trusted_caller();
  update arcane_payments.refunds
    set status = 'failed',
        error = left(coalesce(p_error, 'Stripe refund failed'), 1000),
        completed_at = now()
    where order_id = p_order and status = 'processing';
  return found;
end $$;

-- Webhook reconciliation when Stripe confirms charge.refunded (covers crash recovery & dashboard refunds).
create or replace function public.payments_sync_stripe_refund(
  p_charge_id text,
  p_payment_intent_id text,
  p_stripe_refund_id text,
  p_mode text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  trade public.orders%rowtype;
begin
  perform arcane_payments.assert_trusted_caller();

  select * into trade
    from public.orders
    where (p_charge_id is not null and stripe_charge_id = p_charge_id)
       or (p_payment_intent_id is not null and stripe_payment_intent_id = p_payment_intent_id)
    for update;

  if not found then
    -- Still update payment_sessions if it was an auto-refunded race or deposit refund.
    update public.payment_sessions
      set status = 'refunded', updated_at = now()
      where (p_charge_id is not null and stripe_charge_id = p_charge_id)
         or (p_payment_intent_id is not null and stripe_payment_intent_id = p_payment_intent_id);
    return jsonb_build_object('found', false);
  end if;

  if trade.escrow_status = 'refunded' then
    update public.orders
      set stripe_refund_id = coalesce(p_stripe_refund_id, stripe_refund_id),
          updated_at = now()
      where id = trade.id;
    return jsonb_build_object('found', true, 'already_refunded', true, 'order_id', trade.id);
  end if;

  insert into arcane_payments.refunds (
    order_id, payment_mode, kind, stripe_payment_intent_id, stripe_refund_id,
    amount_cents, amount_usd, currency, status, reason, completed_at
  ) values (
    trade.id, coalesce(trade.payment_mode, p_mode), 'webhook_sync',
    trade.stripe_payment_intent_id, p_stripe_refund_id,
    round(trade.amount * 100)::integer, trade.amount, 'USD', 'succeeded',
    'Synchronized from Stripe charge.refunded webhook', now()
  ) on conflict do nothing;

  if trade.escrow_status = 'held' then
    return public.payments_finalize_card_refund(
      trade.id,
      p_stripe_refund_id,
      trade.buyer_id,
      'admin_refund',
      'Synchronized Stripe refund'
    );
  end if;

  update public.orders
    set stripe_refund_id = coalesce(p_stripe_refund_id, stripe_refund_id),
        updated_at = now()
    where id = trade.id;

  return jsonb_build_object('found', true, 'order_id', trade.id, 'note', 'post_release_refund_recorded');
end $$;

revoke all on all tables in schema arcane_payments from public, anon, authenticated;
revoke all on function
  public.payments_reserve_card_refund(uuid, uuid, text, text, text, integer, text),
  public.payments_finalize_card_refund(uuid, text, uuid, text, text),
  public.payments_fail_card_refund(uuid, text),
  public.payments_sync_stripe_refund(text, text, text, text)
from public, anon, authenticated;

do $$
begin
  if to_regrole('service_role') is not null then
    grant execute on function
      public.payments_reserve_card_refund(uuid, uuid, text, text, text, integer, text),
      public.payments_finalize_card_refund(uuid, text, uuid, text, text),
      public.payments_fail_card_refund(uuid, text),
      public.payments_sync_stripe_refund(text, text, text, text)
    to service_role;
  end if;
end $$;

commit;
