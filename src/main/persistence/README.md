# Persistence (phase 2)

Project files, autosave, crash recovery, recent projects, templates and project packaging.
See docs/ARCHITECTURE.md section 6 for the planned IPC channels. On load: `migrateProject` → `validateProject` → register media paths with `media/pathPolicy` → flag missing files.
