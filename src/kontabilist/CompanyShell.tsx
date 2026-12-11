import type { ReactNode } from 'react'
import type { AccMe, Client } from './api'
import { Frame } from './Frame'

export { MENU, type MenuItem } from './nav'

/** One company in KontoSef Kontabilist: the common frame with the company's menu and page header. */
export function CompanyShell({
  me,
  client,
  linked,
  active,
  toolbar,
  period,
  children,
}: {
  me: AccMe
  client: Client | null
  linked: boolean
  active: string
  toolbar?: ReactNode
  /** The company's active period, shown in the page header. */
  period?: string
  children: ReactNode
}) {
  return (
    <Frame me={me} client={client} linked={linked} active={active} toolbar={toolbar} period={period} title={client ? undefined : '…'}>
      {children}
    </Frame>
  )
}
