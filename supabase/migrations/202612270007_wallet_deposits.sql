-- Phase 2: Stripe wallet deposits, min/max limits, automatic verified crediting, and sandbox/live wallet isolation.
-- Run after 202612270006_stripe_payments_foundation.sql.
begin;

-- Prepare an idempotent wallet deposit session with server-enforced min/max USD limits.
create or replace function public.payments_prepare_wallet_deposit(
  p_user uuid,
  p_amount_usd numeric,
  p_min_usd numeric,
  p_max_usd numeric,
  p_checkout_key uuid,
  p_mode text,
  p_ip_hash text default null,
  p_ua_hash text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  existing_session public.payment_sessions%rowtype;
  amount_clean numeric(12,2);
  cents integer;
  created_session public.payment_sessions%rowtype;
begin
  perform arcane_payments.assert_trusted_caller();

  if p_user is null or p_checkout_key is null or p_mode not in ('sandbox', 'live') then
    raise exception 'Invalid deposit request';
  end if;

  if not exists (
    select 1 from public.profiles where id = p_user and banned is not true
  ) then
    raise exception 'Account unavailable';
  end if;

  if p_amount_usd is null or p_amount_usd <= 0 or p_amount_usd >= 'Infinity'::numeric
     or round(p_amount_usd, 2) <> p_amount_usd then
    raise exception 'Invalid deposit amount';
  end if;

  if p_min_usd is null or p_max_usd is null or p_min_usd < 1 or p_max_usd < p_min_usd then
    raise exception 'Deposit limits misconfigured';
  end if;

  if p_amount_usd < p_min_usd then
    raise exception 'Amount below minimum deposit';
  end if;

  if p_amount_usd > p_max_usd then
    raise exception 'Amount exceeds maximum deposit';
  end if;

  amount_clean := round(p_amount_usd, 2);
  cents := round(amount_clean * 100)::integer;

  -- Ensure wallet row exists before starting deposit checkout.
  insert into public.wallets(user_id, balance, sandbox_balance, updated_at)
    values (p_user, 0, 0, now())
    on conflict (user_id) do nothing;

  perform pg_advisory_xact_lock(
    hashtextextended('wallet_deposit:' || p_user::text || ':' || p_checkout_key::text, 0)
  );

  select * into existing_session
    from public.payment_sessions ps
    where ps.user_id = p_user
      and ps.kind = 'deposit'
      and ps.checkout_key = p_checkout_key
    for update;

  if found then
    if existing_session.status = 'succeeded' then
      return jsonb_build_object(
        'state', 'already_deposited',
        'session_record_id', existing_session.id,
        'amount_usd', existing_session.amount_usd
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
        'currency', existing_session.currency
      );
    end if;
    raise exception 'Deposit session already closed';
  end if;

  insert into public.payment_sessions (
    user_id, kind, payment_mode, checkout_key,
    amount_cents, amount_usd, currency, status,
    ip_hash, user_agent_hash, expires_at
  ) values (
    p_user, 'deposit', p_mode, p_checkout_key,
    cents, amount_clean, 'USD', 'created',
    p_ip_hash, p_ua_hash, now() + interval '35 minutes'
  ) returning * into created_session;

  return jsonb_build_object(
    'state', 'new_session',
    'session_record_id', created_session.id,
    'checkout_key', created_session.checkout_key,
    'amount_usd', amount_clean,
    'amount_cents', cents,
    'currency', 'USD'
  );
end $$;

-- Atomically credit the mode-isolated wallet balance after Stripe payment verification.
create or replace function public.payments_credit_wallet_deposit(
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
  wallet_row public.wallets%rowtype;
  new_bal numeric(12,2);
begin
  perform arcane_payments.assert_trusted_caller();

  if p_stripe_session_id is null or p_mode not in ('sandbox', 'live') then
    raise exception 'Invalid deposit confirmation';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('credit_deposit:' || p_stripe_session_id, 0));

  select * into sess
    from public.payment_sessions
    where stripe_checkout_session_id = p_stripe_session_id
    for update;

  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;

  if sess.kind <> 'deposit' then
    raise exception 'Payment session kind mismatch';
  end if;

  if sess.payment_mode <> p_mode then
    raise exception 'Payment mode mismatch';
  end if;

  -- Strict idempotency check (both session state and wallet_transactions unique PaymentIntent).
  if sess.status = 'succeeded'
     or (p_payment_intent_id is not null and exists (
       select 1 from public.wallet_transactions
       where stripe_payment_intent_id = p_payment_intent_id and type = 'deposit'
     )) then
    update public.payment_sessions
      set status = 'succeeded',
          stripe_payment_intent_id = coalesce(p_payment_intent_id, stripe_payment_intent_id),
          stripe_charge_id = coalesce(p_charge_id, stripe_charge_id),
          three_d_secure_status = coalesce(p_3ds_status, three_d_secure_status),
          completed_at = coalesce(completed_at, now()),
          updated_at = now()
      where id = sess.id;
    return jsonb_build_object(
      'status', 'already_credited',
      'user_id', sess.user_id,
      'amount_usd', sess.amount_usd,
      'payment_mode', p_mode
    );
  end if;

  if p_amount_cents is distinct from sess.amount_cents
     or upper(coalesce(p_currency, '')) <> sess.currency then
    update public.payment_sessions
      set status = 'failed',
          stripe_payment_intent_id = coalesce(p_payment_intent_id, stripe_payment_intent_id),
          stripe_charge_id = coalesce(p_charge_id, stripe_charge_id),
          failure_code = 'amount_mismatch',
          failure_message = 'Verified deposit amount did not match authorized total.',
          updated_at = now()
      where id = sess.id;
    return jsonb_build_object(
      'status', 'refund_required',
      'reason', 'amount_mismatch',
      'payment_intent_id', p_payment_intent_id,
      'session_record_id', sess.id
    );
  end if;

  insert into public.wallets(user_id, balance, sandbox_balance, updated_at)
    values (sess.user_id, 0, 0, now())
    on conflict (user_id) do nothing;

  if p_mode = 'sandbox' then
    update public.wallets
      set sandbox_balance = sandbox_balance + sess.amount_usd,
          updated_at = now()
      where user_id = sess.user_id
      returning * into wallet_row;
    new_bal := wallet_row.sandbox_balance;
  else
    update public.wallets
      set balance = coalesce(balance, 0) + sess.amount_usd,
          updated_at = now()
      where user_id = sess.user_id
      returning * into wallet_row;
    new_bal := wallet_row.balance;
  end if;

  if wallet_row.id is null then
    raise exception 'Wallet unavailable';
  end if;

  insert into public.wallet_transactions(
    wallet_id, amount, type, status, reference, payment_mode, stripe_payment_intent_id
  ) values (
    wallet_row.id, sess.amount_usd, 'deposit', 'completed', sess.id::text, p_mode, p_payment_intent_id
  );

  insert into public.notifications(user_id, title, message, type, link, read)
    values (
      sess.user_id,
      case when p_mode = 'sandbox' then 'Sandbox wallet deposit verified' else 'Wallet deposit verified' end,
      '+$' || to_char(sess.amount_usd, 'FM999999990.00') || ' USD added to your ' ||
        case when p_mode = 'sandbox' then 'sandbox wallet balance.' else 'wallet balance.' end,
      'order',
      '/dashboard/wallet',
      false
    );

  update public.payment_sessions
    set status = 'succeeded',
        stripe_payment_intent_id = coalesce(p_payment_intent_id, stripe_payment_intent_id),
        stripe_charge_id = coalesce(p_charge_id, stripe_charge_id),
        three_d_secure_status = coalesce(p_3ds_status, three_d_secure_status),
        completed_at = now(),
        updated_at = now()
    where id = sess.id;

  return jsonb_build_object(
    'status', 'credited',
    'wallet_id', wallet_row.id,
    'user_id', sess.user_id,
    'amount_usd', sess.amount_usd,
    'payment_mode', p_mode,
    'new_balance', new_bal
  );
end $$;

-- Server-gated sandbox wallet order placement (only callable by server when STRIPE_SECRET_KEY is sk_test_).
-- Ensures sandbox test balance can NEVER be spent in production or mixed with live balance!
create or replace function public.payments_place_sandbox_wallet_order(
  p_buyer uuid,
  p_listing uuid,
  p_package integer,
  p_label text,
  p_price numeric,
  p_key uuid
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  product public.listings%rowtype;
  category_kind text;
  option_data jsonb;
  price_usd numeric;
  wallet_id_value uuid;
  result_id uuid;
begin
  perform arcane_payments.assert_trusted_caller();

  if p_buyer is null or p_key is null or not exists (
    select 1 from public.profiles where id = p_buyer and banned is not true
  ) then
    raise exception 'Account unavailable';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('sandbox_wallet_order:' || p_buyer::text || ':' || p_key::text, 0));

  select id into result_id from public.orders where buyer_id = p_buyer and checkout_key = p_key;
  if found then
    return result_id;
  end if;

  select * into product from public.listings
    where id = p_listing and status = 'active' and approval_status = 'approved'
    for update;
  if not found or product.seller_id = p_buyer or not exists (
    select 1 from public.profiles where id = product.seller_id and banned is not true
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

  select type into category_kind from public.listing_categories where id = product.category_id;
  if category_kind is null or category_kind not in ('account', 'items', 'topup', 'currency', 'boosting') then
    raise exception 'Offer unavailable';
  end if;

  price_usd := product.price;
  if category_kind in ('topup', 'currency') and jsonb_array_length(coalesce(to_jsonb(product.amount_options), '[]'::jsonb)) > 0 then
    if p_package is null or p_package < 0 then raise exception 'Package changed'; end if;
    option_data := to_jsonb(product.amount_options) -> p_package;
    if option_data is null or p_label is null or option_data->>'amount' is distinct from p_label then
      raise exception 'Package changed';
    end if;
    price_usd := (option_data->>'price')::numeric;
  elsif p_label is not null then
    raise exception 'Package changed';
  end if;

  if price_usd is null or price_usd <= 0 or price_usd >= 'Infinity'::numeric
     or round(price_usd, 2) <> price_usd or price_usd is distinct from p_price then
    raise exception 'Price changed';
  end if;

  if not exists(select 1 from public.wallets where user_id = product.seller_id and sandbox_balance is not null) then
    raise exception 'Seller wallet unavailable';
  end if;

  update public.wallets
    set sandbox_balance = sandbox_balance - price_usd,
        updated_at = now()
    where user_id = p_buyer and sandbox_balance >= price_usd
    returning id into wallet_id_value;
  if not found then
    raise exception 'Insufficient wallet balance';
  end if;

  if category_kind = 'account' then
    if exists(select 1 from public.orders where listing_id = p_listing and status <> 'cancelled') then
      raise exception 'Offer unavailable';
    end if;
    update public.listings set status = 'sold' where id = p_listing;
  elsif category_kind = 'items' then
    if coalesce(product.quantity, 0) < 1 then raise exception 'Out of stock'; end if;
    update public.listings set quantity = quantity - 1 where id = p_listing;
    if product.quantity = 1 then update public.listings set status = 'sold' where id = p_listing; end if;
  end if;

  insert into public.orders (
    buyer_id, seller_id, listing_id, amount, currency, status, escrow_status,
    payment_method, payment_mode, payment_date, checkout_key, package_details, reserved_type
  ) values (
    p_buyer, product.seller_id, p_listing, price_usd, 'USD', 'pending', 'held',
    'wallet', 'sandbox', now(), p_key, option_data->>'amount', category_kind
  ) returning id into result_id;

  insert into public.wallet_transactions(wallet_id, amount, type, status, reference, payment_mode)
    values (wallet_id_value, -price_usd, 'purchase', 'completed', result_id::text, 'sandbox');

  insert into public.escrow_transactions(order_id, action, performed_by, details)
    values (result_id, 'payment_held', p_buyer, 'Sandbox wallet debited in USD');

  insert into public.notifications(user_id, title, message, type, link, read)
    values (product.seller_id, 'New order (Sandbox)', product.title, 'order', '/seller-dashboard/orders', false);

  insert into public.messages(sender_id, receiver_id, order_id, listing_id, content, read)
    values (
      p_buyer, product.seller_id, result_id, p_listing,
      'Order #' || left(result_id::text, 8) || ' placed (Sandbox Wallet) for ' || product.title,
      false
    );

  return result_id;
end $$;

revoke all on function
  public.payments_prepare_wallet_deposit(uuid, numeric, numeric, numeric, uuid, text, text, text),
  public.payments_credit_wallet_deposit(text, text, text, integer, text, text, text),
  public.payments_place_sandbox_wallet_order(uuid, uuid, integer, text, numeric, uuid)
from public, anon, authenticated;

do $$
begin
  if to_regrole('service_role') is not null then
    grant execute on function
      public.payments_prepare_wallet_deposit(uuid, numeric, numeric, numeric, uuid, text, text, text),
      public.payments_credit_wallet_deposit(text, text, text, integer, text, text, text),
      public.payments_place_sandbox_wallet_order(uuid, uuid, integer, text, numeric, uuid)
    to service_role;
  end if;
end $$;

commit;
