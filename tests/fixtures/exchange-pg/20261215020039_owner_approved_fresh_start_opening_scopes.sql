create table pos.opening_scope (
 organization_id text not null check(organization_id ~ '^[a-z0-9_-]{1,128}$'),
 outlet_id text not null check(outlet_id ~ '^[a-z0-9_-]{1,128}$'),
 display_name text not null check(length(btrim(display_name))>0),
 public_outlet_slug text not null unique,
 currency text not null check(currency='INR'),
 timezone text not null check(timezone='Asia/Kolkata'),
 opening_mode text not null check(opening_mode='FRESH_START'),
 opening_state text not null default 'pending' check(opening_state in ('pending','ready')),
 historical_import_required boolean not null default false check(historical_import_required=false),
 owner_approval_reference text not null,
 created_at timestamptz not null default now(),
 primary key(organization_id,outlet_id)
);
alter table pos.opening_scope enable row level security;
alter table pos.opening_scope force row level security;
revoke all on pos.opening_scope from public,anon,authenticated,service_role;
insert into pos.opening_scope(organization_id,outlet_id,display_name,public_outlet_slug,currency,timezone,opening_mode,owner_approval_reference)
values ('paanagam','branch_valayapatty','Paanagam Café Valayapatty','valayapatty-namakkal','INR','Asia/Kolkata','FRESH_START','owner-instruction-2026-12-15-no-historical-data-to-retain');
create table pbos.opening_scope (
 organization_id text not null check(organization_id ~ '^[a-z0-9_-]{1,128}$'),
 outlet_id text not null check(outlet_id ~ '^[a-z0-9_-]{1,128}$'),
 display_name text not null check(length(btrim(display_name))>0),
 public_outlet_slug text not null unique,
 currency text not null check(currency='INR'),
 timezone text not null check(timezone='Asia/Kolkata'),
 opening_mode text not null check(opening_mode='FRESH_START'),
 opening_state text not null default 'pending' check(opening_state in ('pending','ready')),
 historical_import_required boolean not null default false check(historical_import_required=false),
 owner_approval_reference text not null,
 created_at timestamptz not null default now(),
 primary key(organization_id,outlet_id)
);
alter table pbos.opening_scope enable row level security;
alter table pbos.opening_scope force row level security;
revoke all on pbos.opening_scope from public,anon,authenticated,service_role;
insert into pbos.opening_scope(organization_id,outlet_id,display_name,public_outlet_slug,currency,timezone,opening_mode,owner_approval_reference)
values ('paanagam','branch_valayapatty','Paanagam Café Valayapatty','valayapatty-namakkal','INR','Asia/Kolkata','FRESH_START','owner-instruction-2026-12-15-no-historical-data-to-retain');
