-- Run after the wallet and trust migrations. See supabase/README.md.
begin;

-- Validate against the current session and current enrollment, not JWT metadata alone.
create function public.arcane_session_valid() returns boolean
language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from auth.sessions s where s.user_id=auth.uid()
      and s.id::text=auth.jwt()->>'session_id' and (s.not_after is null or s.not_after>now())
  ) and (
    auth.jwt()->>'aal'='aal2' or (auth.jwt()->>'aal'='aal1' and not exists(
      select 1 from auth.mfa_factors where user_id=auth.uid() and status='verified'
    ))
  ) is true
$$;
revoke all on function public.arcane_session_valid() from public,anon;
grant execute on function public.arcane_session_valid() to authenticated;

create function arcane_safety.require_session() returns void
language plpgsql stable security definer set search_path='' as $$
begin
  if public.arcane_session_valid() is not true then raise exception 'Verification required'; end if;
end $$;
create or replace function arcane_safety.is_reviewer() returns boolean
language sql stable security definer set search_path='' as $$
  select public.arcane_session_valid() and auth.jwt()->>'aal'='aal2' and
    exists(select 1 from auth.mfa_factors where user_id=auth.uid() and status='verified' and factor_type='totp') and
    exists(select 1 from public.profiles where id=auth.uid() and role='admin' and banned is not true)
$$;

-- Apply additional restrictive policies without granting new table access.
do $$
declare t text; op text;
begin
  foreach t in array array['orders','wallets','wallet_transactions','transactions','escrow_transactions',
      'disputes','messages','notifications','recently_viewed','seller_verifications'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('create policy verified_session on public.%I as restrictive for all to authenticated
      using ((select public.arcane_session_valid())) with check ((select public.arcane_session_valid()))',t);
    execute format('revoke all on public.%I from public,anon',t);
  end loop;
  foreach t in array array['profiles','listings','listing_images','reviews'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke insert,update,delete,truncate on public.%I from public,anon',t);
    foreach op in array array['insert','update','delete'] loop
      execute format('create policy %I on public.%I as restrictive for %s to authenticated %s',
        'verified_session_'||op,t,op,case when op='insert' then 'with check ((select public.arcane_session_valid()))'
        else 'using ((select public.arcane_session_valid()))' end);
    end loop;
  end loop;
end $$;
create policy verified_proof on storage.objects as restrictive for all to authenticated
  using(bucket_id<>'order-proof' or (select public.arcane_session_valid()))
  with check(bucket_id<>'order-proof' or (select public.arcane_session_valid()));
create policy delete_own_alerts on public.notifications for delete to authenticated
  using(user_id=auth.uid());
create policy own_alerts on public.notifications as restrictive for all to authenticated
  using(user_id=auth.uid()) with check(user_id=auth.uid());
create policy own_wallet on public.wallets as restrictive for select to authenticated using(user_id=auth.uid());
create policy own_wallet_log on public.wallet_transactions as restrictive for select to authenticated
  using(exists(select 1 from public.wallets w where w.id=wallet_id and w.user_id=auth.uid()));
create policy own_sales on public.transactions as restrictive for select to authenticated using(seller_id=auth.uid());
create policy own_escrow on public.escrow_transactions as restrictive for select to authenticated
  using(exists(select 1 from public.orders o where o.id=order_id and auth.uid() in (o.buyer_id,o.seller_id)));
revoke insert,update,truncate on public.notifications from authenticated;
grant update(read) on public.notifications to authenticated;

-- Suspended accounts keep their case records but their offers leave the public catalog.
create function public.seller_visible(p_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.profiles where id=p_id and banned is not true)
$$;
revoke all on function public.seller_visible(uuid) from public;
grant execute on function public.seller_visible(uuid) to anon,authenticated;
create policy available_seller on public.listings as restrictive for select to public
  using (seller_id=auth.uid() or public.seller_visible(seller_id));

-- A sign-in is observed on the first verified app visit. Store coarse labels only.
create table arcane_safety.sign_ins (
  session_id uuid primary key, actor uuid not null, started timestamptz not null,
  device text not null, unfamiliar boolean not null
);
create index sign_ins_by_user on arcane_safety.sign_ins(actor,started desc);
create function public.account_activity() returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor_id uuid:=auth.uid();
  current_id uuid;
  opened timestamptz;
  agent text;
  label text;
  changed boolean;
begin
  perform arcane_safety.require_session();
  select id,created_at,coalesce(user_agent,'') into current_id,opened,agent
    from auth.sessions where id::text=auth.jwt()->>'session_id' and user_id=actor_id;
  if not found then raise exception 'Verification required'; end if;
  label := case when agent ilike '%Edg/%' then 'Edge' when agent ilike '%Firefox%' then 'Firefox'
    when agent ilike '%Chrome%' or agent ilike '%CriOS%' then 'Chrome'
    when agent ilike '%Safari%' then 'Safari' else 'Other browser' end ||
    case when agent ilike '%Android%' then ' on Android' when agent ilike '%iPhone%' or agent ilike '%iPad%' then ' on iOS'
    when agent ilike '%Windows%' then ' on Windows' when agent ilike '%Macintosh%' then ' on Mac'
    when agent ilike '%Linux%' then ' on Linux' else '' end;
  perform pg_advisory_xact_lock(hashtextextended('logins:'||actor_id::text,0));
  changed:=exists(select 1 from arcane_safety.sign_ins where actor=actor_id)
    and not exists(select 1 from arcane_safety.sign_ins where actor=actor_id and device=label);
  insert into arcane_safety.sign_ins values(current_id,actor_id,opened,label,changed) on conflict do nothing;
  if found then
    if changed then
      insert into public.notifications(user_id,title,message,type,link,read)
        values(actor_id,'New browser sign-in',label||'. Review your recent sign-ins if this was unexpected.',
          'security','/dashboard/settings',false);
    end if;
    delete from arcane_safety.sign_ins where actor=actor_id and session_id in (
      select session_id from arcane_safety.sign_ins where actor=actor_id order by started desc,session_id offset 20);
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
    'current',l.session_id=current_id,'started',l.started,'device',l.device,'unfamiliar',l.unfamiliar,
    'active',s.id is not null and (s.not_after is null or s.not_after>now())
    ) order by l.started desc),'[]'::jsonb) from arcane_safety.sign_ins l
    left join auth.sessions s on s.id=l.session_id and s.user_id=l.actor where l.actor=actor_id);
end $$;

-- Direct-message blocks leave earlier evidence and order events intact.
create table arcane_safety.blocks (
  actor uuid not null, peer uuid not null, primary key(actor,peer),check(actor<>peer)
);
create function public.chat_block(p_peer uuid,p_block boolean default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor_id uuid:=auth.uid();
begin
  perform arcane_safety.require_session();
  if p_peer=actor_id or not exists(select 1 from public.profiles where id=actor_id and banned is not true)
    or not exists(select 1 from public.profiles where id=p_peer) then raise exception 'Account unavailable'; end if;
  if p_block then
    insert into arcane_safety.blocks values(actor_id,p_peer) on conflict do nothing;
  elsif p_block=false then
    delete from arcane_safety.blocks where actor=actor_id and peer=p_peer;
  end if;
  return jsonb_build_object('blocked',exists(select 1 from arcane_safety.blocks where actor=actor_id and peer=p_peer),
    'available',not exists(select 1 from arcane_safety.blocks where actor=p_peer and peer=actor_id)
      and exists(select 1 from public.profiles where id=p_peer and banned is not true));
end $$;
create function public.can_message(p_peer uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select public.arcane_session_valid() and auth.uid()<>p_peer
    and exists(select 1 from public.profiles where id=p_peer and banned is not true)
    and not exists(select 1 from arcane_safety.blocks
      where (actor=auth.uid() and peer=p_peer) or (actor=p_peer and peer=auth.uid()))
$$;
revoke all on function public.can_message(uuid) from public,anon;
grant execute on function public.can_message(uuid) to authenticated;
create policy check_chat_block on public.messages as restrictive for insert to authenticated
  with check(public.can_message(receiver_id));

-- Restrict feedback to a single real, completed wallet purchase.
create unique index one_review_per_order on public.reviews(order_id) where order_id is not null;
revoke update,delete,truncate on public.reviews from authenticated;
create policy verified_buyer_review on public.reviews as restrictive for insert to authenticated
  with check (reviewer_id=auth.uid() and reviewer_id<>seller_id and rating in (1,2,3,4,5)
    and length(coalesce(comment,''))<=2000
    and exists(select 1 from public.orders o where o.id=reviews.order_id and o.buyer_id=auth.uid()
      and o.listing_id=reviews.listing_id and o.seller_id=reviews.seller_id and o.status='completed'
      and o.escrow_status='released' and o.checkout_key is not null and o.payment_method='wallet')
    and public.marketplace_account_active());

create table arcane_safety.restrictions (
  id uuid primary key default gen_random_uuid(), subject uuid not null, report_id uuid not null unique,
  reviewer uuid not null, explanation text not null, started timestamptz not null default now(),
  appeal text, submitted timestamptz, decided timestamptz, decision text, adjudicator uuid, lifted boolean
);
create unique index one_suspension on arcane_safety.restrictions(subject) where lifted is not true;
create function public.account_appeal(p_body text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r arcane_safety.restrictions%rowtype;
begin
  perform arcane_safety.require_session();
  select * into r from arcane_safety.restrictions where subject=auth.uid() and lifted is not true for update;
  if not found then return '{}'::jsonb; end if;
  if p_body is not null then
    if r.submitted is not null or length(btrim(p_body)) not between 10 and 1500 or p_body !~ '[^[:space:]]'
      then raise exception 'Case changed'; end if;
    update arcane_safety.restrictions set appeal=btrim(p_body),submitted=now() where id=r.id returning * into r;
  end if;
  return jsonb_build_object('explanation',r.explanation,'submitted',r.submitted,'decision',r.decision);
end $$;
create function public.decide_appeal(p_id uuid,p_lift boolean,p_note text)
returns boolean language plpgsql security definer set search_path='' as $$
declare r arcane_safety.restrictions%rowtype;
begin
  if not arcane_safety.is_reviewer() then raise exception 'Review unavailable'; end if;
  if p_lift is null or p_note is null or length(btrim(p_note)) not between 10 and 1000 or p_note !~ '[^[:space:]]'
    then raise exception 'Decision required'; end if;
  select * into r from arcane_safety.restrictions where id=p_id and submitted is not null and decided is null
    and auth.uid() not in (subject,reviewer)
    and not exists(select 1 from arcane_safety.reports r0 where r0.id=report_id and r0.reporter=auth.uid()) for update;
  if not found then raise exception 'Case changed'; end if;
  update arcane_safety.restrictions set decided=now(),decision=btrim(p_note),adjudicator=auth.uid(),lifted=p_lift where id=p_id;
  if p_lift then
    update public.profiles set banned=false where id=r.subject and banned and role<>'admin';
    if not found then raise exception 'Case changed'; end if;
  end if;
  insert into public.notifications(user_id,title,message,type,link,read)
    values(r.subject,'Appeal reviewed',btrim(p_note),'security','/dashboard/notifications',false);
  return true;
end $$;

-- Keep the original transaction bodies private. Every browser RPC checks the
-- verified session before calling them, including calls that bypass the UI.
alter function public.place_wallet_order(uuid,integer,text,numeric,uuid) set schema arcane_safety;
create function public.place_wallet_order(p_listing uuid,p_package integer,p_label text,p_price numeric,p_key uuid) returns uuid
language plpgsql security definer set search_path='' as $$

begin
  perform arcane_safety.require_session();
  -- Serialize against a concurrent suspension of either party.
  perform 1 from public.profiles where id in (auth.uid(),(select seller_id from public.listings where id=p_listing))
    order by id for share;
  if exists(select 1 from public.listings l join arcane_safety.blocks b
    on (b.actor=l.seller_id and b.peer=auth.uid()) or (b.actor=auth.uid() and b.peer=l.seller_id)
    where l.id=p_listing) and not exists(select 1 from public.orders where buyer_id=auth.uid() and checkout_key=p_key)
    then raise exception 'Offer unavailable'; end if;
  return arcane_safety.place_wallet_order(p_listing,p_package,p_label,p_price,p_key);
end $$;
revoke all on function public.place_wallet_order(uuid,integer,text,numeric,uuid) from public,anon;
grant execute on function public.place_wallet_order(uuid,integer,text,numeric,uuid) to authenticated;

alter function public.transition_wallet_order(uuid,text,text,text,text) set schema arcane_safety;
create function public.transition_wallet_order(p_order uuid,p_action text,p_note text default '',p_proof text default null,p_reason text default '') returns uuid
language plpgsql security definer set search_path='' as $$

begin
  perform arcane_safety.require_session();

  return arcane_safety.transition_wallet_order(p_order,p_action,p_note,p_proof,p_reason);
end $$;
revoke all on function public.transition_wallet_order(uuid,text,text,text,text) from public,anon;
grant execute on function public.transition_wallet_order(uuid,text,text,text,text) to authenticated;

alter function public.request_wallet_withdrawal(numeric,text) set schema arcane_safety;
create function public.request_wallet_withdrawal(p_amount numeric,p_method text) returns boolean
language plpgsql security definer set search_path='' as $$

begin
  perform arcane_safety.require_session();

  return arcane_safety.request_wallet_withdrawal(p_amount,p_method);
end $$;
revoke all on function public.request_wallet_withdrawal(numeric,text) from public,anon;
grant execute on function public.request_wallet_withdrawal(numeric,text) to authenticated;

alter function public.report_safety_issue(text,text,text,text) set schema arcane_safety;
create function public.report_safety_issue(p_kind text,p_target text,p_reason text,p_details text) returns uuid
language plpgsql security definer set search_path='' as $$

begin
  perform arcane_safety.require_session();

  return arcane_safety.report_safety_issue(p_kind,p_target,p_reason,p_details);
end $$;
revoke all on function public.report_safety_issue(text,text,text,text) from public,anon;
grant execute on function public.report_safety_issue(text,text,text,text) to authenticated;

alter function public.my_safety_reports() set schema arcane_safety;
create function public.my_safety_reports() returns jsonb
language plpgsql security definer set search_path='' as $$

begin
  perform arcane_safety.require_session();

  return arcane_safety.my_safety_reports();
end $$;
revoke all on function public.my_safety_reports() from public,anon;
grant execute on function public.my_safety_reports() to authenticated;

alter function public.wallet_dispute_details(uuid) set schema arcane_safety;
create function public.wallet_dispute_details(p_order uuid) returns jsonb
language plpgsql security definer set search_path='' as $$

begin
  perform arcane_safety.require_session();

  return arcane_safety.wallet_dispute_details(p_order);
end $$;
revoke all on function public.wallet_dispute_details(uuid) from public,anon;
grant execute on function public.wallet_dispute_details(uuid) to authenticated;

alter function public.add_dispute_statement(uuid,text) set schema arcane_safety;
create function public.add_dispute_statement(p_order uuid,p_body text) returns boolean
language plpgsql security definer set search_path='' as $$

begin
  perform arcane_safety.require_session();

  return arcane_safety.add_dispute_statement(p_order,p_body);
end $$;
revoke all on function public.add_dispute_statement(uuid,text) from public,anon;
grant execute on function public.add_dispute_statement(uuid,text) to authenticated;

alter function public.resolve_wallet_dispute(uuid,text,text,int) set schema arcane_safety;
create function public.resolve_wallet_dispute(p_order uuid,p_action text,p_note text,p_seen int) returns boolean
language plpgsql security definer set search_path='' as $$

begin
  perform arcane_safety.require_session();

  return arcane_safety.resolve_wallet_dispute(p_order,p_action,p_note,p_seen);
end $$;
revoke all on function public.resolve_wallet_dispute(uuid,text,text,int) from public,anon;
grant execute on function public.resolve_wallet_dispute(uuid,text,text,int) to authenticated;

alter function public.review_safety_report(uuid,text,text) set schema arcane_safety;
create function public.review_safety_report(p_id uuid,p_action text,p_note text) returns boolean
language plpgsql security definer set search_path='' as $$
declare target_id uuid;
begin
  perform arcane_safety.require_session();
  if p_action='suspend' then
    -- Original routine checks the reviewer, conflicts, note and report state.
    perform arcane_safety.review_safety_report(p_id,'reviewed',p_note);
    update public.profiles set banned=true where id=(select subject from arcane_safety.reports where id=p_id)
      and role<>'admin' and banned is not true returning id into target_id;
    if not found then raise exception 'Account unavailable'; end if;
    if exists(select 1 from public.orders where target_id in (buyer_id,seller_id) and escrow_status='held')
      then raise exception 'Open orders'; end if;
    insert into arcane_safety.restrictions(subject,report_id,reviewer,explanation)
      values(target_id,p_id,auth.uid(),btrim(p_note));
    return true;
  end if;
  return arcane_safety.review_safety_report(p_id,p_action,p_note);
end $$;
revoke all on function public.review_safety_report(uuid,text,text) from public,anon;
grant execute on function public.review_safety_report(uuid,text,text) to authenticated;

alter function public.safety_queue(text,integer) set schema arcane_safety;
create function public.safety_queue(p_view text,p_offset integer default 0) returns jsonb
language plpgsql security definer set search_path='' as $$

begin
  perform arcane_safety.require_session();
  if not arcane_safety.is_reviewer() then raise exception 'Review unavailable'; end if;
  if p_view='appeals' then
    return (select coalesce(jsonb_agg(to_jsonb(a) order by created_at,id),'[]'::jsonb)
      from (select id,subject,submitted as created_at,explanation,appeal from arcane_safety.restrictions
        where submitted is not null and decided is null and auth.uid() not in (subject,reviewer)
        and not exists(select 1 from arcane_safety.reports r0 where r0.id=report_id and r0.reporter=auth.uid())
        order by submitted,id limit 11 offset greatest(p_offset,0)) a);
  elsif p_view='reports' then
    -- Signals are context for a human reviewer. Never suspend on counts alone.
    return (select coalesce(jsonb_agg(item || jsonb_build_object(
      'reporters',(select count(distinct reporter) from arcane_safety.reports
        where subject=(item->>'subject')::uuid and created_at>now()-interval '30 days' and state<>'dismissed'),
      'disputed',(select count(*) from public.orders where seller_id=(item->>'subject')::uuid
        and status='disputed' and checkout_key is not null),
      'completed',(select count(*) from public.orders where seller_id=(item->>'subject')::uuid
        and status='completed' and escrow_status='released' and checkout_key is not null)
      ) order by pos),'[]'::jsonb)
      from jsonb_array_elements(arcane_safety.safety_queue(p_view,p_offset)) with ordinality as q(item,pos));
  end if;
  return arcane_safety.safety_queue(p_view,p_offset);
end $$;
revoke all on function public.safety_queue(text,integer) from public,anon;
grant execute on function public.safety_queue(text,integer) to authenticated;

revoke all on function public.account_activity(),public.chat_block(uuid,boolean),public.account_appeal(text),
  public.decide_appeal(uuid,boolean,text) from public,anon;
grant execute on function public.account_activity(),public.chat_block(uuid,boolean),public.account_appeal(text),
  public.decide_appeal(uuid,boolean,text) to authenticated;
revoke all on all tables in schema arcane_safety from public,anon,authenticated;
revoke all on all functions in schema arcane_safety from public,anon,authenticated;
commit;
