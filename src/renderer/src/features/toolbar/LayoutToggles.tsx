/**
 * Show / hide the library, properties and timeline panels, layout presets and
 * Reset layout (UI-003). The layout (sizes + hidden panels) is persisted.
 */
import { LayoutDashboard, PanelBottom, PanelLeft, PanelRight } from 'lucide-react'
import { DEFAULT_LAYOUT, useUi } from '../../state/ui'
import { IconButton } from '../../ui/IconButton'
import { openContextMenu } from '../../ui/ContextMenu'
import { getShortcuts, formatCombo } from '../../platform/shortcuts'

const combo = (cmd: 'toggleLibraryPanel' | 'togglePropertiesPanel' | 'toggleTimelinePanel') => {
  const c = getShortcuts()[cmd][0]
  return c ? formatCombo(c) : undefined
}

/** Layout presets: Default, Big player (side panels hidden), Big timeline. */
export function applyLayoutPreset(preset: 'default' | 'player' | 'timeline'): void {
  const ui = useUi.getState()
  ui.resetLayout()
  if (preset === 'player') {
    ui.togglePanel('library', false)
    ui.togglePanel('properties', false)
  }
  if (preset === 'timeline') ui.setLayout({ timelineHeight: Math.max(DEFAULT_LAYOUT.timelineHeight, Math.round(window.innerHeight * 0.55)) })
}

export function LayoutToggles() {
  const layout = useUi((s) => s.layout)
  const toggle = useUi((s) => s.togglePanel)
  return (
    <span className="panel-toggle-bar" data-testid="layout-toggles">
      <IconButton icon={<PanelLeft size={15} />} label={layout.hideLibrary ? 'Show library' : 'Hide library'} shortcut={combo('toggleLibraryPanel')} active={!layout.hideLibrary} onClick={() => toggle('library')} />
      <IconButton icon={<PanelBottom size={15} />} label={layout.hideTimeline ? 'Show timeline' : 'Hide timeline'} shortcut={combo('toggleTimelinePanel')} active={!layout.hideTimeline} onClick={() => toggle('timeline')} />
      <IconButton icon={<PanelRight size={15} />} label={layout.hideProperties ? 'Show properties' : 'Hide properties'} shortcut={combo('togglePropertiesPanel')} active={!layout.hideProperties} onClick={() => toggle('properties')} />
      <span
        onClick={(e) =>
          openContextMenu(e, [
            { label: 'Default layout', onSelect: () => applyLayoutPreset('default'), testId: 'layout-default' },
            { label: 'Big player', onSelect: () => applyLayoutPreset('player'), testId: 'layout-player' },
            { label: 'Big timeline', onSelect: () => applyLayoutPreset('timeline'), testId: 'layout-timeline' },
            'separator',
            { label: 'Reset layout', onSelect: () => useUi.getState().resetLayout(), testId: 'layout-reset' }
          ])
        }
      >
        <IconButton icon={<LayoutDashboard size={15} />} label="Layout presets" />
      </span>
    </span>
  )
}
