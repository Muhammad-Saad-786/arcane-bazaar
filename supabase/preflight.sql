-- Metadata only. This statement never reads table rows, credentials or JWTs.
-- Run as the database owner in the staging SQL editor, before and after rollout.
with
required(rel,columns_list) as (values
  ('public.profiles','id:uuid username banned:bool role verified_seller:bool kyc_verified:bool kyc_provider completed_orders total_sales'),
  ('public.seller_verifications','seller_id:uuid status'),
  ('public.listings','id:uuid seller_id:uuid title description category_id:uuid status approval_status price:numeric quantity amount_options views'),
  ('public.listing_images','id'),
  ('public.listing_categories','id:uuid type'),
  ('public.orders','id:uuid buyer_id:uuid seller_id:uuid listing_id:uuid status escrow_status amount:numeric currency payment_method payment_date updated_at escrow_released_at'),
  ('public.wallets','id:uuid user_id:uuid balance:numeric updated_at'),
  ('public.transactions','seller_id:uuid amount:numeric type status description'),
  ('public.wallet_transactions','wallet_id:uuid amount:numeric type status reference'),
  ('public.escrow_transactions','order_id:uuid action performed_by:uuid details'),
  ('public.disputes','order_id:uuid buyer_id:uuid seller_id:uuid reason description status'),
  ('public.notifications','user_id:uuid title message type link read:bool'),
  ('public.messages','id sender_id:uuid receiver_id:uuid content read:bool'),
  ('public.reviews','order_id:uuid reviewer_id:uuid seller_id:uuid listing_id:uuid rating comment'),
  ('public.recently_viewed','user_id:uuid listing_id:uuid'),
  ('auth.sessions','id:uuid user_id:uuid user_agent created_at not_after'),
  ('auth.mfa_factors','user_id:uuid status factor_type'),
  ('storage.buckets','id name public:bool file_size_limit allowed_mime_types'),
  ('storage.objects','bucket_id name')
),
fields as (
  select rel,split_part(spec,':',1) field,nullif(split_part(spec,':',2),'') expected
  from required cross join lateral unnest(string_to_array(columns_list,' ')) spec
),
actual as (
  select f.*,a.attnum,t.typname,t.oid typeid,t.typtype
  from fields f
  left join pg_catalog.pg_attribute a on a.attrelid=to_regclass(f.rel)
    and a.attname=f.field and a.attnum>0 and not a.attisdropped
  left join pg_catalog.pg_type t on t.oid=a.atttypid
),
enum_values(rel,field,labels) as (values
  ('public.listings','approval_status','approved pending'),
  ('public.listings','status','active sold'),
  ('public.listing_categories','type','account items topup currency boosting'),
  ('public.orders','status','pending accepted delivered completed cancelled disputed'),
  ('public.orders','escrow_status','held released refunded'),
  ('public.orders','payment_method','wallet'),
  ('public.orders','currency','USD'),
  ('public.wallet_transactions','type','purchase refund sale'),
  ('public.wallet_transactions','status','completed'),
  ('public.escrow_transactions','action','payment_held escrow_released refunded'),
  ('public.disputes','status','open resolved'),
  ('public.transactions','type','withdrawal sale'),
  ('public.transactions','status','pending completed'),
  ('public.profiles','role','admin seller'),
  ('public.notifications','type','order security')
),
interfaces(stage,signature) as (values
  (0,'my_marketplace_profile()'),
  (0,'marketplace_account_active()'),
  (0,'marketplace_can_publish()'),
  (1,'place_wallet_order(uuid,integer,text,numeric,uuid)'),
  (1,'transition_wallet_order(uuid,text,text,text,text)'),
  (1,'request_wallet_withdrawal(numeric,text)'),
  (2,'report_safety_issue(text,text,text,text)'),
  (2,'my_safety_reports()'),
  (2,'review_safety_report(uuid,text,text)'),
  (2,'wallet_dispute_details(uuid)'),
  (2,'add_dispute_statement(uuid,text)'),
  (2,'safety_queue(text,integer)'),
  (2,'resolve_wallet_dispute(uuid,text,text,integer)'),
  (2,'can_review_proof(text)'),
  (3,'arcane_session_valid()'),
  (3,'account_activity()'),
  (3,'chat_block(uuid,boolean)'),
  (3,'can_message(uuid)'),
  (3,'account_appeal(text)'),
  (3,'decide_appeal(uuid,boolean,text)')
),
functions as (
  select stage, signature, to_regprocedure('public.'||signature) as rpc from interfaces
),
stages as (
  select stage,count(rpc) present,count(*) total from functions group by stage
),
findings(severity,component,detail) as (
  select 'BLOCK',c.relname,'Sensitive fields readable by '||r.rolname||': '||string_agg(a.attname,', ' order by a.attname)
    from pg_class c join pg_attribute a on a.attrelid=c.oid cross join pg_roles r
    where c.relnamespace=to_regnamespace('public') and r.rolname in ('anon','authenticated')
      and ((c.relname='profiles' and a.attname in ('email','phone','payment_email','payment_phone','paypal_email','bank_name','bank_account','bank_title','binance_usdt','skrill_email','kyc_provider','kyc_date'))
       or (c.relname='listings' and a.attname='delivery_data'))
      and a.attnum>0 and not a.attisdropped and has_column_privilege(r.oid,c.oid,a.attnum,'select')
    group by c.relname,r.rolname
  union all
  select case when exists(select 1 from stages where stage=1 and present>0) then 'BLOCK' else 'CHECK' end,
    'public.messages','Wallet migration adds missing order and listing references'
    where to_regclass('public.messages') is not null and
      (select count(*) from pg_attribute where attrelid=to_regclass('public.messages')
        and attname in ('listing_id','order_id') and not attisdropped and atttypid='uuid'::regtype)<>2
  union all
  select 'BLOCK',rel,'Missing relation' from required where to_regclass(rel) is null
  union all
  select 'BLOCK',rel,'Missing columns: '||string_agg(field,', ' order by field)
    from actual where to_regclass(rel) is not null and attnum is null group by rel
  union all
  select 'BLOCK',rel||'.'||field,format('Expected %s, found %s',expected,typname)
    from actual where expected is not null and typname<>expected
  union all
  select 'BLOCK',e.rel||'.'||e.field,'Missing enum label: '||label
    from enum_values e join actual a using(rel,field)
      cross join lateral unnest(string_to_array(e.labels,' ')) label
    where a.typtype='e' and not exists(
      select 1 from pg_catalog.pg_enum where enumtypid=a.typeid and enumlabel=label)
  union all
  select 'BLOCK',name,'Missing database role' from (values ('anon'),('authenticated')) as roles(name)
    where to_regrole(name) is null
  union all
  select 'BLOCK',sig,'Missing Supabase Auth function' from (values ('auth.uid()'),('auth.jwt()')) as helpers(sig)
    where to_regprocedure(sig) is null
  union all
  select case when present=total then 'PRESENT' when present=0 then 'PENDING' else 'BLOCK' end,
    'Migration '||stage,format('%s of %s expected RPC signatures present',present,total) from stages
  union all
  select case when not(pubinsert and pubupdate) then 'BLOCK'
      when count(t.tablename)=3 then 'PRESENT'
      when count(t.tablename)=0 then 'PENDING' else 'BLOCK' end,
    'Migration 4',format('%s of 3 Realtime tables published (INSERT %s, UPDATE %s)',count(t.tablename),pubinsert,pubupdate)
    from pg_catalog.pg_publication p left join pg_catalog.pg_publication_tables t on t.pubname=p.pubname
      and schemaname='public' and tablename in ('orders','messages','notifications')
    where p.pubname='supabase_realtime' group by pubinsert,pubupdate
  union all
  select 'BLOCK',signature,'RPC permissions do not match the authenticated-only contract'
    from functions where rpc is not null and
     (has_function_privilege(to_regrole('anon')::oid,rpc::oid,'execute')
      or not has_function_privilege(to_regrole('authenticated')::oid,rpc::oid,'execute'))
  union all
  select 'BLOCK','arcane_safety','Client role has access to the private schema'
    from pg_catalog.pg_namespace n where n.nspname='arcane_safety' and
      (has_schema_privilege(to_regrole('authenticated')::oid,n.oid,'usage')
       or has_schema_privilege(to_regrole('anon')::oid,n.oid,'usage'))
  union all
  select 'BLOCK',rel,'Session protection missing or row level security disabled'
    from required r join pg_catalog.pg_class c on c.oid=to_regclass(r.rel)
    where exists(select 1 from stages where stage=3 and present>0)
      and rel in ('public.orders','public.wallets','public.wallet_transactions','public.transactions',
        'public.escrow_transactions','public.disputes','public.messages','public.notifications',
        'public.recently_viewed','public.seller_verifications')
      and (not c.relrowsecurity or not exists(select 1 from pg_catalog.pg_policy
        where polrelid=c.oid and polname='verified_session' and not polpermissive))
  union all
  select 'CHECK',r.rel,'Review existing check constraints for compatible statuses and amounts'
    from required r where exists(select 1 from pg_catalog.pg_constraint
      where conrelid=to_regclass(r.rel) and contype='c') and rel like 'public.%'
  union all
  select 'CHECK',r.rel,'Review existing triggers before enabling writes'
    from required r where exists(select 1 from pg_catalog.pg_trigger where tgrelid=to_regclass(r.rel)
      and not tgisinternal and tgname not in ('guard_listing','count_listing_visit')) and rel like 'public.%'
)
select severity,component,detail from findings
  order by case severity when 'BLOCK' then 1 when 'PENDING' then 2 when 'CHECK' then 3 else 4 end, component,detail;
