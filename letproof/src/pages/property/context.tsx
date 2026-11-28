import { createContext, useContext } from 'react'
import type { PropertyData } from '../../lib/data'
import type { Tenancy, Tenant } from '../../lib/types'

export type PropertyContext = PropertyData & { tenancy: Tenancy | null; tenancyTenants: Tenant[]; refresh: () => void }

export const PropertyCtx = createContext<PropertyContext | null>(null)

export function useProp(): PropertyContext {
  const c = useContext(PropertyCtx)
  if (!c) throw new Error('outside property')
  return c
}
