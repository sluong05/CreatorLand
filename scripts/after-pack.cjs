/**
 * electron-builder afterPack hook: make sure the FFmpeg binaries we ship can
 * actually run on the target Mac. ffmpeg-static picks its binary for the HOST
 * at `npm install` time, so building on the wrong machine (Linux, an Intel Mac
 * with x64 node_modules) would silently ship an FFmpeg that cannot start and
 * every import/export would fail. Fail the build instead.
 */
const fs = require('fs')
const path = require('path')

// Mach-O 64-bit magic (little endian) and CPU types.
const MH_MAGIC_64 = 0xfeedfacf
const FAT_MAGIC = 0xcafebabe
const CPU = { arm64: 0x0100000c, x64: 0x01000007 }
const ARCH_NAMES = { 0: 'ia32', 1: 'x64', 2: 'armv7l', 3: 'arm64', 4: 'universal' }

function machoArchs(file) {
  const fd = fs.openSync(file, 'r')
  try {
    const b = Buffer.alloc(4096)
    fs.readSync(fd, b, 0, b.length, 0)
    if (b.readUInt32LE(0) === MH_MAGIC_64) return [b.readUInt32LE(4)]
    if (b.readUInt32BE(0) === FAT_MAGIC) {
      const n = b.readUInt32BE(4)
      return Array.from({ length: n }, (_, i) => b.readUInt32BE(8 + i * 20))
    }
    return []
  } finally {
    fs.closeSync(fd)
  }
}

function check(file, want) {
  if (!fs.existsSync(file)) throw new Error(`after-pack: missing ${file}`)
  const archs = machoArchs(file)
  if (!archs.includes(CPU[want])) {
    throw new Error(
      `after-pack: ${path.basename(file)} is not a macOS ${want} binary (${archs.length ? 'cpu types ' + archs.map((a) => '0x' + a.toString(16)).join(',') : 'not Mach-O'}).\n` +
        `Run \`rm -rf node_modules && npm ci\` on an Apple Silicon Mac, then build again.`
    )
  }
  if (!(fs.statSync(file).mode & 0o111)) throw new Error(`after-pack: ${file} is not executable`)
}

/** Exported for tests: verify an unpacked .app's bundled binaries. */
function verifyApp(appPath, arch) {
  const unpacked = path.join(appPath, 'Contents', 'Resources', 'app.asar.unpacked', 'node_modules')
  const ffmpeg = path.join(unpacked, 'ffmpeg-static', 'ffmpeg')
  const ffprobe = path.join(unpacked, '@ffprobe-installer', `darwin-${arch}`, 'ffprobe')
  check(ffmpeg, arch)
  check(ffprobe, arch)
  return { ffmpeg, ffprobe }
}

module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return
  const arch = ARCH_NAMES[context.arch]
  if (arch !== 'arm64' && arch !== 'x64') return
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
  const r = verifyApp(app, arch)
  console.log(`  • after-pack: bundled ffmpeg/ffprobe are macOS ${arch} (${path.relative(context.appOutDir, r.ffmpeg)})`)
}
module.exports.verifyApp = verifyApp
module.exports.machoArchs = machoArchs
