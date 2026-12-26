-- Phase 6: Fraud detection, chargeback tracking, payment reconciliation,
-- admin monitoring, and email notification outbox.
-- Run after 202612270010_seller_payouts_connect.sql.
begin;

-- Fraud alerts & risk investigation log (strictly private, admin AAL2 API only).
create table if not exists arcane_payments.fraud_alerts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  payment_session_id uuid references public.payment_sessions(id) on delete set null,
  order_id uuid references public.orders(id) on delete set null,
  payment_mode text not null check (payment_mode in ('sandbox', 'live')),
  risk_score integer not null check (risk_score between 0 and 100),
  risk_level text not null check (risk_level in ('low', 'medium', 'high', 'blocked')),
  flags jsonb not null default '[]'::jsonb,
  action_taken text not null check (action_taken in ('logged', 'forced_3ds', 'escrow_hold', 'blocked')),
  status text not null default 'open' check (status in ('open', 'approved', 'confirmed_fraud', 'dismissed')),
  reviewer_id uuid,
  review_note text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists fraud_alerts_status_idx on arcane_payments.fraud_alerts(status, created_at desc);
create index if not exists fraud_alerts_user_idx on arcane_payments.fraud_alerts(user_id, created_at desc);

-- Dedicated Stripe chargeback tracking & evidence submission audit table.
create table if not exists arcane_payments.chargebacks (
  id uuid primary key default gen_random_uuid(),
  stripe_dispute_id text not null unique,
  order_id uuid references public.orders(id) on delete set null,
  payment_mode text not null check (payment_mode in ('sandbox', 'live')),
  stripe_charge_id text,
  stripe_payment_intent_id text,
  amount_cents integer not null default 0,
  amount_usd numeric(12,2) not null default 0,
  currency text not null default 'USD',
  reason text,
  status text not null,
  evidence_due_by timestamptz,
  evidence_submitted boolean not null default false,
  evidence_summary text,
  submitted_by uuid,
  submitted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists chargebacks_status_idx on arcane_payments.chargebacks(status, updated_at desc);

-- Payment email outbox & audit log (supports Resend delivery + sandbox/offline inspection).
create table if not exists arcane_payments.email_outbox (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,
  recipient_email text not null,
  payment_mode text not null check (payment_mode in ('sandbox', 'live')),
  template text not null,
  subject text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'queued' check (status in ('queued', 'sent', 'failed')),
  provider_id text,
  error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index if not exists email_outbox_recent_idx on arcane_payments.email_outbox(created_at desc);

-- Collect real-time fraud telemetry signals for a user & hashed IP before creating a Stripe session.
create or replace function public.payments_fraud_signals(
  p_user uuid,
  p_ip_hash text default null,
  p_mode text default 'sandbox'
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  account_age_hours numeric;
  attempts_10m integer;
  attempts_1h integer;
  failed_24h integer;
  ip_attempts_1h integer;
  prior_chargebacks integer;
  open_fraud_alerts integer;
  completed_orders_count integer;
begin
  perform arcane_payments.assert_trusted_caller();

  select extract(epoch from (now() - coalesce(created_at, now()))) / 3600.0
    into account_age_hours
    from public.profiles where id = p_user;

  select count(*)::int into attempts_10m
    from public.payment_sessions
    where user_id = p_user and payment_mode = p_mode and created_at > now() - interval '10 minutes';

  select count(*)::int into attempts_1h
    from public.payment_sessions
    where user_id = p_user and payment_mode = p_mode and created_at > now() - interval '1 hour';

  select count(*)::int into failed_24h
    from public.payment_sessions
    where user_id = p_user and payment_mode = p_mode
      and status in ('failed', 'expired')
      and created_at > now() - interval '24 hours';

  if p_ip_hash is not null then
    select count(*)::int into ip_attempts_1h
      from public.payment_sessions
      where ip_hash = p_ip_hash and payment_mode = p_mode and created_at > now() - interval '1 hour';
  else
    ip_attempts_1h := 0;
  end if;

  select count(*)::int into prior_chargebacks
    from public.orders
    where buyer_id = p_user and stripe_dispute_id is not null;

  select count(*)::int into open_fraud_alerts
    from arcane_payments.fraud_alerts
    where user_id = p_user and status in ('open', 'confirmed_fraud');

  select count(*)::int into completed_orders_count
    from public.orders
    where buyer_id = p_user and status = 'completed';

  return jsonb_build_object(
    'account_age_hours', coalesce(round(account_age_hours, 2), 0),
    'attempts_10m', coalesce(attempts_10m, 0),
    'attempts_1h', coalesce(attempts_1h, 0),
    'failed_24h', coalesce(failed_24h, 0),
    'ip_attempts_1h', coalesce(ip_attempts_1h, 0),
    'prior_chargebacks', coalesce(prior_chargebacks, 0),
    'open_fraud_alerts', coalesce(open_fraud_alerts, 0),
    'completed_orders', coalesce(completed_orders_count, 0)
  );
end $$;

-- Record a fraud risk assessment & optionally place a fraud_review escrow hold on an order.
create or replace function public.payments_record_fraud_alert(
  p_user uuid,
  p_session_id uuid default null,
  p_order_id uuid default null,
  p_mode text default 'sandbox',
  p_risk_score integer default 0,
  p_risk_level text default 'low',
  p_flags jsonb default '[]'::jsonb,
  p_action_taken text default 'logged'
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  alert_id uuid;
begin
  perform arcane_payments.assert_trusted_caller();

  if p_session_id is not null then
    update public.payment_sessions
      set risk_score = greatest(coalesce(risk_score, 0), p_risk_score),
          risk_level = p_risk_level,
          fraud_flags = coalesce(p_flags, fraud_flags),
          updated_at = now()
      where id = p_session_id;
  end if;

  insert into arcane_payments.fraud_alerts (
    user_id, payment_session_id, order_id, payment_mode,
    risk_score, risk_level, flags, action_taken
  ) values (
    p_user, p_session_id, p_order_id, p_mode,
    least(greatest(p_risk_score, 0), 100),
    p_risk_level,
    coalesce(p_flags, '[]'::jsonb),
    p_action_taken
  ) returning id into alert_id;

  if p_action_taken = 'escrow_hold' and p_order_id is not null then
    insert into arcane_payments.escrow_holds(order_id, reason, status, details)
      values (p_order_id, 'fraud_review', 'active', 'Automated high-risk Radar/fraud hold');
    update public.orders
      set escrow_hold_reason = coalesce(escrow_hold_reason, 'fraud_review'),
          updated_at = now()
      where id = p_order_id and escrow_status = 'held';
  end if;

  return alert_id;
end $$;

-- Upsert chargeback details from Stripe charge.dispute.* webhook events.
create or replace function public.payments_upsert_chargeback(
  p_dispute_id text,
  p_order_id uuid,
  p_mode text,
  p_charge_id text,
  p_payment_intent_id text,
  p_amount_cents integer,
  p_currency text,
  p_reason text,
  p_status text,
  p_evidence_due_by timestamptz default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  rec arcane_payments.chargebacks%rowtype;
begin
  perform arcane_payments.assert_trusted_caller();
  insert into arcane_payments.chargebacks (
    stripe_dispute_id, order_id, payment_mode, stripe_charge_id, stripe_payment_intent_id,
    amount_cents, amount_usd, currency, reason, status, evidence_due_by, updated_at
  ) values (
    p_dispute_id, p_order_id, p_mode, p_charge_id, p_payment_intent_id,
    coalesce(p_amount_cents, 0),
    round(coalesce(p_amount_cents, 0) / 100.0, 2),
    upper(coalesce(p_currency, 'USD')),
    p_reason, p_status, p_evidence_due_by, now()
  )
  on conflict (stripe_dispute_id) do update
    set order_id = coalesce(excluded.order_id, arcane_payments.chargebacks.order_id),
        status = excluded.status,
        reason = coalesce(excluded.reason, arcane_payments.chargebacks.reason),
        evidence_due_by = coalesce(excluded.evidence_due_by, arcane_payments.chargebacks.evidence_due_by),
        updated_at = now()
  returning * into rec;

  return to_jsonb(rec);
end $$;

create or replace function public.payments_record_chargeback_evidence(
  p_dispute_id text,
  p_admin_id uuid,
  p_summary text
) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform arcane_payments.assert_trusted_caller();
  update arcane_payments.chargebacks
    set evidence_submitted = true,
        evidence_summary = left(btrim(p_summary), 2000),
        submitted_by = p_admin_id,
        submitted_at = now(),
        updated_at = now()
    where stripe_dispute_id = p_dispute_id;
  return found;
end $$;

create or replace function public.payments_log_email(
  p_user_id uuid,
  p_recipient_email text,
  p_mode text,
  p_template text,
  p_subject text,
  p_payload jsonb,
  p_status text,
  p_provider_id text default null,
  p_error text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  rec_id uuid;
begin
  perform arcane_payments.assert_trusted_caller();
  insert into arcane_payments.email_outbox (
    user_id, recipient_email, payment_mode, template, subject,
    payload, status, provider_id, error, sent_at
  ) values (
    p_user_id, p_recipient_email, p_mode, p_template, left(p_subject, 250),
    coalesce(p_payload, '{}'::jsonb), p_status, p_provider_id, left(p_error, 1000),
    case when p_status = 'sent' then now() else null end
  ) returning id into rec_id;
  return rec_id;
end $$;

-- Admin review action on a fraud alert (approve/release hold, dismiss, or confirm fraud).
create or replace function public.payments_review_fraud_alert(
  p_alert_id uuid,
  p_admin_id uuid,
  p_decision text,
  p_note text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  alert arcane_payments.fraud_alerts%rowtype;
begin
  perform arcane_payments.assert_trusted_caller();
  if p_decision not in ('approved', 'confirmed_fraud', 'dismissed')
     or p_note is null or length(btrim(p_note)) < 10 then
    raise exception 'Decision required';
  end if;

  select * into alert from arcane_payments.fraud_alerts where id = p_alert_id for update;
  if not found or alert.status <> 'open' then
    raise exception 'Alert already reviewed';
  end if;

  update arcane_payments.fraud_alerts
    set status = p_decision,
        reviewer_id = p_admin_id,
        review_note = left(btrim(p_note), 1000),
        reviewed_at = now()
    where id = p_alert_id;

  if p_decision in ('approved', 'dismissed') and alert.order_id is not null then
    update arcane_payments.escrow_holds
      set status = 'released', resolved_by = p_admin_id, resolved_at = now()
      where order_id = alert.order_id and reason = 'fraud_review' and status = 'active';
    update public.orders
      set escrow_hold_reason = null, updated_at = now()
      where id = alert.order_id and escrow_hold_reason = 'fraud_review';
  end if;

  return jsonb_build_object('alert_id', p_alert_id, 'status', p_decision);
end $$;

-- Comprehensive payment reconciliation & separate sandbox vs production balance monitor.
create or replace function public.payments_admin_dashboard(
  p_view text default 'overview',
  p_mode text default null,
  p_limit integer default 30
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  lim integer := least(greatest(coalesce(p_limit, 30), 1), 100);
begin
  perform arcane_payments.assert_trusted_caller();

  if p_view = 'overview' then
    return jsonb_build_object(
      'balances', jsonb_build_object(
        'live_wallet_total', coalesce((select sum(balance) from public.wallets), 0),
        'sandbox_wallet_total', coalesce((select sum(sandbox_balance) from public.wallets), 0),
        'live_escrow_held', coalesce((select sum(amount) from public.orders where escrow_status = 'held' and coalesce(payment_mode, 'live') = 'live'), 0),
        'sandbox_escrow_held', coalesce((select sum(amount) from public.orders where escrow_status = 'held' and payment_mode = 'sandbox'), 0),
        'live_platform_fees', coalesce((select sum(platform_fee_amount) from public.orders where escrow_status = 'released' and coalesce(payment_mode, 'live') = 'live'), 0),
        'sandbox_platform_fees', coalesce((select sum(platform_fee_amount) from public.orders where escrow_status = 'released' and payment_mode = 'sandbox'), 0),
        'live_payouts_paid', coalesce((select sum(amount_usd) from public.seller_payouts where status = 'paid' and payment_mode = 'live'), 0),
        'sandbox_payouts_paid', coalesce((select sum(amount_usd) from public.seller_payouts where status = 'paid' and payment_mode = 'sandbox'), 0)
      ),
      'counts', jsonb_build_object(
        'open_fraud_alerts', (select count(*)::int from arcane_payments.fraud_alerts where status = 'open'),
        'open_chargebacks', (select count(*)::int from arcane_payments.chargebacks where status in ('needs_response', 'under_review', 'warning_needs_response', 'warning_under_review')),
        'failed_webhooks', (select count(*)::int from arcane_payments.webhook_events where status = 'failed'),
        'total_refunds', (select count(*)::int from arcane_payments.refunds where status = 'succeeded')
      )
    );

  elsif p_view = 'transactions' then
    return jsonb_build_object(
      'sessions', coalesce((
        select jsonb_agg(to_jsonb(s) order by s.created_at desc) from (
          select ps.id, ps.user_id, ps.kind, ps.payment_mode, ps.order_id, ps.amount_usd,
            ps.currency, ps.status, ps.three_d_secure_status, ps.risk_score, ps.risk_level,
            ps.stripe_checkout_session_id, ps.stripe_payment_intent_id, ps.failure_message,
            ps.created_at, ps.completed_at
          from public.payment_sessions ps
          where p_mode is null or ps.payment_mode = p_mode
          order by ps.created_at desc limit lim
        ) s
      ), '[]'::jsonb),
      'refunds', coalesce((
        select jsonb_agg(to_jsonb(r) order by r.created_at desc) from (
          select id, order_id, payment_mode, kind, stripe_refund_id, amount_usd, status, reason, created_at, completed_at
          from arcane_payments.refunds
          where p_mode is null or payment_mode = p_mode
          order by created_at desc limit lim
        ) r
      ), '[]'::jsonb),
      'payouts', coalesce((
        select jsonb_agg(to_jsonb(p) order by p.requested_at desc) from (
          select id, seller_id, payment_mode, method, amount_usd, status, stripe_transfer_id, failure_message, requested_at, completed_at
          from public.seller_payouts
          where p_mode is null or payment_mode = p_mode
          order by requested_at desc limit lim
        ) p
      ), '[]'::jsonb)
    );

  elsif p_view = 'chargebacks' then
    return jsonb_build_object(
      'chargebacks', coalesce((
        select jsonb_agg(to_jsonb(c) order by c.updated_at desc) from (
          select id, stripe_dispute_id, order_id, payment_mode, amount_usd, currency,
            reason, status, evidence_due_by, evidence_submitted, evidence_summary,
            created_at, updated_at
          from arcane_payments.chargebacks
          where p_mode is null or payment_mode = p_mode
          order by updated_at desc limit lim
        ) c
      ), '[]'::jsonb)
    );

  elsif p_view = 'fraud' then
    return jsonb_build_object(
      'alerts', coalesce((
        select jsonb_agg(to_jsonb(a) order by a.created_at desc) from (
          select id, user_id, payment_session_id, order_id, payment_mode,
            risk_score, risk_level, flags, action_taken, status, review_note,
            created_at, reviewed_at
          from arcane_payments.fraud_alerts
          where p_mode is null or payment_mode = p_mode
          order by created_at desc limit lim
        ) a
      ), '[]'::jsonb)
    );

  elsif p_view = 'reconciliation' then
    return jsonb_build_object(
      'orphan_paid_orders', coalesce((
        select jsonb_agg(to_jsonb(x)) from (
          select id, user_id, payment_mode, amount_usd, stripe_checkout_session_id, created_at
          from public.payment_sessions
          where kind = 'order' and status = 'succeeded' and order_id is null
            and (p_mode is null or payment_mode = p_mode)
          order by created_at desc limit 50
        ) x
      ), '[]'::jsonb),
      'orphan_paid_deposits', coalesce((
        select jsonb_agg(to_jsonb(y)) from (
          select ps.id, ps.user_id, ps.payment_mode, ps.amount_usd, ps.stripe_checkout_session_id, ps.created_at
          from public.payment_sessions ps
          where ps.kind = 'deposit' and ps.status = 'succeeded'
            and (p_mode is null or ps.payment_mode = p_mode)
            and not exists (
              select 1 from public.wallet_transactions wt
              where wt.type = 'deposit' and wt.reference = ps.id::text
            )
          order by ps.created_at desc limit 50
        ) y
      ), '[]'::jsonb),
      'stuck_pending_sessions', coalesce((
        select jsonb_agg(to_jsonb(z)) from (
          select id, user_id, kind, payment_mode, amount_usd, stripe_checkout_session_id, status, created_at
          from public.payment_sessions
          where status in ('created', 'pending')
            and stripe_checkout_session_id is not null
            and created_at < now() - interval '15 minutes'
            and (p_mode is null or payment_mode = p_mode)
          order by created_at desc limit 50
        ) z
      ), '[]'::jsonb),
      'failed_webhooks', coalesce((
        select jsonb_agg(to_jsonb(w)) from (
          select stripe_event_id, payment_mode, event_type, status, error, received_at
          from arcane_payments.webhook_events
          where status = 'failed' and (p_mode is null or payment_mode = p_mode)
          order by received_at desc limit 50
        ) w
      ), '[]'::jsonb)
    );

  elsif p_view = 'emails' then
    return jsonb_build_object(
      'emails', coalesce((
        select jsonb_agg(to_jsonb(e) order by e.created_at desc) from (
          select id, user_id, recipient_email, payment_mode, template, subject,
            status, provider_id, error, created_at, sent_at
          from arcane_payments.email_outbox
          where p_mode is null or payment_mode = p_mode
          order by created_at desc limit lim
        ) e
      ), '[]'::jsonb)
    );

  else
    raise exception 'Unknown admin payment view';
  end if;
end $$;

revoke all on all tables in schema arcane_payments from public, anon, authenticated;
revoke all on function
  public.payments_fraud_signals(uuid, text, text),
  public.payments_record_fraud_alert(uuid, uuid, uuid, text, integer, text, jsonb, text),
  public.payments_upsert_chargeback(text, uuid, text, text, text, integer, text, text, text, timestamptz),
  public.payments_record_chargeback_evidence(text, uuid, text),
  public.payments_log_email(uuid, text, text, text, text, jsonb, text, text, text),
  public.payments_review_fraud_alert(uuid, uuid, text, text),
  public.payments_admin_dashboard(text, text, integer)
from public, anon, authenticated;

do $$
begin
  if to_regrole('service_role') is not null then
    grant execute on function
      public.payments_fraud_signals(uuid, text, text),
      public.payments_record_fraud_alert(uuid, uuid, uuid, text, integer, text, jsonb, text),
      public.payments_upsert_chargeback(text, uuid, text, text, text, integer, text, text, text, timestamptz),
      public.payments_record_chargeback_evidence(text, uuid, text),
      public.payments_log_email(uuid, text, text, text, text, jsonb, text, text, text),
      public.payments_review_fraud_alert(uuid, uuid, text, text),
      public.payments_admin_dashboard(text, text, integer)
    to service_role;
  end if;
end $$;

commit;
