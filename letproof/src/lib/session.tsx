import type { Session } from '@supabase/supabase-js'
import { useQuery } from '@tanstack/react-query'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { rpc, supabase } from './supabase'
import type { Workspace } from './types'

type Ctx = { session: Session | null; loading: boolean }
const SessionCtx = createContext<Ctx>({ session: null, loading: true })

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<Ctx>({ session: null, loading: true })
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setState({ session: data.session, loading: false }))
    const { data } = supabase.auth.onAuthStateChange((_e, session) => setState({ session, loading: false }))
    return () => data.subscription.unsubscribe()
  }, [])
  return <SessionCtx.Provider value={state}>{children}</SessionCtx.Provider>
}

export const useSession = () => useContext(SessionCtx)

export type MyWorkspace = { workspace: Workspace & { stripe_subscription_id: string | null }; role: 'owner' | 'manager' | 'viewer'; active_properties: number }

export function useWorkspace() {
  const { session } = useSession()
  return useQuery({
    queryKey: ['workspace', session?.user.id],
    enabled: !!session,
    queryFn: () => rpc<MyWorkspace>('my_workspace'),
  })
}

export function useProfile() {
  const { session } = useSession()
  return useQuery({
    queryKey: ['profile', session?.user.id],
    enabled: !!session,
    queryFn: async () => {
      const { data, error } = await supabase.from('profiles').select('*').eq('id', session!.user.id).single()
      if (error) throw error
      return data as { id: string; full_name: string; reminder_emails: boolean; is_admin: boolean }
    },
  })
}

export type ServerConfig = { billing: boolean; ai: boolean; email: boolean; prices: Record<string, boolean> }
export function useServerConfig() {
  return useQuery({
    queryKey: ['server-config'],
    staleTime: 10 * 60 * 1000,
    queryFn: async (): Promise<ServerConfig> => {
      try {
        const r = await fetch('/api/config')
        if (!r.ok) throw new Error()
        return await r.json()
      } catch {
        return { billing: false, ai: false, email: false, prices: {} }
      }
    },
  })
}

export const PLAN_INFO = {
  free: { name: 'Free', properties: 1 },
  landlord: { name: 'Landlord', properties: 3 },
  portfolio: { name: 'Portfolio', properties: 15 },
  agent: { name: 'Agent', properties: 0 },
} as const
