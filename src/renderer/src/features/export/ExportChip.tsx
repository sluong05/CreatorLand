/** Toolbar chip showing the running export's progress; opens the queue. */
import { formatEta } from '@shared/export'
import { useExport } from './exportStore'

export function ExportChip() {
  const jobs = useExport((s) => s.jobs)
  const show = useExport((s) => s.show)
  const job = jobs[0]
  if (!job) return null
  const pct = Math.round(job.progress * 100)
  return (
    <button type="button" className="export-chip" onClick={() => show('queue')} data-tooltip={`Exporting ${job.name}${jobs.length > 1 ? ` (+${jobs.length - 1} queued)` : ''}`} data-testid="export-chip">
      <span>Exporting {pct}%</span>
      <span className="export-chip__bar">
        <span style={{ display: 'block', width: `${pct}%`, height: '100%', background: 'var(--accent)' }} />
      </span>
      {job.etaSec != null && <span>{formatEta(job.etaSec)}</span>}
    </button>
  )
}
