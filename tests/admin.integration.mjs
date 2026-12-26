// PGlite integration & security tests for Phase 7 (Migration 0012 — Enterprise /admin platform).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const preflight = () =>
  db.query(readFileSync("supabase/preflight.sql", "utf8")).then((r) => r.rows);
const run = (query, args = []) => db.query(query, args).then((r) => r.rows[0]);
const login = (id) => run("select set_config('app.user_id',$1,false)", [id]);

const [buyer, seller, adminA, adminB, category, listing] = Array.from(
  { length: 6 },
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
    create table reviews(id uuid primary key default gen_random_uuid(),order_id uuid,reviewer_id uuid,seller_id uuid,listing_id uuid,rating int,comment text);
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
      ('${adminA}','staffA','adminA@example.com','admin',false,false,null),
      ('${adminB}','staffB','adminB@example.com','admin',false,false,null);
    insert into auth.sessions(id,user_id,user_agent) select id,id,'Chrome' from profiles;
    insert into auth.mfa_factors values ('${adminA}','verified','totp'),('${adminB}','verified','totp');
    insert into wallets(user_id,balance) values ('${buyer}',100),('${seller}',50);
    insert into listing_categories values ('${category}','account');
    insert into listings(id,category_id,seller_id,status,approval_status,title,price,quantity) values
      ('${listing}','${category}','${seller}','active','approved','Mythic Account',49.99,1);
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
    "supabase/migrations/202612270012_admin_platform.sql",
    "supabase/migrations/202612270013_production_loyalty_prefs.sql",
  ]) {
    await db.exec(readFileSync(file, "utf8"));
  }

  // 1. Preflight check must still pass with 0 BLOCK findings
  const findings = await preflight();
  assert.deepEqual(
    findings.filter((r) => r.severity === "BLOCK"),
    [],
    "Migration 0012 must not introduce preflight blockers",
  );

  // 2. Browser roles (anon & authenticated) cannot touch arcane_admin schema, admin_* RPCs, or financial/moderation columns
  await login(buyer);
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`set role ${role}`);
    await assert.rejects(run("select * from arcane_admin.audit_logs"), /permission denied/);
    await assert.rejects(run("select * from arcane_admin.staff_roles"), /permission denied/);
    await assert.rejects(run("select admin_resolve_staff_access($1,$2,'aal2')", [adminA, adminA]), /permission denied/);
    await assert.rejects(run("select admin_query_private('audit_logs',10,0)"), /permission denied/);
    await assert.rejects(run("select admin_wallet_operation($1,'credit',100,'live',$2,'super_admin','hack')", [buyer, buyer]), /permission denied/);
    await db.exec("reset role");
  }

  await db.exec("set role authenticated");
  await assert.rejects(
    run("update public.wallets set frozen_balance = 0 where user_id = $1", [buyer]),
    /permission denied/,
  );
  await assert.rejects(
    run("update public.reviews set moderation_status = 'active'"),
    /permission denied/,
  );
  await db.exec("reset role");

  // 3. Mandatory staff MFA (AAL2) enforcement inside admin_resolve_staff_access
  const aal1Res = await run("select admin_resolve_staff_access($1,$2,'aal1') as res", [adminA, adminA]);
  assert.equal(aal1Res.res.valid, false);
  assert.equal(aal1Res.res.mfa_required, true);

  const aal2Res = await run("select admin_resolve_staff_access($1,$2,'aal2') as res", [adminA, adminA]);
  assert.equal(aal2Res.res.valid, true);
  assert.equal(aal2Res.res.staff_role, "super_admin");

  const nonAdminRes = await run("select admin_resolve_staff_access($1,$2,'aal2') as res", [buyer, buyer]);
  assert.equal(nonAdminRes.res.valid, false);

  // 4. Atomic admin_wallet_operation (freeze -> unfreeze -> credit -> debit) + immutable audit log
  const freezeRes = await run(
    "select admin_wallet_operation($1,'freeze',30,'live',$2,'finance_manager','Suspicious order review') as res",
    [buyer, adminA],
  );
  assert.equal(Number(freezeRes.res.after.balance), 70);
  assert.equal(Number(freezeRes.res.after.frozen_balance), 30);

  const unfreezeRes = await run(
    "select admin_wallet_operation($1,'unfreeze',10,'live',$2,'finance_manager','Cleared partial amount') as res",
    [buyer, adminA],
  );
  assert.equal(Number(unfreezeRes.res.after.balance), 80);
  assert.equal(Number(unfreezeRes.res.after.frozen_balance), 20);

  const auditCount = await run("select count(*)::int as c from arcane_admin.audit_logs where is_financial = true");
  assert.equal(auditCount.c, 2);

  // 5. Dual-control approval workflow blocks self-approval at DB level!
  const created = await run(
    `select admin_mutate_private('create_approval_request', jsonb_build_object(
      'action_type','wallet_adjustment','target_user_id',$1::text,'payment_mode','live',
      'amount_usd',500,'payload',jsonb_build_object('op','credit','amount',500),
      'reason','Large goodwill reimbursement','requested_by',$2::text
    )) as res`,
    [buyer, adminA],
  );
  const approvalId = created.res.id;
  assert.ok(approvalId);

  // Self-approval by adminA MUST fail
  await assert.rejects(
    run(
      `select admin_mutate_private('decide_approval_request', jsonb_build_object(
        'id',$1::text,'status','approved','approved_by',$2::text,'decision_note','Trying to approve myself'
      ))`,
      [approvalId, adminA],
    ),
    /self-approval blocked/i,
  );

  // Independent approval by adminB succeeds
  const approved = await run(
    `select admin_mutate_private('decide_approval_request', jsonb_build_object(
      'id',$1::text,'status','approved','approved_by',$2::text,'decision_note','Verified evidence and ticket'
    )) as res`,
    [approvalId, adminB],
  );
  assert.equal(approved.res.status, "approved");
  assert.equal(approved.res.approved_by, adminB);

  // 6. Phase 8 Loyalty Program: auto-earn on completion, card review policy, tamper-proof claim & wallet redemption!
  const cardOrder = randomUUID();
  await db.query(
    `insert into orders(id,buyer_id,seller_id,listing_id,amount,currency,status,escrow_status,payment_method,checkout_key)
     values ($1,$2,$3,$4,120,'USD','delivered','held','card',$5)`,
    [cardOrder, buyer, seller, listing, randomUUID()],
  );
  await db.query(
    `update orders set status='completed', escrow_status='released', updated_at=now() where id=$1`,
    [cardOrder],
  );

  await login(buyer);
  await db.exec("set role authenticated");

  // Card-paid buyer can now write a verified review
  await db.query(
    `insert into reviews(order_id,reviewer_id,seller_id,listing_id,rating,comment) values ($1,$2,$3,$4,5,'Great card trade!')`,
    [cardOrder, buyer, seller, listing],
  );

  // Direct loyalty tampering blocked by column revocation
  await assert.rejects(
    run("update public.profiles set loyalty_points = 999999 where id = $1", [buyer]),
    /permission denied/,
  );

  const summary = await run("select get_loyalty_summary() as s");
  assert.equal(summary.s.points, 1200);
  assert.equal(summary.s.tier, "gold");

  const claimed = await run("select claim_loyalty_achievement('critic') as r");
  assert.equal(claimed.r.points, 1500);
  await assert.rejects(run("select claim_loyalty_achievement('critic')"), /already claimed/);

  const redeemed = await run("select redeem_loyalty_points(1000, 'live') as r");
  assert.equal(Number(redeemed.r.credited_usd), 1);
  assert.equal(redeemed.r.points, 500);
  await db.exec("reset role");

  console.log("Phase 7 & 8 admin platform, loyalty & DB security tests passed");
} finally {
  await db.close();
}
