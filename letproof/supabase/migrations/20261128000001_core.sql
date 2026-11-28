-- Letproof core schema
-- Evidence infrastructure for residential tenancies (England first).
--
-- Design principles (see docs/EVIDENCE_ARCHITECTURE.md):
--   * evidence_events is append-only. No UPDATE, ever. DELETE only through an explicit,
--     audited account/property purge (UK GDPR erasure), never from the API.
--   * Every event stores the exact canonical text that was hashed, so anyone can recompute
--     the SHA-256 without reproducing our serialisation code.
--   * Events are hash-linked per ledger (one ledger per property) with a gapless sequence.
--   * Server time (recorded_at) is set by the database and cannot be supplied by clients.
--   * Original files are stored once, content-hashed on the server, never overwritten.
--   * Annotations/corrections are new events that reference the original; originals never change.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Workspaces (an individual landlord today; letting agents / teams later)
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '' check (char_length(full_name) <= 120),
  reminder_emails boolean not null default true,
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  created_by uuid references auth.users(id) on delete set null,
  plan text not null default 'free' check (plan in ('free','landlord','portfolio','agent')),
  property_quota int not null default 1 check (property_quota >= 0),
  bundle_credits int not null default 0 check (bundle_credits >= 0),
  stripe_customer_id text unique,
  stripe_subscription_id text unique,
  subscription_status text,
  current_period_end timestamptz,
  comped boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner','manager','viewer')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index on public.workspace_members (user_id);

-- role rank helper: owner 3, manager 2, viewer 1
create or replace function public.ws_role_rank(p_workspace uuid)
returns int language sql stable security definer set search_path = public as $$
  select coalesce(max(case role when 'owner' then 3 when 'manager' then 2 when 'viewer' then 1 end), 0)
  from public.workspace_members where workspace_id = p_workspace and user_id = auth.uid();
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.profiles where id = auth.uid()), false);
$$;

-- New user => profile + personal workspace (owner)
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare ws uuid;
begin
  insert into public.profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', ''));
  insert into public.workspaces (name, created_by)
  values (coalesce(nullif(new.raw_user_meta_data->>'full_name',''), 'My properties'), new.id)
  returning id into ws;
  insert into public.workspace_members (workspace_id, user_id, role) values (ws, new.id, 'owner');
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Properties & tenancies
-- ---------------------------------------------------------------------------
create table public.properties (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  jurisdiction text not null default 'england' check (jurisdiction in ('england')), -- extend: wales, scotland, ni
  nickname text not null default '' check (char_length(nickname) <= 80),
  address_line1 text not null check (char_length(address_line1) between 1 and 200),
  address_line2 text not null default '' check (char_length(address_line2) <= 200),
  town text not null check (char_length(town) between 1 and 100),
  postcode text not null check (char_length(postcode) between 2 and 10),
  property_type text not null default 'house' check (property_type in ('house','flat','hmo','room','other')),
  has_gas boolean not null default true,
  has_combustion_appliance boolean not null default true,
  storeys int not null default 1 check (storeys between 1 and 20),
  is_licensable_hmo boolean not null default false,
  selective_licence_area boolean not null default false,
  ledger_head_seq bigint not null default 0,
  ledger_head_hash text,
  archived_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.properties (workspace_id);

create table public.tenancies (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  label text not null default '' check (char_length(label) <= 80),
  start_date date not null,
  end_date date,
  status text not null default 'active' check (status in ('upcoming','active','ended')),
  rent_amount_pence int not null check (rent_amount_pence > 0),
  rent_frequency text not null default 'monthly' check (rent_frequency in ('weekly','fortnightly','four_weekly','monthly')),
  rent_due_day int not null default 1 check (rent_due_day between 1 and 31),
  deposit_amount_pence int not null default 0 check (deposit_amount_pence >= 0),
  deposit_received_on date,
  deposit_scheme text check (deposit_scheme in ('dps','mydeposits','tds','none')),
  portal_token uuid not null unique default gen_random_uuid(),
  portal_enabled boolean not null default true,
  created_at timestamptz not null default now(),
  check (end_date is null or end_date >= start_date)
);
create index on public.tenancies (property_id);
create index on public.tenancies (workspace_id);

create table public.tenants (
  id uuid primary key default gen_random_uuid(),
  tenancy_id uuid not null references public.tenancies(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  full_name text not null check (char_length(full_name) between 1 and 120),
  email text check (email is null or char_length(email) <= 254),
  phone text check (phone is null or char_length(phone) <= 40),
  created_at timestamptz not null default now()
);
create index on public.tenants (tenancy_id);

-- Rent changes (e.g. after a Section 13 / Form 4A increase). Effective amount = latest change <= date.
create table public.rent_changes (
  id uuid primary key default gen_random_uuid(),
  tenancy_id uuid not null references public.tenancies(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  effective_from date not null,
  amount_pence int not null check (amount_pence > 0),
  created_at timestamptz not null default now(),
  unique (tenancy_id, effective_from)
);

-- ---------------------------------------------------------------------------
-- Original files. Stored once, content-addressed, server-hashed, never overwritten.
-- ---------------------------------------------------------------------------
create table public.documents (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  property_id uuid not null references public.properties(id) on delete cascade,
  tenancy_id uuid references public.tenancies(id) on delete cascade,
  storage_path text not null unique,
  original_filename text not null check (char_length(original_filename) between 1 and 255),
  mime_type text not null,
  size_bytes bigint not null check (size_bytes > 0),
  client_sha256 text not null check (client_sha256 ~ '^[0-9a-f]{64}$'),
  server_sha256 text not null check (server_sha256 ~ '^[0-9a-f]{64}$'),
  category text not null default 'other' check (category in
    ('photo','video','certificate','tenancy_agreement','notice','correspondence','invoice','inventory','receipt','other')),
  uploaded_by_type text not null check (uploaded_by_type in ('member','tenant')),
  uploaded_by_user uuid,
  uploaded_by_tenant_label text,
  uploaded_at timestamptz not null default now(),
  check (client_sha256 = server_sha256)
);
create index on public.documents (property_id);
create index on public.documents (tenancy_id);
create index on public.documents (server_sha256);

-- Upload intents issued by the server; finalised once the server has hashed the stored object.
create table public.upload_intents (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  property_id uuid not null references public.properties(id) on delete cascade,
  tenancy_id uuid references public.tenancies(id) on delete cascade,
  storage_path text not null unique,
  original_filename text not null,
  mime_type text not null,
  size_bytes bigint not null,
  client_sha256 text not null,
  actor_type text not null check (actor_type in ('member','tenant')),
  actor_user uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  finalised_at timestamptz
);

-- ---------------------------------------------------------------------------
-- The evidence ledger
-- ---------------------------------------------------------------------------
create table public.evidence_events (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade, -- ledger
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  tenancy_id uuid references public.tenancies(id) on delete cascade,
  seq bigint not null,
  kind text not null check (kind in (
    'ledger_opened','tenancy_started','tenancy_ended','tenant_added',
    'note','communication','inspection','repair_reported','repair_status','contractor_visit',
    'rent_due_changed','rent_payment','rent_payment_voided',
    'document_added','document_delivered','delivery_opened','delivery_acknowledged',
    'compliance_recorded','notice_served','annotation','bundle_exported'
  )),
  -- what kind of thing this is: original evidence vs commentary added later
  nature text not null check (nature in ('original','annotation','system')),
  occurred_at timestamptz not null,               -- declared by the actor
  recorded_at timestamptz not null,               -- set by the database, never by the client
  actor_type text not null check (actor_type in ('member','tenant','system')),
  actor_user uuid,                                -- no FK: ledger survives member account deletion
  actor_label text not null,                      -- display name at time of recording
  title text not null check (char_length(title) between 1 and 200),
  body text not null default '' check (char_length(body) <= 20000),
  data jsonb not null default '{}'::jsonb,
  document_ids uuid[] not null default '{}',
  annotates uuid references public.evidence_events(id) on delete cascade,
  prev_hash text,
  canonical text not null,                        -- exact text that was hashed
  hash text not null check (hash ~ '^[0-9a-f]{64}$'),
  unique (property_id, seq),
  unique (hash)
);
create index on public.evidence_events (tenancy_id, seq);
create index on public.evidence_events (workspace_id);
create index on public.evidence_events (recorded_at);

-- JSON string encoding for canonical text (RFC 8259 compatible).
create or replace function public.lp_js(t text) returns text language sql immutable as $$
  select case when t is null then 'null' else to_json(t)::text end
$$;
create or replace function public.lp_ts(t timestamptz) returns text language sql immutable as $$
  select to_char(t at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
$$;

-- Seal an event: assign seq, server time, prev hash, canonical text and hash.
create or replace function public.seal_evidence_event()
returns trigger language plpgsql security definer set search_path = public, extensions as $$
declare
  head_seq bigint; head_hash text; files text;
begin
  if tg_op <> 'INSERT' then raise exception 'evidence_events is append-only'; end if;

  -- serialise all writers to this ledger
  select ledger_head_seq, ledger_head_hash into head_seq, head_hash
  from public.properties where id = new.property_id for update;
  if not found then raise exception 'unknown ledger'; end if;

  new.workspace_id := (select workspace_id from public.properties where id = new.property_id);
  if new.tenancy_id is not null and not exists (
    select 1 from public.tenancies where id = new.tenancy_id and property_id = new.property_id) then
    raise exception 'tenancy does not belong to this ledger';
  end if;
  if new.annotates is not null and not exists (
    select 1 from public.evidence_events where id = new.annotates and property_id = new.property_id) then
    raise exception 'annotated event does not belong to this ledger';
  end if;
  if exists (select 1 from unnest(new.document_ids) d(id)
             where not exists (select 1 from public.documents x where x.id = d.id and x.property_id = new.property_id)) then
    raise exception 'document does not belong to this ledger';
  end if;

  new.id := coalesce(new.id, gen_random_uuid());
  new.seq := head_seq + 1;
  new.recorded_at := clock_timestamp();
  new.prev_hash := head_hash;
  if new.occurred_at is null then new.occurred_at := new.recorded_at; end if;
  -- cannot claim something happened in the future
  if new.occurred_at > new.recorded_at + interval '5 minutes' then
    raise exception 'occurred_at cannot be in the future';
  end if;

  select coalesce(string_agg(
           '{"id":' || lp_js(d.id::text) || ',"sha256":' || lp_js(d.server_sha256) ||
           ',"name":' || lp_js(d.original_filename) || ',"size":' || d.size_bytes ||
           ',"mime":' || lp_js(d.mime_type) || '}', ',' order by o.ord), '')
    into files
  from unnest(new.document_ids) with ordinality o(id, ord)
  join public.documents d on d.id = o.id;

  new.canonical :=
    '{"v":1' ||
    ',"ledger":' || lp_js(new.property_id::text) ||
    ',"seq":' || new.seq ||
    ',"id":' || lp_js(new.id::text) ||
    ',"tenancy":' || lp_js(new.tenancy_id::text) ||
    ',"kind":' || lp_js(new.kind) ||
    ',"nature":' || lp_js(new.nature) ||
    ',"occurred_at":' || lp_js(lp_ts(new.occurred_at)) ||
    ',"recorded_at":' || lp_js(lp_ts(new.recorded_at)) ||
    ',"actor":{"type":' || lp_js(new.actor_type) || ',"user":' || lp_js(new.actor_user::text) ||
      ',"label":' || lp_js(new.actor_label) || '}' ||
    ',"title":' || lp_js(new.title) ||
    ',"body":' || lp_js(new.body) ||
    ',"data":' || lp_js(new.data::text) ||
    ',"files":[' || files || ']' ||
    ',"annotates":' || lp_js(new.annotates::text) ||
    ',"prev":' || lp_js(new.prev_hash) ||
    '}';
  new.hash := encode(extensions.digest(convert_to(new.canonical, 'UTF8'), 'sha256'), 'hex');

  update public.properties set ledger_head_seq = new.seq, ledger_head_hash = new.hash
  where id = new.property_id;
  return new;
end $$;
create trigger seal_evidence_event before insert on public.evidence_events
for each row execute function public.seal_evidence_event();

-- Refuse UPDATE always; refuse DELETE unless inside an audited purge.
create or replace function public.protect_evidence()
returns trigger language plpgsql as $$
begin
  -- the only way past this is an audited erasure (purge_workspace / purge_property)
  if coalesce(current_setting('letproof.purge', true), '') = 'on' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if tg_op = 'UPDATE' then raise exception 'evidence records are append-only'; end if;
  raise exception 'evidence records cannot be deleted';
end $$;
create trigger protect_evidence_events before update or delete on public.evidence_events
for each row execute function public.protect_evidence();
create trigger protect_documents before update or delete on public.documents
for each row execute function public.protect_evidence();

-- Internal append helper used by RPCs and triggers.
create or replace function public.append_event(
  p_property uuid, p_tenancy uuid, p_kind text, p_nature text, p_title text, p_body text,
  p_data jsonb, p_docs uuid[], p_occurred timestamptz, p_actor_type text, p_actor_user uuid,
  p_actor_label text, p_annotates uuid default null)
returns public.evidence_events language plpgsql security definer set search_path = public as $$
declare r public.evidence_events;
begin
  insert into public.evidence_events (property_id, tenancy_id, kind, nature, title, body, data, document_ids,
    occurred_at, actor_type, actor_user, actor_label, annotates, workspace_id, seq, recorded_at, canonical, hash)
  values (p_property, p_tenancy, p_kind, p_nature, p_title, coalesce(p_body,''), coalesce(p_data,'{}'),
    coalesce(p_docs,'{}'), p_occurred, p_actor_type, p_actor_user, p_actor_label, p_annotates,
    '00000000-0000-0000-0000-000000000000', 0, now(), '', repeat('0',64))
  returning * into r;
  return r;
end $$;
revoke all on function public.append_event from public, anon, authenticated;

create or replace function public.member_label() returns text
language sql stable security definer set search_path = public as $$
  select coalesce(nullif((select full_name from public.profiles where id = auth.uid()), ''),
                  (select email from auth.users where id = auth.uid()), 'Member')
$$;

-- ---------------------------------------------------------------------------
-- Integrity anchoring (OpenTimestamps). Batches of event hashes -> Merkle root -> calendars.
-- ---------------------------------------------------------------------------
create table public.anchor_batches (
  id uuid primary key default gen_random_uuid(),
  merkle_root text not null unique check (merkle_root ~ '^[0-9a-f]{64}$'),
  leaf_count int not null check (leaf_count > 0),
  created_at timestamptz not null default now(),
  ots_proof bytea,                -- serialized .ots file (may be pending until upgraded)
  calendars text[] not null default '{}',
  status text not null default 'submitted' check (status in ('submitted','pending','confirmed','failed')),
  bitcoin_block_height int,
  last_checked_at timestamptz,
  error text
);
create table public.anchor_proofs (
  event_id uuid primary key references public.evidence_events(id) on delete cascade,
  batch_id uuid not null references public.anchor_batches(id) on delete cascade,
  leaf_index int not null,
  path jsonb not null            -- [{"side":"L"|"R","hash":"..."}] from leaf to root
);
create index on public.anchor_proofs (batch_id);

-- ---------------------------------------------------------------------------
-- Access log: who viewed / downloaded / exported what. Append-only.
-- ---------------------------------------------------------------------------
create table public.access_log (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  property_id uuid references public.properties(id) on delete cascade,
  tenancy_id uuid references public.tenancies(id) on delete cascade,
  actor_type text not null check (actor_type in ('member','tenant','public','system')),
  actor_user uuid,
  actor_label text not null,
  action text not null check (action in ('view_document','download_document','export_bundle','portal_view','verify_bundle','view_delivery')),
  target_type text not null,
  target_id uuid,
  at timestamptz not null default clock_timestamp(),
  ip_hash text
);
create index on public.access_log (property_id, at desc);
create trigger protect_access_log before update or delete on public.access_log
for each row execute function public.protect_evidence();

-- ---------------------------------------------------------------------------
-- Working records (mutable state), every change mirrored into the ledger.
-- ---------------------------------------------------------------------------
create table public.repair_requests (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  tenancy_id uuid references public.tenancies(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 140),
  description text not null default '' check (char_length(description) <= 5000),
  location text not null default '' check (char_length(location) <= 120),
  priority text not null default 'routine' check (priority in ('emergency','urgent','routine')),
  status text not null default 'open' check (status in ('open','acknowledged','scheduled','in_progress','completed','closed')),
  reported_by text not null check (reported_by in ('tenant','member')),
  reported_event uuid references public.evidence_events(id) on delete set null,
  reported_at timestamptz not null default now(),
  acknowledged_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz not null default now()
);
create index on public.repair_requests (property_id, status);

create table public.rent_payments (
  id uuid primary key default gen_random_uuid(),
  tenancy_id uuid not null references public.tenancies(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  amount_pence int not null check (amount_pence > 0),
  paid_on date not null,
  method text not null default 'bank_transfer' check (method in ('bank_transfer','standing_order','cash','card','universal_credit','other')),
  reference text not null default '' check (char_length(reference) <= 140),
  voided_at timestamptz,
  void_reason text,
  event_id uuid references public.evidence_events(id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.rent_payments (tenancy_id, paid_on);

-- Compliance records: the landlord's record of an obligation being met. Rules live in code
-- (src/lib/rules/<jurisdiction>.ts) with official sources; this table stores facts only.
create table public.compliance_records (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties(id) on delete cascade,
  tenancy_id uuid references public.tenancies(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  rule_key text not null check (char_length(rule_key) <= 60),
  done_on date not null,
  expires_on date,
  reference text not null default '' check (char_length(reference) <= 140), -- e.g. certificate number
  details jsonb not null default '{}'::jsonb,   -- e.g. EPC band, defects noted
  document_id uuid references public.documents(id) on delete cascade,
  ai_extracted boolean not null default false,
  event_id uuid references public.evidence_events(id) on delete cascade,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index on public.compliance_records (property_id, rule_key, done_on desc);
create trigger protect_compliance_records before update or delete on public.compliance_records
for each row execute function public.protect_evidence();

-- Document deliveries: what file, to whom, how, and what the server observed.
create table public.deliveries (
  id uuid primary key default gen_random_uuid(),
  tenancy_id uuid not null references public.tenancies(id) on delete cascade,
  property_id uuid not null references public.properties(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  document_id uuid not null references public.documents(id) on delete cascade,
  purpose text not null check (char_length(purpose) between 1 and 120), -- e.g. "Gas safety record copy"
  rule_key text,
  method text not null check (method in ('portal','email','post','hand','other')),
  declared_delivered_at timestamptz,     -- landlord's declaration for offline methods
  made_available_at timestamptz,         -- server time document became visible in portal
  first_opened_at timestamptz,           -- server time tenant first opened it via portal
  acknowledged_at timestamptz,           -- server time tenant pressed "I have received this"
  acknowledged_by text,
  event_id uuid references public.evidence_events(id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.deliveries (tenancy_id);

-- Portal messages between tenant and landlord (each also a ledger event)
create table public.portal_messages (
  id uuid primary key default gen_random_uuid(),
  tenancy_id uuid not null references public.tenancies(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  sender text not null check (sender in ('tenant','member')),
  sender_label text not null,
  body text not null check (char_length(body) between 1 and 5000),
  event_id uuid references public.evidence_events(id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.portal_messages (tenancy_id, created_at);

-- Registered bundles (public verification via code)
create table public.bundles (
  id uuid primary key default gen_random_uuid(),
  code text not null unique default upper(substr(replace(gen_random_uuid()::text,'-',''),1,12)),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  property_id uuid not null references public.properties(id) on delete cascade,
  tenancy_id uuid references public.tenancies(id) on delete cascade,
  purpose text not null check (purpose in ('deposit_dispute','possession','complaint','full_record')),
  event_ids uuid[] not null,
  ledger_head_seq bigint not null,
  ledger_head_hash text not null,
  manifest_sha256 text,
  paid_with text not null check (paid_with in ('plan','credit','free_preview')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.reminder_log (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  digest_date date not null,
  item_count int not null,
  sent_at timestamptz not null default now(),
  unique (user_id, digest_date)
);

create table public.stripe_events (
  id text primary key,
  type text not null,
  received_at timestamptz not null default now()
);

create table public.ai_extractions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  document_id uuid not null references public.documents(id) on delete cascade,
  model text not null,
  result jsonb not null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- Erasure log: records that an erasure happened (the erased content itself is gone).
create table public.erasure_log (
  id bigint generated always as identity primary key,
  scope text not null check (scope in ('property','workspace')),
  target_id uuid not null,
  events_erased int not null,
  documents_erased int not null,
  requested_by uuid,
  at timestamptz not null default now()
);
