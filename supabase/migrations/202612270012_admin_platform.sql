-- Phase 7: Enterprise /admin operations platform schema (RBAC, audit logs, dual-control approvals,
-- user/seller controls, wallet freeze/reserve, coupons, game config, content/i18n/system settings).
-- Run after 202612270011_fraud_admin_monitoring.sql.
begin;

create schema if not exists arcane_admin;
revoke all on schema arcane_admin from public, anon, authenticated;

-- Extend wallets with frozen & reserved balances (strictly server/admin controlled).
alter table public.wallets
  add column if not exists frozen_balance numeric(12,2) not null default 0,
  add column if not exists reserved_balance numeric(12,2) not null default 0;
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.wallets'::regclass and conname = 'wallets_frozen_nonneg') then
    alter table public.wallets add constraint wallets_frozen_nonneg check (frozen_balance >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.wallets'::regclass and conname = 'wallets_reserved_nonneg') then
    alter table public.wallets add constraint wallets_reserved_nonneg check (reserved_balance >= 0);
  end if;
end $$;

alter table public.orders
  add column if not exists delivery_deadline timestamptz;

alter table public.listings
  add column if not exists expires_at timestamptz;

alter table public.reviews
  add column if not exists moderation_status text not null default 'active',
  add column if not exists moderation_note text,
  add column if not exists moderated_by uuid,
  add column if not exists moderated_at timestamptz;

-- Ensure clients can NEVER write financial or moderation columns directly.
revoke insert (frozen_balance, reserved_balance), update (frozen_balance, reserved_balance)
  on public.wallets from public, anon, authenticated;
revoke insert (delivery_deadline), update (delivery_deadline)
  on public.orders from public, anon, authenticated;
revoke insert (moderation_status, moderation_note, moderated_by, moderated_at),
  update (moderation_status, moderation_note, moderated_by, moderated_at)
  on public.reviews from public, anon, authenticated;

-- 1. Granular 10-role RBAC staff assignments.
create table if not exists arcane_admin.staff_roles (
  user_id uuid primary key,
  staff_role text not null check (
    staff_role in (
      'super_admin', 'operations_manager', 'finance_manager',
      'trust_safety_officer', 'dispute_manager', 'support_agent',
      'kyc_reviewer', 'content_manager', 'marketing_manager', 'analyst'
    )
  ),
  permissions_override jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  assigned_by uuid,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Immutable before-and-after admin & financial audit logs.
create table if not exists arcane_admin.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null,
  actor_role text not null,
  module text not null,
  action text not null,
  target_type text not null,
  target_id text,
  is_financial boolean not null default false,
  before_data jsonb,
  after_data jsonb,
  reason text,
  ip_hash text,
  created_at timestamptz not null default now()
);
create index if not exists audit_logs_recent_idx on arcane_admin.audit_logs(created_at desc);
create index if not exists audit_logs_module_idx on arcane_admin.audit_logs(module, created_at desc);
create index if not exists audit_logs_financial_idx on arcane_admin.audit_logs(is_financial, created_at desc);

-- 3. Internal staff notes (buyers, sellers, orders, listings, disputes, tickets).
create table if not exists arcane_admin.internal_notes (
  id uuid primary key default gen_random_uuid(),
  target_type text not null check (target_type in ('user', 'seller', 'order', 'listing', 'dispute', 'ticket')),
  target_id text not null,
  author_id uuid not null,
  body text not null,
  created_at timestamptz not null default now()
);
create index if not exists internal_notes_target_idx on arcane_admin.internal_notes(target_type, target_id, created_at desc);

-- 4. Dual-control approval workflow for sensitive financial actions.
create table if not exists arcane_admin.approval_requests (
  id uuid primary key default gen_random_uuid(),
  action_type text not null check (
    action_type in ('wallet_adjustment', 'freeze_funds', 'unfreeze_funds', 'manual_payout', 'large_refund')
  ),
  target_user_id uuid,
  target_ref text,
  payment_mode text not null default 'live' check (payment_mode in ('sandbox', 'live')),
  amount_usd numeric(12,2) not null default 0,
  payload jsonb not null default '{}'::jsonb,
  reason text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'executed')),
  requested_by uuid not null,
  approved_by uuid,
  decision_note text,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  constraint approval_independent_reviewer check (approved_by is null or approved_by <> requested_by)
);
create index if not exists approval_requests_status_idx on arcane_admin.approval_requests(status, created_at desc);

-- 5. Per-user & per-seller operational controls (commissions, limits, holds, blacklists, badges).
create table if not exists arcane_admin.user_controls (
  user_id uuid primary key,
  blacklisted boolean not null default false,
  blacklist_reason text,
  warnings_count integer not null default 0,
  custom_commission_rate numeric(5,4),
  max_active_listings integer,
  selling_suspended_until timestamptz,
  payout_hold boolean not null default false,
  payout_hold_reason text,
  featured_seller boolean not null default false,
  seller_badge text,
  risk_override integer,
  updated_by uuid,
  updated_at timestamptz not null default now()
);

-- 6. Game-specific trading, commission, platform, region & attribute settings.
create table if not exists arcane_admin.game_settings (
  game_id uuid primary key,
  commission_rate numeric(5,4),
  trading_enabled boolean not null default true,
  is_trending boolean not null default false,
  supported_platforms jsonb not null default '["PC","Mobile","Console"]'::jsonb,
  supported_regions jsonb not null default '["Global","NA","EU","SEA","MENA"]'::jsonb,
  custom_attributes jsonb not null default '[]'::jsonb,
  updated_by uuid,
  updated_at timestamptz not null default now()
);

-- 7. Marketing coupons & promotional campaigns.
create table if not exists arcane_admin.coupons (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  campaign_type text not null default 'coupon' check (
    campaign_type in ('coupon', 'flash_sale', 'cashback', 'referral', 'new_user', 'affiliate')
  ),
  discount_type text not null default 'percent' check (discount_type in ('percent', 'fixed')),
  discount_value numeric(10,2) not null check (discount_value > 0),
  min_order_usd numeric(10,2) not null default 0,
  max_uses integer,
  used_count integer not null default 0,
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  is_active boolean not null default true,
  metadata jsonb not null default '{}'::jsonb,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 8. Dispute & Support Ticket assignments and SLA tracking.
create table if not exists arcane_admin.case_assignments (
  case_type text not null check (case_type in ('dispute', 'ticket')),
  case_id text not null,
  assigned_to uuid,
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  escalated boolean not null default false,
  evidence_requested boolean not null default false,
  first_response_at timestamptz,
  sla_due_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (case_type, case_id)
);

-- 9. Platform-wide configuration store (commissions, escrow, withdrawals, fraud, i18n, CMS, health).
create table if not exists arcane_admin.platform_settings (
  setting_key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_by uuid,
  updated_at timestamptz not null default now()
);

-- 10. Broadcast & targeted notification delivery audit log.
create table if not exists arcane_admin.broadcast_logs (
  id uuid primary key default gen_random_uuid(),
  audience text not null check (audience in ('individual', 'buyers', 'sellers', 'all')),
  target_user_id uuid,
  title text not null,
  message text not null,
  notif_type text not null default 'order',
  link text,
  recipients_count integer not null default 0,
  sent_by uuid not null,
  created_at timestamptz not null default now()
);

-- Seed sensible defaults for platform settings (idempotent on conflict).
insert into arcane_admin.platform_settings(setting_key, value) values
  ('commission', '{"global_tiers":{"new":0.08,"experienced":0.07,"professional":0.06,"elite":0.05},"category_rates":{"account":0.08,"items":0.07,"topup":0.06,"currency":0.06,"boosting":0.08},"buyer_service_fee_pct":0,"withdrawal_fee_pct":0,"promo_discount_pct":0}'::jsonb),
  ('escrow', '{"auto_release_hours":72,"default_delivery_hours":24,"dispute_window_hours":48,"dual_control_threshold_usd":250}'::jsonb),
  ('withdrawals', '{"min_withdrawal_usd":10,"max_daily_withdrawal_usd":5000,"reserve_days_new_seller":3,"scheduled_payouts_enabled":false,"schedule_day":"friday"}'::jsonb),
  ('fraud_rules', '{"block_score_threshold":80,"force_3ds_threshold":45,"max_failed_24h":5,"new_account_high_value_usd":500,"off_platform_keywords":["whatsapp","telegram","discord pay","paypal f&f","crypto outside","venmo","cashapp"]}'::jsonb),
  ('international', '{"languages":["en","id","fil","ms","ar","es","zh"],"currencies":{"USD":1,"EUR":0.92,"GBP":0.79,"PKR":278,"IDR":15800,"PHP":56,"MYR":4.4,"SAR":3.75},"restricted_countries":[],"tax_enabled":false,"default_tax_pct":0,"timezone":"UTC"}'::jsonb),
  ('content', '{"hero_announcement":"","maintenance_banner":"","featured_game_ids":[],"terms_version":"2026.1","privacy_version":"2026.1","refund_policy_version":"2026.1","seller_rules_version":"2026.1"}'::jsonb),
  ('notifications', '{"order_placed_email":true,"deposit_verified_email":true,"refund_issued_email":true,"payout_sent_email":true,"chargeback_alert_email":true,"push_enabled":false}'::jsonb),
  ('system', '{"maintenance_mode":false,"feature_flags":{"card_checkout":true,"wallet_deposits":true,"stripe_connect":true,"fraud_engine":true,"ai_support_drafts":true,"coupons":true}}'::jsonb),
  ('canned_responses', '{"dispute":["Evidence reviewed: delivery proof confirmed and buyer received access. Releasing escrow to seller.","Evidence reviewed: seller could not verify delivery within SLA. Issuing full refund to buyer.","Additional evidence requested: please provide unedited account login timestamp screenshot within 24 hours."],"support":["Thank you for contacting Zaza Store Support. Our team is reviewing your order and will update you shortly.","Your refund has been initiated to your original payment method. Stripe card refunds typically settle in 5–10 business days.","Please keep all trade messages inside Zaza Store Trade Chat so TradeShield escrow can protect your order."]}'::jsonb)
on conflict (setting_key) do nothing;

-- Resolve staff access & RBAC role (service-role only).
create or replace function public.admin_resolve_staff_access(
  p_user uuid,
  p_session_id text,
  p_aal text
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  prof record;
  staff record;
  session_ok boolean;
  mfa_enrolled boolean;
  effective_role text;
begin
  perform arcane_payments.assert_trusted_caller();

  if p_user is null or p_session_id is null or length(trim(p_session_id)) = 0 then
    return jsonb_build_object('valid', false, 'reason', 'Verification required');
  end if;

  select id, role, banned, username, email into prof from public.profiles where id = p_user;
  if not found or prof.banned is true then
    return jsonb_build_object('valid', false, 'reason', 'Account unavailable');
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

  select staff_role, permissions_override, active into staff
    from arcane_admin.staff_roles
    where user_id = p_user;

  if found then
    if staff.active is not true then
      return jsonb_build_object('valid', false, 'reason', 'Staff access disabled');
    end if;
    effective_role := staff.staff_role;
  elsif prof.role = 'admin' then
    effective_role := 'super_admin';
  else
    return jsonb_build_object('valid', false, 'reason', 'Admin access required');
  end if;

  select exists (
    select 1 from auth.mfa_factors f
    where f.user_id = p_user and f.status = 'verified' and f.factor_type = 'totp'
  ) into mfa_enrolled;

  if not mfa_enrolled or p_aal <> 'aal2' then
    return jsonb_build_object(
      'valid', false,
      'reason', 'Two-factor authenticator verification required for staff access.',
      'mfa_required', true,
      'mfa_enrolled', mfa_enrolled,
      'staff_role', effective_role
    );
  end if;

  return jsonb_build_object(
    'valid', true,
    'user_id', prof.id,
    'username', prof.username,
    'email', prof.email,
    'profile_role', prof.role,
    'staff_role', effective_role,
    'permissions_override', coalesce(staff.permissions_override, '{}'::jsonb),
    'aal', p_aal,
    'mfa_enrolled', true
  );
end $$;

-- Immutable audit log writer (service-role only).
create or replace function public.admin_write_audit_log(
  p_actor_id uuid,
  p_actor_role text,
  p_module text,
  p_action text,
  p_target_type text,
  p_target_id text default null,
  p_is_financial boolean default false,
  p_before jsonb default null,
  p_after jsonb default null,
  p_reason text default null,
  p_ip_hash text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  new_id uuid;
begin
  perform arcane_payments.assert_trusted_caller();
  insert into arcane_admin.audit_logs (
    actor_id, actor_role, module, action, target_type, target_id,
    is_financial, before_data, after_data, reason, ip_hash
  ) values (
    p_actor_id, p_actor_role, p_module, p_action, p_target_type, p_target_id,
    coalesce(p_is_financial, false), p_before, p_after, left(p_reason, 1000), p_ip_hash
  ) returning id into new_id;
  return new_id;
end $$;

-- Atomic wallet freeze/unfreeze or audited balance adjustment (service-role only).
create or replace function public.admin_wallet_operation(
  p_user_id uuid,
  p_op text,
  p_amount numeric,
  p_mode text,
  p_actor_id uuid,
  p_actor_role text,
  p_reason text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  w public.wallets%rowtype;
  before_snap jsonb;
  after_snap jsonb;
  clean_amt numeric(12,2);
begin
  perform arcane_payments.assert_trusted_caller();

  if p_op not in ('freeze', 'unfreeze', 'credit', 'debit') or p_mode not in ('sandbox', 'live') then
    raise exception 'Invalid wallet operation';
  end if;
  if p_amount is null or p_amount <= 0 or round(p_amount, 2) <> p_amount then
    raise exception 'Invalid amount';
  end if;
  if p_reason is null or length(btrim(p_reason)) < 10 then
    raise exception 'Audit reason required (10+ characters)';
  end if;

  clean_amt := round(p_amount, 2);

  insert into public.wallets(user_id, balance, sandbox_balance, frozen_balance, reserved_balance, updated_at)
    values (p_user_id, 0, 0, 0, 0, now())
    on conflict (user_id) do nothing;

  select * into w from public.wallets where user_id = p_user_id for update;
  before_snap := jsonb_build_object(
    'balance', w.balance, 'sandbox_balance', w.sandbox_balance,
    'frozen_balance', w.frozen_balance, 'reserved_balance', w.reserved_balance
  );

  if p_op = 'freeze' then
    if p_mode = 'live' then
      if coalesce(w.balance, 0) < clean_amt then raise exception 'Insufficient available balance to freeze'; end if;
      update public.wallets set balance = balance - clean_amt, frozen_balance = frozen_balance + clean_amt, updated_at = now()
        where id = w.id returning * into w;
    else
      if coalesce(w.sandbox_balance, 0) < clean_amt then raise exception 'Insufficient sandbox balance to freeze'; end if;
      update public.wallets set sandbox_balance = sandbox_balance - clean_amt, frozen_balance = frozen_balance + clean_amt, updated_at = now()
        where id = w.id returning * into w;
    end if;
  elsif p_op = 'unfreeze' then
    if coalesce(w.frozen_balance, 0) < clean_amt then raise exception 'Insufficient frozen balance'; end if;
    if p_mode = 'live' then
      update public.wallets set frozen_balance = frozen_balance - clean_amt, balance = balance + clean_amt, updated_at = now()
        where id = w.id returning * into w;
    else
      update public.wallets set frozen_balance = frozen_balance - clean_amt, sandbox_balance = sandbox_balance + clean_amt, updated_at = now()
        where id = w.id returning * into w;
    end if;
  elsif p_op = 'credit' then
    if p_mode = 'live' then
      update public.wallets set balance = coalesce(balance, 0) + clean_amt, updated_at = now() where id = w.id returning * into w;
    else
      update public.wallets set sandbox_balance = coalesce(sandbox_balance, 0) + clean_amt, updated_at = now() where id = w.id returning * into w;
    end if;
    insert into public.wallet_transactions(wallet_id, amount, type, status, reference, payment_mode)
      values (w.id, clean_amt, 'refund', 'completed', 'admin_credit:' || left(p_actor_id::text, 8), p_mode);
  elsif p_op = 'debit' then
    if p_mode = 'live' then
      if coalesce(w.balance, 0) < clean_amt then raise exception 'Insufficient available balance'; end if;
      update public.wallets set balance = balance - clean_amt, updated_at = now() where id = w.id returning * into w;
    else
      if coalesce(w.sandbox_balance, 0) < clean_amt then raise exception 'Insufficient sandbox balance'; end if;
      update public.wallets set sandbox_balance = sandbox_balance - clean_amt, updated_at = now() where id = w.id returning * into w;
    end if;
    insert into public.wallet_transactions(wallet_id, amount, type, status, reference, payment_mode)
      values (w.id, -clean_amt, 'purchase', 'completed', 'admin_debit:' || left(p_actor_id::text, 8), p_mode);
  end if;

  after_snap := jsonb_build_object(
    'balance', w.balance, 'sandbox_balance', w.sandbox_balance,
    'frozen_balance', w.frozen_balance, 'reserved_balance', w.reserved_balance
  );

  perform public.admin_write_audit_log(
    p_actor_id, p_actor_role, 'wallets', 'wallet_' || p_op, 'wallet', w.id::text,
    true, before_snap, after_snap, p_reason, null
  );

  return jsonb_build_object('wallet_id', w.id, 'before', before_snap, 'after', after_snap);
end $$;

-- Private-schema read helper (allowlisted tables only; service-role only).
create or replace function public.admin_query_private(
  p_table text,
  p_limit integer default 100,
  p_offset integer default 0
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  lim integer := least(greatest(coalesce(p_limit, 100), 1), 500);
  off integer := greatest(coalesce(p_offset, 0), 0);
begin
  perform arcane_payments.assert_trusted_caller();

  case p_table
    when 'staff_roles' then
      return coalesce((select jsonb_agg(to_jsonb(t) order by t.created_at desc) from (select * from arcane_admin.staff_roles order by created_at desc limit lim offset off) t), '[]'::jsonb);
    when 'audit_logs' then
      return coalesce((select jsonb_agg(to_jsonb(t) order by t.created_at desc) from (select * from arcane_admin.audit_logs order by created_at desc limit lim offset off) t), '[]'::jsonb);
    when 'internal_notes' then
      return coalesce((select jsonb_agg(to_jsonb(t) order by t.created_at desc) from (select * from arcane_admin.internal_notes order by created_at desc limit lim offset off) t), '[]'::jsonb);
    when 'approval_requests' then
      return coalesce((select jsonb_agg(to_jsonb(t) order by t.created_at desc) from (select * from arcane_admin.approval_requests order by created_at desc limit lim offset off) t), '[]'::jsonb);
    when 'user_controls' then
      return coalesce((select jsonb_agg(to_jsonb(t) order by t.updated_at desc) from (select * from arcane_admin.user_controls order by updated_at desc limit lim offset off) t), '[]'::jsonb);
    when 'game_settings' then
      return coalesce((select jsonb_agg(to_jsonb(t)) from (select * from arcane_admin.game_settings limit lim offset off) t), '[]'::jsonb);
    when 'coupons' then
      return coalesce((select jsonb_agg(to_jsonb(t) order by t.created_at desc) from (select * from arcane_admin.coupons order by created_at desc limit lim offset off) t), '[]'::jsonb);
    when 'case_assignments' then
      return coalesce((select jsonb_agg(to_jsonb(t) order by t.updated_at desc) from (select * from arcane_admin.case_assignments order by updated_at desc limit lim offset off) t), '[]'::jsonb);
    when 'platform_settings' then
      return coalesce((select jsonb_object_agg(setting_key, value) from arcane_admin.platform_settings), '{}'::jsonb);
    when 'broadcast_logs' then
      return coalesce((select jsonb_agg(to_jsonb(t) order by t.created_at desc) from (select * from arcane_admin.broadcast_logs order by created_at desc limit lim offset off) t), '[]'::jsonb);
    when 'safety_reports' then
      return coalesce((select jsonb_agg(to_jsonb(t) order by t.created_at desc) from (select * from arcane_safety.reports order by created_at desc limit lim offset off) t), '[]'::jsonb);
    when 'safety_restrictions' then
      return coalesce((select jsonb_agg(to_jsonb(t) order by t.started desc) from (select * from arcane_safety.restrictions order by started desc limit lim offset off) t), '[]'::jsonb);
    when 'safety_sign_ins' then
      return coalesce((select jsonb_agg(to_jsonb(t) order by t.started desc) from (select * from arcane_safety.sign_ins order by started desc limit lim offset off) t), '[]'::jsonb);
    when 'safety_statements' then
      return coalesce((select jsonb_agg(to_jsonb(t) order by t.id asc) from (select * from arcane_safety.statements order by id desc limit lim offset off) t), '[]'::jsonb);
    when 'webhook_events' then
      return coalesce((select jsonb_agg(to_jsonb(t) order by t.received_at desc) from (select * from arcane_payments.webhook_events order by received_at desc limit lim offset off) t), '[]'::jsonb);
    when 'escrow_holds' then
      return coalesce((select jsonb_agg(to_jsonb(t) order by t.created_at desc) from (select * from arcane_payments.escrow_holds order by created_at desc limit lim offset off) t), '[]'::jsonb);
    else
      raise exception 'Unknown private table';
  end case;
end $$;

-- Private-schema mutation helper (allowlisted operations; service-role only).
create or replace function public.admin_mutate_private(
  p_op text,
  p_payload jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  rec jsonb;
  new_id uuid;
begin
  perform arcane_payments.assert_trusted_caller();

  case p_op
    when 'upsert_staff_role' then
      insert into arcane_admin.staff_roles(user_id, staff_role, permissions_override, active, assigned_by, notes, updated_at)
        values (
          (p_payload->>'user_id')::uuid,
          p_payload->>'staff_role',
          coalesce(p_payload->'permissions_override', '{}'::jsonb),
          coalesce((p_payload->>'active')::boolean, true),
          nullif(p_payload->>'assigned_by', '')::uuid,
          left(p_payload->>'notes', 500),
          now()
        )
        on conflict (user_id) do update
          set staff_role = excluded.staff_role,
              permissions_override = excluded.permissions_override,
              active = excluded.active,
              assigned_by = excluded.assigned_by,
              notes = excluded.notes,
              updated_at = now()
        returning to_jsonb(arcane_admin.staff_roles.*) into rec;
      return rec;

    when 'add_internal_note' then
      insert into arcane_admin.internal_notes(target_type, target_id, author_id, body)
        values (
          p_payload->>'target_type',
          p_payload->>'target_id',
          (p_payload->>'author_id')::uuid,
          left(btrim(p_payload->>'body'), 2000)
        )
        returning to_jsonb(arcane_admin.internal_notes.*) into rec;
      return rec;

    when 'upsert_user_controls' then
      insert into arcane_admin.user_controls(
        user_id, blacklisted, blacklist_reason, warnings_count,
        custom_commission_rate, max_active_listings, selling_suspended_until,
        payout_hold, payout_hold_reason, featured_seller, seller_badge,
        risk_override, updated_by, updated_at
      ) values (
        (p_payload->>'user_id')::uuid,
        coalesce((p_payload->>'blacklisted')::boolean, false),
        left(p_payload->>'blacklist_reason', 500),
        coalesce((p_payload->>'warnings_count')::integer, 0),
        nullif(p_payload->>'custom_commission_rate', '')::numeric,
        nullif(p_payload->>'max_active_listings', '')::integer,
        nullif(p_payload->>'selling_suspended_until', '')::timestamptz,
        coalesce((p_payload->>'payout_hold')::boolean, false),
        left(p_payload->>'payout_hold_reason', 500),
        coalesce((p_payload->>'featured_seller')::boolean, false),
        left(p_payload->>'seller_badge', 80),
        nullif(p_payload->>'risk_override', '')::integer,
        nullif(p_payload->>'updated_by', '')::uuid,
        now()
      )
      on conflict (user_id) do update
        set blacklisted = coalesce((p_payload->>'blacklisted')::boolean, arcane_admin.user_controls.blacklisted),
            blacklist_reason = coalesce(left(p_payload->>'blacklist_reason', 500), arcane_admin.user_controls.blacklist_reason),
            warnings_count = coalesce((p_payload->>'warnings_count')::integer, arcane_admin.user_controls.warnings_count),
            custom_commission_rate = case when p_payload ? 'custom_commission_rate' then nullif(p_payload->>'custom_commission_rate', '')::numeric else arcane_admin.user_controls.custom_commission_rate end,
            max_active_listings = case when p_payload ? 'max_active_listings' then nullif(p_payload->>'max_active_listings', '')::integer else arcane_admin.user_controls.max_active_listings end,
            selling_suspended_until = case when p_payload ? 'selling_suspended_until' then nullif(p_payload->>'selling_suspended_until', '')::timestamptz else arcane_admin.user_controls.selling_suspended_until end,
            payout_hold = coalesce((p_payload->>'payout_hold')::boolean, arcane_admin.user_controls.payout_hold),
            payout_hold_reason = coalesce(left(p_payload->>'payout_hold_reason', 500), arcane_admin.user_controls.payout_hold_reason),
            featured_seller = coalesce((p_payload->>'featured_seller')::boolean, arcane_admin.user_controls.featured_seller),
            seller_badge = case when p_payload ? 'seller_badge' then left(p_payload->>'seller_badge', 80) else arcane_admin.user_controls.seller_badge end,
            risk_override = case when p_payload ? 'risk_override' then nullif(p_payload->>'risk_override', '')::integer else arcane_admin.user_controls.risk_override end,
            updated_by = nullif(p_payload->>'updated_by', '')::uuid,
            updated_at = now()
      returning to_jsonb(arcane_admin.user_controls.*) into rec;
      return rec;

    when 'upsert_game_settings' then
      insert into arcane_admin.game_settings(
        game_id, commission_rate, trading_enabled, is_trending,
        supported_platforms, supported_regions, custom_attributes, updated_by, updated_at
      ) values (
        (p_payload->>'game_id')::uuid,
        nullif(p_payload->>'commission_rate', '')::numeric,
        coalesce((p_payload->>'trading_enabled')::boolean, true),
        coalesce((p_payload->>'is_trending')::boolean, false),
        coalesce(p_payload->'supported_platforms', '["PC","Mobile","Console"]'::jsonb),
        coalesce(p_payload->'supported_regions', '["Global","NA","EU","SEA","MENA"]'::jsonb),
        coalesce(p_payload->'custom_attributes', '[]'::jsonb),
        nullif(p_payload->>'updated_by', '')::uuid,
        now()
      )
      on conflict (game_id) do update
        set commission_rate = case when p_payload ? 'commission_rate' then nullif(p_payload->>'commission_rate', '')::numeric else arcane_admin.game_settings.commission_rate end,
            trading_enabled = coalesce((p_payload->>'trading_enabled')::boolean, arcane_admin.game_settings.trading_enabled),
            is_trending = coalesce((p_payload->>'is_trending')::boolean, arcane_admin.game_settings.is_trending),
            supported_platforms = coalesce(p_payload->'supported_platforms', arcane_admin.game_settings.supported_platforms),
            supported_regions = coalesce(p_payload->'supported_regions', arcane_admin.game_settings.supported_regions),
            custom_attributes = coalesce(p_payload->'custom_attributes', arcane_admin.game_settings.custom_attributes),
            updated_by = nullif(p_payload->>'updated_by', '')::uuid,
            updated_at = now()
      returning to_jsonb(arcane_admin.game_settings.*) into rec;
      return rec;

    when 'upsert_coupon' then
      if p_payload->>'id' is not null and length(p_payload->>'id') > 0 then
        update arcane_admin.coupons
          set name = coalesce(p_payload->>'name', name),
              campaign_type = coalesce(p_payload->>'campaign_type', campaign_type),
              discount_type = coalesce(p_payload->>'discount_type', discount_type),
              discount_value = coalesce((p_payload->>'discount_value')::numeric, discount_value),
              min_order_usd = coalesce((p_payload->>'min_order_usd')::numeric, min_order_usd),
              max_uses = case when p_payload ? 'max_uses' then nullif(p_payload->>'max_uses', '')::integer else max_uses end,
              ends_at = case when p_payload ? 'ends_at' then nullif(p_payload->>'ends_at', '')::timestamptz else ends_at end,
              is_active = coalesce((p_payload->>'is_active')::boolean, is_active),
              updated_at = now()
          where id = (p_payload->>'id')::uuid
          returning to_jsonb(arcane_admin.coupons.*) into rec;
      else
        insert into arcane_admin.coupons(
          code, name, campaign_type, discount_type, discount_value,
          min_order_usd, max_uses, ends_at, is_active, created_by
        ) values (
          upper(btrim(p_payload->>'code')),
          btrim(p_payload->>'name'),
          coalesce(p_payload->>'campaign_type', 'coupon'),
          coalesce(p_payload->>'discount_type', 'percent'),
          (p_payload->>'discount_value')::numeric,
          coalesce((p_payload->>'min_order_usd')::numeric, 0),
          nullif(p_payload->>'max_uses', '')::integer,
          nullif(p_payload->>'ends_at', '')::timestamptz,
          coalesce((p_payload->>'is_active')::boolean, true),
          nullif(p_payload->>'created_by', '')::uuid
        ) returning to_jsonb(arcane_admin.coupons.*) into rec;
      end if;
      return rec;

    when 'delete_coupon' then
      delete from arcane_admin.coupons where id = (p_payload->>'id')::uuid;
      return jsonb_build_object('deleted', true);

    when 'upsert_setting' then
      insert into arcane_admin.platform_settings(setting_key, value, updated_by, updated_at)
        values (
          p_payload->>'setting_key',
          coalesce(p_payload->'value', '{}'::jsonb),
          nullif(p_payload->>'updated_by', '')::uuid,
          now()
        )
        on conflict (setting_key) do update
          set value = excluded.value,
              updated_by = excluded.updated_by,
              updated_at = now()
        returning to_jsonb(arcane_admin.platform_settings.*) into rec;
      return rec;

    when 'upsert_case_assignment' then
      insert into arcane_admin.case_assignments(
        case_type, case_id, assigned_to, priority, escalated, evidence_requested, updated_at
      ) values (
        p_payload->>'case_type',
        p_payload->>'case_id',
        nullif(p_payload->>'assigned_to', '')::uuid,
        coalesce(p_payload->>'priority', 'normal'),
        coalesce((p_payload->>'escalated')::boolean, false),
        coalesce((p_payload->>'evidence_requested')::boolean, false),
        now()
      )
      on conflict (case_type, case_id) do update
        set assigned_to = case when p_payload ? 'assigned_to' then nullif(p_payload->>'assigned_to', '')::uuid else arcane_admin.case_assignments.assigned_to end,
            priority = coalesce(p_payload->>'priority', arcane_admin.case_assignments.priority),
            escalated = coalesce((p_payload->>'escalated')::boolean, arcane_admin.case_assignments.escalated),
            evidence_requested = coalesce((p_payload->>'evidence_requested')::boolean, arcane_admin.case_assignments.evidence_requested),
            updated_at = now()
      returning to_jsonb(arcane_admin.case_assignments.*) into rec;
      return rec;

    when 'create_approval_request' then
      insert into arcane_admin.approval_requests(
        action_type, target_user_id, target_ref, payment_mode, amount_usd,
        payload, reason, requested_by
      ) values (
        p_payload->>'action_type',
        nullif(p_payload->>'target_user_id', '')::uuid,
        p_payload->>'target_ref',
        coalesce(p_payload->>'payment_mode', 'live'),
        coalesce((p_payload->>'amount_usd')::numeric, 0),
        coalesce(p_payload->'payload', '{}'::jsonb),
        left(btrim(p_payload->>'reason'), 1000),
        (p_payload->>'requested_by')::uuid
      ) returning to_jsonb(arcane_admin.approval_requests.*) into rec;
      return rec;

    when 'decide_approval_request' then
      update arcane_admin.approval_requests
        set status = p_payload->>'status',
            approved_by = (p_payload->>'approved_by')::uuid,
            decision_note = left(btrim(p_payload->>'decision_note'), 1000),
            decided_at = now()
        where id = (p_payload->>'id')::uuid
          and status = 'pending'
          and requested_by <> (p_payload->>'approved_by')::uuid
        returning to_jsonb(arcane_admin.approval_requests.*) into rec;
      if rec is null then
        raise exception 'Approval unavailable or self-approval blocked';
      end if;
      return rec;

    when 'log_broadcast' then
      insert into arcane_admin.broadcast_logs(
        audience, target_user_id, title, message, notif_type, link, recipients_count, sent_by
      ) values (
        p_payload->>'audience',
        nullif(p_payload->>'target_user_id', '')::uuid,
        left(p_payload->>'title', 200),
        left(p_payload->>'message', 1000),
        coalesce(p_payload->>'notif_type', 'order'),
        left(p_payload->>'link', 250),
        coalesce((p_payload->>'recipients_count')::integer, 0),
        (p_payload->>'sent_by')::uuid
      ) returning id into new_id;
      return jsonb_build_object('id', new_id);

    else
      raise exception 'Unknown admin private mutation';
  end case;
end $$;

-- Lock down ALL arcane_admin objects and service-role admin RPCs from browser roles!
revoke all on all tables in schema arcane_admin from public, anon, authenticated;
revoke all on all functions in schema arcane_admin from public, anon, authenticated;
revoke all on function
  public.admin_resolve_staff_access(uuid, text, text),
  public.admin_write_audit_log(uuid, text, text, text, text, text, boolean, jsonb, jsonb, text, text),
  public.admin_wallet_operation(uuid, text, numeric, text, uuid, text, text),
  public.admin_query_private(text, integer, integer),
  public.admin_mutate_private(text, jsonb)
from public, anon, authenticated;

do $$
begin
  if to_regrole('service_role') is not null then
    grant usage on schema arcane_admin to service_role;
    grant execute on function
      public.admin_resolve_staff_access(uuid, text, text),
      public.admin_write_audit_log(uuid, text, text, text, text, text, boolean, jsonb, jsonb, text, text),
      public.admin_wallet_operation(uuid, text, numeric, text, uuid, text, text),
      public.admin_query_private(text, integer, integer),
      public.admin_mutate_private(text, jsonb)
    to service_role;
  end if;
end $$;

commit;
