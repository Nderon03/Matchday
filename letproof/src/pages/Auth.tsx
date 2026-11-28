import { useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { Logo } from '../components/icons'
import { Button, Input, Notice } from '../components/ui'
import { useSession } from '../lib/session'
import { friendlyError, supabase } from '../lib/supabase'

type Mode = 'login' | 'signup' | 'reset' | 'update'

export function AuthPage({ mode }: { mode: Mode }) {
  const { session, loading } = useSession()
  const [params] = useSearchParams()
  const nav = useNavigate()
  const next = params.get('next')?.startsWith('/') ? params.get('next')! : mode === 'signup' ? '/app/properties/new' : '/app'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [agree, setAgree] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState<string | null>(null)

  if (!loading && session && (mode === 'login' || mode === 'signup')) return <Navigate to={next} replace />

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setBusy(true)
    try {
      if (mode === 'login') {
        const { error } = await supabase.auth.signInWithPassword({ email, password })
        if (error) throw error
        nav(next, { replace: true })
      } else if (mode === 'signup') {
        if (!agree) throw new Error('Please accept the terms to continue')
        const { data, error } = await supabase.auth.signUp({
          email, password,
          options: { data: { full_name: name.trim() }, emailRedirectTo: `${location.origin}/app` },
        })
        if (error) throw error
        if (data.session) nav('/app/properties/new', { replace: true })
        else setSent('Check your inbox to confirm your email address, then sign in.')
      } else if (mode === 'reset') {
        const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${location.origin}/update-password` })
        if (error) throw error
        setSent('If an account exists for that address, a reset link is on its way.')
      } else {
        const { error } = await supabase.auth.updateUser({ password })
        if (error) throw error
        nav('/app', { replace: true })
      }
    } catch (err) {
      setError(friendlyError(err))
    } finally {
      setBusy(false)
    }
  }

  const titles: Record<Mode, string> = {
    login: 'Welcome back', signup: 'Start your tenancy record', reset: 'Reset your password', update: 'Choose a new password',
  }

  return (
    <div className="grid min-h-dvh lg:grid-cols-2">
      <div className="flex flex-col px-6 py-8 sm:px-12">
        <Link to="/"><Logo /></Link>
        <div className="mx-auto my-auto w-full max-w-sm py-10 animate-rise">
          <h1 className="font-display text-3xl font-semibold tracking-tight">{titles[mode]}</h1>
          {mode === 'signup' && <p className="mt-2 text-sm text-muted">Free for one property. No card needed.</p>}
          {sent ? (
            <div className="mt-6"><Notice tone="ok">{sent}</Notice></div>
          ) : (
            <form onSubmit={submit} className="mt-6 space-y-4">
              {mode === 'signup' && <Input label="Your name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} hint="Shown on records you create" />}
              {mode !== 'update' && <Input label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />}
              {(mode === 'login' || mode === 'signup' || mode === 'update') && (
                <Input label="Password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={mode === 'login' ? undefined : 10}
                  value={password} onChange={(e) => setPassword(e.target.value)} required hint={mode !== 'login' ? 'At least 10 characters' : undefined} />
              )}
              {mode === 'signup' && (
                <label className="flex items-start gap-2 text-sm text-muted">
                  <input type="checkbox" className="mt-1 accent-[var(--brand)]" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
                  <span>I agree to the <Link className="text-brand underline" to="/legal/terms">terms</Link> and <Link className="text-brand underline" to="/legal/privacy">privacy notice</Link>.</span>
                </label>
              )}
              {error && <Notice tone="bad">{error}</Notice>}
              <Button type="submit" size="lg" className="w-full" loading={busy}>
                {mode === 'login' ? 'Sign in' : mode === 'signup' ? 'Create account' : mode === 'reset' ? 'Send reset link' : 'Save password'}
              </Button>
            </form>
          )}
          <div className="mt-6 space-y-2 text-sm text-muted">
            {mode === 'login' && <>
              <p>New to Letproof? <Link className="font-medium text-brand" to={`/signup${params.get('next') ? `?next=${encodeURIComponent(next)}` : ''}`}>Create an account</Link></p>
              <p><Link className="text-brand" to="/reset">Forgotten your password?</Link></p>
            </>}
            {mode !== 'login' && <p>Already registered? <Link className="font-medium text-brand" to="/login">Sign in</Link></p>}
          </div>
        </div>
      </div>
      <div className="relative hidden overflow-hidden bg-brand p-12 text-brand-ink lg:flex lg:flex-col lg:justify-end">
        <div className="absolute -right-24 -top-24 size-96 rounded-full bg-white/5" />
        <div className="absolute right-24 top-40 size-40 rounded-full bg-accent/30 blur-2xl" />
        <blockquote className="relative max-w-md">
          <p className="font-display text-3xl leading-snug">Every repair, message, payment and certificate, sealed in order the moment it is recorded.</p>
          <p className="mt-4 text-sm opacity-80">Records can be checked independently. Nothing can be quietly edited or back-dated.</p>
        </blockquote>
      </div>
    </div>
  )
}
