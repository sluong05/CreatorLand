#!/usr/bin/env node
// Runs every Nth e2e file from package.json "test:e2e" (CI splits the suite across parallel jobs).
// usage: node scripts/run-e2e-shard.cjs <shard> <total>
const { spawnSync } = require('node:child_process')
const shard = Number(process.argv[2] ?? 0)
const total = Number(process.argv[3] ?? 1)
const files = require('../package.json').scripts['test:e2e'].match(/tests\/e2e\/[\w-]+\.e2e\.cjs/g)
const mine = files.filter((_, i) => i % total === shard)
console.log(`e2e shard ${shard + 1}/${total}: ${mine.length} of ${files.length} files`)
for (const f of mine) {
  const t0 = Date.now()
  const r = spawnSync(process.execPath, [f], { stdio: 'inherit' })
  console.log(`${f} exit ${r.status} in ${((Date.now() - t0) / 1000).toFixed(0)}s`)
  if (r.status !== 0) process.exit(r.status ?? 1)
}
