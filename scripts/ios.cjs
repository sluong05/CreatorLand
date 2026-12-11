#!/usr/bin/env node
/**
 * Runs the Capacitor CLI for the iPhone app (`node scripts/ios.cjs sync|open|…`).
 * Capacitor 9 needs Node 24+, the Mac app's toolchain uses Node 22: on older
 * Node this borrows Node 24 through npx for just this command.
 */
const { spawnSync } = require('node:child_process')
const path = require('node:path')

const cli = path.join(__dirname, '..', 'node_modules', '@capacitor', 'cli', 'bin', 'capacitor')
const args = process.argv.slice(2)
const major = Number(process.versions.node.split('.')[0])
const cmd = major >= 24 ? [process.execPath, [cli, ...args]] : ['npx', ['-y', 'node@24', cli, ...args]]
const r = spawnSync(cmd[0], cmd[1], { stdio: 'inherit', cwd: path.join(__dirname, '..'), shell: process.platform === 'win32' })
process.exit(r.status ?? 1)
