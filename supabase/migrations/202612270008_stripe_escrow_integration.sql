-- Phase 3: Connect verified Stripe card & sandbox payments to TradeShield escrow,
-- mode-isolated seller earnings release with tiered platform commission, and dispute/chargeback holds.
-- Run after 202612270007_wallet_deposits.sql.
begin;

alter table public.orders
  add column if not exists stripe_dispute_id text,
  add column if not exists stripe_dispute_status text,
  add column if not exists escrow_hold_reason text;

create unique index if not exists orders_stripe_dispute_once
  on public.orders(stripe_dispute_id)
  where stripe_dispute_id is not null;

-- Re-revoke write privileges on newly added order columns.
revoke insert (stripe_dispute_id, stripe_dispute_status, escrow_hold_reason),
  update (stripe_dispute_id, stripe_dispute_status, escrow_hold_reason)
  on public.orders from public, anon, authenticated;

-- Private audit table for escrow holds (disputes, chargebacks, fraud holds).
create table if not exists arcane_payments.escrow_holds (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  reason text not null check (reason in ('buyer_dispute', 'stripe_chargeback', 'fraud_review', 'admin_hold')),
  status text not null default 'active' check (status in ('active', 'released', 'refunded', 'forfeited')),
  reference text,
  details text,
  created_by uuid,
  resolved_by uuid,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index if not exists escrow_holds_order_idx on arcane_payments.escrow_holds(order_id, status);

-- Tiered platform commission schedule matching BecomeSeller & SellerOverview:
--   0-9 completed orders: 8% (0.08)
--  10-49 completed orders: 7% (0.07)
--  50-199 completed orders: 6% (0.06)
-- 200+ completed orders: 5% (0.05)
create or replace function arcane_payments.seller_commission_rate(p_seller uuid)
returns numeric(5,4)
language sql stable security definer set search_path = '' as $$
  select case
    when coalesce((select completed_orders from public.profiles where id = p_seller), 0) >= 200 then 0.0500::numeric(5,4)
    when coalesce((select completed_orders from public.profiles where id = p_seller), 0) >= 50 then 0.0600::numeric(5,4)
    when coalesce((select completed_orders from public.profiles where id = p_seller), 0) >= 10 then 0.0700::numeric(5,4)
    else 0.0800::numeric(5,4)
  end
$$;

-- Helper: credit seller wallet in the exact payment_mode ('sandbox' vs 'live') after deducting commission.
create or replace function arcane_payments.release_order_escrow_internal(
  p_order_id uuid,
  p_actor uuid,
  p_details text,
  p_dispute_outcome text default null,
  p_dispute_summary text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  trade public.orders%rowtype;
  wallet_id_value uuid;
  fee_rate numeric(5,4);
  fee_amount numeric(12,2);
  net_amount numeric(12,2);
  mode text;
begin
  select * into trade from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'Order unavailable';
  end if;

  if trade.escrow_status is distinct from 'held' then
    raise exception 'Order requires review';
  end if;

  if trade.stripe_dispute_status in (
    'needs_response', 'under_review', 'warning_needs_response', 'warning_under_review'
  ) then
    raise exception 'Chargeback hold active';
  end if;

  mode := coalesce(trade.payment_mode, 'live');
  fee_rate := arcane_payments.seller_commission_rate(trade.seller_id);
  fee_amount := round(trade.amount * fee_rate, 2);
  if fee_amount < 0 then fee_amount := 0; end if;
  if fee_amount >= trade.amount then fee_amount := 0; end if;
  net_amount := round(trade.amount - fee_amount, 2);

  insert into public.wallets(user_id, balance, sandbox_balance, updated_at)
    values (trade.seller_id, 0, 0, now())
    on conflict (user_id) do nothing;

  if mode = 'sandbox' then
    update public.wallets
      set sandbox_balance = sandbox_balance + net_amount,
          updated_at = now()
      where user_id = trade.seller_id and sandbox_balance is not null
      returning id into wallet_id_value;
  else
    update public.wallets
      set balance = balance + net_amount,
          updated_at = now()
      where user_id = trade.seller_id and balance is not null
      returning id into wallet_id_value;
  end if;

  if not found or wallet_id_value is null then
    raise exception 'Seller wallet unavailable';
  end if;

  insert into public.wallet_transactions(wallet_id, amount, type, status, reference, payment_mode)
    values (wallet_id_value, net_amount, 'sale', 'completed', p_order_id::text, mode);

  insert into public.transactions(
    seller_id, amount, type, status, description, payment_mode, fee_amount, net_amount
  ) values (
    trade.seller_id,
    net_amount,
    'sale',
    'completed',
    'Order #' || left(p_order_id::text, 8) || ' (net after ' || round(fee_rate * 100, 0)::text || '% fee)',
    mode,
    fee_amount,
    net_amount
  );

  insert into public.escrow_transactions(order_id, action, performed_by, details)
    values (
      p_order_id,
      'escrow_released',
      p_actor,
      p_details || ' · Net $' || to_char(net_amount, 'FM999999990.00') ||
        ' (Fee $' || to_char(fee_amount, 'FM999999990.00') || ', ' || mode || ')'
    );

  update arcane_payments.escrow_holds
    set status = 'released',
        resolved_by = p_actor,
        resolved_at = now()
    where order_id = p_order_id and status = 'active';

  update public.orders
    set status = 'completed',
        escrow_status = 'released',
        escrow_released_at = now(),
        escrow_hold_reason = null,
        platform_fee_rate = fee_rate,
        platform_fee_amount = fee_amount,
        seller_net_amount = net_amount,
        dispute_outcome = coalesce(p_dispute_outcome, dispute_outcome),
        dispute_summary = coalesce(p_dispute_summary, dispute_summary),
        updated_at = now()
    where id = p_order_id;

  -- Only live completed orders advance seller commercial reputation/sales counters.
  if mode = 'live' then
    update public.profiles
      set completed_orders = coalesce(completed_orders, 0) + 1,
          total_sales = coalesce(total_sales, 0) + 1
      where id = trade.seller_id and banned is not true;
  end if;

  return jsonb_build_object(
    'order_id', p_order_id,
    'payment_mode', mode,
    'gross_amount', trade.amount,
    'fee_rate', fee_rate,
    'fee_amount', fee_amount,
    'net_amount', net_amount
  );
end $$;

-- Upgrade private transition_wallet_order to handle BOTH wallet & verified Stripe card orders,
-- preserve sandbox/live balance isolation, freeze escrow on disputes, and enforce Stripe refund path for card cancels.
create or replace function arcane_safety.transition_wallet_order(
  p_order uuid, p_action text, p_note text default '', p_proof text default null,
  p_reason text default ''
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  trade public.orders%rowtype;
  wallet_id_value uuid;
  recipient uuid;
  title_value text;
  mode text;
begin
  select * into trade from public.orders where id = p_order for update;
  if not found or actor is null or actor not in (trade.buyer_id, trade.seller_id)
    or not exists(select 1 from public.profiles where id = actor and banned is not true)
  then raise exception 'Order unavailable'; end if;

  if trade.checkout_key is null or trade.escrow_status is distinct from 'held' then
    raise exception 'Order requires review';
  end if;

  mode := coalesce(trade.payment_mode, 'live');
  recipient := case when actor = trade.buyer_id then trade.seller_id else trade.buyer_id end;

  if p_action = 'accept' and actor = trade.seller_id and trade.status = 'pending' then
    if trade.stripe_dispute_status in (
      'needs_response', 'under_review', 'warning_needs_response', 'warning_under_review'
    ) then
      raise exception 'Chargeback hold active';
    end if;
    update public.orders set status = 'accepted', updated_at = now() where id = p_order;
    title_value := 'Order accepted';

  elsif p_action = 'deliver' and actor = trade.seller_id and trade.status = 'accepted' then
    if trade.stripe_dispute_status in (
      'needs_response', 'under_review', 'warning_needs_response', 'warning_under_review'
    ) then
      raise exception 'Chargeback hold active';
    end if;
    if split_part(p_proof, '/', 1) is distinct from p_order::text or not exists(
      select 1 from storage.objects where bucket_id = 'order-proof' and name = p_proof
    ) then raise exception 'Proof required'; end if;
    update public.orders
      set status = 'delivered',
          delivery_note = left(p_note, 4000),
          proof_path = p_proof,
          updated_at = now()
      where id = p_order;
    title_value := 'Delivery ready for review';

  elsif p_action = 'confirm' and actor = trade.buyer_id and trade.status = 'delivered' then
    perform arcane_payments.release_order_escrow_internal(
      p_order,
      actor,
      'Buyer confirmed delivery (' || coalesce(trade.payment_method, 'wallet') || ')'
    );
    title_value := 'Payment released';

  elsif p_action = 'cancel' and trade.status = 'pending' and length(trim(p_reason)) > 0 then
    -- Direct card orders MUST refund back to the original Stripe card via server refund API
    -- to prevent credit-card-to-wallet cashout abuse and chargeback double-dipping.
    if trade.payment_method = 'card' then
      raise exception 'Card refund required';
    end if;

    if mode = 'sandbox' then
      update public.wallets
        set sandbox_balance = sandbox_balance + trade.amount,
            updated_at = now()
        where user_id = trade.buyer_id and sandbox_balance is not null
        returning id into wallet_id_value;
    else
      update public.wallets
        set balance = balance + trade.amount,
            updated_at = now()
        where user_id = trade.buyer_id and balance is not null
        returning id into wallet_id_value;
    end if;

    if not found or wallet_id_value is null then
      raise exception 'Buyer wallet unavailable';
    end if;

    insert into public.wallet_transactions(wallet_id, amount, type, status, reference, payment_mode)
      values (wallet_id_value, trade.amount, 'refund', 'completed', p_order::text, mode);
    insert into public.escrow_transactions(order_id, action, performed_by, details)
      values (p_order, 'refunded', actor, left(p_reason, 500));
    update public.orders
      set status = 'cancelled',
          escrow_status = 'refunded',
          cancellation_reason = left(p_reason, 500),
          updated_at = now()
      where id = p_order;

    if trade.reserved_type = 'items' then
      update public.listings set quantity = quantity + 1 where id = trade.listing_id;
    end if;
    if trade.reserved_type in ('account', 'items') then
      update public.listings set status = 'active' where id = trade.listing_id and status = 'sold';
    end if;
    title_value := 'Order cancelled and buyer refunded';

  elsif p_action = 'dispute' and actor = trade.buyer_id and trade.status in ('accepted', 'delivered')
      and length(trim(p_reason)) > 0 then
    insert into public.disputes(order_id, buyer_id, seller_id, reason, description, status)
      values (p_order, actor, trade.seller_id, left(p_reason, 500), left(p_note, 4000), 'open');
    insert into arcane_payments.escrow_holds(order_id, reason, status, details, created_by)
      values (p_order, 'buyer_dispute', 'active', left(p_reason, 500), actor);
    update public.orders
      set status = 'disputed',
          escrow_hold_reason = 'buyer_dispute',
          updated_at = now()
      where id = p_order;
    title_value := 'Dispute opened · Escrow held';

  else
    raise exception 'Order state changed';
  end if;

  insert into public.notifications(user_id, title, message, type, link, read)
    values (
      recipient,
      title_value,
      'Order #' || left(p_order::text, 8),
      'order',
      case when recipient = trade.seller_id then '/seller-dashboard/orders' else '/dashboard/orders' end,
      false
    );
  return p_order;
end $$;

-- Extend safety_queue('disputes') to include payment_method, payment_mode & stripe_dispute_status.
create or replace function arcane_safety.safety_queue(p_view text, p_offset integer default 0)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not arcane_safety.is_reviewer() then raise exception 'Review unavailable'; end if;
  if p_view in ('reports', 'holds') then
    return (select coalesce(jsonb_agg(to_jsonb(r) order by created_at, id), '[]'::jsonb)
      from (select id, kind, target, subject, label, snapshot, reason, details, created_at, decision
        from arcane_safety.reports where state = case when p_view = 'holds' then 'held' else 'open' end
        and auth.uid() not in (subject, reporter)
        order by created_at, id limit 11 offset greatest(p_offset, 0)) r);
  elsif p_view = 'disputes' then
    return (select coalesce(jsonb_agg(to_jsonb(t) order by created_at, id), '[]'::jsonb)
      from (select o.id, o.payment_date as created_at, l.title as label, o.amount, o.package_details,
        o.delivery_note, o.proof_path, o.payment_method, o.payment_mode, o.stripe_dispute_status,
        public.wallet_dispute_details(o.id) as dispute
        from public.orders o left join public.listings l on l.id = o.listing_id
        where o.checkout_key is not null and o.status = 'disputed' and o.escrow_status = 'held'
          and auth.uid() not in (o.seller_id, o.buyer_id)
          and exists(select 1 from public.disputes where order_id = o.id and status = 'open')
        order by o.payment_date, o.id limit 11 offset greatest(p_offset, 0)) t);
  else
    raise exception 'Unknown queue';
  end if;
end $$;

-- Extend resolve_wallet_dispute to verify funding for BOTH wallet AND Stripe card orders,
-- release seller earnings to mode-isolated wallet with commission, and enforce Stripe refund for card disputes.
create or replace function arcane_safety.resolve_wallet_dispute(
  p_order uuid, p_action text, p_note text, p_seen int
) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  trade public.orders%rowtype;
  destination uuid;
  refund boolean := p_action = 'refund';
  notice text;
  changed int;
  mode text;
begin
  if not arcane_safety.is_reviewer() then raise exception 'Review unavailable'; end if;
  if p_action is null or p_action not in ('refund', 'release') or p_note is null
    or length(btrim(p_note)) not between 10 and 1000 or p_note !~ '[^[:space:]]'
    then raise exception 'Decision required'; end if;

  select * into trade from public.orders
    where id = p_order and status = 'disputed'
      and escrow_status = 'held' and checkout_key is not null
      and payment_method in ('wallet', 'card')
      and currency = 'USD' and amount > 0 and amount < 'Infinity'::numeric and amount = round(amount, 2)
      and buyer_id <> seller_id and auth.uid() not in (buyer_id, seller_id)
    for update;

  if not found or (select count(*) from arcane_safety.statements where order_id = p_order) is distinct from p_seen
    then raise exception 'Case changed'; end if;

  mode := coalesce(trade.payment_mode, 'live');

  -- Verify authoritative funding record for wallet OR card orders, and ensure no prior settlement.
  if trade.payment_method = 'wallet' then
    if not exists (
      select 1 from public.wallet_transactions t join public.wallets w on w.id = t.wallet_id
      where w.user_id = trade.buyer_id and t.reference = p_order::text
        and t.amount = -trade.amount and t.type = 'purchase' and t.status = 'completed'
    ) then
      raise exception 'Funding review required';
    end if;
  elsif trade.payment_method = 'card' then
    if trade.stripe_payment_intent_id is null or not exists (
      select 1 from public.payment_sessions ps
      where ps.order_id = p_order
        and ps.stripe_payment_intent_id = trade.stripe_payment_intent_id
        and ps.amount_usd = trade.amount
        and ps.payment_mode = mode
        and ps.status in ('succeeded', 'disputed')
    ) then
      raise exception 'Funding review required';
    end if;
    if refund then
      raise exception 'Card refund required';
    end if;
  end if;

  if exists (
    select 1 from public.wallet_transactions where reference = p_order::text and type in ('refund', 'sale')
  ) then
    raise exception 'Funding review required';
  end if;

  if not refund and (trade.proof_path is null or not exists(
    select 1 from storage.objects where bucket_id = 'order-proof' and name = trade.proof_path
  )) then
    raise exception 'Proof required';
  end if;

  update public.disputes
    set status = 'resolved',
        safety_outcome = p_action,
        safety_note = btrim(p_note),
        safety_reviewer = auth.uid(),
        safety_closed_at = now()
    where order_id = p_order and buyer_id = trade.buyer_id
      and seller_id = trade.seller_id and status = 'open';
  get diagnostics changed = row_count;
  if changed <> 1 then raise exception 'Case changed'; end if;

  if refund then
    if mode = 'sandbox' then
      update public.wallets set sandbox_balance = sandbox_balance + trade.amount, updated_at = now()
        where user_id = trade.buyer_id and sandbox_balance is not null returning id into destination;
    else
      update public.wallets set balance = balance + trade.amount, updated_at = now()
        where user_id = trade.buyer_id and balance is not null returning id into destination;
    end if;
    if not found then raise exception 'Funding review required'; end if;
    insert into public.wallet_transactions(wallet_id, amount, type, status, reference, payment_mode)
      values (destination, trade.amount, 'refund', 'completed', p_order::text, mode);
    insert into public.escrow_transactions(order_id, action, performed_by, details)
      values (p_order, 'refunded', auth.uid(), 'Dispute resolved for buyer (' || mode || ')');
    update arcane_payments.escrow_holds
      set status = 'refunded', resolved_by = auth.uid(), resolved_at = now()
      where order_id = p_order and status = 'active';
    update public.orders
      set status = 'cancelled',
          escrow_status = 'refunded',
          escrow_hold_reason = null,
          updated_at = now(),
          dispute_outcome = p_action,
          dispute_summary = btrim(p_note),
          cancellation_reason = 'Dispute refund'
      where id = p_order;
    notice := 'Dispute resolved · Buyer refunded';
  else
    perform arcane_payments.release_order_escrow_internal(
      p_order,
      auth.uid(),
      'Dispute resolved for seller (' || trade.payment_method || ')',
      p_action,
      btrim(p_note)
    );
    notice := 'Dispute resolved · Seller paid';
  end if;

  insert into public.notifications(user_id, title, message, type, link, read) values
    (trade.buyer_id, notice, 'Order #' || left(p_order::text, 8), 'order', '/dashboard/orders', false),
    (trade.seller_id, notice, 'Order #' || left(p_order::text, 8), 'order', '/seller-dashboard/orders', false);
  return true;
end $$;

-- Service-role RPC: freeze order escrow immediately when Stripe reports a chargeback / card dispute.
create or replace function public.payments_apply_stripe_dispute_hold(
  p_charge_id text,
  p_payment_intent_id text,
  p_dispute_id text,
  p_dispute_status text,
  p_reason text default 'chargeback'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  trade public.orders%rowtype;
  active_dispute boolean;
begin
  perform arcane_payments.assert_trusted_caller();

  select * into trade
    from public.orders
    where (p_charge_id is not null and stripe_charge_id = p_charge_id)
       or (p_payment_intent_id is not null and stripe_payment_intent_id = p_payment_intent_id)
       or (p_dispute_id is not null and stripe_dispute_id = p_dispute_id)
    for update;

  if not found then
    return jsonb_build_object('found', false);
  end if;

  active_dispute := p_dispute_status in (
    'needs_response', 'under_review', 'warning_needs_response', 'warning_under_review'
  );

  update public.orders
    set stripe_dispute_id = coalesce(p_dispute_id, stripe_dispute_id),
        stripe_dispute_status = p_dispute_status,
        status = case
          when active_dispute and status in ('pending', 'accepted', 'delivered') then 'disputed'
          when p_dispute_status = 'lost' and escrow_status = 'held' then 'cancelled'
          else status
        end,
        escrow_status = case
          when p_dispute_status = 'lost' and escrow_status = 'held' then 'refunded'
          else escrow_status
        end,
        escrow_hold_reason = case
          when active_dispute then 'stripe_chargeback'
          when p_dispute_status in ('won', 'warning_closed') then null
          else escrow_hold_reason
        end,
        updated_at = now()
    where id = trade.id;

  if active_dispute then
    if not exists (
      select 1 from arcane_payments.escrow_holds
      where order_id = trade.id and reason = 'stripe_chargeback' and status = 'active'
    ) then
      insert into arcane_payments.escrow_holds(order_id, reason, status, reference, details)
        values (trade.id, 'stripe_chargeback', 'active', p_dispute_id, left(coalesce(p_reason, 'Stripe chargeback'), 500));
    end if;

    if not exists (
      select 1 from public.disputes where order_id = trade.id and status = 'open'
    ) then
      insert into public.disputes(order_id, buyer_id, seller_id, reason, description, status)
        values (
          trade.id, trade.buyer_id, trade.seller_id,
          'Stripe chargeback (' || left(coalesce(p_reason, 'dispute'), 100) || ')',
          'Automatic escrow hold triggered by Stripe dispute ' || coalesce(p_dispute_id, ''),
          'open'
        );
    end if;

    update public.payment_sessions
      set status = 'disputed', updated_at = now()
      where order_id = trade.id;

    insert into public.notifications(user_id, title, message, type, link, read) values
      (trade.seller_id, 'Escrow hold: Stripe dispute', 'Order #' || left(trade.id::text, 8) || ' funds frozen due to card dispute.', 'security', '/seller-dashboard/orders', false),
      (trade.buyer_id, 'Card dispute received', 'Order #' || left(trade.id::text, 8) || ' is under dispute review.', 'security', '/dashboard/orders', false);
  elsif p_dispute_status = 'lost' then
    update arcane_payments.escrow_holds
      set status = 'forfeited', resolved_at = now()
      where order_id = trade.id and reason = 'stripe_chargeback' and status = 'active';
    insert into public.escrow_transactions(order_id, action, performed_by, details)
      values (trade.id, 'refunded', trade.buyer_id, 'Stripe chargeback lost (' || coalesce(p_dispute_id, '') || ')');
  elsif p_dispute_status in ('won', 'warning_closed') then
    update arcane_payments.escrow_holds
      set status = 'released', resolved_at = now()
      where order_id = trade.id and reason = 'stripe_chargeback' and status = 'active';
  end if;

  return jsonb_build_object(
    'found', true,
    'order_id', trade.id,
    'buyer_id', trade.buyer_id,
    'seller_id', trade.seller_id,
    'dispute_status', p_dispute_status
  );
end $$;

revoke all on all tables in schema arcane_payments from public, anon, authenticated;
revoke all on all functions in schema arcane_payments from public, anon, authenticated;
revoke all on function public.payments_apply_stripe_dispute_hold(text, text, text, text, text)
  from public, anon, authenticated;

do $$
begin
  if to_regrole('service_role') is not null then
    grant execute on function public.payments_apply_stripe_dispute_hold(text, text, text, text, text)
      to service_role;
  end if;
end $$;

commit;
