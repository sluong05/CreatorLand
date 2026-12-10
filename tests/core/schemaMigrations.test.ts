/** PM-022: project schema versions, the migrations table and the "newer CreatorLand" guard. */
import { describe, expect, it } from 'vitest'
import { MIGRATIONS, NewerProjectError, ProjectFormatError, migrateProject } from '@core/model/migrations'
import { PROJECT_SCHEMA_VERSION } from '@core/model/types'
import { createProject } from '@core/index'

describe('project schema versions (PM-022)', () => {
  it('has a migration step for every older version, and new projects use the current version', () => {
    expect(PROJECT_SCHEMA_VERSION).toBeGreaterThanOrEqual(2)
    for (let v = 1; v < PROJECT_SCHEMA_VERSION; v++) expect(typeof MIGRATIONS[v]).toBe('function')
    expect(createProject('x').schemaVersion).toBe(PROJECT_SCHEMA_VERSION)
  })

  it('upgrades a schema-1 file step by step (1 -> 2 normalises containers)', () => {
    const raw = JSON.parse(JSON.stringify(createProject('old'))) as Record<string, unknown>
    raw.schemaVersion = 1
    delete raw.markers
    raw.sequences = []
    const p = migrateProject(raw)
    expect(p.schemaVersion).toBe(PROJECT_SCHEMA_VERSION)
    expect(p.markers).toEqual([])
    expect(p.sequences).toBeUndefined()
  })

  it('refuses a project saved by a newer schema with a clear message', () => {
    const raw = { ...JSON.parse(JSON.stringify(createProject('future'))), schemaVersion: PROJECT_SCHEMA_VERSION + 1 }
    let err: unknown
    try {
      migrateProject(raw)
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(NewerProjectError)
    expect(err).toBeInstanceOf(ProjectFormatError)
    expect((err as Error).message).toMatch(/newer version of CreatorLand.*format 3.*reads up to 2.*Update CreatorLand/)
    expect((err as NewerProjectError).fileVersion).toBe(PROJECT_SCHEMA_VERSION + 1)
  })
})
