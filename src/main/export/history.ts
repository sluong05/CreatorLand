/** Persisted export history (finished, failed and cancelled jobs), newest first. */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ExportJob } from '../../shared/export'
import { stateDir } from '../services/appPaths'

const MAX_ENTRIES = 100

function file(): string {
  return join(stateDir('export'), 'history.json')
}

export function loadHistory(): ExportJob[] {
  try {
    const f = file()
    if (!existsSync(f)) return []
    const data = JSON.parse(readFileSync(f, 'utf8')) as unknown
    return Array.isArray(data) ? (data as ExportJob[]).slice(0, MAX_ENTRIES) : []
  } catch {
    return []
  }
}

export function saveHistory(entries: ExportJob[]): void {
  try {
    const f = file()
    const tmp = `${f}.tmp`
    writeFileSync(tmp, JSON.stringify(entries.slice(0, MAX_ENTRIES), null, 1))
    renameSync(tmp, f)
  } catch {
    /* history is best effort */
  }
}

export function addToHistory(entries: ExportJob[], job: ExportJob): ExportJob[] {
  return [job, ...entries.filter((e) => e.id !== job.id)].slice(0, MAX_ENTRIES)
}
