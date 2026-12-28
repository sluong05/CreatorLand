/**
 * Background export priority (EX-018).
 *
 * An export runs in its own hidden window plus FFmpeg processes, so the editor
 * can be used meanwhile. Without this they competed with the editor on equal
 * terms and editing/playback stuttered while exporting. They now run one step
 * below normal priority: with the editor idle (or hidden) the export still gets
 * the whole machine, and while you edit, the editor goes first.
 */
import os from 'node:os'

export const EXPORT_PRIORITY = os.constants.priority.PRIORITY_BELOW_NORMAL

/** Lower a process's CPU priority; never throws (the process may already be gone). */
export function lowerPriority(pid: number | undefined | null): boolean {
  if (!pid || pid <= 0) return false
  try {
    os.setPriority(pid, EXPORT_PRIORITY)
    return true
  } catch {
    return false
  }
}
