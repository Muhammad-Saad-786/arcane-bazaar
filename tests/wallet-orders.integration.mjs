// Run with a local PGlite install. Uses an isolated, disposable database.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const preflight = () =>
  db.query(readFileSync("supabase/preflight.sql", "utf8")).then((r) => r.rows);
const [buyer, seller, other, category, listing] = Array.from({ length: 5 }, () =>
  randomUUID(),
);
const run = (query, args = []) => db.query(query, args).then((r) => r.rows[0]);
const login = (id) => run("select set_config('app.user_id',$1,false)", [id]);
const balance = (id) =>
  run("select balance::float as amount from wallets where user_id=$1", [id]).then(
    (row) => row.amount,
  );
try {
  const blank = await preflight();
  assert.ok(blank.some((r) => r.severity === "BLOCK" && r.component === "public.orders"));
  assert.equal(blank.filter((r) => r.severity === "PENDING").length, 4);
  await db.exec(`
    create role authenticated; create role anon;
    create schema auth; create schema storage;
    create function auth.uid() returns uuid language sql as 'select current_setting(''app.user_id'')::uuid';
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit int,allowed_mime_types text[]);
    create table storage.objects(bucket_id text,name text);
    create table profiles(id uuid primary key,banned boolean default false,role text,verified_seller boolean,kyc_verified boolean,kyc_provider text,completed_orders int,total_sales int);
    create table listing_categories(id uuid primary key,type text);
    create table listings(id uuid primary key,category_id uuid,seller_id uuid,status text,approval_status text,title text,price numeric,quantity int,amount_options jsonb);
    create table orders(id uuid primary key default gen_random_uuid(),buyer_id uuid,seller_id uuid,listing_id uuid,amount numeric,currency text,status text,escrow_status text,payment_method text,payment_date timestamptz,updated_at timestamptz,escrow_released_at timestamptz);
    create table wallets(id uuid primary key default gen_random_uuid(),user_id uuid,balance numeric,updated_at timestamptz);
    create table transactions(seller_id uuid,amount numeric,type text,status text,description text);
    create table wallet_transactions(wallet_id uuid,amount numeric,type text,status text,reference text);
    create table escrow_transactions(order_id uuid,action text,performed_by uuid,details text);
    create table disputes(order_id uuid,buyer_id uuid,seller_id uuid,reason text,description text,status text);
    create table notifications(user_id uuid,title text,message text,type text,link text,read boolean);
    create table messages(sender_id uuid,receiver_id uuid,content text,read boolean);
    insert into profiles(id,role,verified_seller,kyc_verified,kyc_provider) values
      ('${seller}','seller',true,true,'persona'),('${buyer}','buyer',false,false,null),('${other}','buyer',false,false,null);
    insert into wallets(user_id,balance) values ('${buyer}',100),('${seller}',0);
    insert into listing_categories values ('${category}','items');
    insert into listings values ('${listing}','${category}','${seller}','active','approved','Example',15.25,1,null);
  `);
  const admin = randomUUID();
  await db.exec(`
    alter table profiles add column username text,add column email text,add column bank_account text;
    alter table listings add column delivery_data text;
    grant select on profiles,listings to anon;
    grant select on wallets to authenticated;
    create policy test_wallet on wallets for select to authenticated using(true);
    alter table listings add column description text, add column views int default 0;
    create table recently_viewed(user_id uuid,listing_id uuid,unique(user_id,listing_id));
    grant all on recently_viewed to authenticated;
    create policy test_recent on recently_viewed for all to authenticated using(true) with check(true);
    create policy test_listings on listings for all to authenticated using(true) with check(true);
    alter table messages add column id uuid default gen_random_uuid();
    create table seller_verifications(seller_id uuid,status text);
    insert into profiles(id,role) values ('${admin}','admin');
    grant usage on schema auth to authenticated;
    grant all on profiles, seller_verifications, messages, listings to authenticated;
    create policy test_profiles on profiles for all to authenticated using(true) with check(true);
    create policy test_messages on messages for all to authenticated using(true) with check(true);
  `);
  const reviewer = randomUUID();
  await db.exec(`
    create table auth.sessions(id uuid primary key,user_id uuid,created_at timestamptz default now(),user_agent text,not_after timestamptz);
    create table auth.mfa_factors(user_id uuid,status text,factor_type text);
    create function auth.jwt() returns jsonb language sql as 'select jsonb_build_object(''session_id'',coalesce(nullif(current_setting(''app.sid'',true),''''),auth.uid()::text),''aal'',coalesce(nullif(current_setting(''app.aal'',true),''''),''aal2''))';
    insert into profiles(id,role) values ('${reviewer}','admin');
    insert into auth.sessions(id,user_id,user_agent) select id,id,'Firefox' from profiles;
    insert into auth.mfa_factors select id,'verified','totp' from profiles where role='admin' or id='${seller}';
    create table listing_images(id uuid);
    create table reviews(order_id uuid,reviewer_id uuid,seller_id uuid,listing_id uuid,rating int,comment text);
    grant all on reviews to authenticated;
    grant select on orders,notifications to authenticated;
    create policy test_reviews on reviews for all to authenticated using(true) with check(true);
    create policy test_orders on orders for select to authenticated using(true);
  `);
  const before = await preflight();
  assert.ok(before.some((r) => r.severity === "BLOCK" && r.component === "profiles"));
  assert.ok(before.some((r) => r.severity === "BLOCK" && r.component === "listings"));
  await db.exec(
    readFileSync("supabase/migrations/202612220000_profile_privacy.sql", "utf8"),
  );
  await db.exec(readFileSync("supabase/migrations/202612220001_wallet_orders.sql", "utf8"));
  await db.exec(readFileSync("supabase/migrations/202612220002_trust_safety.sql", "utf8"));
  await db.exec(
    readFileSync("supabase/migrations/202612220003_account_security.sql", "utf8"),
  );
  const ready = await preflight();
  assert.deepEqual(
    ready.filter((r) => r.severity === "BLOCK"),
    [],
  );
  assert.equal(ready.filter((r) => r.severity === "PRESENT").length, 4);
  await db.exec(`
    alter table notifications add column id uuid primary key default gen_random_uuid();
    alter table messages add primary key(id);
    create publication supabase_realtime;
  `);
  const realtime = readFileSync(
    "supabase/migrations/202612220004_marketplace_realtime.sql",
    "utf8",
  );
  await db.exec(realtime);
  await db.exec(realtime);
  assert.ok(
    (await preflight()).some(
      (r) => r.component === "Migration 4" && r.severity === "PRESENT",
    ),
  );
  await db.exec("alter publication supabase_realtime drop table messages");
  assert.ok(
    (await preflight()).some(
      (r) => r.component === "Migration 4" && r.severity === "BLOCK",
    ),
  );
  await db.exec(realtime);
  console.log("Realtime publication and drift checks passed");
  await db.exec(`
    create table articles(slug text, is_published boolean);
    insert into articles values ('guide', true), ('draft', false);
    alter table articles enable row level security;
    grant select on articles to anon, authenticated;
    create policy "Anyone can read articles" on articles for select using (is_published);
    create policy "Admins can manage articles" on articles for all using (
      exists(select 1 from profiles where profiles.id = auth.uid() and profiles.role = 'admin')
    );
  `);
  await db.exec(
    readFileSync("supabase/migrations/202612240005_article_access.sql", "utf8"),
  );
  await login(buyer);
  for (const role of ["anon", "authenticated"]) {
    await db.exec("set role " + role);
    assert.deepEqual((await db.query("select slug from articles")).rows, [{ slug: "guide" }]);
    await db.exec("reset role");
  }
  console.log("Published article access and draft privacy checks passed");
  await db.exec(
    "begin; grant execute on function public.safety_queue(text,int) to anon; alter table public.wallets disable row level security;",
  );
  const drift = await preflight();
  assert.ok(
    drift.some(
      (r) => r.severity === "BLOCK" && r.component === "safety_queue(text,integer)",
    ),
  );
  assert.ok(drift.some((r) => r.severity === "BLOCK" && r.component === "public.wallets"));
  await db.exec("rollback");
  await login(buyer);
  await db.exec("set role anon");
  await assert.rejects(run("select email from profiles"), /permission denied/);
  await assert.rejects(run("select my_marketplace_profile()"), /permission denied/);
  await db.exec("reset role;set role authenticated");
  await assert.rejects(run("select bank_account from profiles"), /permission denied/);
  await assert.rejects(run("select delivery_data from listings"), /permission denied/);
  assert.equal((await run("select my_marketplace_profile() as profile")).profile.id, buyer);
  assert.equal((await run("select id from listings")).id, listing);
  await db.exec("reset role");
  console.log("Migration preflight and profile privacy checks passed");
  const place = (key = randomUUID(), price = 15.25, label = null) =>
    run("select place_wallet_order($1,0,$2,$3,$4) as id", [
      listing,
      label,
      price,
      key,
    ]).then((r) => r.id);
  const act = (id, action, proof = null) =>
    run("select transition_wallet_order($1,$2,'note',$3,'reason')", [id, action, proof]);
  await login(seller);
  await assert.rejects(place(), /Offer unavailable/);
  await login(buyer);
  await assert.rejects(place(randomUUID(), 1), /Price changed/);
  await db.exec("set role authenticated");
  await assert.rejects(run("update wallets set balance=500"), /permission denied/);
  const key = randomUUID();
  const id = await place(key);
  assert.equal(await place(key), id);
  assert.equal((await run("select count(*)::int n from wallet_transactions")).n, 1);
  await assert.rejects(place(), /Offer unavailable/);
  await assert.rejects(act(id, "accept"), /Order state changed/);
  await db.exec("reset role");
  assert.equal(await balance(buyer), 84.75);
  await login(other);
  await assert.rejects(act(id, "cancel"), /Order unavailable/);
  await login(buyer);
  await act(id, "cancel");
  await assert.rejects(act(id, "cancel"), /requires review/);
  assert.equal(await balance(buyer), 100);
  const purchase = await place();
  await login(seller);
  await act(purchase, "accept");
  await assert.rejects(act(purchase, "deliver"), /Proof required/);
  const path = purchase + "/proof.png";
  await run("insert into storage.objects values('order-proof',$1)", [path]);
  await act(purchase, "deliver", path);
  await assert.rejects(act(purchase, "confirm"), /Order state changed/);
  await login(buyer);
  await act(purchase, "confirm");
  await assert.rejects(act(purchase, "confirm"), /requires review/);
  assert.equal(await balance(seller), 15.25);
  await db.exec(`update listing_categories set type='topup';
    update listings set status='active', amount_options='[{"amount":"50 gems","price":"10.25"}]';`);
  await assert.rejects(place(randomUUID(), 10.25, "old"), /Package changed/);
  const topup = await place(randomUUID(), 10.25, "50 gems");
  await login(seller);
  await act(topup, "accept");
  await login(buyer);
  await act(topup, "dispute");
  await assert.rejects(act(topup, "confirm"), /Order state changed/);
  await db.exec(
    "update listing_categories set type='boosting'; update listings set price=500;",
  );
  await assert.rejects(place(randomUUID(), 500), /Insufficient wallet/);
  await db.exec(
    "update listings set price=15.25; alter table messages add constraint reject_message check(false) not valid;",
  );
  await assert.rejects(place(), /reject_message/);
  assert.equal(await balance(buyer), 74.5);
  assert.equal((await run("select count(*)::int as total from orders")).total, 3);
  await assert.rejects(
    run("select request_wallet_withdrawal(10,'bank')"),
    /Invalid withdrawal/,
  );
  await login(seller);
  await assert.rejects(
    run("select request_wallet_withdrawal(25,'bank')"),
    /Insufficient wallet/,
  );
  await run("select request_wallet_withdrawal(10,'bank')");
  await assert.rejects(
    run("select request_wallet_withdrawal(10,'bank')"),
    /already pending/,
  );
  assert.equal(await balance(seller), 15.25);
  console.log("Wallet order integration tests passed");
  await db.exec(
    "alter table messages drop constraint reject_message; set role authenticated",
  );
  const queue = (view) =>
    run("select safety_queue($1) as entries", [view]).then((r) => r.entries);
  const report = (kind, target) =>
    run("select report_safety_issue($1,$2,'payment','Asked me to pay elsewhere') as id", [
      kind,
      target,
    ]).then((r) => r.id);
  const review = (id, action) =>
    run("select review_safety_report($1,$2,'Checked evidence and history')", [id, action]);
  const resolve = (id, action, count = 0) =>
    run("select resolve_wallet_dispute($1,$2,'Reviewed both statements and proof',$3)", [
      id,
      action,
      count,
    ]);
  await assert.rejects(run("update profiles set role='admin'"), /permission denied/);
  await assert.rejects(
    run("update profiles set verified_seller=true"),
    /permission denied/,
  );
  await assert.rejects(
    run("insert into seller_verifications values ($1,'approved')", [buyer]),
    /permission denied/,
  );
  assert.equal(
    (await db.query("update profiles set username='test' returning id")).rows.length,
    1,
  );
  await assert.rejects(report("listing", listing), /Report unavailable/);
  await login(buyer);
  await assert.rejects(
    run("update listings set approval_status='approved'"),
    /Seller verification required/,
  );
  for (let i = 0; i < 2; i++) {
    await run(
      "insert into recently_viewed values($1,$2) on conflict(user_id,listing_id) do update set listing_id=$2",
      [buyer, listing],
    );
  }
  assert.equal((await run("select views from listings where id=$1", [listing])).views, 1);
  const receipt = await report("listing", listing);
  await assert.rejects(report("listing", listing), /Already reported/);
  await assert.rejects(queue("reports"), /Review unavailable/);
  await assert.rejects(review(receipt, "held"), /Review unavailable/);
  await assert.rejects(run("select * from arcane_safety.reports"), /permission denied/);
  await assert.rejects(
    run("insert into messages(sender_id,receiver_id) values($1,$2)", [seller, buyer]),
    /row-level security/,
  );
  const message = await run(
    "insert into messages(sender_id,receiver_id,content) values($1,$2,'sample') returning id",
    [buyer, seller],
  );
  await assert.rejects(report("message", message.id), /Report unavailable/);
  await login(other);
  await assert.rejects(report("message", message.id), /Report unavailable/);
  assert.equal((await run("select my_safety_reports() as reports")).reports.length, 0);
  assert.equal(
    (await run("select wallet_dispute_details($1) as info", [topup])).info,
    null,
  );
  await assert.rejects(
    run("select add_dispute_statement($1,'Not a party to the order')", [topup]),
    /Case changed/,
  );
  await login(seller);
  await report("message", message.id);
  await assert.rejects(resolve(topup, "refund"), /Review unavailable/);
  await login(admin);
  assert.equal((await queue("reports")).length, 2);
  await review(receipt, "held");
  await login(buyer);
  assert.equal(await run("select id from listings where id=$1", [listing]), undefined);
  await login(admin);
  await assert.rejects(review(receipt, "held"), /Case changed/);
  assert.equal((await queue("holds")).length, 1);
  await login(seller);
  await assert.rejects(
    run("update listings set approval_status='approved'"),
    /Listing protected/,
  );
  await login(buyer);
  await assert.rejects(place(), /Offer unavailable/);
  await login(admin);
  await review(receipt, "restored");
  await db.exec("reset role");
  await run("update profiles set role='admin' where id=$1", [seller]);
  await login(seller);
  await db.exec("set role authenticated");
  assert.equal((await queue("disputes")).length, 0);
  await assert.rejects(resolve(topup, "refund"), /Case changed/);
  await db.exec("reset role");
  await run("update profiles set role='seller' where id=$1", [seller]);
  await db.exec("set role authenticated");
  const newListing = randomUUID();
  const published = await run(
    "insert into listings(id,seller_id,views) values($1,$2,999) returning approval_status, views",
    [newListing, seller],
  );
  assert.equal(published.approval_status, "approved");
  assert.equal(published.views, 0);
  await login(admin);
  assert.equal((await queue("disputes"))[0].id, topup);
  await assert.rejects(resolve(topup, "release"), /Proof required/);
  await login(seller);
  await run("select add_dispute_statement($1,'Confirmed delivery was delayed')", [topup]);
  await login(admin);
  await assert.rejects(resolve(topup, "refund"), /Case changed/);
  assert.equal((await queue("disputes"))[0].dispute.statements.length, 1);
  await resolve(topup, "refund", 1);
  await assert.rejects(resolve(topup, "refund", 1), /Case changed/);
  await login(buyer);
  const delivered = await place();
  await login(seller);
  await act(delivered, "accept");
  const proof = delivered + "/sample.png";
  await db.exec("reset role");
  await run("insert into storage.objects values('order-proof',$1)", [proof]);
  await db.exec("set role authenticated");
  await act(delivered, "deliver", proof);
  await login(buyer);
  await act(delivered, "dispute");
  assert.equal(
    (await run("select can_review_proof($1) as allowed", [proof])).allowed,
    false,
  );
  await login(admin);
  assert.equal(
    (await run("select can_review_proof($1) as allowed", [proof])).allowed,
    true,
  );
  await resolve(delivered, "release");
  await assert.rejects(resolve(delivered, "refund"), /Case changed/);
  assert.equal((await queue("disputes")).length, 0);
  assert.equal(
    (await run("select can_review_proof($1) as allowed", [proof])).allowed,
    false,
  );
  await db.exec("reset role");
  assert.equal(await balance(seller), 30.5);
  assert.equal(await balance(buyer), 69.5);
  assert.equal(
    (await run("select count(*)::int as n from disputes where status='resolved'")).n,
    2,
  );
  console.log("Trust and safety integration tests passed");
  await login(buyer);
  await db.exec("set role authenticated; set app.aal='aal1'");
  const history = () => run("select account_activity() as history").then((r) => r.history);
  assert.equal((await history())[0].device, "Firefox");
  assert.equal((await history()).length, 1);
  await db.exec("reset role");
  const fresh = randomUUID();
  await run(
    "insert into auth.sessions(id,user_id,user_agent) values($1,$2,'Chrome on Windows')",
    [fresh, buyer],
  );
  await run("select set_config('app.sid',$1,false)", [fresh]);
  await db.exec("set role authenticated");
  assert.ok((await history()).some((s) => s.current && s.unfamiliar));
  await db.exec("reset role");
  assert.equal(
    (await run("select count(*)::int as n from notifications where type='security'")).n,
    1,
  );
  await run("delete from auth.sessions where id=$1", [fresh]);
  await db.exec("set role authenticated");
  await assert.rejects(history(), /Verification required/);
  await assert.rejects(place(), /Verification required/);
  await db.exec("set app.sid=''");
  await login(seller);
  assert.equal((await run("select my_marketplace_profile() as profile")).profile, null);
  await assert.rejects(
    run("select request_wallet_withdrawal(10,'bank')"),
    /Verification required/,
  );
  await assert.rejects(
    run("select arcane_safety.place_wallet_order(null,0,null,0,null)"),
    /permission denied/,
  );
  assert.equal((await db.query("select id from orders")).rows.length, 0);
  await login(admin);
  await assert.rejects(queue("reports"), /Verification required/);
  await login(buyer);
  const reviewOrder = (order) =>
    run("insert into reviews values($1,$2,$3,$4,5,'OK')", [order, buyer, seller, listing]);
  await assert.rejects(reviewOrder(topup), /row-level security/);
  await reviewOrder(purchase);
  await assert.rejects(reviewOrder(purchase), /duplicate key/);
  await run("select chat_block($1,true)", [seller]);
  await assert.rejects(place(), /Offer unavailable/);
  await db.exec("set app.aal='aal2'");
  await login(seller);
  const chat = () =>
    run("insert into messages(sender_id,receiver_id,content) values($1,$2,'hello')", [
      seller,
      buyer,
    ]);
  await assert.rejects(chat(), /row-level security/);
  await login(buyer);
  await run("select chat_block($1,false)", [seller]);
  await login(seller);
  await chat();
  await login(buyer);
  const reportId = await report("seller", seller);
  await login(admin);
  assert.ok((await queue("reports")).find((r) => r.id === reportId).completed >= 2);
  await review(reportId, "suspend");
  assert.equal(await run("select id from listings where id=$1", [listing]), undefined);
  await login(seller);
  await assert.rejects(chat(), /row-level security/);
  await run("select account_appeal('I would like my case reviewed')");
  await assert.rejects(
    run("select account_appeal('Second appeal attempt')"),
    /Case changed/,
  );
  await login(admin);
  assert.equal((await queue("appeals")).length, 0);
  await login(reviewer);
  const appeal = (await queue("appeals"))[0];
  const decide = () =>
    run("select decide_appeal($1,true,'Reinstated after independent review')", [appeal.id]);
  await decide();
  assert.equal((await run("select id from listings where id=$1", [listing])).id, listing);
  await assert.rejects(decide(), /Case changed/);
  await login(seller);
  await chat();
  await db.exec("reset role");
  console.log("Account security integration tests passed");
} finally {
  await db.close();
}
