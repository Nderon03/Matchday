-- Row Level Security and the RPC write surface.
-- Clients can READ their workspace data through RLS. Every WRITE to evidence goes through a
-- SECURITY DEFINER function so the actor, server time and ledger sealing cannot be forged.

alter table public.profiles enable row level security;
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.properties enable row level security;
alter table public.tenancies enable row level security;
alter table public.tenants enable row level security;
alter table public.rent_changes enable row level security;
alter table public.documents enable row level security;
alter table public.upload_intents enable row level security;
alter table public.evidence_events enable row level security;
alter table public.anchor_batches enable row level security;
alter table public.anchor_proofs enable row level security;
alter table public.access_log enable row level security;
alter table public.repair_requests enable row level security;
alter table public.rent_payments enable row level security;
alter table public.compliance_records enable row level security;
alter table public.deliveries enable row level security;
alter table public.portal_messages enable row level security;
alter table public.bundles enable row level security;
alter table public.reminder_log enable row level security;
alter table public.stripe_events enable row level security;
alter table public.ai_extractions enable row level security;
alter table public.erasure_log enable row level security;

-- Lock down defaults, then grant precisely.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all functions in schema public from anon, authenticated, public;
grant usage on schema public to anon, authenticated;

-- profiles
grant select on public.profiles to authenticated;
grant update (full_name, reminder_emails) on public.profiles to authenticated;
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin());
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- workspaces
grant select on public.workspaces to authenticated;
grant update (name) on public.workspaces to authenticated;
create policy ws_select on public.workspaces for select to authenticated
  using (public.ws_role_rank(id) >= 1 or public.is_admin());
create policy ws_update on public.workspaces for update to authenticated
  using (public.ws_role_rank(id) >= 3) with check (public.ws_role_rank(id) >= 3);

grant select on public.workspace_members to authenticated;
create policy wsm_select on public.workspace_members for select to authenticated
  using (public.ws_role_rank(workspace_id) >= 1);

-- properties: read; edit descriptive fields only. Creation & erasure via RPC.
grant select on public.properties to authenticated;
grant update (nickname, address_line1, address_line2, town, postcode, property_type, has_gas,
  has_combustion_appliance, storeys, is_licensable_hmo, selective_licence_area, archived_at)
  on public.properties to authenticated;
create policy prop_select on public.properties for select to authenticated
  using (public.ws_role_rank(workspace_id) >= 1);
create policy prop_update on public.properties for update to authenticated
  using (public.ws_role_rank(workspace_id) >= 2) with check (public.ws_role_rank(workspace_id) >= 2);

-- tenancies: read; a few operational fields editable; evidence-relevant changes via RPC.
grant select on public.tenancies to authenticated;
grant update (label, rent_due_day) on public.tenancies to authenticated;
create policy ten_select on public.tenancies for select to authenticated
  using (public.ws_role_rank(workspace_id) >= 1);
create policy ten_update on public.tenancies for update to authenticated
  using (public.ws_role_rank(workspace_id) >= 2) with check (public.ws_role_rank(workspace_id) >= 2);

grant select on public.tenants to authenticated;
grant update (email, phone) on public.tenants to authenticated;
create policy tenants_select on public.tenants for select to authenticated
  using (public.ws_role_rank(workspace_id) >= 1);
create policy tenants_update on public.tenants for update to authenticated
  using (public.ws_role_rank(workspace_id) >= 2) with check (public.ws_role_rank(workspace_id) >= 2);

-- read-only tables for members
do $$
declare t text;
begin
  foreach t in array array['rent_changes','documents','evidence_events','repair_requests','rent_payments',
                           'compliance_records','deliveries','portal_messages','bundles','ai_extractions'] loop
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.ws_role_rank(workspace_id) >= 1)', t || '_select', t);
  end loop;
end $$;

-- access log: owners/managers can see who accessed what
grant select on public.access_log to authenticated;
create policy access_log_select on public.access_log for select to authenticated
  using (public.ws_role_rank(workspace_id) >= 2);

-- anchors: roots are not personal data; proofs visible with the event
grant select on public.anchor_batches to anon, authenticated;
create policy anchor_batches_select on public.anchor_batches for select to anon, authenticated using (true);
grant select on public.anchor_proofs to authenticated;
create policy anchor_proofs_select on public.anchor_proofs for select to authenticated
  using (exists (select 1 from public.evidence_events e where e.id = event_id and public.ws_role_rank(e.workspace_id) >= 1));

-- helper usable in RLS
grant execute on function public.ws_role_rank(uuid) to authenticated;
grant execute on function public.is_admin() to authenticated;

-- ---------------------------------------------------------------------------
-- Internal helpers
-- ---------------------------------------------------------------------------
create or replace function public.require_rank(p_workspace uuid, p_min int)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not signed in' using errcode = '28000'; end if;
  if public.ws_role_rank(p_workspace) < p_min then
    raise exception 'not permitted' using errcode = '42501';
  end if;
end $$;

create or replace function public.property_ws(p_property uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select workspace_id from public.properties where id = p_property
$$;

create or replace function public.tenancy_row(p_tenancy uuid)
returns public.tenancies language sql stable security definer set search_path = public as $$
  select * from public.tenancies where id = p_tenancy
$$;

create or replace function public.plan_quota(p_plan text) returns int language sql immutable as $$
  select case p_plan when 'free' then 1 when 'landlord' then 3 when 'portfolio' then 15 else 1 end
$$;

create or replace function public.fmt_gbp(p int) returns text language sql immutable as $$
  select '£' || to_char(p / 100.0, 'FM999,999,990.00')
$$;

-- ---------------------------------------------------------------------------
-- Member RPCs
-- ---------------------------------------------------------------------------
create or replace function public.my_workspace()
returns json language sql stable security definer set search_path = public as $$
  select json_build_object(
    'workspace', row_to_json(w),
    'role', m.role,
    'active_properties', (select count(*) from public.properties p where p.workspace_id = w.id and p.archived_at is null)
  )
  from public.workspace_members m join public.workspaces w on w.id = m.workspace_id
  where m.user_id = auth.uid()
  order by case m.role when 'owner' then 0 else 1 end, w.created_at
  limit 1
$$;

create or replace function public.create_property(
  p_workspace uuid, p_nickname text, p_line1 text, p_line2 text, p_town text, p_postcode text,
  p_type text, p_has_gas boolean, p_has_combustion boolean, p_storeys int, p_hmo boolean, p_selective boolean)
returns public.properties language plpgsql security definer set search_path = public as $$
declare w public.workspaces; r public.properties; n int;
begin
  perform public.require_rank(p_workspace, 2);
  select * into w from public.workspaces where id = p_workspace for update;
  select count(*) into n from public.properties where workspace_id = p_workspace and archived_at is null;
  if n >= w.property_quota then
    raise exception 'PROPERTY_LIMIT: your plan allows % active propert%', w.property_quota,
      case when w.property_quota = 1 then 'y' else 'ies' end using errcode = 'P0001';
  end if;
  insert into public.properties (workspace_id, nickname, address_line1, address_line2, town, postcode,
    property_type, has_gas, has_combustion_appliance, storeys, is_licensable_hmo, selective_licence_area)
  values (p_workspace, coalesce(p_nickname,''), trim(p_line1), coalesce(trim(p_line2),''), trim(p_town),
    upper(trim(p_postcode)), p_type, p_has_gas, p_has_combustion, p_storeys, p_hmo, p_selective)
  returning * into r;
  perform public.append_event(r.id, null, 'ledger_opened', 'system', 'Evidence ledger opened',
    'Ledger for ' || r.address_line1 || ', ' || r.town || ' ' || r.postcode,
    jsonb_build_object('jurisdiction', r.jurisdiction, 'address', jsonb_build_object(
      'line1', r.address_line1, 'line2', r.address_line2, 'town', r.town, 'postcode', r.postcode)),
    '{}', null, 'member', auth.uid(), public.member_label());
  return r;
end $$;

-- Re-activating an archived property counts against the quota.
create or replace function public.check_unarchive()
returns trigger language plpgsql security definer set search_path = public as $$
declare q int; n int;
begin
  if old.archived_at is not null and new.archived_at is null then
    select property_quota into q from public.workspaces where id = new.workspace_id;
    select count(*) into n from public.properties where workspace_id = new.workspace_id and archived_at is null;
    if n >= q then raise exception 'PROPERTY_LIMIT: your plan allows % active properties', q; end if;
  end if;
  return new;
end $$;
create trigger check_unarchive before update of archived_at on public.properties
for each row execute function public.check_unarchive();

create or replace function public.create_tenancy(
  p_property uuid, p_label text, p_start date, p_end date, p_rent_pence int, p_frequency text,
  p_due_day int, p_deposit_pence int, p_deposit_received date, p_deposit_scheme text, p_tenants jsonb)
returns public.tenancies language plpgsql security definer set search_path = public as $$
declare ws uuid; t public.tenancies; x jsonb; names text[] := '{}';
begin
  ws := public.property_ws(p_property);
  perform public.require_rank(ws, 2);
  if jsonb_typeof(p_tenants) <> 'array' or jsonb_array_length(p_tenants) = 0 then
    raise exception 'at least one tenant is required';
  end if;
  insert into public.tenancies (property_id, workspace_id, label, start_date, end_date, status, rent_amount_pence,
    rent_frequency, rent_due_day, deposit_amount_pence, deposit_received_on, deposit_scheme)
  values (p_property, ws, coalesce(p_label,''), p_start, p_end,
    case when p_start > current_date then 'upcoming' else 'active' end,
    p_rent_pence, p_frequency, p_due_day, coalesce(p_deposit_pence,0), p_deposit_received, p_deposit_scheme)
  returning * into t;
  for x in select * from jsonb_array_elements(p_tenants) loop
    insert into public.tenants (tenancy_id, workspace_id, full_name, email, phone)
    values (t.id, ws, trim(x->>'full_name'), nullif(trim(x->>'email'),''), nullif(trim(x->>'phone'),''));
    names := names || trim(x->>'full_name');
  end loop;
  perform public.append_event(p_property, t.id, 'tenancy_started', 'original',
    'Tenancy recorded: ' || array_to_string(names, ', '),
    'Start ' || to_char(p_start, 'DD Mon YYYY') || '. Rent ' || public.fmt_gbp(p_rent_pence) || ' ' || p_frequency ||
      case when coalesce(p_deposit_pence,0) > 0 then '. Deposit ' || public.fmt_gbp(p_deposit_pence) else '' end || '.',
    jsonb_build_object('start_date', p_start, 'end_date', p_end, 'rent_pence', p_rent_pence, 'frequency', p_frequency,
      'due_day', p_due_day, 'deposit_pence', coalesce(p_deposit_pence,0), 'deposit_received_on', p_deposit_received,
      'deposit_scheme', p_deposit_scheme, 'tenants', to_jsonb(names)),
    '{}', p_start::timestamptz, 'member', auth.uid(), public.member_label());
  return t;
end $$;

create or replace function public.update_deposit(p_tenancy uuid, p_amount int, p_received date, p_scheme text, p_note text)
returns public.tenancies language plpgsql security definer set search_path = public as $$
declare t public.tenancies;
begin
  t := public.tenancy_row(p_tenancy);
  perform public.require_rank(t.workspace_id, 2);
  update public.tenancies set deposit_amount_pence = p_amount, deposit_received_on = p_received, deposit_scheme = p_scheme
  where id = p_tenancy returning * into t;
  perform public.append_event(t.property_id, t.id, 'note', 'original', 'Deposit details recorded',
    coalesce(p_note,''), jsonb_build_object('deposit_pence', p_amount, 'received_on', p_received, 'scheme', p_scheme),
    '{}', null, 'member', auth.uid(), public.member_label());
  return t;
end $$;

create or replace function public.end_tenancy(p_tenancy uuid, p_end date, p_note text)
returns public.tenancies language plpgsql security definer set search_path = public as $$
declare t public.tenancies;
begin
  t := public.tenancy_row(p_tenancy);
  perform public.require_rank(t.workspace_id, 2);
  if p_end < t.start_date then raise exception 'end date is before start date'; end if;
  update public.tenancies set end_date = p_end, status = 'ended' where id = p_tenancy returning * into t;
  perform public.append_event(t.property_id, t.id, 'tenancy_ended', 'original', 'Tenancy ended',
    coalesce(p_note,''), jsonb_build_object('end_date', p_end), '{}', least(p_end::timestamptz, now()),
    'member', auth.uid(), public.member_label());
  return t;
end $$;

-- General evidence capture by a member
create or replace function public.record_event(
  p_property uuid, p_tenancy uuid, p_kind text, p_title text, p_body text, p_data jsonb,
  p_docs uuid[], p_occurred timestamptz)
returns public.evidence_events language plpgsql security definer set search_path = public as $$
declare ws uuid;
begin
  ws := public.property_ws(p_property);
  perform public.require_rank(ws, 2);
  if p_kind not in ('note','communication','inspection','contractor_visit','notice_served') then
    raise exception 'unsupported kind %', p_kind;
  end if;
  return public.append_event(p_property, p_tenancy, p_kind, 'original', p_title, p_body, p_data, p_docs,
    p_occurred, 'member', auth.uid(), public.member_label());
end $$;

create or replace function public.annotate_event(p_event uuid, p_type text, p_body text)
returns public.evidence_events language plpgsql security definer set search_path = public as $$
declare e public.evidence_events;
begin
  select * into e from public.evidence_events where id = p_event;
  if not found then raise exception 'event not found'; end if;
  perform public.require_rank(e.workspace_id, 2);
  if p_type not in ('context','correction','follow_up') then raise exception 'bad annotation type'; end if;
  return public.append_event(e.property_id, e.tenancy_id, 'annotation', 'annotation',
    initcap(replace(p_type,'_',' ')) || ' on #' || e.seq || ': ' || left(e.title, 120), p_body,
    jsonb_build_object('annotation_type', p_type, 'annotates_seq', e.seq, 'annotates_hash', e.hash),
    '{}', null, 'member', auth.uid(), public.member_label(), e.id);
end $$;

create or replace function public.report_repair(
  p_property uuid, p_tenancy uuid, p_title text, p_description text, p_location text, p_priority text,
  p_docs uuid[], p_occurred timestamptz)
returns public.repair_requests language plpgsql security definer set search_path = public as $$
declare ws uuid; ev public.evidence_events; r public.repair_requests;
begin
  ws := public.property_ws(p_property);
  perform public.require_rank(ws, 2);
  insert into public.repair_requests (property_id, tenancy_id, workspace_id, title, description, location, priority,
    reported_by, reported_at)
  values (p_property, p_tenancy, ws, p_title, coalesce(p_description,''), coalesce(p_location,''), p_priority,
    'member', coalesce(p_occurred, now()))
  returning * into r;
  ev := public.append_event(p_property, p_tenancy, 'repair_reported', 'original', 'Repair logged: ' || p_title,
    coalesce(p_description,''), jsonb_build_object('repair_id', r.id, 'priority', p_priority, 'location', p_location,
    'reported_by', 'member'), p_docs, p_occurred, 'member', auth.uid(), public.member_label());
  update public.repair_requests set reported_event = ev.id where id = r.id returning * into r;
  return r;
end $$;

create or replace function public.update_repair_status(p_repair uuid, p_status text, p_note text, p_docs uuid[], p_occurred timestamptz)
returns public.repair_requests language plpgsql security definer set search_path = public as $$
declare r public.repair_requests; prev text;
begin
  select * into r from public.repair_requests where id = p_repair for update;
  if not found then raise exception 'repair not found'; end if;
  perform public.require_rank(r.workspace_id, 2);
  prev := r.status;
  update public.repair_requests set status = p_status, updated_at = now(),
    acknowledged_at = case when acknowledged_at is null and p_status <> 'open' then coalesce(p_occurred, now()) else acknowledged_at end,
    completed_at = case when p_status in ('completed') then coalesce(p_occurred, now()) else completed_at end
  where id = p_repair returning * into r;
  if p_status not in ('acknowledged','scheduled','in_progress','completed','closed','open') then
    raise exception 'bad status';
  end if;
  perform public.append_event(r.property_id, r.tenancy_id, 'repair_status', 'original', 'Repair ' || replace(p_status,'_',' ') || ': ' || r.title, coalesce(p_note,''),
    jsonb_build_object('repair_id', r.id, 'from', prev, 'to', p_status), p_docs, p_occurred,
    'member', auth.uid(), public.member_label());
  return r;
end $$;

create or replace function public.record_rent_payment(p_tenancy uuid, p_amount int, p_paid_on date, p_method text, p_reference text)
returns public.rent_payments language plpgsql security definer set search_path = public as $$
declare t public.tenancies; ev public.evidence_events; p public.rent_payments;
begin
  t := public.tenancy_row(p_tenancy);
  perform public.require_rank(t.workspace_id, 2);
  if p_paid_on > current_date then raise exception 'payment date cannot be in the future'; end if;
  insert into public.rent_payments (tenancy_id, workspace_id, amount_pence, paid_on, method, reference)
  values (p_tenancy, t.workspace_id, p_amount, p_paid_on, p_method, coalesce(p_reference,'')) returning * into p;
  ev := public.append_event(t.property_id, t.id, 'rent_payment', 'original',
    'Rent received: ' || public.fmt_gbp(p_amount), coalesce(p_reference,''),
    jsonb_build_object('payment_id', p.id, 'amount_pence', p_amount, 'paid_on', p_paid_on, 'method', p_method),
    '{}', p_paid_on::timestamptz, 'member', auth.uid(), public.member_label());
  update public.rent_payments set event_id = ev.id where id = p.id returning * into p;
  return p;
end $$;

create or replace function public.void_rent_payment(p_payment uuid, p_reason text)
returns public.rent_payments language plpgsql security definer set search_path = public as $$
declare p public.rent_payments; t public.tenancies;
begin
  select * into p from public.rent_payments where id = p_payment for update;
  if not found then raise exception 'payment not found'; end if;
  perform public.require_rank(p.workspace_id, 2);
  if p.voided_at is not null then raise exception 'already voided'; end if;
  if coalesce(trim(p_reason),'') = '' then raise exception 'a reason is required'; end if;
  t := public.tenancy_row(p.tenancy_id);
  update public.rent_payments set voided_at = now(), void_reason = p_reason where id = p_payment returning * into p;
  perform public.append_event(t.property_id, t.id, 'rent_payment_voided', 'original',
    'Payment entry voided: ' || public.fmt_gbp(p.amount_pence) || ' on ' || to_char(p.paid_on,'DD Mon YYYY'), p_reason,
    jsonb_build_object('payment_id', p.id), '{}', null, 'member', auth.uid(), public.member_label(), p.event_id);
  return p;
end $$;

create or replace function public.add_rent_change(p_tenancy uuid, p_effective date, p_amount int, p_note text, p_docs uuid[])
returns public.rent_changes language plpgsql security definer set search_path = public as $$
declare t public.tenancies; c public.rent_changes;
begin
  t := public.tenancy_row(p_tenancy);
  perform public.require_rank(t.workspace_id, 2);
  if p_effective < t.start_date then raise exception 'effective date is before the tenancy started'; end if;
  insert into public.rent_changes (tenancy_id, workspace_id, effective_from, amount_pence)
  values (p_tenancy, t.workspace_id, p_effective, p_amount) returning * into c;
  perform public.append_event(t.property_id, t.id, 'rent_due_changed', 'original',
    'Rent changes to ' || public.fmt_gbp(p_amount) || ' from ' || to_char(p_effective,'DD Mon YYYY'), coalesce(p_note,''),
    jsonb_build_object('effective_from', p_effective, 'amount_pence', p_amount), p_docs, null,
    'member', auth.uid(), public.member_label());
  return c;
end $$;

create or replace function public.record_compliance(
  p_property uuid, p_tenancy uuid, p_rule text, p_title text, p_done date, p_expires date, p_reference text,
  p_details jsonb, p_document uuid, p_ai boolean)
returns public.compliance_records language plpgsql security definer set search_path = public as $$
declare ws uuid; ev public.evidence_events; c public.compliance_records;
begin
  ws := public.property_ws(p_property);
  perform public.require_rank(ws, 2);
  if p_done > current_date then raise exception 'completion date cannot be in the future'; end if;
  if p_expires is not null and p_expires < p_done then raise exception 'expiry is before completion'; end if;
  ev := public.append_event(p_property, p_tenancy, 'compliance_recorded', 'original', p_title,
    coalesce(p_reference,''), jsonb_build_object('rule', p_rule, 'done_on', p_done, 'expires_on', p_expires,
      'reference', p_reference, 'details', coalesce(p_details,'{}'), 'ai_assisted', coalesce(p_ai,false)),
    case when p_document is null then '{}'::uuid[] else array[p_document] end, p_done::timestamptz,
    'member', auth.uid(), public.member_label());
  insert into public.compliance_records (property_id, tenancy_id, workspace_id, rule_key, done_on, expires_on, reference,
    details, document_id, ai_extracted, event_id, created_by)
  values (p_property, p_tenancy, ws, p_rule, p_done, p_expires, coalesce(p_reference,''), coalesce(p_details,'{}'),
    p_document, coalesce(p_ai,false), ev.id, auth.uid())
  returning * into c;
  return c;
end $$;

create or replace function public.create_delivery(
  p_tenancy uuid, p_document uuid, p_purpose text, p_rule text, p_method text, p_declared timestamptz, p_note text)
returns public.deliveries language plpgsql security definer set search_path = public as $$
declare t public.tenancies; d public.documents; ev public.evidence_events; r public.deliveries;
begin
  t := public.tenancy_row(p_tenancy);
  perform public.require_rank(t.workspace_id, 2);
  select * into d from public.documents where id = p_document and property_id = t.property_id;
  if not found then raise exception 'document not found for this property'; end if;
  if p_method <> 'portal' and p_declared is null then raise exception 'say when it was delivered'; end if;
  insert into public.deliveries (tenancy_id, property_id, workspace_id, document_id, purpose, rule_key, method,
    declared_delivered_at, made_available_at)
  values (t.id, t.property_id, t.workspace_id, d.id, p_purpose, p_rule, p_method, p_declared,
    case when p_method = 'portal' then clock_timestamp() end)
  returning * into r;
  ev := public.append_event(t.property_id, t.id, 'document_delivered', 'original',
    case when p_method = 'portal' then 'Made available in tenant portal: ' else 'Delivery recorded (' || p_method || '): ' end || p_purpose,
    coalesce(p_note,''), jsonb_build_object('delivery_id', r.id, 'method', p_method, 'rule', p_rule,
      'declared_delivered_at', p_declared, 'document_sha256', d.server_sha256),
    array[d.id], coalesce(p_declared, null), 'member', auth.uid(), public.member_label());
  update public.deliveries set event_id = ev.id where id = r.id returning * into r;
  return r;
end $$;

create or replace function public.send_portal_message(p_tenancy uuid, p_body text)
returns public.portal_messages language plpgsql security definer set search_path = public as $$
declare t public.tenancies; ev public.evidence_events; m public.portal_messages; lbl text;
begin
  t := public.tenancy_row(p_tenancy);
  perform public.require_rank(t.workspace_id, 2);
  lbl := public.member_label();
  ev := public.append_event(t.property_id, t.id, 'communication', 'original', 'Portal message from ' || lbl,
    p_body, jsonb_build_object('channel','portal','direction','to_tenant'), '{}', null, 'member', auth.uid(), lbl);
  insert into public.portal_messages (tenancy_id, workspace_id, sender, sender_label, body, event_id)
  values (t.id, t.workspace_id, 'member', lbl, p_body, ev.id) returning * into m;
  return m;
end $$;

create or replace function public.rotate_portal_token(p_tenancy uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare t public.tenancies; tok uuid := gen_random_uuid();
begin
  t := public.tenancy_row(p_tenancy);
  perform public.require_rank(t.workspace_id, 2);
  update public.tenancies set portal_token = tok where id = p_tenancy;
  perform public.append_event(t.property_id, t.id, 'note', 'system', 'Tenant portal link replaced',
    'The previous portal link no longer works.', '{}', '{}', null, 'member', auth.uid(), public.member_label());
  return tok;
end $$;

create or replace function public.set_portal_enabled(p_tenancy uuid, p_enabled boolean)
returns void language plpgsql security definer set search_path = public as $$
declare t public.tenancies;
begin
  t := public.tenancy_row(p_tenancy);
  perform public.require_rank(t.workspace_id, 2);
  update public.tenancies set portal_enabled = p_enabled where id = p_tenancy;
  perform public.append_event(t.property_id, t.id, 'note', 'system',
    case when p_enabled then 'Tenant portal enabled' else 'Tenant portal disabled' end, '', '{}', '{}', null,
    'member', auth.uid(), public.member_label());
end $$;

create or replace function public.log_access(p_property uuid, p_tenancy uuid, p_action text, p_target_type text, p_target uuid)
returns void language plpgsql security definer set search_path = public as $$
declare ws uuid;
begin
  ws := public.property_ws(p_property);
  perform public.require_rank(ws, 1);
  insert into public.access_log (workspace_id, property_id, tenancy_id, actor_type, actor_user, actor_label, action, target_type, target_id)
  values (ws, p_property, p_tenancy, 'member', auth.uid(), public.member_label(), p_action, p_target_type, p_target);
end $$;

-- Recompute every hash and link in a ledger. Returns the first problem found, if any.
create or replace function public.ledger_check(p_property uuid)
returns json language plpgsql stable security definer set search_path = public, extensions as $$
declare e record; prev text := null; expected bigint := 1; n int := 0; head public.properties;
begin
  select * into head from public.properties where id = p_property;
  if not found then raise exception 'not found'; end if;
  for e in select * from public.evidence_events where property_id = p_property order by seq loop
    if e.seq <> expected then
      return json_build_object('ok', false, 'events', n, 'problem', 'sequence gap before #' || e.seq);
    end if;
    if encode(digest(convert_to(e.canonical,'UTF8'),'sha256'),'hex') <> e.hash then
      return json_build_object('ok', false, 'events', n, 'problem', 'hash mismatch at #' || e.seq);
    end if;
    if e.prev_hash is distinct from prev or (e.canonical::json->>'prev') is distinct from prev then
      return json_build_object('ok', false, 'events', n, 'problem', 'broken link at #' || e.seq);
    end if;
    -- the columns people read must say exactly what was sealed
    if (e.canonical::json->>'title') is distinct from e.title
       or (e.canonical::json->>'body') is distinct from e.body
       or (e.canonical::json->>'kind') is distinct from e.kind
       or (e.canonical::json->>'nature') is distinct from e.nature
       or (e.canonical::json->>'id') is distinct from e.id::text
       or (e.canonical::json->>'tenancy') is distinct from e.tenancy_id::text
       or (e.canonical::json->>'occurred_at') is distinct from public.lp_ts(e.occurred_at)
       or (e.canonical::json->>'recorded_at') is distinct from public.lp_ts(e.recorded_at)
       or (e.canonical::json->'actor'->>'label') is distinct from e.actor_label
       or (e.canonical::json->>'data') is distinct from e.data::text then
      return json_build_object('ok', false, 'events', n, 'problem', 'stored fields differ from the sealed record at #' || e.seq);
    end if;
    prev := e.hash; expected := expected + 1; n := n + 1;
  end loop;
  if n <> head.ledger_head_seq or prev is distinct from head.ledger_head_hash then
    return json_build_object('ok', false, 'events', n, 'problem', 'ledger head does not match last event');
  end if;
  return json_build_object('ok', true, 'events', n, 'head_hash', prev, 'checked_at', now());
end $$;

create or replace function public.verify_ledger(p_property uuid)
returns json language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_rank(public.property_ws(p_property), 1);
  return public.ledger_check(p_property);
end $$;

-- Bundle registration with entitlement. Free plan: needs a purchased credit.
create or replace function public.register_bundle(p_property uuid, p_tenancy uuid, p_purpose text, p_event_ids uuid[])
returns public.bundles language plpgsql security definer set search_path = public as $$
declare ws public.workspaces; prop public.properties; b public.bundles; paid text; cnt int;
begin
  select * into prop from public.properties where id = p_property;
  perform public.require_rank(prop.workspace_id, 2);
  select * into ws from public.workspaces where id = prop.workspace_id for update;
  select count(*) into cnt from public.evidence_events where id = any(p_event_ids) and property_id = p_property;
  if cnt <> coalesce(array_length(p_event_ids,1),0) or cnt = 0 then raise exception 'events must belong to this ledger'; end if;
  if ws.plan <> 'free' or ws.comped then paid := 'plan';
  elsif ws.bundle_credits > 0 then
    update public.workspaces set bundle_credits = bundle_credits - 1 where id = ws.id; paid := 'credit';
  else
    raise exception 'BUNDLE_LOCKED: a bundle pass or paid plan is needed to export a verifiable bundle' using errcode = 'P0001';
  end if;
  insert into public.bundles (workspace_id, property_id, tenancy_id, purpose, event_ids, ledger_head_seq, ledger_head_hash,
    paid_with, created_by)
  values (ws.id, p_property, p_tenancy, p_purpose, p_event_ids, prop.ledger_head_seq, prop.ledger_head_hash, paid, auth.uid())
  returning * into b;
  perform public.append_event(p_property, p_tenancy, 'bundle_exported', 'system',
    'Evidence bundle exported (' || replace(p_purpose,'_',' ') || ')',
    'Bundle code ' || b.code || ' covering ' || cnt || ' events.',
    jsonb_build_object('bundle_id', b.id, 'code', b.code, 'purpose', p_purpose, 'event_count', cnt,
      'ledger_head_seq', prop.ledger_head_seq, 'ledger_head_hash', prop.ledger_head_hash),
    '{}', null, 'member', auth.uid(), public.member_label());
  insert into public.access_log (workspace_id, property_id, tenancy_id, actor_type, actor_user, actor_label, action, target_type, target_id)
  values (ws.id, p_property, p_tenancy, 'member', auth.uid(), public.member_label(), 'export_bundle', 'bundle', b.id);
  return b;
end $$;

create or replace function public.set_bundle_manifest(p_bundle uuid, p_sha256 text)
returns void language plpgsql security definer set search_path = public as $$
declare b public.bundles;
begin
  select * into b from public.bundles where id = p_bundle;
  perform public.require_rank(b.workspace_id, 2);
  if b.manifest_sha256 is not null then raise exception 'manifest already registered'; end if;
  if p_sha256 !~ '^[0-9a-f]{64}$' then raise exception 'bad hash'; end if;
  update public.bundles set manifest_sha256 = p_sha256 where id = p_bundle;
end $$;

-- Erasure (UK GDPR). Owner only. Storage objects are removed by the calling server function first.
create or replace function public.purge_property(p_property uuid, p_confirm text)
returns json language plpgsql security definer set search_path = public as $$
declare prop public.properties; ne int; nd int;
begin
  select * into prop from public.properties where id = p_property;
  if not found then raise exception 'not found'; end if;
  if auth.role() <> 'service_role' then perform public.require_rank(prop.workspace_id, 3); end if;
  if p_confirm is distinct from prop.postcode then raise exception 'confirmation does not match postcode'; end if;
  select count(*) into ne from public.evidence_events where property_id = p_property;
  select count(*) into nd from public.documents where property_id = p_property;
  perform set_config('letproof.purge', 'on', true);
  delete from public.properties where id = p_property;
  perform set_config('letproof.purge', 'off', true);
  insert into public.erasure_log (scope, target_id, events_erased, documents_erased, requested_by)
  values ('property', p_property, ne, nd, auth.uid());
  return json_build_object('events_erased', ne, 'documents_erased', nd);
end $$;

create or replace function public.purge_workspace(p_workspace uuid)
returns json language plpgsql security definer set search_path = public as $$
declare ne int; nd int;
begin
  if auth.role() <> 'service_role' then raise exception 'not permitted'; end if;
  select count(*) into ne from public.evidence_events where workspace_id = p_workspace;
  select count(*) into nd from public.documents where workspace_id = p_workspace;
  perform set_config('letproof.purge', 'on', true);
  delete from public.workspaces where id = p_workspace;
  perform set_config('letproof.purge', 'off', true);
  insert into public.erasure_log (scope, target_id, events_erased, documents_erased, requested_by)
  values ('workspace', p_workspace, ne, nd, null);
  return json_build_object('events_erased', ne, 'documents_erased', nd);
end $$;

-- ---------------------------------------------------------------------------
-- Tenant portal (anonymous, authorised by the unguessable tenancy token)
-- ---------------------------------------------------------------------------
create or replace function public.portal_tenancy(p_token uuid)
returns public.tenancies language plpgsql stable security definer set search_path = public as $$
declare t public.tenancies;
begin
  select * into t from public.tenancies where portal_token = p_token and portal_enabled;
  if not found then raise exception 'PORTAL_NOT_FOUND' using errcode = 'P0002'; end if;
  return t;
end $$;

create or replace function public.portal_get(p_token uuid)
returns json language plpgsql security definer set search_path = public as $$
declare t public.tenancies; p public.properties; res json; last_view timestamptz;
begin
  t := public.portal_tenancy(p_token);
  select * into p from public.properties where id = t.property_id;
  select max(at) into last_view from public.access_log where tenancy_id = t.id and action = 'portal_view';
  if last_view is null or last_view < now() - interval '10 minutes' then
    insert into public.access_log (workspace_id, property_id, tenancy_id, actor_type, actor_label, action, target_type, target_id)
    values (t.workspace_id, t.property_id, t.id, 'tenant', 'Tenant portal', 'portal_view', 'tenancy', t.id);
  end if;
  select json_build_object(
    'tenancy', json_build_object('id', t.id, 'start_date', t.start_date, 'end_date', t.end_date, 'status', t.status),
    'property', json_build_object('line1', p.address_line1, 'town', p.town, 'postcode', p.postcode),
    'landlord', (select name from public.workspaces where id = t.workspace_id),
    'tenants', (select coalesce(json_agg(full_name order by created_at), '[]') from public.tenants where tenancy_id = t.id),
    'repairs', (select coalesce(json_agg(json_build_object('id', r.id, 'title', r.title, 'description', r.description,
        'location', r.location, 'priority', r.priority, 'status', r.status, 'reported_by', r.reported_by,
        'reported_at', r.reported_at, 'acknowledged_at', r.acknowledged_at, 'completed_at', r.completed_at,
        'updates', (select coalesce(json_agg(json_build_object('at', e.recorded_at, 'title', e.title, 'body', e.body,
            'seq', e.seq, 'hash', e.hash) order by e.seq), '[]')
          from public.evidence_events e where e.property_id = t.property_id and e.data->>'repair_id' = r.id::text))
        order by r.reported_at desc), '[]')
      from public.repair_requests r where r.tenancy_id = t.id),
    'deliveries', (select coalesce(json_agg(json_build_object('id', d.id, 'purpose', d.purpose, 'method', d.method,
        'filename', doc.original_filename, 'sha256', doc.server_sha256, 'size', doc.size_bytes,
        'made_available_at', d.made_available_at, 'first_opened_at', d.first_opened_at,
        'acknowledged_at', d.acknowledged_at, 'acknowledged_by', d.acknowledged_by) order by d.created_at desc), '[]')
      from public.deliveries d join public.documents doc on doc.id = d.document_id
      where d.tenancy_id = t.id and d.method = 'portal'),
    'messages', (select coalesce(json_agg(json_build_object('id', m.id, 'sender', m.sender, 'sender_label', m.sender_label,
        'body', m.body, 'created_at', m.created_at) order by m.created_at), '[]')
      from public.portal_messages m where m.tenancy_id = t.id),
    'receipts', (select coalesce(json_agg(json_build_object('seq', e.seq, 'hash', e.hash, 'title', e.title,
        'recorded_at', e.recorded_at, 'kind', e.kind) order by e.seq desc), '[]')
      from public.evidence_events e where e.tenancy_id = t.id and e.actor_type = 'tenant')
  ) into res;
  return res;
end $$;

create or replace function public.portal_tenant_label(t public.tenancies, p_name text)
returns text language plpgsql stable security definer set search_path = public as $$
begin
  if p_name is null or not exists (select 1 from public.tenants where tenancy_id = t.id and full_name = p_name) then
    raise exception 'choose your name from the list';
  end if;
  return p_name || ' (tenant, via portal)';
end $$;

create or replace function public.portal_report_repair(p_token uuid, p_name text, p_title text, p_description text,
  p_location text, p_priority text, p_docs uuid[])
returns json language plpgsql security definer set search_path = public as $$
declare t public.tenancies; lbl text; r public.repair_requests; ev public.evidence_events;
begin
  t := public.portal_tenancy(p_token);
  lbl := public.portal_tenant_label(t, p_name);
  if (select count(*) from public.repair_requests where tenancy_id = t.id and reported_by = 'tenant'
      and reported_at > now() - interval '1 day') >= 10 then
    raise exception 'too many reports today, please message your landlord instead';
  end if;
  if exists (select 1 from unnest(coalesce(p_docs,'{}')) d(id) where not exists
      (select 1 from public.documents x where x.id = d.id and x.tenancy_id = t.id and x.uploaded_by_type = 'tenant')) then
    raise exception 'attachment not found';
  end if;
  insert into public.repair_requests (property_id, tenancy_id, workspace_id, title, description, location, priority, reported_by)
  values (t.property_id, t.id, t.workspace_id, p_title, coalesce(p_description,''), coalesce(p_location,''), p_priority, 'tenant')
  returning * into r;
  ev := public.append_event(t.property_id, t.id, 'repair_reported', 'original', 'Repair reported by tenant: ' || p_title,
    coalesce(p_description,''), jsonb_build_object('repair_id', r.id, 'priority', p_priority, 'location', p_location,
    'reported_by','tenant'), p_docs, null, 'tenant', null, lbl);
  update public.repair_requests set reported_event = ev.id where id = r.id;
  return json_build_object('repair_id', r.id, 'seq', ev.seq, 'hash', ev.hash, 'recorded_at', ev.recorded_at);
end $$;

create or replace function public.portal_send_message(p_token uuid, p_name text, p_body text, p_docs uuid[])
returns json language plpgsql security definer set search_path = public as $$
declare t public.tenancies; lbl text; ev public.evidence_events;
begin
  t := public.portal_tenancy(p_token);
  lbl := public.portal_tenant_label(t, p_name);
  if (select count(*) from public.portal_messages where tenancy_id = t.id and sender = 'tenant'
      and created_at > now() - interval '1 day') >= 50 then raise exception 'message limit reached for today'; end if;
  if exists (select 1 from unnest(coalesce(p_docs,'{}')) d(id) where not exists
      (select 1 from public.documents x where x.id = d.id and x.tenancy_id = t.id and x.uploaded_by_type = 'tenant')) then
    raise exception 'attachment not found';
  end if;
  ev := public.append_event(t.property_id, t.id, 'communication', 'original', 'Portal message from ' || p_name,
    p_body, jsonb_build_object('channel','portal','direction','from_tenant'), p_docs, null, 'tenant', null, lbl);
  insert into public.portal_messages (tenancy_id, workspace_id, sender, sender_label, body, event_id)
  values (t.id, t.workspace_id, 'tenant', p_name, p_body, ev.id);
  return json_build_object('seq', ev.seq, 'hash', ev.hash, 'recorded_at', ev.recorded_at);
end $$;

-- Called by the server function that signs the download URL, so "opened" is observed server-side.
create or replace function public.portal_mark_opened(p_token uuid, p_delivery uuid)
returns json language plpgsql security definer set search_path = public as $$
declare t public.tenancies; d public.deliveries; doc public.documents;
begin
  t := public.portal_tenancy(p_token);
  select * into d from public.deliveries where id = p_delivery and tenancy_id = t.id and method = 'portal' for update;
  if not found then raise exception 'not found'; end if;
  select * into doc from public.documents where id = d.document_id;
  insert into public.access_log (workspace_id, property_id, tenancy_id, actor_type, actor_label, action, target_type, target_id)
  values (t.workspace_id, t.property_id, t.id, 'tenant', 'Tenant portal', 'view_delivery', 'delivery', d.id);
  if d.first_opened_at is null then
    update public.deliveries set first_opened_at = clock_timestamp() where id = d.id;
    perform public.append_event(t.property_id, t.id, 'delivery_opened', 'system',
      'Tenant portal: document first opened — ' || d.purpose,
      'Recorded by the server when the document was first downloaded through the tenant portal link.',
      jsonb_build_object('delivery_id', d.id, 'document_sha256', doc.server_sha256), '{}', null, 'system', null, 'Letproof server');
  end if;
  return json_build_object('storage_path', doc.storage_path, 'filename', doc.original_filename, 'mime', doc.mime_type);
end $$;

create or replace function public.portal_acknowledge(p_token uuid, p_delivery uuid, p_name text)
returns json language plpgsql security definer set search_path = public as $$
declare t public.tenancies; d public.deliveries; lbl text; ev public.evidence_events; doc public.documents;
begin
  t := public.portal_tenancy(p_token);
  lbl := public.portal_tenant_label(t, p_name);
  select * into d from public.deliveries where id = p_delivery and tenancy_id = t.id and method = 'portal' for update;
  if not found then raise exception 'not found'; end if;
  if d.first_opened_at is null then raise exception 'please open the document before confirming you received it'; end if;
  if d.acknowledged_at is not null then raise exception 'already confirmed'; end if;
  select * into doc from public.documents where id = d.document_id;
  update public.deliveries set acknowledged_at = clock_timestamp(), acknowledged_by = p_name where id = d.id;
  ev := public.append_event(t.property_id, t.id, 'delivery_acknowledged', 'original',
    'Tenant confirmed receipt: ' || d.purpose, p_name || ' pressed "I have received this document" in the tenant portal.',
    jsonb_build_object('delivery_id', d.id, 'document_sha256', doc.server_sha256), '{}', null, 'tenant', null, lbl);
  return json_build_object('seq', ev.seq, 'hash', ev.hash, 'recorded_at', ev.recorded_at);
end $$;

-- ---------------------------------------------------------------------------
-- Public verification (no account). Reveals integrity metadata only, never content.
-- ---------------------------------------------------------------------------
create or replace function public.public_verify_bundle(p_code text)
returns json language plpgsql security definer set search_path = public as $$
declare b public.bundles; p public.properties; res json;
begin
  select * into b from public.bundles where code = upper(trim(p_code));
  if not found then return json_build_object('found', false); end if;
  select * into p from public.properties where id = b.property_id;
  insert into public.access_log (workspace_id, property_id, tenancy_id, actor_type, actor_label, action, target_type, target_id)
  values (b.workspace_id, b.property_id, b.tenancy_id, 'public', 'Public verifier', 'verify_bundle', 'bundle', b.id);
  select json_build_object(
    'found', true, 'code', b.code, 'purpose', b.purpose, 'created_at', b.created_at,
    'area', p.town || ' ' || split_part(p.postcode, ' ', 1),
    'manifest_sha256', b.manifest_sha256,
    'ledger_head_seq', b.ledger_head_seq, 'ledger_head_hash', b.ledger_head_hash,
    'ledger_intact', (public.ledger_check(b.property_id)->>'ok')::boolean,
    'events', (select coalesce(json_agg(json_build_object('seq', e.seq, 'hash', e.hash, 'recorded_at', e.recorded_at,
        'anchor', case when ab.id is null then null else json_build_object('root', ab.merkle_root, 'status', ab.status,
           'block', ab.bitcoin_block_height, 'anchored_at', ab.created_at) end) order by e.seq), '[]')
      from public.evidence_events e
      left join public.anchor_proofs ap on ap.event_id = e.id
      left join public.anchor_batches ab on ab.id = ap.batch_id
      where e.id = any(b.event_ids))
  ) into res;
  return res;
end $$;

-- ---------------------------------------------------------------------------
-- Admin
-- ---------------------------------------------------------------------------
create or replace function public.admin_stats()
returns json language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not permitted' using errcode = '42501'; end if;
  return json_build_object(
    'users', (select count(*) from auth.users),
    'signups_7d', (select count(*) from auth.users where created_at > now() - interval '7 days'),
    'signups_30d', (select count(*) from auth.users where created_at > now() - interval '30 days'),
    'workspaces_by_plan', (select coalesce(json_object_agg(plan, n), '{}') from (select plan, count(*) n from public.workspaces group by plan) x),
    'active_subscriptions', (select count(*) from public.workspaces where subscription_status in ('active','trialing')),
    'properties', (select count(*) from public.properties where archived_at is null),
    'tenancies_active', (select count(*) from public.tenancies where status = 'active'),
    'events', (select count(*) from public.evidence_events),
    'events_7d', (select count(*) from public.evidence_events where recorded_at > now() - interval '7 days'),
    'documents', (select count(*) from public.documents),
    'storage_bytes', (select coalesce(sum(size_bytes),0) from public.documents),
    'bundles', (select count(*) from public.bundles),
    'open_repairs', (select count(*) from public.repair_requests where status not in ('completed','closed')),
    'anchors', (select json_build_object('confirmed', count(*) filter (where status='confirmed'),
        'pending', count(*) filter (where status in ('submitted','pending')),
        'failed', count(*) filter (where status='failed'),
        'last', max(created_at)) from public.anchor_batches),
    'unanchored_events', (select count(*) from public.evidence_events e where not exists (select 1 from public.anchor_proofs ap where ap.event_id = e.id)),
    'stripe_events_7d', (select count(*) from public.stripe_events where received_at > now() - interval '7 days')
  );
end $$;

create or replace function public.admin_list_workspaces(p_search text, p_limit int default 50)
returns json language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not permitted' using errcode = '42501'; end if;
  return (select coalesce(json_agg(x), '[]') from (
    select w.id, w.name, w.plan, w.property_quota, w.bundle_credits, w.subscription_status, w.comped, w.created_at,
      u.email as owner_email, u.last_sign_in_at,
      (select count(*) from public.properties p where p.workspace_id = w.id and p.archived_at is null) as properties,
      (select count(*) from public.evidence_events e where e.workspace_id = w.id) as events
    from public.workspaces w left join auth.users u on u.id = w.created_by
    where p_search is null or p_search = '' or u.email ilike '%' || p_search || '%' or w.name ilike '%' || p_search || '%'
    order by w.created_at desc limit least(coalesce(p_limit,50), 200)) x);
end $$;

create or replace function public.admin_update_workspace(p_workspace uuid, p_plan text, p_quota int, p_credits int, p_comped boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'not permitted' using errcode = '42501'; end if;
  update public.workspaces set plan = p_plan, property_quota = p_quota, bundle_credits = p_credits, comped = p_comped
  where id = p_workspace;
end $$;

-- ---------------------------------------------------------------------------
-- Grants for the RPC surface
-- ---------------------------------------------------------------------------
grant execute on function
  public.my_workspace(), public.create_property(uuid,text,text,text,text,text,text,boolean,boolean,int,boolean,boolean),
  public.create_tenancy(uuid,text,date,date,int,text,int,int,date,text,jsonb),
  public.update_deposit(uuid,int,date,text,text), public.end_tenancy(uuid,date,text),
  public.record_event(uuid,uuid,text,text,text,jsonb,uuid[],timestamptz), public.annotate_event(uuid,text,text),
  public.report_repair(uuid,uuid,text,text,text,text,uuid[],timestamptz),
  public.update_repair_status(uuid,text,text,uuid[],timestamptz),
  public.record_rent_payment(uuid,int,date,text,text), public.void_rent_payment(uuid,text),
  public.add_rent_change(uuid,date,int,text,uuid[]),
  public.record_compliance(uuid,uuid,text,text,date,date,text,jsonb,uuid,boolean),
  public.create_delivery(uuid,uuid,text,text,text,timestamptz,text),
  public.send_portal_message(uuid,text), public.rotate_portal_token(uuid), public.set_portal_enabled(uuid,boolean),
  public.log_access(uuid,uuid,text,text,uuid), public.verify_ledger(uuid),
  public.register_bundle(uuid,uuid,text,uuid[]), public.set_bundle_manifest(uuid,text),
  public.purge_property(uuid,text),
  public.admin_stats(), public.admin_list_workspaces(text,int), public.admin_update_workspace(uuid,text,int,int,boolean)
to authenticated;

grant execute on function
  public.portal_get(uuid), public.portal_report_repair(uuid,text,text,text,text,text,uuid[]),
  public.portal_send_message(uuid,text,text,uuid[]), public.portal_acknowledge(uuid,uuid,text),
  public.public_verify_bundle(text)
to anon, authenticated;

-- server-only (service_role bypasses grants via role membership, but be explicit)
grant execute on function public.portal_mark_opened(uuid,uuid), public.purge_workspace(uuid), public.append_event(uuid,uuid,text,text,text,text,jsonb,uuid[],timestamptz,text,uuid,text,uuid),
  public.portal_tenancy(uuid), public.ledger_check(uuid), public.purge_property(uuid,text)
to service_role;
grant all on all tables in schema public to service_role;

-- ---------------------------------------------------------------------------
-- Storage: one private bucket. No client policies at all: every upload and download is
-- brokered by a server function that issues short-lived signed URLs and logs access.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('evidence', 'evidence', false, 52428800,
  array['image/jpeg','image/png','image/webp','image/heic','image/heif','video/mp4','video/quicktime','video/webm',
        'application/pdf','text/plain','message/rfc822',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/msword'])
on conflict (id) do nothing;
