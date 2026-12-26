// PGlite integration & security tests for Phase 1 (Migration 0006).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const preflight = () =>
  db.query(readFileSync("supabase/preflight.sql", "utf8")).then((r) => r.rows);
const run = (query, args = []) => db.query(query, args).then((r) => r.rows[0]);
const login = (id) => run("select set_config('app.user_id',$1,false)", [id]);

const [buyer, seller, other, admin, category, accountListing, itemListing] = Array.from(
  { length: 7 },
  () => randomUUID(),
);

try {
  await db.exec(`
    create role authenticated; create role anon; create role service_role;
    create schema auth; create schema storage;
    create function auth.uid() returns uuid language sql as 'select current_setting(''app.user_id'')::uuid';
    create table auth.sessions(id uuid primary key,user_id uuid,created_at timestamptz default now(),user_agent text,not_after timestamptz);
    create table auth.mfa_factors(user_id uuid,status text,factor_type text);
    create function auth.jwt() returns jsonb language sql as 'select jsonb_build_object(''session_id'',coalesce(nullif(current_setting(''app.sid'',true),''''),auth.uid()::text),''aal'',coalesce(nullif(current_setting(''app.aal'',true),''''),''aal2''))';
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit int,allowed_mime_types text[]);
    create table storage.objects(bucket_id text,name text);
    create table profiles(id uuid primary key,username text,email text,bank_account text,banned boolean default false,role text,verified_seller boolean,kyc_verified boolean,kyc_provider text,completed_orders int,total_sales int);
    create table seller_verifications(seller_id uuid,status text);
    create table listing_categories(id uuid primary key,type text);
    create table listings(id uuid primary key,category_id uuid,seller_id uuid,status text,approval_status text,title text,description text,price numeric,quantity int,amount_options jsonb,delivery_data text,views int default 0);
    create table listing_images(id uuid);
    create table orders(id uuid primary key default gen_random_uuid(),buyer_id uuid,seller_id uuid,listing_id uuid,amount numeric,currency text,status text,escrow_status text,payment_method text,payment_date timestamptz,updated_at timestamptz,escrow_released_at timestamptz);
    create table wallets(id uuid primary key default gen_random_uuid(),user_id uuid,balance numeric,updated_at timestamptz);
    create table transactions(seller_id uuid,amount numeric,type text,status text,description text);
    create table wallet_transactions(wallet_id uuid,amount numeric,type text,status text,reference text);
    create table escrow_transactions(order_id uuid,action text,performed_by uuid,details text);
    create table disputes(order_id uuid,buyer_id uuid,seller_id uuid,reason text,description text,status text);
    create table notifications(id uuid primary key default gen_random_uuid(),user_id uuid,title text,message text,type text,link text,read boolean);
    create table messages(id uuid primary key default gen_random_uuid(),sender_id uuid,receiver_id uuid,content text,read boolean);
    create table reviews(order_id uuid,reviewer_id uuid,seller_id uuid,listing_id uuid,rating int,comment text);
    create table recently_viewed(user_id uuid,listing_id uuid,unique(user_id,listing_id));
    create publication supabase_realtime;

    grant usage on schema auth to authenticated;
    grant select on profiles,listings to anon;
    grant all on profiles,seller_verifications,messages,listings,recently_viewed,reviews to authenticated;
    grant select on wallets,orders,notifications to authenticated;
    create policy test_wallet on wallets for select to authenticated using(true);
    create policy test_recent on recently_viewed for all to authenticated using(true) with check(true);
    create policy test_listings on listings for all to authenticated using(true) with check(true);
    create policy test_profiles on profiles for all to authenticated using(true) with check(true);
    create policy test_messages on messages for all to authenticated using(true) with check(true);
    create policy test_reviews on reviews for all to authenticated using(true) with check(true);
    create policy test_orders on orders for select to authenticated using(true);

    insert into profiles(id,username,email,role,verified_seller,kyc_verified,kyc_provider) values
      ('${seller}','merchant','seller@example.com','seller',true,true,'persona'),
      ('${buyer}','buyer1','buyer@example.com','buyer',false,false,null),
      ('${other}','buyer2','other@example.com','buyer',false,false,null),
      ('${admin}','staff','admin@example.com','admin',false,false,null);
    insert into auth.sessions(id,user_id,user_agent) select id,id,'Chrome' from profiles;
    insert into auth.mfa_factors values ('${admin}','verified','totp'),('${seller}','verified','totp');
    insert into wallets(user_id,balance) values ('${buyer}',100),('${seller}',0),('${other}',50);
    insert into listing_categories values ('${category}','account');
    insert into listings(id,category_id,seller_id,status,approval_status,title,price,quantity) values
      ('${accountListing}','${category}','${seller}','active','approved','Mythic Account',49.99,1);
  `);

  const itemCategory = randomUUID();
  await db.exec(`
    insert into listing_categories values ('${itemCategory}','items');
    insert into listings(id,category_id,seller_id,status,approval_status,title,price,quantity) values
      ('${itemListing}','${itemCategory}','${seller}','active','approved','Rare Item Pack',12.50,1);
  `);

  for (const file of [
    "supabase/migrations/202612220000_profile_privacy.sql",
    "supabase/migrations/202612220001_wallet_orders.sql",
    "supabase/migrations/202612220002_trust_safety.sql",
    "supabase/migrations/202612220003_account_security.sql",
    "supabase/migrations/202612220004_marketplace_realtime.sql",
    "supabase/migrations/202612240005_article_access.sql",
    "supabase/migrations/202612270006_stripe_payments_foundation.sql",
    "supabase/migrations/202612270007_wallet_deposits.sql",
    "supabase/migrations/202612270008_stripe_escrow_integration.sql",
    "supabase/migrations/202612270009_stripe_refunds.sql",
    "supabase/migrations/202612270010_seller_payouts_connect.sql",
    "supabase/migrations/202612270011_fraud_admin_monitoring.sql",
  ]) {
    await db.exec(readFileSync(file, "utf8"));
  }

  // Preflight must still have zero BLOCK findings.
  const findings = await preflight();
  assert.deepEqual(
    findings.filter((r) => r.severity === "BLOCK"),
    [],
    "Migration 0006 must not introduce preflight blockers",
  );

  // Verify anon & authenticated cannot touch arcane_payments or call server-only payment RPCs.
  await login(buyer);
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`set role ${role}`);
    await assert.rejects(
      run("select * from arcane_payments.webhook_events"),
      /permission denied/,
    );
    await assert.rejects(
      run("select payments_verify_actor_session($1,$2,'aal1')", [buyer, buyer]),
      /permission denied/,
    );
    await assert.rejects(
      run("select payments_finalize_card_order('cs_test_1','pi_1','ch_1',4999,'USD','sandbox','authenticated')"),
      /permission denied/,
    );
    await db.exec("reset role");
  }

  // Verify authenticated cannot directly write sandbox_balance or payment_sessions.
  await db.exec("set role authenticated");
  await assert.rejects(
    run("update wallets set sandbox_balance=9999 where user_id=$1", [buyer]),
    /permission denied/,
  );
  await assert.rejects(
    run("insert into payment_sessions(user_id,kind,payment_mode,checkout_key,amount_cents,amount_usd) values($1,'order','sandbox',$2,100,1)", [
      buyer,
      randomUUID(),
    ]),
    /permission denied/,
  );
  // Internal telemetry/fraud columns on payment_sessions must not be readable by clients.
  await assert.rejects(run("select ip_hash from payment_sessions"), /permission denied/);
  await assert.rejects(run("select fraud_flags from payment_sessions"), /permission denied/);
  await db.exec("reset role");

  // Session & MFA verification checks.
  const okBuyer = await run("select payments_verify_actor_session($1,$2,'aal1') as v", [
    buyer,
    buyer,
  ]);
  assert.equal(okBuyer.v.valid, true);

  // Seller has verified MFA -> AAL1 must fail, AAL2 must pass.
  const mfaFail = await run("select payments_verify_actor_session($1,$2,'aal1') as v", [
    seller,
    seller,
  ]);
  assert.equal(mfaFail.v.valid, false);
  assert.equal(mfaFail.v.mfa_required, true);

  const mfaPass = await run("select payments_verify_actor_session($1,$2,'aal2') as v", [
    seller,
    seller,
  ]);
  assert.equal(mfaPass.v.valid, true);

  // Price tampering and self-purchase rejection.
  await assert.rejects(
    run("select payments_prepare_card_checkout($1,$2,null,null,1.00,$3,'sandbox')", [
      buyer,
      accountListing,
      randomUUID(),
    ]),
    /Price changed/,
  );
  await assert.rejects(
    run("select payments_prepare_card_checkout($1,$2,null,null,49.99,$3,'sandbox')", [
      seller,
      accountListing,
      randomUUID(),
    ]),
    /Offer unavailable/,
  );

  // Happy path: prepare idempotent card checkout & attach Stripe session.
  const checkoutKey = randomUUID();
  const prep1 = await run(
    "select payments_prepare_card_checkout($1,$2,null,null,49.99,$3,'sandbox','iphash','uahash') as res",
    [buyer, accountListing, checkoutKey],
  );
  assert.equal(prep1.res.state, "new_session");
  assert.equal(prep1.res.amount_cents, 4999);

  await run(
    "select payments_attach_stripe_session($1,'cs_test_abc123','pi_test_abc123',now()+interval '30 min')",
    [prep1.res.session_record_id],
  );

  // Retry with the SAME checkout_key reuses the existing session (duplicate payment prevention).
  const prepRetry = await run(
    "select payments_prepare_card_checkout($1,$2,null,null,49.99,$3,'sandbox') as res",
    [buyer, accountListing, checkoutKey],
  );
  assert.equal(prepRetry.res.state, "existing_session");
  assert.equal(prepRetry.res.stripe_checkout_session_id, "cs_test_abc123");

  // Retry with a DIFFERENT checkout_key for the SAME exclusive account by same buyer ALSO reuses open session!
  const prepParallel = await run(
    "select payments_prepare_card_checkout($1,$2,null,null,49.99,$3,'sandbox') as res",
    [buyer, accountListing, randomUUID()],
  );
  assert.equal(prepParallel.res.state, "existing_session");
  assert.equal(prepParallel.res.stripe_checkout_session_id, "cs_test_abc123");

  // Buyer can read their own safe payment_sessions row; unrelated user cannot.
  await login(buyer);
  await db.exec("set role authenticated");
  assert.equal(
    (await db.query("select id,status,amount_usd from payment_sessions")).rows.length,
    1,
  );
  await login(other);
  assert.equal(
    (await db.query("select id,status,amount_usd from payment_sessions")).rows.length,
    0,
  );
  await db.exec("reset role");

  // Another buyer starts checkout on the same exclusive account simultaneously (race condition test).
  const otherKey = randomUUID();
  const prepOther = await run(
    "select payments_prepare_card_checkout($1,$2,null,null,49.99,$3,'sandbox') as res",
    [other, accountListing, otherKey],
  );
  assert.equal(prepOther.res.state, "new_session");
  await run(
    "select payments_attach_stripe_session($1,'cs_test_race999','pi_test_race999',now()+interval '30 min')",
    [prepOther.res.session_record_id],
  );

  // Webhook deduplication check.
  const wh1 = await run(
    "select payments_record_webhook_event('evt_1','sandbox','checkout.session.completed','hash1') as r",
  );
  assert.equal(wh1.r.duplicate, false);
  await run("select payments_complete_webhook_event('evt_1','processed',null)");
  const whDup = await run(
    "select payments_record_webhook_event('evt_1','sandbox','checkout.session.completed','hash1') as r",
  );
  assert.equal(whDup.r.duplicate, true);
  assert.equal(whDup.r.status, "processed");

  // Finalize buyer 1's verified card payment -> creates held escrow order and marks listing sold!
  const fin1 = await run(
    "select payments_finalize_card_order('cs_test_abc123','pi_test_abc123','ch_test_1',4999,'USD','sandbox','authenticated') as r",
  );
  assert.equal(fin1.r.status, "completed");
  assert.ok(fin1.r.order_id);

  // Replay finalization -> idempotent, returns same order_id without duplicating orders!
  const finReplay = await run(
    "select payments_finalize_card_order('cs_test_abc123','pi_test_abc123','ch_test_1',4999,'USD','sandbox','authenticated') as r",
  );
  assert.equal(finReplay.r.status, "already_completed");
  assert.equal(finReplay.r.order_id, fin1.r.order_id);
  assert.equal((await run("select count(*)::int n from orders")).n, 1);

  const createdOrder = await run("select * from orders where id=$1", [fin1.r.order_id]);
  assert.equal(createdOrder.payment_method, "card");
  assert.equal(createdOrder.payment_mode, "sandbox");
  assert.equal(createdOrder.escrow_status, "held");
  assert.equal(createdOrder.three_d_secure_status, "authenticated");
  assert.equal((await run("select status from listings where id=$1", [accountListing])).status, "sold");

  // Buyer 2's concurrent card payment arrives after account sold -> returns refund_required!
  const finRace = await run(
    "select payments_finalize_card_order('cs_test_race999','pi_test_race999','ch_test_2',4999,'USD','sandbox','authenticated') as r",
  );
  assert.equal(finRace.r.status, "refund_required");
  assert.equal(finRace.r.reason, "inventory_unavailable");
  assert.equal((await run("select count(*)::int n from orders")).n, 1);

  // Amount mismatch defense -> returns refund_required!
  const itemKey = randomUUID();
  const itemPrep = await run(
    "select payments_prepare_card_checkout($1,$2,null,null,12.50,$3,'sandbox') as res",
    [buyer, itemListing, itemKey],
  );
  await run(
    "select payments_attach_stripe_session($1,'cs_test_item1','pi_test_item1',now()+interval '30 min')",
    [itemPrep.res.session_record_id],
  );
  const badAmt = await run(
    "select payments_finalize_card_order('cs_test_item1','pi_test_item1','ch_test_3',100,'USD','sandbox','authenticated') as r",
  );
  assert.equal(badAmt.r.status, "refund_required");
  assert.equal(badAmt.r.reason, "amount_mismatch");

  // Completed & released card order is eligible to leave a verified buyer review.
  await run(
    "update orders set status='completed', escrow_status='released', escrow_released_at=now() where id=$1",
    [fin1.r.order_id],
  );
  await login(buyer);
  await db.exec("set role authenticated");
  await run("insert into reviews values($1,$2,$3,$4,5,'Smooth card purchase')", [
    fin1.r.order_id,
    buyer,
    seller,
    accountListing,
  ]);
  await db.exec("reset role");

  console.log("Stripe Phase 1 SQL & security integration tests passed");

  // --- Phase 2: Wallet deposits, min/max limits, idempotent crediting & sandbox/live balance separation ---
  // Clients must NEVER be able to call deposit credit RPCs directly.
  await login(buyer);
  await db.exec("set role authenticated");
  await assert.rejects(
    run("select payments_credit_wallet_deposit('cs_x','pi_x','ch_x',5000,'USD','sandbox','authenticated')"),
    /permission denied/,
  );
  await assert.rejects(
    run("select payments_place_sandbox_wallet_order($1,$2,null,null,12.50,$3)", [
      buyer,
      itemListing,
      randomUUID(),
    ]),
    /permission denied/,
  );
  await db.exec("reset role");

  // Min & max deposit limit enforcement
  await assert.rejects(
    run("select payments_prepare_wallet_deposit($1,4.99,5,1000,$2,'sandbox')", [
      buyer,
      randomUUID(),
    ]),
    /below minimum deposit/,
  );
  await assert.rejects(
    run("select payments_prepare_wallet_deposit($1,1000.01,5,1000,$2,'sandbox')", [
      buyer,
      randomUUID(),
    ]),
    /exceeds maximum deposit/,
  );

  // Sandbox deposit credits ONLY sandbox_balance and NEVER touches live balance!
  const depKey = randomUUID();
  const depPrep = await run(
    "select payments_prepare_wallet_deposit($1,50.00,5,1000,$2,'sandbox') as r",
    [buyer, depKey],
  );
  assert.equal(depPrep.r.state, "new_session");
  assert.equal(depPrep.r.amount_cents, 5000);
  await run(
    "select payments_attach_stripe_session($1,'cs_test_dep_1','pi_test_dep_1',now()+interval '30 min')",
    [depPrep.r.session_record_id],
  );

  // Retry same deposit key reuses open session
  const depRetry = await run(
    "select payments_prepare_wallet_deposit($1,50.00,5,1000,$2,'sandbox') as r",
    [buyer, depKey],
  );
  assert.equal(depRetry.r.state, "existing_session");
  assert.equal(depRetry.r.stripe_checkout_session_id, "cs_test_dep_1");

  const credit1 = await run(
    "select payments_credit_wallet_deposit('cs_test_dep_1','pi_test_dep_1','ch_dep_1',5000,'USD','sandbox','authenticated') as r",
  );
  assert.equal(credit1.r.status, "credited");
  assert.equal(Number(credit1.r.new_balance), 50);

  // Duplicate webhook replay for deposit must NEVER double-credit!
  const creditReplay = await run(
    "select payments_credit_wallet_deposit('cs_test_dep_1','pi_test_dep_1','ch_dep_1',5000,'USD','sandbox','authenticated') as r",
  );
  assert.equal(creditReplay.r.status, "already_credited");

  const buyerWallet = await run(
    "select balance::float as live, sandbox_balance::float as sb from wallets where user_id=$1",
    [buyer],
  );
  assert.equal(buyerWallet.live, 100); // untouched!
  assert.equal(buyerWallet.sb, 50);

  // Live deposit credits ONLY live balance and NEVER touches sandbox_balance!
  const liveDepKey = randomUUID();
  const livePrep = await run(
    "select payments_prepare_wallet_deposit($1,25.00,5,1000,$2,'live') as r",
    [buyer, liveDepKey],
  );
  await run(
    "select payments_attach_stripe_session($1,'cs_live_dep_1','pi_live_dep_1',now()+interval '30 min')",
    [livePrep.r.session_record_id],
  );
  const liveCredit = await run(
    "select payments_credit_wallet_deposit('cs_live_dep_1','pi_live_dep_1','ch_live_1',2500,'USD','live','authenticated') as r",
  );
  assert.equal(liveCredit.r.status, "credited");
  const buyerWallet2 = await run(
    "select balance::float as live, sandbox_balance::float as sb from wallets where user_id=$1",
    [buyer],
  );
  assert.equal(buyerWallet2.live, 125);
  assert.equal(buyerWallet2.sb, 50);

  // Sandbox wallet order spends ONLY sandbox_balance and creates a mode='sandbox' order
  const sbOrderId = (
    await run(
      "select payments_place_sandbox_wallet_order($1,$2,null,null,12.50,$3) as id",
      [buyer, itemListing, randomUUID()],
    )
  ).id;
  assert.ok(sbOrderId);
  const sbOrder = await run("select payment_method, payment_mode, escrow_status from orders where id=$1", [
    sbOrderId,
  ]);
  assert.equal(sbOrder.payment_method, "wallet");
  assert.equal(sbOrder.payment_mode, "sandbox");
  assert.equal(sbOrder.escrow_status, "held");
  const buyerWallet3 = await run(
    "select balance::float as live, sandbox_balance::float as sb from wallets where user_id=$1",
    [buyer],
  );
  assert.equal(buyerWallet3.live, 125); // live still untouched!
  assert.equal(buyerWallet3.sb, 37.5); // 50 - 12.50

  console.log("Stripe Phase 2 wallet deposit & sandbox isolation tests passed");

  // --- Phase 3: Stripe card & sandbox escrow lifecycle, tiered commission & dispute/chargeback holds ---
  // Create a fresh card order in sandbox mode and test full accept -> deliver -> confirm release.
  const cardListing2 = randomUUID();
  await db.exec(`
    insert into listings(id,category_id,seller_id,status,approval_status,title,price,quantity)
      values ('${cardListing2}','${itemCategory}','${seller}','active','approved','VIP Bundle',100.00,3);
  `);
  const cardKey2 = randomUUID();
  const prepCard2 = await run(
    "select payments_prepare_card_checkout($1,$2,null,null,100.00,$3,'sandbox') as r",
    [buyer, cardListing2, cardKey2],
  );
  await run(
    "select payments_attach_stripe_session($1,'cs_test_escrow_1','pi_test_escrow_1',now()+interval '30 min')",
    [prepCard2.r.session_record_id],
  );
  const finCard2 = await run(
    "select payments_finalize_card_order('cs_test_escrow_1','pi_test_escrow_1','ch_escrow_1',10000,'USD','sandbox','authenticated') as r",
  );
  const escrowOrderId = finCard2.r.order_id;
  assert.ok(escrowOrderId);

  // Direct browser-RPC cancel of a card order MUST fail closed (requires real Stripe refund API!).
  await login(buyer);
  await db.exec("set role authenticated");
  await assert.rejects(
    run("select transition_wallet_order($1,'cancel','','','Changed mind')", [escrowOrderId]),
    /Card refund required/,
  );

  // Seller accepts & delivers with proof
  await login(seller);
  await run("select transition_wallet_order($1,'accept')", [escrowOrderId]);
  const escrowProof = `${escrowOrderId}/proof.png`;
  await db.exec("reset role");
  await run("insert into storage.objects values('order-proof',$1)", [escrowProof]);
  await db.exec("set role authenticated");
  await run("select transition_wallet_order($1,'deliver','Delivered credentials',$2)", [
    escrowOrderId,
    escrowProof,
  ]);

  // Buyer confirms delivery -> releases NET earnings (100 - 8% = 92.00) to seller's SANDBOX balance ONLY!
  await login(buyer);
  await run("select transition_wallet_order($1,'confirm')", [escrowOrderId]);
  await db.exec("reset role");

  const sellerWalletAfter = await run(
    "select balance::float as live, sandbox_balance::float as sb from wallets where user_id=$1",
    [seller],
  );
  assert.equal(sellerWalletAfter.live, 0); // live balance untouched by sandbox sale!
  assert.equal(sellerWalletAfter.sb, 92); // $100 - 8% New Seller commission = $92!

  const releasedOrder = await run(
    "select status, escrow_status, platform_fee_rate::float as rate, platform_fee_amount::float as fee, seller_net_amount::float as net from orders where id=$1",
    [escrowOrderId],
  );
  assert.equal(releasedOrder.status, "completed");
  assert.equal(releasedOrder.escrow_status, "released");
  assert.equal(releasedOrder.rate, 0.08);
  assert.equal(releasedOrder.fee, 8);
  assert.equal(releasedOrder.net, 92);

  // Stripe chargeback hold freezes escrow and blocks seller delivery/buyer confirm!
  const chargebackKey = randomUUID();
  const prepCb = await run(
    "select payments_prepare_card_checkout($1,$2,null,null,100.00,$3,'live') as r",
    [buyer, cardListing2, chargebackKey],
  );
  await run(
    "select payments_attach_stripe_session($1,'cs_live_cb_1','pi_live_cb_1',now()+interval '30 min')",
    [prepCb.r.session_record_id],
  );
  const finCb = await run(
    "select payments_finalize_card_order('cs_live_cb_1','pi_live_cb_1','ch_live_cb_1',10000,'USD','live','authenticated') as r",
  );
  const cbOrderId = finCb.r.order_id;
  await login(seller);
  await db.exec("set role authenticated");
  await run("select transition_wallet_order($1,'accept')", [cbOrderId]);
  const cbProof = `${cbOrderId}/proof.png`;
  await db.exec("reset role");
  await run("insert into storage.objects values('order-proof',$1)", [cbProof]);
  await db.exec("set role authenticated");
  await run("select transition_wallet_order($1,'deliver','Delivered',$2)", [cbOrderId, cbProof]);
  await db.exec("reset role");

  // Stripe webhook reports charge.dispute.created -> escrow immediately frozen!
  const holdRes = await run(
    "select payments_apply_stripe_dispute_hold('ch_live_cb_1','pi_live_cb_1','dp_live_1','needs_response','fraudulent') as r",
  );
  assert.equal(holdRes.r.found, true);
  const cbOrder = await run(
    "select status, escrow_status, escrow_hold_reason, stripe_dispute_status from orders where id=$1",
    [cbOrderId],
  );
  assert.equal(cbOrder.status, "disputed");
  assert.equal(cbOrder.escrow_status, "held");
  assert.equal(cbOrder.escrow_hold_reason, "stripe_chargeback");

  // Confirming while disputed/chargeback-held must fail!
  await login(buyer);
  await db.exec("set role authenticated");
  await assert.rejects(
    run("select transition_wallet_order($1,'confirm')", [cbOrderId]),
    /Order state changed/,
  );

  // Admin resolving a card dispute for seller release works AFTER chargeback is won/closed,
  // and MUST fail while chargeback is still active!
  await login(admin);
  await assert.rejects(
    run("select resolve_wallet_dispute($1,'release','Attempting release during chargeback',0)", [
      cbOrderId,
    ]),
    /Chargeback hold active/,
  );
  // Attempting DB-only refund on a card dispute must require Stripe refund API!
  await assert.rejects(
    run("select resolve_wallet_dispute($1,'refund','Attempting DB-only card refund',0)", [
      cbOrderId,
    ]),
    /Card refund required/,
  );

  // Once chargeback is won, admin can release live card order escrow -> credits seller LIVE balance!
  await db.exec("reset role");
  await run(
    "select payments_apply_stripe_dispute_hold('ch_live_cb_1','pi_live_cb_1','dp_live_1','won','fraudulent')",
  );
  await login(admin);
  await db.exec("set role authenticated");
  await run("select resolve_wallet_dispute($1,'release','Chargeback won and proof verified',0)", [
    cbOrderId,
  ]);
  await db.exec("reset role");

  const sellerWalletLiveAfter = await run(
    "select balance::float as live, sandbox_balance::float as sb from wallets where user_id=$1",
    [seller],
  );
  assert.equal(sellerWalletLiveAfter.live, 92); // live balance credited $92!
  assert.equal(sellerWalletLiveAfter.sb, 92); // sandbox untouched!

  // Sandbox wallet order cancellation refunds ONLY sandbox_balance!
  await login(buyer);
  await db.exec("set role authenticated");
  await run("select transition_wallet_order($1,'cancel','','','Buyer cancelled sandbox order')", [
    sbOrderId,
  ]);
  await db.exec("reset role");
  const buyerWalletAfterCancel = await run(
    "select balance::float as live, sandbox_balance::float as sb from wallets where user_id=$1",
    [buyer],
  );
  assert.equal(buyerWalletAfterCancel.live, 125); // untouched!
  assert.equal(buyerWalletAfterCancel.sb, 50); // 37.50 + 12.50 restored!

  console.log("Stripe Phase 3 escrow, commission & dispute hold tests passed");

  // --- Phase 4: Crash-safe two-phase Stripe refunds (cancellations, disputes, fail recovery & webhook sync) ---
  // Client roles must NEVER be able to call refund RPCs directly.
  await login(buyer);
  await db.exec("set role authenticated");
  await assert.rejects(
    run("select payments_reserve_card_refund($1,$2,'buyer','cancel','reason',null,'sandbox')", [
      escrowOrderId,
      buyer,
    ]),
    /permission denied/,
  );
  await db.exec("reset role");

  // 1) Buyer cancels a pending card order -> reserves refund, finalizes Stripe refund & restores stock!
  const qtyBefore = (await run("select quantity from listings where id=$1", [cardListing2])).quantity;
  const cancelKey = randomUUID();
  const prepCancel = await run(
    "select payments_prepare_card_checkout($1,$2,null,null,100.00,$3,'sandbox') as r",
    [buyer, cardListing2, cancelKey],
  );
  await run(
    "select payments_attach_stripe_session($1,'cs_test_cancel_1','pi_test_cancel_1',now()+interval '30 min')",
    [prepCancel.r.session_record_id],
  );
  const finCancel = await run(
    "select payments_finalize_card_order('cs_test_cancel_1','pi_test_cancel_1','ch_cancel_1',10000,'USD','sandbox','authenticated') as r",
  );
  const cancelOrderId = finCancel.r.order_id;
  assert.equal((await run("select quantity from listings where id=$1", [cardListing2])).quantity, qtyBefore - 1);

  // Unrelated user cannot reserve refund for buyer's order!
  await assert.rejects(
    run("select payments_reserve_card_refund($1,$2,'buyer','cancel','hijack',null,'sandbox')", [
      cancelOrderId,
      other,
    ]),
    /Order unavailable/,
  );

  // Reserve & simulate Stripe failure -> fail_card_refund unlocks cleanly so retry succeeds!
  const resCancel1 = await run(
    "select payments_reserve_card_refund($1,$2,'buyer','cancel','Buyer changed mind',null,'sandbox') as r",
    [cancelOrderId, buyer],
  );
  assert.equal(resCancel1.r.state, "reserved");
  assert.equal(resCancel1.r.amount_cents, 10000);
  // Concurrent second reserve while processing MUST be blocked!
  await assert.rejects(
    run("select payments_reserve_card_refund($1,$2,'buyer','cancel','Double click',null,'sandbox')", [
      cancelOrderId,
      buyer,
    ]),
    /Refund already in progress/,
  );
  await run("select payments_fail_card_refund($1,'Temporary Stripe error')", [cancelOrderId]);
  // Now retry succeeds!
  const resCancel2 = await run(
    "select payments_reserve_card_refund($1,$2,'buyer','cancel','Buyer changed mind',null,'sandbox') as r",
    [cancelOrderId, buyer],
  );
  assert.equal(resCancel2.r.state, "reserved");
  const finRef = await run(
    "select payments_finalize_card_refund($1,'re_test_cancel_1',$2,'cancel','Buyer changed mind') as r",
    [cancelOrderId, buyer],
  );
  assert.equal(finRef.r.status, "refunded");
  // Inventory restored!
  assert.equal((await run("select quantity from listings where id=$1", [cardListing2])).quantity, qtyBefore);
  const cancelledCardOrder = await run(
    "select status, escrow_status, stripe_refund_id from orders where id=$1",
    [cancelOrderId],
  );
  assert.equal(cancelledCardOrder.status, "cancelled");
  assert.equal(cancelledCardOrder.escrow_status, "refunded");
  assert.equal(cancelledCardOrder.stripe_refund_id, "re_test_cancel_1");

  // 2) Card dispute refund by independent AAL2 admin (does NOT restock delivered goods!)
  const dispKey = randomUUID();
  const prepDisp = await run(
    "select payments_prepare_card_checkout($1,$2,null,null,100.00,$3,'sandbox') as r",
    [buyer, cardListing2, dispKey],
  );
  await run(
    "select payments_attach_stripe_session($1,'cs_test_disp_1','pi_test_disp_1',now()+interval '30 min')",
    [prepDisp.r.session_record_id],
  );
  const finDisp = await run(
    "select payments_finalize_card_order('cs_test_disp_1','pi_test_disp_1','ch_disp_1',10000,'USD','sandbox','authenticated') as r",
  );
  const dispOrderId = finDisp.r.order_id;
  await login(seller);
  await db.exec("set role authenticated");
  await run("select transition_wallet_order($1,'accept')", [dispOrderId]);
  await login(buyer);
  await run("select transition_wallet_order($1,'dispute','Details here',null,'Never delivered')", [
    dispOrderId,
  ]);
  await db.exec("reset role");

  // Seller cannot call dispute_refund; non-admin cannot call dispute_refund!
  await assert.rejects(
    run("select payments_reserve_card_refund($1,$2,'seller','dispute_refund','Self refund decision',0,'sandbox')", [
      dispOrderId,
      seller,
    ]),
    /Review unavailable/,
  );

  const qtyAfterDispOrder = (await run("select quantity from listings where id=$1", [cardListing2])).quantity;
  const resDisp = await run(
    "select payments_reserve_card_refund($1,$2,'admin','dispute_refund','Verified non-delivery after review',0,'sandbox') as r",
    [dispOrderId, admin],
  );
  assert.equal(resDisp.r.state, "reserved");
  await run(
    "select payments_finalize_card_refund($1,'re_test_disp_1',$2,'dispute_refund','Verified non-delivery after review')",
    [dispOrderId, admin],
  );
  // Dispute refund leaves stock reserved & closes dispute cleanly
  assert.equal((await run("select quantity from listings where id=$1", [cardListing2])).quantity, qtyAfterDispOrder);
  const closedDisp = await run(
    "select status, safety_outcome from disputes where order_id=$1",
    [dispOrderId],
  );
  assert.equal(closedDisp.status, "resolved");
  assert.equal(closedDisp.safety_outcome, "refund");

  console.log("Stripe Phase 4 refund & cancellation handling tests passed");

  // --- Phase 5: Seller Stripe Connect payouts, onboarding isolation & failure rollback ---
  // Unverified buyer cannot register a Connect account or reserve payouts!
  await assert.rejects(
    run("select payments_upsert_connect_account($1,'sandbox','acct_bad',true,true,true,'[]'::jsonb)", [
      buyer,
    ]),
    /Seller verification required/,
  );

  // Authenticated clients cannot write seller_payout_accounts or seller_payouts or read stripe_account_id!
  await login(seller);
  await db.exec("set role authenticated");
  await assert.rejects(
    run("select stripe_account_id from seller_payout_accounts"),
    /permission denied/,
  );
  await assert.rejects(
    run("insert into seller_payouts(seller_id,payment_mode,method,amount_cents,amount_usd) values($1,'sandbox','stripe_connect',1000,10)", [
      seller,
    ]),
    /permission denied/,
  );
  await db.exec("reset role");

  // Register seller's SANDBOX Connect account (initially onboarding incomplete)
  await run(
    "select payments_upsert_connect_account($1,'sandbox','acct_test_seller_1',false,false,false,'[\"external_account\"]'::jsonb)",
    [seller],
  );
  // Payout MUST be rejected until onboarding completes!
  await assert.rejects(
    run("select payments_reserve_seller_payout($1,50.00,'sandbox')", [seller]),
    /onboarding incomplete/,
  );

  // Webhook account.updated completes onboarding
  const acctSync = await run(
    "select payments_sync_connect_account_webhook('acct_test_seller_1','sandbox',true,true,true,'[]'::jsonb) as r",
  );
  assert.equal(acctSync.r.payouts_enabled, true);

  // Seller has $92 sandbox and $92 live right now.
  // 1) Reserve $50 sandbox payout -> immediately debits sandbox_balance ($92 -> $42), live stays $92!
  const pRes1 = await run("select payments_reserve_seller_payout($1,50.00,'sandbox') as r", [
    seller,
  ]);
  assert.equal(pRes1.r.amount_cents, 5000);
  const balDuringPayout = await run(
    "select balance::float as live, sandbox_balance::float as sb from wallets where user_id=$1",
    [seller],
  );
  assert.equal(balDuringPayout.live, 92);
  assert.equal(balDuringPayout.sb, 42);

  // Concurrent second withdrawal while processing MUST be rejected!
  await assert.rejects(
    run("select payments_reserve_seller_payout($1,20.00,'sandbox')", [seller]),
    /Withdrawal already pending/,
  );

  // Simulated Stripe failure rolls back funds atomically ($42 -> $92)!
  await run("select payments_fail_seller_payout($1,'Insufficient Stripe test balance')", [
    pRes1.r.payout_id,
  ]);
  const balAfterRollback = await run(
    "select balance::float as live, sandbox_balance::float as sb from wallets where user_id=$1",
    [seller],
  );
  assert.equal(balAfterRollback.sb, 92);
  assert.equal(balAfterRollback.live, 92);

  // 2) Retry & finalize $50 sandbox payout cleanly!
  const pRes2 = await run("select payments_reserve_seller_payout($1,50.00,'sandbox') as r", [
    seller,
  ]);
  const pFin = await run("select payments_finalize_seller_payout($1,'tr_test_1','paid') as r", [
    pRes2.r.payout_id,
  ]);
  assert.equal(pFin.r.status, "paid");
  const balAfterPaid = await run(
    "select balance::float as live, sandbox_balance::float as sb from wallets where user_id=$1",
    [seller],
  );
  assert.equal(balAfterPaid.sb, 42);
  assert.equal(balAfterPaid.live, 92); // live completely untouched by sandbox payout!

  // Seller can read their own payouts via RLS; buyer cannot!
  await login(seller);
  await db.exec("set role authenticated");
  assert.equal((await db.query("select id,status,amount_usd from seller_payouts")).rows.length, 2);
  await login(buyer);
  assert.equal((await db.query("select id,status,amount_usd from seller_payouts")).rows.length, 0);
  await db.exec("reset role");

  console.log("Stripe Phase 5 seller Connect payouts & isolation tests passed");

  // --- Phase 6: Fraud detection, chargeback ledger, reconciliation, admin dashboard & email outbox ---
  // Add created_at on profiles in PGlite fixture if absent (hosted Supabase has it)
  await db.exec("alter table profiles add column if not exists created_at timestamptz default now()");

  // Authenticated clients must NEVER access fraud_alerts, chargebacks, email_outbox, or admin dashboard RPC!
  await login(buyer);
  await db.exec("set role authenticated");
  await assert.rejects(run("select * from arcane_payments.fraud_alerts"), /permission denied/);
  await assert.rejects(run("select * from arcane_payments.chargebacks"), /permission denied/);
  await assert.rejects(run("select * from arcane_payments.email_outbox"), /permission denied/);
  await assert.rejects(run("select payments_admin_dashboard('overview')"), /permission denied/);
  await db.exec("reset role");

  // Fraud signals & alert recording + admin review
  const sigs = await run("select payments_fraud_signals($1,'iphash','sandbox') as s", [buyer]);
  assert.ok(sigs.s.prior_chargebacks >= 1);
  const alertId = (
    await run(
      "select payments_record_fraud_alert($1,null,$2,'sandbox',75,'high','[\"prior_chargeback\"]'::jsonb,'escrow_hold') as id",
      [buyer, cbOrderId],
    )
  ).id;
  assert.ok(alertId);

  const reviewRes = await run(
    "select payments_review_fraud_alert($1,$2,'approved','Verified legitimate buyer identity and proof') as r",
    [alertId, admin],
  );
  assert.equal(reviewRes.r.status, "approved");

  // Chargeback upsert & evidence tracking
  const cbUpsert = await run(
    "select payments_upsert_chargeback('dp_live_1',$1,'live','ch_live_cb_1','pi_live_cb_1',10000,'USD','fraudulent','needs_response',now()+interval '7 days') as r",
    [cbOrderId],
  );
  assert.equal(cbUpsert.r.stripe_dispute_id, "dp_live_1");
  const evRecorded = await run(
    "select payments_record_chargeback_evidence('dp_live_1',$1,'Uploaded delivery screenshot proof and signed buyer receipt') as ok",
    [admin],
  );
  assert.equal(evRecorded.ok, true);

  // Payment email outbox logging
  const emailId = (
    await run(
      "select payments_log_email($1,'buyer@example.com','sandbox','payment_verified','[SANDBOX] Payment verified','{\"amountUsd\":100}'::jsonb,'queued',null,null) as id",
      [buyer],
    )
  ).id;
  assert.ok(emailId);

  // Admin overview reports SEPARATE live vs sandbox totals cleanly!
  const overview = (await run("select payments_admin_dashboard('overview') as d")).d;
  assert.equal(Number(overview.balances.live_wallet_total), 267); // buyer 125 + seller 92 + other 50
  assert.equal(Number(overview.balances.sandbox_wallet_total), 92); // buyer 50 + seller 42
  assert.equal(Number(overview.balances.live_platform_fees), 8);
  assert.equal(Number(overview.balances.sandbox_platform_fees), 8);
  assert.equal(Number(overview.balances.sandbox_payouts_paid), 50);
  assert.equal(Number(overview.balances.live_payouts_paid), 0);

  // Reconciliation view reports zero orphans!
  const recon = (await run("select payments_admin_dashboard('reconciliation') as d")).d;
  assert.equal(recon.orphan_paid_orders.length, 0);
  assert.equal(recon.orphan_paid_deposits.length, 0);

  // Preflight still has ZERO blockers after all 6 payment migrations (0006–0011)!
  const finalPreflight = await preflight();
  assert.deepEqual(
    finalPreflight.filter((r) => r.severity === "BLOCK"),
    [],
    "All migrations 0000–0011 must pass preflight with zero blockers",
  );

  console.log("Stripe Phase 6 fraud, chargebacks, reconciliation & email outbox tests passed");
} finally {
  await db.close();
}
