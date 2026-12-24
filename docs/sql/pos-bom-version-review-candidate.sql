-- Candidate only. Requires saved-draft migration. Never writes the active catalogue.
begin;
create table pos_google.bom_review_events_v1(
 product_id text not null, version integer not null,
 request_id text primary key check(request_id ~ '^[a-f0-9]{64}$'),
 decision text not null check(decision in ('APPROVE','REVOKE')),
 actor uuid not null, session_id uuid not null, created_at timestamptz not null default clock_timestamp(),
 foreign key(product_id,version) references pos_google.bom_draft_versions_v1(product_id,version)
);
alter table pos_google.bom_review_events_v1 enable row level security;
revoke all on pos_google.bom_review_events_v1 from public,anon,authenticated,paanagam_pos_runtime;
create function pos_google.review_bom_version_v1(uid uuid,sid uuid,deadline bigint,payload text,proof bytea)
returns jsonb language plpgsql security definer set search_path='' as $$
declare stamp bigint:=floor(extract(epoch from clock_timestamp())); ev jsonb; cmd jsonb; b pos_google.google_owner_bindings_v1%rowtype;
 d pos_google.bom_draft_versions_v1%rowtype; old pos_google.bom_review_events_v1%rowtype;
 pid text; ver integer; rid text; action text; prior text;
begin
 if payload is null or octet_length(payload)>10000 or pos_google.google_owner_proof_private_v1(
 'google-bom-version-review-v1:pos:paanagam:branch_valayapatty:'||uid||':'||sid||':'||deadline||':'||payload,deadline,proof) is not true then raise exception 'Invalid review proof'; end if;
 ev:=pos_google.google_owner_evidence_private_v1(uid,sid);
 if ev is null then raise exception 'Owner session unavailable'; end if;
 select * into b from pos_google.google_owner_bindings_v1 where session_id=sid and user_id=uid and google_subject=ev->>'googleSubject'
 and verified_at between stamp-299 and stamp and expires_at>stamp for share;
 if not found or (ev->>'createdAt')::bigint not between stamp-299 and stamp then raise exception 'Recent Google verification required'; end if;
 if not exists(select 1 from pos.checkout_candidate_documents x where x.organization_id='paanagam' and x.outlet_id='branch_valayapatty' and x.collection_path='branches' and x.document_id='branch_valayapatty' and x.body->'active'='true'::jsonb) then raise exception 'Inactive outlet'; end if;
 cmd:=payload::jsonb;
 if (jsonb_typeof(cmd)='object' and cmd-array['productId','version','requestId','decision','expectedReview'] ='{}'::jsonb
 and cmd->>'productId' ~ '^[A-Za-z0-9_-]{1,128}$' and cmd->>'version' ~ '^[0-9]{1,7}$'
 and (cmd->>'version')::integer between 1 and 1000000 and cmd->>'requestId' ~ '^[a-f0-9]{64}$'
 and cmd->>'decision' in ('READ','APPROVE','REVOKE') and (cmd->>'expectedReview'='' or cmd->>'expectedReview' ~ '^[a-f0-9]{64}$')) is not true then raise exception 'Invalid review input'; end if;
 pid:=cmd->>'productId';ver:=(cmd->>'version')::integer;rid:=cmd->>'requestId';action:=cmd->>'decision';
 perform pg_advisory_xact_lock(hashtextextended('pos:paanagam:branch_valayapatty:bom-review:'||pid||':'||ver,0));
 select * into strict d from pos_google.bom_draft_versions_v1 t where t.product_id=pid and t.version=ver;
 select * into old from pos_google.bom_review_events_v1 t where t.product_id=pid and t.version=ver order by created_at desc,request_id desc limit 1;
 prior:=coalesce(old.request_id,'');
 if action='READ' then return jsonb_build_object('status','review','draft',d.draft,'reviewId',prior,'decision',coalesce(old.decision,'PENDING')); end if;
 if exists(select 1 from pos_google.bom_review_events_v1 t where t.request_id=rid and t.product_id=pid and t.version=ver and t.decision=action and t.actor=uid) then
 return jsonb_build_object('status','already_recorded','requestId',rid);end if;
 if prior<>cmd->>'expectedReview' then raise exception 'Review changed'; end if;
 if (action='APPROVE' and coalesce(old.decision,'PENDING')='APPROVE') or (action='REVOKE' and coalesce(old.decision,'PENDING')<>'APPROVE') then raise exception 'Invalid review transition'; end if;
 insert into pos_google.bom_review_events_v1(product_id,version,request_id,decision,actor,session_id) values(pid,ver,rid,action,uid,sid);
 return jsonb_build_object('status','recorded','requestId',rid);
end $$;
revoke all on function pos_google.review_bom_version_v1(uuid,uuid,bigint,text,bytea) from public,anon,authenticated;
grant execute on function pos_google.review_bom_version_v1(uuid,uuid,bigint,text,bytea) to paanagam_pos_runtime;
commit;
