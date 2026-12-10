// Independent MPEG Layer III header validation for the external-output HLE.
// It parses headers only; no Huffman, HFD, PCM, or silicon behavior is implied.
export function findMpegFrame(bytes) {
  for (let i = 0; i + 4 <= bytes.length; i++) {
    if (bytes[i] !== 255 || (bytes[i + 1] & 0xe0) !== 0xe0) continue;
    const version = (bytes[i + 1] >>> 3) & 3,
      layer = (bytes[i + 1] >>> 1) & 3,
      rateIndex = (bytes[i + 2] >>> 2) & 3,
      bitrateIndex = bytes[i + 2] >>> 4;
    if (version === 1 || layer !== 1 || rateIndex === 3 || bitrateIndex === 0 || bitrateIndex === 15) continue;
    const sampleRate = [44100, 48000, 32000][rateIndex] / (version === 3 ? 1 : version === 2 ? 2 : 4);
    const bitrate = (
      version === 3 ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320] : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]
    )[bitrateIndex];
    const frameBytes = Math.floor(((version === 3 ? 144000 : 72000) * bitrate) / sampleRate) + ((bytes[i + 2] >>> 1) & 1);
    if (i + frameBytes <= bytes.length) return { byteOffset: i, frameBytes, sampleRate, bitrateKbps: bitrate, version };
  }
  return null;
}
