import { useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import { Icon } from '../components/icons'
import { TenancyForm } from '../components/TenancyForm'
import { Button, Card, Checkbox, ErrorState, Input, Notice, PageHeader, Select } from '../components/ui'
import { useWorkspace } from '../lib/session'
import { rpc } from '../lib/supabase'
import type { Property } from '../lib/types'

export default function NewProperty() {
  const nav = useNavigate()
  const qc = useQueryClient()
  const { data: ws, error: wsError } = useWorkspace()
  const [step, setStep] = useState<1 | 2>(1)
  const [created, setCreated] = useState<Property | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [f, setF] = useState({
    nickname: '', line1: '', line2: '', town: '', postcode: '', type: 'house', storeys: 2,
    has_gas: true, has_combustion: true, hmo: false, selective: false,
  })
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((s) => ({ ...s, [k]: v }))

  if (wsError) return <ErrorState error={wsError} />
  const atLimit = ws && ws.active_properties >= ws.workspace.property_quota

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!ws) return
    setBusy(true)
    setError(null)
    try {
      if (!/^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i.test(f.postcode.trim())) throw new Error('Enter a full UK postcode, e.g. LS6 2AA')
      const p = await rpc<Property>('create_property', {
        p_workspace: ws.workspace.id, p_nickname: f.nickname, p_line1: f.line1, p_line2: f.line2, p_town: f.town,
        p_postcode: f.postcode.trim().toUpperCase().replace(/^(.+?)(\d[A-Z]{2})$/, (_, a: string, b: string) => `${a.trim()} ${b}`),
        p_type: f.type, p_has_gas: f.has_gas, p_has_combustion: f.has_combustion, p_storeys: f.storeys, p_hmo: f.hmo, p_selective: f.selective,
      })
      setCreated(p)
      qc.invalidateQueries({ queryKey: ['properties'] })
      qc.invalidateQueries({ queryKey: ['workspace'] })
      setStep(2)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader title={step === 1 ? 'Add a property' : 'Add the current tenancy'}
        subtitle={step === 1 ? 'Step 1 of 2 · the property opens its own sealed evidence ledger' : 'Step 2 of 2 · you can skip this and add it later'}
        back={<Link to="/app" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-ink"><Icon name="back" className="size-4" />Overview</Link>} />

      {step === 1 && (
        <Card className="p-5 sm:p-6 animate-rise">
          {atLimit && (
            <div className="mb-5"><Notice tone="warn" title="Plan limit reached">Your plan includes {ws!.workspace.property_quota} active propert{ws!.workspace.property_quota === 1 ? 'y' : 'ies'}. <Link to="/app/settings">Upgrade</Link> or archive a property first.</Notice></div>
          )}
          <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2"><Input label="Address line 1" value={f.line1} onChange={(e) => set('line1', e.target.value)} required maxLength={200} autoComplete="address-line1" /></div>
            <div className="sm:col-span-2"><Input label="Address line 2 (optional)" value={f.line2} onChange={(e) => set('line2', e.target.value)} maxLength={200} autoComplete="address-line2" /></div>
            <Input label="Town or city" value={f.town} onChange={(e) => set('town', e.target.value)} required maxLength={100} autoComplete="address-level2" />
            <Input label="Postcode" value={f.postcode} onChange={(e) => set('postcode', e.target.value)} required maxLength={10} autoComplete="postal-code" />
            <Input label="Nickname (optional)" value={f.nickname} onChange={(e) => set('nickname', e.target.value)} maxLength={80} hint="e.g. “Flat 2”, shown instead of the address" />
            <Select label="Property type" value={f.type} onChange={(e) => set('type', e.target.value)}>
              <option value="house">House</option><option value="flat">Flat</option><option value="hmo">House in multiple occupation</option><option value="room">Room</option><option value="other">Other</option>
            </Select>
            <Input label="Storeys with living accommodation" type="number" min={1} max={20} value={f.storeys} onChange={(e) => set('storeys', Number(e.target.value))} hint="Used for the smoke alarm check (one per storey)" />
            <div className="hidden sm:block" />
            <div className="grid gap-3 sm:col-span-2 sm:grid-cols-2">
              <Checkbox label="Gas supply or gas appliances" hint="Adds the annual gas safety check" checked={f.has_gas} onChange={(v) => set('has_gas', v)} />
              <Checkbox label="Fixed combustion appliance" hint="e.g. boiler, wood burner; needs a CO alarm" checked={f.has_combustion} onChange={(v) => set('has_combustion', v)} />
              <Checkbox label="Licensable HMO" hint="Council HMO licence required" checked={f.hmo} onChange={(v) => set('hmo', v)} />
              <Checkbox label="Selective licensing area" hint="Your council requires a licence" checked={f.selective} onChange={(v) => set('selective', v)} />
            </div>
            <p className="text-xs text-muted sm:col-span-2">Letproof currently supports properties in England. The address is sealed into the first ledger entry.</p>
            {error && <div className="sm:col-span-2"><Notice tone="bad">{error}</Notice></div>}
            <div className="flex justify-end gap-2 sm:col-span-2">
              <Button type="button" variant="ghost" onClick={() => nav('/app')}>Cancel</Button>
              <Button type="submit" loading={busy} disabled={!!atLimit || !ws}>Create property</Button>
            </div>
          </form>
        </Card>
      )}

      {step === 2 && created && (
        <Card className="p-5 sm:p-6 animate-rise">
          <TenancyForm propertyId={created.id} onDone={() => nav(`/app/p/${created.id}`)} onCancel={() => nav(`/app/p/${created.id}`)} cancelLabel="Skip for now" />
        </Card>
      )}
    </>
  )
}
