/**
 * Project file migrations. `migrateProject` takes any parsed JSON from disk and
 * returns a current-schema Project (or throws). Add a step to MIGRATIONS
 * whenever PROJECT_SCHEMA_VERSION is bumped.
 */
import { PROJECT_SCHEMA_VERSION, type Project } from './types'

type Migration = (raw: Record<string, unknown>) => Record<string, unknown>

/** MIGRATIONS[n] upgrades a schemaVersion n document to n+1. */
const MIGRATIONS: Record<number, Migration> = {}

export class ProjectFormatError extends Error {}

export function migrateProject(raw: unknown): Project {
  if (!raw || typeof raw !== 'object') throw new ProjectFormatError('Project file is not a JSON object')
  let doc = raw as Record<string, unknown>
  let version = typeof doc.schemaVersion === 'number' ? doc.schemaVersion : 0
  if (version > PROJECT_SCHEMA_VERSION)
    throw new ProjectFormatError(`Project was saved by a newer CreatorLand (schema ${version}); please update the app`)
  while (version < PROJECT_SCHEMA_VERSION) {
    const step = MIGRATIONS[version]
    if (!step) throw new ProjectFormatError(`No migration from schema ${version}`)
    doc = step(doc)
    version++
    doc.schemaVersion = version
  }
  return doc as unknown as Project
}
