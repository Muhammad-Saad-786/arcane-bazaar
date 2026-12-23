-- Staging only. Run this entire file, including BEGIN and ROLLBACK.
-- Requires a disposable Supabase environment with the marketplace signup
-- trigger, no external signup side effects, and an items category.
-- No real credentials are used. Proof tests use metadata only.
begin;
set local arcane.test_stage='3';
-- Synthetic Supabase checks. Always run in a transaction that ends in ROLLBACK.
do $check$
declare
  stage int := current_setting('arcane.test_stage')::int;
  buyer uuid := gen_random_uuid(); seller uuid := gen_random_uuid();
  staff uuid := gen_random_uuid(); second_staff uuid := gen_random_uuid();
  unrelated uuid := gen_random_uuid();
  product uuid := gen_random_uuid(); category uuid;
  test_user uuid; retry_key uuid := gen_random_uuid();
  trade uuid; proof text; receipt uuid; msg uuid; appeal_id uuid;
  checks jsonb; n int;
begin
  if stage not in (1,2,3) then raise exception 'Unknown check stage'; end if;
  foreach test_user in array array[buyer,seller,staff,second_staff,unrelated] loop
    insert into auth.users(id,email,raw_user_meta_data,raw_app_meta_data,role,aud,created_at,updated_at)
      values(test_user,'arcane-test-'||test_user::text||'@example.invalid',
        jsonb_build_object('username','qa'||left(test_user::text,8)),'{}','authenticated','authenticated',now(),now());
    if not exists (select 1 from public.profiles where id=test_user) or
      not exists (select 1 from public.wallets where user_id=test_user) then
      raise exception 'Test account provisioning incomplete';
    end if;
    if stage=3 then
      insert into auth.sessions(id,user_id,created_at,updated_at,user_agent) values(test_user,test_user,now(),now(),'Firefox');
      if test_user in (staff,second_staff,seller) then
        insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at)
          values(gen_random_uuid(),test_user,'totp','verified',now(),now());
      end if;
    end if;
  end loop;
  update public.profiles set role='admin' where id in (staff,second_staff);
  update public.profiles set role='seller',verified_seller=true,kyc_verified=true,kyc_provider='persona',banned=false where id=seller;
  update public.wallets set balance=100 where user_id=buyer;
  update public.wallets set balance=0 where user_id=seller;
  select id into strict category from public.listing_categories where type='items' limit 1;
  insert into public.listings(id,seller_id,category_id,title,status,approval_status,price,quantity)
    values(product,seller,category,'Isolated order check','active','approved',15.25,6);
  reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',buyer,'role','authenticated','aal','aal1','session_id',buyer)::text,true); set local role authenticated;
  if has_table_privilege('authenticated','public.wallets','update') or
     has_table_privilege('authenticated','public.orders','insert') or
     has_function_privilege('anon','public.place_wallet_order(uuid,integer,text,numeric,uuid)','execute')
    then raise exception 'Unexpected client privileges'; end if;
  begin
    perform public.place_wallet_order(product,null,null,1,gen_random_uuid());
    raise exception 'Invalid price accepted';
  exception when raise_exception then if sqlerrm<>'Price changed' then raise; end if; end;
  trade := public.place_wallet_order(product,null,null,15.25,retry_key);
  if public.place_wallet_order(product,null,null,15.25,retry_key) is distinct from trade or
    (select balance from public.wallets where user_id=buyer) is distinct from 84.75 or
    (select quantity from public.listings where id=product) is distinct from 5 or
    not exists(select 1 from public.orders where id=trade and status='pending' and escrow_status='held')
    then raise exception 'Hold, stock, access or retry check failed'; end if;
  if (select count(*) from public.wallet_transactions where reference=trade::text)<>1
    then raise exception 'Buyer ledger unreadable'; end if;
  reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',unrelated,'role','authenticated','aal','aal1','session_id',unrelated)::text,true); set local role authenticated;
  if exists(select 1 from public.wallet_transactions where reference=trade::text) then raise exception 'Ledger visible to outsider'; end if;
  if exists(select 1 from public.orders where id=trade) then raise exception 'Order visibility too broad'; end if;
  begin
    perform public.transition_wallet_order(trade,'cancel','','','test');
    raise exception 'Third party could refund';
  exception when raise_exception then if sqlerrm<>'Order unavailable' then raise; end if; end;
  reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',buyer,'role','authenticated','aal','aal1','session_id',buyer)::text,true); set local role authenticated;
  perform public.transition_wallet_order(trade,'cancel','',null,'Synthetic cancellation');
  if (select balance from public.wallets where user_id=buyer) is distinct from 100 or
     (select quantity from public.listings where id=product) is distinct from 6
    then raise exception 'Refund or restock mismatch'; end if;
  trade:=public.place_wallet_order(product,null,null,15.25,gen_random_uuid());
  reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',seller,'role','authenticated','aal','aal2','session_id',seller)::text,true); set local role authenticated;
  perform public.transition_wallet_order(trade,'accept');
  begin
    perform public.transition_wallet_order(trade,'deliver');
    raise exception 'Delivery accepted without proof';
  exception when raise_exception then if sqlerrm<>'Proof required' then raise; end if; end;
  proof:=trade::text||'/test.png';
  -- Only a transient metadata row to exercise Storage RLS. No binary is uploaded.
  insert into storage.objects(bucket_id,name) values('order-proof',proof);
  perform public.transition_wallet_order(trade,'deliver','Test evidence',proof);
  reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',unrelated,'role','authenticated','aal','aal1','session_id',unrelated)::text,true); set local role authenticated;
  if exists(select 1 from storage.objects where bucket_id='order-proof' and name=proof)
    then raise exception 'Unrelated account can read proof'; end if;
  reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',buyer,'role','authenticated','aal','aal1','session_id',buyer)::text,true); set local role authenticated;
  if not exists(select 1 from storage.objects where bucket_id='order-proof' and name=proof)
    then raise exception 'Buyer cannot read proof'; end if;
  perform public.transition_wallet_order(trade,'confirm');
  begin
    perform public.transition_wallet_order(trade,'confirm');
    raise exception 'Duplicate release accepted';
  exception when raise_exception then if sqlerrm<>'Order requires review' then raise; end if; end;
  reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',seller,'role','authenticated','aal','aal2','session_id',seller)::text,true); set local role authenticated;
  if (select balance from public.wallets where user_id=seller) is distinct from 15.25 or
    not exists(select 1 from public.transactions where seller_id=seller and type='sale' and amount=15.25)
    then raise exception 'Seller payout check failed'; end if;
  perform public.request_wallet_withdrawal(10,'bank');
  begin
    perform public.request_wallet_withdrawal(10,'bank');
    raise exception 'Duplicate withdrawal accepted';
  exception when raise_exception then if sqlerrm<>'Withdrawal already pending' then raise; end if; end;
  reset role;
  if (select count(*) from public.wallet_transactions where reference=trade::text)<>2
    or (select count(*) from public.escrow_transactions where order_id=trade)<>2
    or not exists(select 1 from public.messages where order_id=trade and listing_id=product)
    then raise exception 'Ledger or message linkage mismatch'; end if;
  
  reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',buyer,'role','authenticated','aal','aal1','session_id',buyer)::text,true); set local role authenticated;
  receipt:=public.report_safety_issue('listing',product::text,'misleading','Temporary staging report');
  if not public.my_safety_reports() @> jsonb_build_array(jsonb_build_object('id',receipt,'pending',true))
    then raise exception 'Reporter cannot see own report'; end if;
  begin
    perform public.report_safety_issue('listing',product::text,'other','Duplicate staging report');
    raise exception 'Duplicate accepted';
  exception when raise_exception then if sqlerrm<>'Already reported' then raise; end if; end;
  reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',unrelated,'role','authenticated','aal','aal1','session_id',unrelated)::text,true); set local role authenticated;
  if public.my_safety_reports()<>'[]'::jsonb then raise exception 'Cross-account report exposure'; end if;
  begin
    perform public.safety_queue('reports');
    raise exception 'Non-reviewer has staff access';
  exception when raise_exception then if sqlerrm<>'Review unavailable' then raise; end if; end;
  reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated','aal','aal2','session_id',staff)::text,true); set local role authenticated;
  if not public.safety_queue('reports') @> jsonb_build_array(jsonb_build_object('id',receipt))
    then raise exception 'Missing report in review queue'; end if;
  perform public.review_safety_report(receipt,'held','Synthetic hold for verification');
  reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',buyer,'role','authenticated','aal','aal1','session_id',buyer)::text,true); set local role authenticated;
  if exists(select 1 from public.listings where id=product) then raise exception 'Hold not applied'; end if;
  begin
    perform public.place_wallet_order(product,null,null,15.25,gen_random_uuid());
    raise exception 'Held offer accepted';
  exception when raise_exception then if sqlerrm<>'Offer unavailable' then raise; end if; end;
  reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',seller,'role','authenticated','aal','aal2','session_id',seller)::text,true); set local role authenticated;
  begin
    update public.listings set approval_status='approved' where id=product;
    raise exception 'Owner could clear hold';
  exception when raise_exception then if sqlerrm<>'Listing protected' then raise; end if; end;
  reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated','aal','aal2','session_id',staff)::text,true); set local role authenticated;
  perform public.review_safety_report(receipt,'restored','Synthetic evidence reviewed');
  reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',seller,'role','authenticated','aal','aal2','session_id',seller)::text,true); set local role authenticated;
  update public.profiles set delivery_time='45' where id=seller;
  if not found then raise exception 'Owner setting update failed'; end if;
  if has_column_privilege('authenticated','public.profiles','role','update') then raise exception 'Role editable'; end if;
  update public.listings set title='Updated test listing' where id=product;
  if not found then raise exception 'Seller edit failed'; end if;
  insert into public.messages(sender_id,receiver_id,content) values(seller,buyer,'Test chat') returning id into msg;
  reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',buyer,'role','authenticated','aal','aal1','session_id',buyer)::text,true); set local role authenticated;
  update public.messages set read=true where id=msg;
  if not found then raise exception 'Read receipt update failed'; end if;
  perform public.report_safety_issue('message',msg::text,'abuse','Synthetic message report');
  insert into public.recently_viewed(user_id,listing_id,viewed_at) values(buyer,product,now())
    on conflict(user_id,listing_id) do update set viewed_at=now();
  insert into public.recently_viewed(user_id,listing_id,viewed_at) values(buyer,product,now())
    on conflict(user_id,listing_id) do update set viewed_at=now();
  if (select views from public.listings where id=product) is distinct from 1 then raise exception 'View count mismatch'; end if;
  for n in 1..2 loop
    reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',buyer,'role','authenticated','aal','aal1','session_id',buyer)::text,true); set local role authenticated;
    trade:=public.place_wallet_order(product,null,null,15.25,gen_random_uuid());
    reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',seller,'role','authenticated','aal','aal2','session_id',seller)::text,true); set local role authenticated;
    perform public.transition_wallet_order(trade,'accept');
    if n=2 then
      proof:=trade::text||'/proof.png';
      insert into storage.objects(bucket_id,name) values('order-proof',proof);
      perform public.transition_wallet_order(trade,'deliver','Test evidence',proof);
    end if;
    reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',buyer,'role','authenticated','aal','aal1','session_id',buyer)::text,true); set local role authenticated;
    perform public.transition_wallet_order(trade,'dispute','Test description',null,'Test dispute');
    reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',seller,'role','authenticated','aal','aal2','session_id',seller)::text,true); set local role authenticated;
    perform public.add_dispute_statement(trade,'Synthetic evidence statement');
    reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',unrelated,'role','authenticated','aal','aal1','session_id',unrelated)::text,true); set local role authenticated;
    if public.wallet_dispute_details(trade) is not null then raise exception 'Private dispute visible'; end if;
    reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated','aal','aal2','session_id',staff)::text,true); set local role authenticated;
    if not public.safety_queue('disputes') @> jsonb_build_array(jsonb_build_object('id',trade))
      then raise exception 'Missing dispute'; end if;
    begin
      perform public.resolve_wallet_dispute(trade,'refund','Test stale decision',0);
      raise exception 'Stale decision accepted';
    exception when raise_exception then if sqlerrm<>'Case changed' then raise; end if; end;
    if n=1 then
      begin
        perform public.resolve_wallet_dispute(trade,'release','Test unproven release',1);
        raise exception 'Paid without proof';
      exception when raise_exception then if sqlerrm<>'Proof required' then raise; end if; end;
    elsif not public.can_review_proof(proof) then raise exception 'Staff proof access missing'; end if;
    perform public.resolve_wallet_dispute(trade,case when n=1 then 'refund' else 'release' end,'Test adjudication explanation',1);
    begin
      perform public.resolve_wallet_dispute(trade,'refund','Duplicate decision',1);
      raise exception 'Duplicate decision accepted';
    exception when raise_exception then if sqlerrm<>'Case changed' then raise; end if; end;
    if public.can_review_proof(proof) then raise exception 'Staff access persisted after closure'; end if;
  end loop;
  reset role;
  if (select balance from public.wallets where user_id=buyer) is distinct from 69.50
     or (select balance from public.wallets where user_id=seller) is distinct from 30.50
     or (select count(*) from public.disputes where buyer_id=buyer and status='resolved')<>2
    then raise exception 'Dispute ledger mismatch'; end if;

  reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',seller,'role','authenticated','aal','aal1','session_id',seller)::text,true); set local role authenticated;
  if public.arcane_session_valid() or public.my_marketplace_profile() is not null or
     exists(select 1 from public.orders where id=trade) then raise exception 'MFA session isolation failed'; end if;
  begin
    perform public.request_wallet_withdrawal(10,'bank');
    raise exception 'Weak session reached wallet';
  exception when raise_exception then if sqlerrm<>'Verification required' then raise; end if; end;
  reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated','aal','aal1','session_id',staff)::text,true); set local role authenticated;
  begin
    perform public.safety_queue('reports');
    raise exception 'Weak session reached staff queue';
  exception when raise_exception then if sqlerrm<>'Verification required' then raise; end if; end;
  reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',buyer,'role','authenticated','aal','aal1','session_id',buyer)::text,true); set local role authenticated;
  if (public.my_marketplace_profile()->>'id')::uuid is distinct from buyer then raise exception 'Wrong self profile'; end if;
  if not public.account_activity() @> '[{"current":true,"unfamiliar":false}]'::jsonb
    then raise exception 'Session activity missing'; end if;
  reset role;
  test_user:=gen_random_uuid();
  insert into auth.sessions(id,user_id,created_at,updated_at,user_agent) values(test_user,buyer,now(),now(),'Chrome Windows');
  perform set_config('request.jwt.claims',jsonb_build_object('sub',buyer,'role','authenticated','aal','aal1','session_id',test_user)::text,true);
  set local role authenticated;
  checks:=public.account_activity();
  if not checks @> '[{"current":true,"unfamiliar":true}]'::jsonb then raise exception 'Activity mismatch %',checks; end if;
  if not exists(select 1 from public.notifications where user_id=buyer and type='security')
    then raise exception 'New browser alert missing'; end if;
  reset role;
  update auth.sessions set not_after=now()-interval '1 minute' where id=test_user and user_id=buyer;
  set local role authenticated;
  if public.arcane_session_valid() then raise exception 'Expired session accepted'; end if;
  begin
    perform public.place_wallet_order(product,null,null,15.25,gen_random_uuid());
    raise exception 'Expired session reached wallet';
  exception when raise_exception then if sqlerrm<>'Verification required' then raise; end if; end;
  reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',buyer,'role','authenticated','aal','aal1','session_id',buyer)::text,true); set local role authenticated;
  insert into public.reviews(reviewer_id,seller_id,listing_id,order_id,rating,comment)
    values(buyer,seller,product,trade,5,'Disposable review');
  begin
    insert into public.reviews(reviewer_id,seller_id,listing_id,order_id,rating)
      values(buyer,seller,product,trade,4);
    raise exception 'Duplicate feedback accepted';
  exception when unique_violation then null; end;
  reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',unrelated,'role','authenticated','aal','aal1','session_id',unrelated)::text,true); set local role authenticated;
  begin
    insert into public.reviews(reviewer_id,seller_id,listing_id,order_id,rating)
      values(unrelated,seller,product,trade,1);
    raise exception 'Third party feedback accepted';
  exception when insufficient_privilege then null; end;
  reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',buyer,'role','authenticated','aal','aal1','session_id',buyer)::text,true); set local role authenticated;
  perform public.chat_block(seller,true);
  begin
    perform public.place_wallet_order(product,null,null,15.25,gen_random_uuid());
    raise exception 'Trade allowed after block';
  exception when raise_exception then if sqlerrm<>'Offer unavailable' then raise; end if; end;
  reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',seller,'role','authenticated','aal','aal2','session_id',seller)::text,true); set local role authenticated;
  begin
    insert into public.messages(sender_id,receiver_id,content) values(seller,buyer,'Blocked chat');
    raise exception 'Blocked message accepted';
  exception when insufficient_privilege then null; end;
  reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',buyer,'role','authenticated','aal','aal1','session_id',buyer)::text,true); set local role authenticated;
  perform public.chat_block(seller,false);
  receipt:=public.report_safety_issue('seller',seller::text,'other','Temporary account moderation check');
  reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated','aal','aal2','session_id',staff)::text,true); set local role authenticated;
  perform public.review_safety_report(receipt,'suspend','Temporary restriction under review');
  reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',buyer,'role','authenticated','aal','aal1','session_id',buyer)::text,true); set local role authenticated;
  if exists(select 1 from public.listings where id=product) then raise exception 'Suspension did not hide offers'; end if;
  reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',seller,'role','authenticated','aal','aal2','session_id',seller)::text,true); set local role authenticated;
  perform public.account_appeal('Please review this test case');
  reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',staff,'role','authenticated','aal','aal2','session_id',staff)::text,true); set local role authenticated;
  if public.safety_queue('appeals') @> jsonb_build_array(jsonb_build_object('subject',seller))
    then raise exception 'Original reviewer can adjudicate appeal'; end if;
  reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',second_staff,'role','authenticated','aal','aal2','session_id',second_staff)::text,true); set local role authenticated;
  select (entry->>'id')::uuid into strict appeal_id from jsonb_array_elements(public.safety_queue('appeals')) entry
    where entry->>'subject'=seller::text;
  perform public.decide_appeal(appeal_id,true,'Synthetic review complete');
  reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',seller,'role','authenticated','aal','aal2','session_id',seller)::text,true); set local role authenticated;
  insert into public.messages(sender_id,receiver_id,content) values(seller,buyer,'Restored chat');
  reset role; perform set_config('request.jwt.claims',jsonb_build_object('sub',buyer,'role','authenticated','aal','aal1','session_id',buyer)::text,true); set local role authenticated;
  if not exists(select 1 from public.listings where id=product) then raise exception 'Appeal did not restore offers'; end if;
  reset role;
  set local role anon;
  if not exists(select 1 from public.listings where id=product) then raise exception 'Public catalog unavailable'; end if;
  if has_column_privilege('anon','public.listings','delivery_data','select')
    or has_column_privilege('authenticated','public.profiles','bank_account','select')
    or has_schema_privilege('authenticated','arcane_safety','usage') then raise exception 'Private grants changed'; end if;

  reset role;
end $check$;
rollback;
select 'passed' as stage_3_rollback;
