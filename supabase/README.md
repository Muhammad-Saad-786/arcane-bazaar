# Arcane Bazaar wallet orders and trust controls

The browser uses three database functions in [the wallet migration](migrations/202612220001_wallet_orders.sql). The migration must be verified against a staging copy of the existing database before rollout. The repository has no original Supabase schema or historical migrations. A fresh database needs that baseline first.

## Migration sequence

1. Apply [0000 profile privacy](migrations/202612220000_profile_privacy.sql) with the updated client. This fixes broad read permissions for contact, payout, KYC and private delivery columns. The client explicitly selects catalog fields and uses my_marketplace_profile() for the signed-in account. Verify the public catalog after the change. Legacy clients using wildcard reads will need the new projections.
2. Apply [0001 wallet orders](migrations/202612220001_wallet_orders.sql) after the funding and schema review. It adds order and listing references to messages, restricts profile writes and enables owner-only wallet history. It replaces the legacy admin subquery in marketplace policies with a caller-only role check so private profile columns stay restricted.
3. Apply [0002 trust and safety](migrations/202612220002_trust_safety.sql) for seller checks, reports, holds, private statements and dispute resolution. This also grants owner-only recent history updates and recipient-only read receipts.
4. Apply [0003 account security](migrations/202612220003_account_security.sql) for verified sessions, staff access, activity alerts, chat blocking, verified reviews, suspension appeals, and additional session checks for wallet history.
5. Apply [0004 marketplace Realtime](migrations/202612220004_marketplace_realtime.sql) to add orders, messages and notifications to the existing supabase_realtime publication. The migration checks primary keys, RLS and session policies first. It preserves default replica identity and table permissions. Reapplying this migration skips tables already present.
6. Apply [0005 article access](migrations/202612240005_article_access.sql) to restore published Help Center reads. The admin policy checks the current session and role without exposing private profile columns.

The permissions check flags existing sensitive read grants as blockers. Those grants are the reason to run the privacy patch first. Verify that the findings disappear after applying it. A manual SQL execution does not by itself record a Supabase CLI migration version. Compare installed objects and migration history before using any bulk migration command.

## Local verification

Run `npm ci`, `npm test`, `npm run lint` and `npm run build` from the project root. The tests use a disposable PostgreSQL database through PGlite. They never connect to Supabase. The fixture models the fields used by the wallet, moderation and account security tests. It cannot validate hosted storage, subscriptions, existing policies, MFA, verification webhooks or external payments.

## Hosted verification

All six migrations are installed on arcane-bazaar and match the CLI migration history. The wallet, trust and account security migrations each ran first as a rollback rehearsal and again after installation.

[verify_staging.sql](verify_staging.sql) is the cumulative post-install test. Run the entire file only on a staging project after checking for external signup hooks and other side effects. It uses temporary test identities, simulated Auth claims, private proof metadata, listings, and ledger entries inside a transaction ending in ROLLBACK. It expects a quiet review queue so test cases appear on the first page. Sequence numbers can advance. Do not run selected fragments.

The SQL rehearsal exercises database behavior. The hosted preflight found one legacy card dispute outside the wallet flow. No legacy settlement was changed.

### Authenticated Realtime checks

Use disposable buyer, seller and unrelated accounts on staging. Keep provisioning credentials on the server. Use ordinary password sessions and the app client for the checks. Never commit passwords, tokens or MFA secrets.

1. Open buyer and seller dashboards. Wait for the Postgres Changes system event confirming the filters are ready. Check that reconnecting refreshes the view and that navigating away and back produces one copy of each message.
2. Exchange direct messages and verify unread counts, read receipts, blocking and unblocking. Open Trade Chat from a buyer order. Verify the reply appears in the seller's room for that order and unrelated direct messages stay outside the room.
3. Use a private fixture. In the hosted check, checkout ran in one database transaction under the authenticated role with the test buyer's session claims. The temporary offer was hidden before commit. Retry through the signed-in app using the same checkout key and verify a single debit.
4. Accept, upload a small private proof image, deliver and confirm. Check both order dashboards, private proof access, read state changes, one credit and one debit. Check the unrelated account receives no matching order, message or notification events and cannot read those records or the proof.
5. Verify TOTP enrollment, a second sign-in requiring MFA and revocation of other sessions. Remove all fixture objects, rows and identities and verify cleanup. OAuth, email, real payment processing and external verification providers need independent testing.

## Read-only staging check

Run [preflight.sql](preflight.sql) in the staging SQL editor, or use the following command from the project root with a signed-in CLI. Use the staging reference explicitly. This query reads PostgreSQL metadata only and needs no database password in the repository.

```powershell
supabase db query --linked --project-ref <staging-ref> --file supabase/preflight.sql
```

Run the check before and after the migrations. Review each result.

- **BLOCK** means the schema, permissions, partial migration or policies need attention before continuing.
- **PENDING** means the expected public function signatures for a migration are absent. A new staging copy should show all four as pending.
- **CHECK** identifies existing custom triggers and check constraints to inspect manually.
- **PRESENT** counts matching signatures. It cannot establish which function bodies are installed, whether the migration history matches, or whether payments or authentication work end to end.

The query does not inspect customer rows, duplicate keys, current balances, historical funding, proof bucket contents or identity provider settings. Review the rest of the checklist even if every signature is present. If some migrations are present and others are pending, reconcile the actual migration history before applying any SQL.

## Staging checklist

1. Back up the database and inspect existing triggers, grants, constraints, foreign keys and RLS policies. Check for any code that already changes inventory, wallet balances, counters or transaction records when orders change. Reconcile each effect before applying this migration to prevent duplicate changes.
2. Confirm UUID keys for listings, orders, users and wallets, one USD wallet per user, decimal amounts with two-place precision, item quantity allowing zero, JSON package arrays and the status values used in the SQL. Verify the enum or check constraints for purchases, refunds, sales, withdrawals and escrow events. Review the schema in `tests/wallet-orders.integration.mjs` alongside the actual tables.
3. Ensure users can only read their own wallets, order conversations, ledger entries and disputes. Check both order participants can read their order. Ensure sellers can only update their own permitted listing fields. Block user changes to roles, KYC, sales, ban status and rating fields. Review elevated functions, column grants and direct APIs. The migration revokes ordinary table writes on orders and financial records. Confirm no other workflows depend on those grants.
4. Apply the migration once in staging. Verify the `order-proof` bucket is private and existing Storage policies cannot expose its objects. Test access with a buyer, seller and unrelated account. Earlier public proof links need separate review and relocation. Confirm Realtime publication for orders, messages and notifications.
5. Use funded test wallets to exercise purchase, retry, cancellation, delivery, proof access, buyer confirmation, dispute and withdrawal request. Test simultaneous orders for the last unit. Compare all wallet balances, order status, inventory and ledger records after each action. Verify KYC against the intended Persona environment.
6. Coordinate release of the database and client. Until the functions are available, financial actions in this client fail closed. Earlier orders lack a checkout key and require reconciliation against proof of funding. Do not assign keys based on the old escrow status alone. Preserve access to previous orders and support during migration.

## Operating limits

- One order buys one item or package. Accounts are reserved by marking them sold at checkout. A pending cancellation restores inventory. Disputes pause release. The trust and safety migration provides the operator workflow described below.
- The wallet uses USD. Display conversions use fixed estimates. The seller receives the entire order amount. No platform fees, insurance, automatic release, deposits or external payment processors are implemented by these functions.
- Withdrawal requests enter a manual queue. They do not reserve or transfer funds. Recheck the wallet balance and the payout destination at settlement and reconcile payouts separately.
- A checkout key prevents repeat submissions using the same request key. A fresh checkout creates a new key. After connection loss, check order history before starting a new checkout.
- Listing drafts use per-user session storage in the current tab. Reattach new images after a reload. Saved listings use local storage shared by anyone using the browser profile.

## Trust and safety rollout

Stage [the trust and safety migration](migrations/202612220002_trust_safety.sql) after the wallet migration. Back up both the data and the current permissions. The client now relies on the listing trigger for approval. Deploy the database changes before this client. Keep the arcane_safety schema outside the exposed API schemas.

1. Check UUID IDs for profiles, listings and orders, plus messages.id, listings.description and views, recently_viewed(user_id,listing_id) with a unique pair, seller_verifications.seller_id, the pending approval state and the resolved dispute state. Review triggers and enum types against the live schema. Check that no prior counters or settlement hooks will duplicate these writes.
2. Verify that only trusted backend code provisions profiles and writes Persona outcomes. Audit existing admin roles and seller flags, especially test approvals. Check that signup metadata cannot set privileged fields. Production verification needs a production Persona integration. The repository still references the sandbox. Verify webhook authentication and revoke any inappropriate grants to other functions or views separately.
3. Existing permissive policies must allow the intended owner and participant access. The new restrictive policies can only narrow that access. Test signup, profile settings, messages, read receipts, seller onboarding, listing creation, order history and proof links with separate accounts. Audit public profile read grants for sensitive fields. The privacy migration limits column reads. The trust migration additionally restricts who may change profiles and verification records. Verify storage policies separately, including that buyers, sellers and unrelated reviewers cannot change or replace proof. Previously issued proof URLs can remain valid for five minutes.
4. In staging, submit a listing report, a seller report and a received message report. Confirm the reporter sees only their own history at /safety. Check that a reviewer with the admin role can hold and restore a listing at /safety/review. Check both catalog visibility and checkout. Recheck the listing after restoration. The report snapshot is from submission time. Closing a message or seller report records the review. Any separate enforcement on an account is manual.
5. Open disputes before and after delivery. Add statements as each party. Check changes during review, a reviewer who is a party, evidence access and retrying after settlement. Independently reconcile wallet transactions, stock, order status, notifications and sales. Review payout eligibility before a release. Require separate operational review of historical orders without checkout keys.

### Decisions to review before launch

- Eligible sellers can publish immediately. A hold changes approval to pending and leaves order history intact. View totals retain earlier counts. New counts track the first signed-in non-owner visit saved to recent history, excluding repeat updates and anonymous traffic.
- Reports allow 10 submissions per hour per account and one open report per target. Reporter history shows the latest 30 receipts. Keyword warnings in chat are English-language prompts. They do not block sends or sanction accounts.
- A message report copies up to 4,000 characters of the received message. Listing reports include up to 3,000 characters of the description. Reviewers can see the reported content and the relevant delivery information. Define retention, deletion, staff access and appeals procedures before handling real cases. No automated cleanup runs.
- Up to five additional text statements per side are shared with both parties and reviewers. Admins cannot decide their own cases. A single eligible reviewer can issue the entire USD refund or release, with a shared explanation. No split payments or minimum response window are enforced. Allow both parties time to respond. Disputed inventory stays reserved after a refund until its resale eligibility is checked.

## Phase 2 account security

The [account security migration](migrations/202612220003_account_security.sql) runs fourth. All six migrations require the existing marketplace schema. None of the automated tests deploy migrations or need live credentials.

### Before staging

- Back up the database and review existing table and column grants, view access, functions and policies. Match the schema to the fixture in tests/wallet-orders.integration.mjs. The new migration uses auth.sessions (including not_after, user_agent and created_at), auth.mfa_factors, auth.jwt(), profiles, reviews, listing_images and the tables used by the first two migrations. Confirm the migration owner can read the required Auth fields. Keep arcane_safety outside PostgREST's exposed schemas.
- Check for duplicate non-null reviews.order_id values before creating the unique index. Reconcile duplicates manually and investigate historical reviews without ledger records. No historical reviews are removed by the migration. Make sure rating values support 1 through 5 and notifications.type accepts security. Check legacy grants on individual columns as well as table grants.
- Enable authenticator enrollment and verification in Supabase Auth. Test recovery before enabling accounts. The client supports TOTP challenges only. Other existing verified factors without a TOTP option require a separate recovery path. The app has no backup-code service. Users can enroll a second authenticator.
- Prepare independent staff accounts. Reading or deciding cases requires an unbanned administrator with an enrolled authenticator and an AAL2 session. A different administrator handles appeals, excluding the original reviewer, subject and reporter. Arrange coverage for conflicts of interest.
- Apply the SQL in filename order to an isolated copy. Confirm public RPC signatures and reload the PostgREST schema cache if necessary. The account security migration moves the previous wallet and dispute function bodies into the private schema and replaces them with session-checking entry points. Do not separately reapply the earlier migrations over it.

### Staging acceptance checks

1. Test password, OAuth and recovery flows on mobile and desktop. Check enrollment, setup cancellation, invalid codes, a fresh sign-in, verification, adding a backup authenticator, removal and interrupted enrollment. Confirm no setup secrets appear in app logs, analytics or browser persistence.
2. Test withdrawal, checkout, order changes, reports, private data, storage and staff decisions with AAL1 and AAL2 test sessions. Accounts with a verified factor require AAL2. Ordinary users without an enrolled factor can still trade. This is a session check, with no fresh code required per transaction. Verify the Persona Edge Functions independently because database policies cannot govern service-role API code.
3. Check sign-in history and the Security notifications tab. Only verified app visits recorded by account_activity appear in the latest 20 entries. The first observed sign-in establishes a baseline. A new browser and OS combination generates an in-app alert. Browser labels are approximate and can be spoofed. This is neither an email service nor a complete Auth audit log. No IP addresses or raw user-agent strings are copied to the history table.
4. Sign out other sessions. Check the active browser still works and that protected RPCs reject a session removed from auth.sessions. Other services using only token expiry may remain accessible until the prior token expires.
5. Test blocking and unblocking from both message dashboards. Blocks stop direct messages and new wallet orders in either direction. Previous messages, system order events and existing orders remain. Reviews require the original buyer, correct listing and seller, and a completed, released wallet order.
6. Review a report, check the history indicators and open a test suspension. Reports alone never trigger an automatic sanction. The review action rejects accounts with held orders and admins. Suspensions hide offers and prevent trading. Verify a suspended user can submit one appeal at /safety, that the original reviewer cannot decide it, and that reinstatement restores catalog visibility. Prior bans created outside this workflow still require manual support.

Local checks use simulated sessions, Auth claims, factors and database roles. The screen tests render React against local state. Hosted authentication, real device enrollment, email, deployment and production data remain outside these tests.
