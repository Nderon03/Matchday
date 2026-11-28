import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { Icon, Logo } from '../components/icons'
import { Badge, Button, Card, HashText, Input, Notice, Spinner } from '../components/ui'
import { formatUTC } from '../lib/dates'
import { sha256File } from '../lib/integrity/hash'
import { manifestCoreHash, verifyManifest, type Manifest, type ManifestCheck } from '../lib/integrity/manifest'
import { rpc, supabase } from '../lib/supabase'

type Public = {
  found: boolean; code: string; purpose: string; created_at: string; area: string; manifest_sha256: string | null
  ledger_head_seq: number; ledger_head_hash: string; ledger_intact: boolean
  events: { seq: number; hash: string; recorded_at: string; anchor: { root: string; status: string; block: number | null; anchored_at: string } | null }[]
}

export default function Verify() {
  const { code: codeParam } = useParams()
  const nav = useNavigate()
  const [code, setCode] = useState(codeParam ?? '')
  const [pub, setPub] = useState<Public | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [manifest, setManifest] = useState<Manifest | null>(null)
  const [check, setCheck] = useState<(ManifestCheck & { coreHash: string; rootsMatched: number; rootsTotal: number; serverMatch: boolean | null }) | null>(null)
  const [fileResults, setFileResults] = useState<{ name: string; hash: string; match: string | null }[]>([])

  useEffect(() => {
    if (codeParam) lookup(codeParam)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [codeParam])

  async function lookup(c: string) {
    setLoading(true); setError(null); setPub(null)
    try {
      const r = await rpc<Public>('public_verify_bundle', { p_code: c.trim() })
      if (!r.found) setError('No bundle with that code. Check the code on the bundle cover page.')
      else setPub(r)
    } catch (e) { setError((e as Error).message) } finally { setLoading(false) }
  }

  async function loadManifest(file: File) {
    setError(null)
    try {
      const m = JSON.parse(await file.text()) as Manifest
      setManifest(m)
      const c = await verifyManifest(m)
      const coreHash = await manifestCoreHash(m)
      const roots = [...new Set(m.anchors.map((a) => a.root))]
      const { data } = roots.length ? await supabase.from('anchor_batches').select('merkle_root').in('merkle_root', roots) : { data: [] }
      let serverMatch: boolean | null = null
      const p = await rpc<Public>('public_verify_bundle', { p_code: m.bundle.code })
      if (p.found) {
        setPub(p)
        setCode(p.code)
        const serverHashes = new Map(p.events.map((e) => [e.seq, e.hash]))
        serverMatch = (p.manifest_sha256 === null || p.manifest_sha256 === coreHash) && m.events.every((e) => serverHashes.get(e.seq) === e.hash)
      }
      setCheck({ ...c, coreHash, rootsMatched: (data ?? []).length, rootsTotal: roots.length, serverMatch })
    } catch (e) {
      setError(`Could not read the manifest: ${(e as Error).message}`)
    }
  }

  async function checkFiles(files: FileList) {
    const out: { name: string; hash: string; match: string | null }[] = []
    for (const f of Array.from(files)) {
      const h = await sha256File(f)
      const m = manifest?.files.find((x) => x.sha256 === h)
      out.push({ name: f.name, hash: h, match: m ? `${m.exhibit}: ${m.name}` : null })
    }
    setFileResults(out)
  }

  const otsDownload = (root: string) => {
    const a = manifest?.anchors.find((x) => x.root === root)
    if (!a?.ots_base64) return
    const bin = Uint8Array.from(atob(a.ots_base64), (c) => c.charCodeAt(0))
    const url = URL.createObjectURL(new Blob([bin], { type: 'application/octet-stream' }))
    const el = document.createElement('a'); el.href = url; el.download = `${root.slice(0, 16)}.ots`; el.click(); URL.revokeObjectURL(url)
  }

  return (
    <div className="mx-auto min-h-dvh max-w-3xl px-4 pb-16 pt-5">
      <div className="mb-8 flex items-center justify-between"><Link to="/"><Logo /></Link><Link to="/" className="text-sm text-muted hover:text-ink">About Letproof</Link></div>
      <h1 className="font-display text-4xl font-semibold tracking-tight">Verify an evidence bundle</h1>
      <p className="mt-2 text-muted">For adjudicators, courts, tenants and advisers. No account needed. Checks run in your browser; uploaded files never leave your device.</p>

      <Card className="mt-6 p-5">
        <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(e) => { e.preventDefault(); nav(`/verify/${code.trim().toUpperCase()}`); lookup(code) }}>
          <Input aria-label="Bundle code" placeholder="Bundle code, e.g. 7F3A9C21B0D4" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} className="font-mono tracking-wider" />
          <Button type="submit" loading={loading} icon="search">Look up</Button>
        </form>
        {error && <div className="mt-3"><Notice tone="bad">{error}</Notice></div>}
      </Card>

      {pub && (
        <Card className="mt-4 p-5 animate-rise">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-semibold">Bundle {pub.code}</h2>
            <Badge tone="brand">{pub.purpose.replace('_', ' ')}</Badge>
            <Badge tone={pub.ledger_intact ? 'ok' : 'bad'} icon={pub.ledger_intact ? 'check' : 'alert'}>{pub.ledger_intact ? 'Ledger intact on server' : 'Ledger check failed'}</Badge>
          </div>
          <dl className="mt-3 grid gap-1.5 text-sm sm:grid-cols-[180px_1fr]">
            <dt className="text-muted">Registered</dt><dd>{formatUTC(pub.created_at)}</dd>
            <dt className="text-muted">Area</dt><dd>{pub.area}</dd>
            <dt className="text-muted">Entries</dt><dd>{pub.events.length} (ledger at #{pub.ledger_head_seq} when exported)</dd>
            <dt className="text-muted">Anchored</dt><dd>{pub.events.filter((e) => e.anchor).length} of {pub.events.length}, {pub.events.filter((e) => e.anchor?.status === 'confirmed').length} confirmed in Bitcoin</dd>
            <dt className="text-muted">Manifest fingerprint</dt><dd>{pub.manifest_sha256 ? <HashText hash={pub.manifest_sha256} /> : 'not yet registered'}</dd>
            <dt className="text-muted">Ledger head</dt><dd><HashText hash={pub.ledger_head_hash} /></dd>
          </dl>
          <p className="mt-3 text-xs text-muted">The public record shows integrity data only, never the content of the bundle. To check the content, upload the manifest that came with the bundle.</p>
        </Card>
      )}

      <Card className="mt-4 p-5">
        <h2 className="font-semibold">Check the manifest</h2>
        <p className="mt-1 text-sm text-muted">The manifest (letproof-manifest-CODE.json) is attached inside the bundle PDF and supplied alongside it.</p>
        <label className="mt-3 inline-flex cursor-pointer items-center gap-2 rounded-xl border border-line px-4 py-2.5 text-sm font-medium hover:bg-surface-2">
          <Icon name="upload" className="size-4" /> Choose manifest
          <input type="file" accept="application/json,.json" className="hidden" onChange={(e) => e.target.files?.[0] && loadManifest(e.target.files[0])} />
        </label>
        {manifest && !check && <Spinner className="ml-3 size-4" />}
        {check && (
          <div className="mt-4 space-y-3 animate-fade">
            <Notice tone={check.ok && check.serverMatch !== false ? 'ok' : 'bad'} title={!(check.ok && check.serverMatch !== false) ? 'Problems found' : check.summary.anchored < check.summary.total ? `Integrity checks passed · ${check.summary.total - check.summary.anchored} entr${check.summary.total - check.summary.anchored === 1 ? 'y' : 'ies'} not yet anchored` : 'Every check passed'}>
              <ul className="space-y-1">
                <li>{check.summary.hashOk} of {check.summary.total} entry fingerprints recomputed correctly</li>
                <li>{check.summary.linksOk} of {check.summary.linksChecked} links between consecutive entries intact</li>
                <li>{check.summary.anchored} of {check.summary.total} entries proven to be in an anchored Merkle root{check.summary.anchorMismatch ? ` (${check.summary.anchorMismatch} mismatched)` : ''}</li>
                <li>{check.rootsMatched} of {check.rootsTotal} anchor roots found in Letproof’s public anchor log</li>
                <li>{check.serverMatch === null ? 'Bundle code not found on this server' : check.serverMatch ? 'Manifest matches the registered bundle' : 'Manifest differs from the registered bundle'}</li>
                {check.problems.map((p) => <li key={p}>{p}</li>)}
              </ul>
            </Notice>
            {check.events.some((e) => e.problems.length) && (
              <Card className="divide-y divide-line">
                {check.events.filter((e) => e.problems.length).map((e) => <p key={e.seq} className="px-4 py-2 text-sm"><span className="font-mono">#{e.seq}</span> {e.problems.join('; ')}</p>)}
              </Card>
            )}
            {manifest && manifest.anchors.length > 0 && (
              <div className="text-sm">
                <p className="font-medium">Independent timestamp proofs</p>
                <p className="text-xs text-muted">Download a proof and run <code>ots verify -d &lt;root&gt; proof.ots</code> with the OpenTimestamps client to check it against Bitcoin yourself.</p>
                <ul className="mt-2 space-y-1">
                  {manifest.anchors.map((a) => (
                    <li key={a.root} className="flex flex-wrap items-center gap-2">
                      <HashText hash={a.root} /><Badge tone={a.status === 'confirmed' ? 'ok' : 'info'}>{a.status === 'confirmed' ? `Bitcoin block ${a.bitcoin_block_height}` : 'pending confirmation'}</Badge>
                      {a.ots_base64 && <button className="text-xs text-brand underline" onClick={() => otsDownload(a.root)}>Download .ots</button>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div>
              <p className="text-sm font-medium">Check original files</p>
              <label className="mt-2 inline-flex cursor-pointer items-center gap-2 rounded-xl border border-line px-4 py-2.5 text-sm font-medium hover:bg-surface-2">
                <Icon name="files" className="size-4" /> Choose files
                <input type="file" multiple className="hidden" onChange={(e) => e.target.files && checkFiles(e.target.files)} />
              </label>
              {fileResults.map((f) => (
                <p key={f.name + f.hash} className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                  <Icon name={f.match ? 'check' : 'alert'} className={`size-4 ${f.match ? 'text-ok' : 'text-bad'}`} />
                  {f.name}: {f.match ? <span className="text-ok">identical to {f.match}</span> : <span className="text-bad">does not match any exhibit</span>}
                </p>
              ))}
            </div>
          </div>
        )}
      </Card>

      <div className="mt-8 space-y-2 text-sm text-muted">
        <p><strong className="text-ink">What a pass means:</strong> the entries and files are unchanged since Letproof sealed them, in the order shown, and (where anchored) existed no later than the Bitcoin block time.</p>
        <p><strong className="text-ink">What it does not mean:</strong> that the content is true, that declared dates are accurate, or that any notice was legally served. Weight and admissibility are for the decision-maker.</p>
        <p>Specification: <a className="text-brand underline" href="https://github.com/nderon03/matchday/blob/main/letproof/docs/VERIFICATION.md" target="_blank" rel="noreferrer">docs/VERIFICATION.md</a> · An offline verification script is published with it.</p>
      </div>
    </div>
  )
}
