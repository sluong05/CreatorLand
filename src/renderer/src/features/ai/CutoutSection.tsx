/**
 * Background removal in the clip's Cutout tab (MK-012). Non-destructive: the
 * clip keeps its original media; the switch shows the cutout render or the
 * original without running the model again.
 */
import { useEffect, useState } from 'react'
import { cutoutCoversClip } from '@core/ai/cutout'
import type { VisualClip } from '@core/model/types'
import { useEditor } from '../../state/editor'
import { clearCutout, refreshStatus, removeBackground, setCutoutEnabled, useAi } from './aiActions'

export function CutoutSection({ clip }: { clip: VisualClip }) {
  const media = useEditor((s) => ('mediaId' in clip ? s.project.media[clip.mediaId] : undefined))
  const status = useAi((s) => s.status)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!status) void refreshStatus()
  }, [status])
  if ((clip.type !== 'video' && clip.type !== 'image') || !media || media.hasVideo === false) return null
  const cut = clip.visual.cutout ?? null
  const models = status?.models ?? []
  const peopleReady = models.some((m) => m.id === 'modnet' && m.installed)
  const objectReady = models.some((m) => m.purpose === 'object' && m.installed)
  const subject = cut?.subject ?? (peopleReady ? 'people' : 'object')
  const ready = subject === 'object' ? objectReady : peopleReady
  const run = async (s: 'people' | 'object') => {
    setBusy(true)
    try {
      await removeBackground({ subject: s, clipIds: [clip.id], ...(cut?.smoothing !== undefined ? { smoothing: cut.smoothing } : {}) })
    } finally {
      setBusy(false)
    }
  }
  const covered = !cut || cutoutCoversClip(cut, clip, media)
  return (
    <div className="prop-section" data-testid="cutout-section">
      <div className="prop-section__title">Remove background</div>
      {!cut ? (
        <>
          <div className="prop-grid">
            <button type="button" className="btn btn--small" data-testid="cutout-run-people" disabled={busy || !peopleReady} onClick={() => void run('people')}>
              People
            </button>
            <button type="button" className="btn btn--small" data-testid="cutout-run-object" disabled={busy || !objectReady} onClick={() => void run('object')}>
              Any subject
            </button>
          </div>
          <p className="library-note">{peopleReady || objectReady ? 'Keeps the original clip: switch the cutout off or on at any time.' : 'Download a cutout model in the AI panel first.'}</p>
        </>
      ) : (
        <>
          <label className="prop-check">
            <input type="checkbox" checked={cut.enabled} data-testid="cutout-enabled" onChange={(e) => setCutoutEnabled(clip.id, e.target.checked)} />
            <span>Background removed ({cut.subject === 'object' ? 'any subject' : 'people'})</span>
          </label>
          {!cut.path && <p className="fx-hint" data-testid="cutout-missing">The cutout file is missing. Render it again to use it.</p>}
          {cut.path && !covered && (
            <p className="fx-hint" data-testid="cutout-partial">
              The clip now plays footage outside the cutout, which shows its original background. Render again to cover it.
            </p>
          )}
          <div className="prop-grid">
            <button type="button" className="btn btn--small" data-testid="cutout-rerun" disabled={busy || !ready} onClick={() => void run(cut.subject)}>
              Render again
            </button>
            <button type="button" className="btn btn--small" data-testid="cutout-clear" onClick={() => clearCutout(clip.id)}>
              Remove
            </button>
          </div>
          {cut.width && cut.height ? (
            <p className="library-note" data-testid="cutout-size">
              Cutout {cut.width}×{cut.height} px
            </p>
          ) : null}
        </>
      )}
    </div>
  )
}
