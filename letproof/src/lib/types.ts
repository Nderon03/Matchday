// Row types mirroring the database (supabase/migrations). Kept hand-written and small on purpose.

export type Plan = 'free' | 'landlord' | 'portfolio' | 'agent'

export type Workspace = {
  id: string
  name: string
  plan: Plan
  property_quota: number
  bundle_credits: number
  subscription_status: string | null
  current_period_end: string | null
  comped: boolean
  stripe_customer_id: string | null
}

export type Property = {
  id: string
  workspace_id: string
  jurisdiction: 'england'
  nickname: string
  address_line1: string
  address_line2: string
  town: string
  postcode: string
  property_type: 'house' | 'flat' | 'hmo' | 'room' | 'other'
  has_gas: boolean
  has_combustion_appliance: boolean
  storeys: number
  is_licensable_hmo: boolean
  selective_licence_area: boolean
  ledger_head_seq: number
  ledger_head_hash: string | null
  archived_at: string | null
  created_at: string
}

export type RentFrequency = 'weekly' | 'fortnightly' | 'four_weekly' | 'monthly'

export type Tenancy = {
  id: string
  property_id: string
  workspace_id: string
  label: string
  start_date: string
  end_date: string | null
  status: 'upcoming' | 'active' | 'ended'
  rent_amount_pence: number
  rent_frequency: RentFrequency
  rent_due_day: number
  deposit_amount_pence: number
  deposit_received_on: string | null
  deposit_scheme: 'dps' | 'mydeposits' | 'tds' | 'none' | null
  portal_token: string
  portal_enabled: boolean
  created_at: string
}

export type Tenant = { id: string; tenancy_id: string; full_name: string; email: string | null; phone: string | null }

export type EventKind =
  | 'ledger_opened' | 'tenancy_started' | 'tenancy_ended' | 'tenant_added'
  | 'note' | 'communication' | 'inspection' | 'repair_reported' | 'repair_status' | 'contractor_visit'
  | 'rent_due_changed' | 'rent_payment' | 'rent_payment_voided'
  | 'document_added' | 'document_delivered' | 'delivery_opened' | 'delivery_acknowledged'
  | 'compliance_recorded' | 'notice_served' | 'annotation' | 'bundle_exported'

export type EvidenceEvent = {
  id: string
  property_id: string
  workspace_id: string
  tenancy_id: string | null
  seq: number
  kind: EventKind
  nature: 'original' | 'annotation' | 'system'
  occurred_at: string
  recorded_at: string
  actor_type: 'member' | 'tenant' | 'system'
  actor_user: string | null
  actor_label: string
  title: string
  body: string
  data: Record<string, unknown>
  document_ids: string[]
  annotates: string | null
  prev_hash: string | null
  canonical: string
  hash: string
}

export type DocumentRow = {
  id: string
  workspace_id: string
  property_id: string
  tenancy_id: string | null
  storage_path: string
  original_filename: string
  mime_type: string
  size_bytes: number
  server_sha256: string
  category: string
  uploaded_by_type: 'member' | 'tenant'
  uploaded_by_tenant_label: string | null
  uploaded_at: string
}

export type RentChange = { id: string; tenancy_id: string; effective_from: string; amount_pence: number }

export type RentPayment = {
  id: string
  tenancy_id: string
  amount_pence: number
  paid_on: string
  method: string
  reference: string
  voided_at: string | null
  void_reason: string | null
  event_id: string | null
  created_at: string
}

export type ComplianceRecord = {
  id: string
  property_id: string
  tenancy_id: string | null
  rule_key: string
  done_on: string
  expires_on: string | null
  reference: string
  details: Record<string, unknown>
  document_id: string | null
  ai_extracted: boolean
  event_id: string | null
  created_at: string
}

export type Delivery = {
  id: string
  tenancy_id: string
  property_id: string
  document_id: string
  purpose: string
  rule_key: string | null
  method: 'portal' | 'email' | 'post' | 'hand' | 'other'
  declared_delivered_at: string | null
  made_available_at: string | null
  first_opened_at: string | null
  acknowledged_at: string | null
  acknowledged_by: string | null
  created_at: string
}

export type RepairRequest = {
  id: string
  property_id: string
  tenancy_id: string | null
  title: string
  description: string
  location: string
  priority: 'emergency' | 'urgent' | 'routine'
  status: 'open' | 'acknowledged' | 'scheduled' | 'in_progress' | 'completed' | 'closed'
  reported_by: 'tenant' | 'member'
  reported_at: string
  acknowledged_at: string | null
  completed_at: string | null
}

export type Bundle = {
  id: string
  code: string
  property_id: string
  tenancy_id: string | null
  purpose: BundlePurpose
  event_ids: string[]
  ledger_head_seq: number
  ledger_head_hash: string
  manifest_sha256: string | null
  paid_with: string
  created_at: string
}

export type BundlePurpose = 'deposit_dispute' | 'possession' | 'complaint' | 'full_record'
