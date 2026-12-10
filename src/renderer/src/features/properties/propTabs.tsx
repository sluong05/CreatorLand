/**
 * Properties panel tabs (UI-012). Each clip type gets a tab bar (Video: Basic /
 * Cutout / Mask / Adjust / Animation / Effects / Speed / Motion / Audio; Audio:
 * Basic / Voice / Speed; Text: Text / Animation / Captions / Effects ...) plus
 * "All", which shows every section in one scroll as before. Sections declare
 * what they are with <PropSection id>; the table below puts each one in a tab
 * per clip type, so every section stays reachable. The last tab chosen is
 * remembered per clip type (localStorage) and is kept when another clip of
 * that type is selected.
 */
import { createContext, useContext } from 'react'
import { create } from 'zustand'
import { KIND_TABS, TAB_LABEL, sectionVisible, type PropKind, type PropTabId, type SectionId } from './propTabModel'

export * from './propTabModel'

const KEY = 'creatorland.propTabs.v1'

function load(): Partial<Record<PropKind, PropTabId>> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, string>
    const out: Partial<Record<PropKind, PropTabId>> = {}
    for (const k of Object.keys(KIND_TABS) as PropKind[]) {
      const t = raw[k] as PropTabId | undefined
      if (t && (t === 'all' || KIND_TABS[k].includes(t))) out[k] = t
    }
    return out
  } catch {
    return {}
  }
}

export const usePropTabs = create<{ byKind: Partial<Record<PropKind, PropTabId>>; set(kind: PropKind, tab: PropTabId): void }>()((set, get) => ({
  byKind: load(),
  set(kind, tab) {
    const byKind = { ...get().byKind, [kind]: tab }
    set({ byKind })
    try {
      localStorage.setItem(KEY, JSON.stringify(byKind))
    } catch {
      /* storage unavailable */
    }
  }
}))

/** The chosen tab for a clip type ("All" until the user picks one). */
export function usePropTab(kind: PropKind): PropTabId {
  return usePropTabs((s) => s.byKind[kind] ?? 'all')
}

interface Ctx {
  kind: PropKind
  tab: PropTabId
}
const PropTabCtx = createContext<Ctx | null>(null)
export const PropTabProvider = PropTabCtx.Provider

/** A properties section: rendered only when its tab (for this clip type) is showing. Outside a tab context it always renders. */
export function PropSection({ id, children }: { id: SectionId; children: React.ReactNode }) {
  const ctx = useContext(PropTabCtx)
  if (ctx && !sectionVisible(ctx.kind, ctx.tab, id)) return null
  return <>{children}</>
}

export function PropTabBar({ kind, tab }: { kind: PropKind; tab: PropTabId }) {
  const set = usePropTabs((s) => s.set)
  return (
    <div className="prop-tabs" role="tablist" aria-label="Property groups" data-testid="prop-tabs">
      {(['all', ...KIND_TABS[kind]] as PropTabId[]).map((t) => (
        <button key={t} type="button" role="tab" aria-selected={tab === t} className={`prop-tabs__tab${tab === t ? ' is-active' : ''}`} data-testid={`prop-tab-${t}`} onClick={() => set(kind, t)}>
          {TAB_LABEL[t]}
        </button>
      ))}
    </div>
  )
}
