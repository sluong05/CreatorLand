/**
 * Hardware video decoding (PR-005). The <video> elements follow the Chromium
 * switch main applies at launch; WebCodecs decoders (export's sequential
 * decode) follow this value, set at start-up from the same saved setting.
 */
let software = false

export function setSoftwareDecoding(on: boolean): void {
  software = on
}

/** `hardwareAcceleration` for VideoDecoder configs. */
export function decoderAcceleration(): HardwareAcceleration {
  return software ? 'prefer-software' : 'no-preference'
}
