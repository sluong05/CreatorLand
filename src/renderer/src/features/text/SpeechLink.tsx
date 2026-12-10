/** TX-030: "Update speech" in the text properties when the text changed after its speech was generated. */
import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { speechClipsFor, staleSpeech } from '@core/text/speechLink'
import type { TextClip } from '@core/model/types'
import { useEditor } from '../../state/editor'
import { updateSpeech } from '../ai/aiActions'

export function SpeechLinkBadge({ clip }: { clip: TextClip }) {
  const linked = useEditor((s) => speechClipsFor(s.project, clip.id).length)
  const stale = useEditor((s) => {
    const c = s.project.clips[clip.id]
    return c?.type === 'text' ? staleSpeech(s.project, c).length : 0
  })
  const [busy, setBusy] = useState(false)
  if (!linked) return null
  return (
    <div className={`speech-link${stale ? ' is-stale' : ''}`} data-testid="speech-link" data-stale={stale ? 'true' : 'false'}>
      <span>{stale ? 'The text changed since its speech was made.' : `Read out by ${linked} speech clip${linked > 1 ? 's' : ''}.`}</span>
      {stale > 0 && (
        <button
          type="button"
          className="btn btn--small btn--primary"
          disabled={busy}
          data-testid="speech-update"
          onClick={async () => {
            setBusy(true)
            try {
              await updateSpeech(clip.id)
            } finally {
              setBusy(false)
            }
          }}
        >
          <RefreshCw size={12} /> {busy ? 'Updating…' : 'Update speech'}
        </button>
      )}
    </div>
  )
}
