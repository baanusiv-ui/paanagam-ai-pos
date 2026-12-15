create table pos.checkout_candidate_documents (
organization_id text not null check(length(btrim(organization_id)) between 1 and 128),
outlet_id text not null check(length(btrim(outlet_id)) between 1 and 128),
collection_path text not null check(length(collection_path) between 1 and 512),
document_id text not null check(document_id ~ '^[A-Za-z0-9_-]{1,256}$'),
body jsonb not null check(jsonb_typeof(body)='object'),
updated_at timestamptz not null default now(),
primary key(organization_id,outlet_id,collection_path,document_id)
);
alter table pos.checkout_candidate_documents enable row level security;
alter table pos.checkout_candidate_documents force row level security;
revoke all on pos.checkout_candidate_documents from public,anon,authenticated,service_role;
comment on table pos.checkout_candidate_documents is 'Restricted checkout compatibility rehearsal only. No live writer or runtime grants. Store synthetic test records only until migration reconciliation and acceptance.';
