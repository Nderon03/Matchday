-- Server-only helpers (called with the service role key from Netlify Functions).

create or replace function public.unanchored_events(p_limit int)
returns table (id uuid, hash text) language sql stable security definer set search_path = public as $$
  select e.id, e.hash from public.evidence_events e
  where not exists (select 1 from public.anchor_proofs ap where ap.event_id = e.id)
  order by e.recorded_at, e.seq
  limit greatest(1, least(p_limit, 10000))
$$;

create or replace function public.grant_bundle_credit(p_workspace uuid, p_credits int)
returns void language sql security definer set search_path = public as $$
  update public.workspaces set bundle_credits = bundle_credits + p_credits where id = p_workspace
$$;

revoke all on function public.unanchored_events(int), public.grant_bundle_credit(uuid,int) from public, anon, authenticated;
grant execute on function public.unanchored_events(int), public.grant_bundle_credit(uuid,int) to service_role;
