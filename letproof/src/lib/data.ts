import { useQuery, useQueryClient } from '@tanstack/react-query'
import { todayISO } from './dates'
import { evaluate, type RuleResult } from './rules/england'
import { supabase } from './supabase'
import type { Bundle, ComplianceRecord, Delivery, DocumentRow, EvidenceEvent, Property, RentChange, RentPayment, RepairRequest, Tenancy, Tenant } from './types'

async function q<T>(p: PromiseLike<{ data: T | null; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p
  if (error) throw new Error(error.message)
  return (data ?? []) as T
}

export type PortalMessage = { id: string; tenancy_id: string; sender: 'tenant' | 'member'; sender_label: string; body: string; created_at: string }
export type AccessEntry = { id: number; actor_type: string; actor_label: string; action: string; target_type: string; target_id: string | null; at: string; tenancy_id: string | null }
export type AnchorProof = { event_id: string; batch_id: string; leaf_index: number; path: { side: 'L' | 'R'; hash: string }[] }
export type AnchorBatch = { id: string; merkle_root: string; leaf_count: number; created_at: string; status: string; bitcoin_block_height: number | null; calendars: string[]; ots_proof: string | null }

export type PropertyData = {
  property: Property
  tenancies: Tenancy[]
  tenants: Tenant[]
  events: EvidenceEvent[]
  documents: DocumentRow[]
  records: ComplianceRecord[]
  deliveries: Delivery[]
  repairs: RepairRequest[]
  payments: RentPayment[]
  rentChanges: RentChange[]
  bundles: Bundle[]
  messages: PortalMessage[]
  proofs: AnchorProof[]
  rules: RuleResult[]
}

export async function loadProperty(id: string): Promise<PropertyData> {
  const property = await q<Property>(supabase.from('properties').select('*').eq('id', id).single())
  const [tenancies, tenants, events, documents, records, deliveries, repairs, bundles] = await Promise.all([
    q<Tenancy[]>(supabase.from('tenancies').select('*').eq('property_id', id).order('start_date', { ascending: false })),
    q<Tenant[]>(supabase.from('tenants').select('*, tenancies!inner(property_id)').eq('tenancies.property_id', id)),
    q<EvidenceEvent[]>(supabase.from('evidence_events').select('*').eq('property_id', id).order('seq', { ascending: true }).limit(5000)),
    q<DocumentRow[]>(supabase.from('documents').select('*').eq('property_id', id).order('uploaded_at', { ascending: false })),
    q<ComplianceRecord[]>(supabase.from('compliance_records').select('*').eq('property_id', id)),
    q<Delivery[]>(supabase.from('deliveries').select('*').eq('property_id', id).order('created_at', { ascending: false })),
    q<RepairRequest[]>(supabase.from('repair_requests').select('*').eq('property_id', id).order('reported_at', { ascending: false })),
    q<Bundle[]>(supabase.from('bundles').select('*').eq('property_id', id).order('created_at', { ascending: false })),
  ])
  const tIds = tenancies.map((t) => t.id)
  const [payments, rentChanges, messages, proofs] = await Promise.all([
    tIds.length ? q<RentPayment[]>(supabase.from('rent_payments').select('*').in('tenancy_id', tIds).order('paid_on')) : [],
    tIds.length ? q<RentChange[]>(supabase.from('rent_changes').select('*').in('tenancy_id', tIds)) : [],
    tIds.length ? q<PortalMessage[]>(supabase.from('portal_messages').select('*').in('tenancy_id', tIds).order('created_at')) : [],
    events.length ? q<AnchorProof[]>(supabase.from('anchor_proofs').select('*').in('event_id', events.map((e) => e.id).slice(-2000))) : [],
  ])
  const rules = evaluate({ property, tenancies, records, deliveries, today: todayISO() })
  return { property, tenancies, tenants, events, documents, records, deliveries, repairs, payments, rentChanges, bundles, messages, proofs, rules }
}

export function usePropertyData(id: string | undefined) {
  return useQuery({ queryKey: ['property', id], enabled: !!id, queryFn: () => loadProperty(id!) })
}

export function useRefreshProperty(id: string) {
  const qc = useQueryClient()
  return () => {
    qc.invalidateQueries({ queryKey: ['property', id] })
    qc.invalidateQueries({ queryKey: ['properties'] })
  }
}

export type PropertySummary = Property & { tenancies: Pick<Tenancy, 'id' | 'status' | 'start_date'>[] }

export function useProperties() {
  return useQuery({
    queryKey: ['properties'],
    queryFn: () => q<PropertySummary[]>(supabase.from('properties').select('*, tenancies(id, status, start_date)').order('created_at')),
  })
}

/** Dashboard: rule results across all active properties. */
export function useAttention() {
  return useQuery({
    queryKey: ['properties', 'attention'],
    queryFn: async () => {
      const props = await q<Property[]>(supabase.from('properties').select('*').is('archived_at', null))
      if (!props.length) return []
      const ids = props.map((p) => p.id)
      const [tenancies, records, deliveries, repairs] = await Promise.all([
        q<Tenancy[]>(supabase.from('tenancies').select('*').in('property_id', ids)),
        q<ComplianceRecord[]>(supabase.from('compliance_records').select('*').in('property_id', ids)),
        q<Delivery[]>(supabase.from('deliveries').select('*').in('property_id', ids)),
        q<RepairRequest[]>(supabase.from('repair_requests').select('*').in('property_id', ids).not('status', 'in', '(completed,closed)')),
      ])
      const today = todayISO()
      return props.map((p) => ({
        property: p,
        rules: evaluate({ property: p, tenancies: tenancies.filter((t) => t.property_id === p.id), records: records.filter((r) => r.property_id === p.id), deliveries: deliveries.filter((d) => d.property_id === p.id), today }),
        openRepairs: repairs.filter((r) => r.property_id === p.id),
      }))
    },
  })
}

export function useAccessLog(propertyId: string) {
  return useQuery({
    queryKey: ['access', propertyId],
    queryFn: () => q<AccessEntry[]>(supabase.from('access_log').select('*').eq('property_id', propertyId).order('at', { ascending: false }).limit(300)),
  })
}

export function useAnchorBatches(ids: string[]) {
  return useQuery({
    queryKey: ['anchors', ids.sort().join(',')],
    enabled: ids.length > 0,
    queryFn: () => q<AnchorBatch[]>(supabase.from('anchor_batches').select('id, merkle_root, leaf_count, created_at, status, bitcoin_block_height, calendars, ots_proof').in('id', ids)),
  })
}

export function propertyLabel(p: Pick<Property, 'nickname' | 'address_line1' | 'town'>) {
  return p.nickname?.trim() || `${p.address_line1}, ${p.town}`
}
