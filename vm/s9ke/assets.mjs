// Shared asset/hash boundary. Browser and Node execute the same VM modules.
import {sha256HexSync} from './sha256.js';
export const firmwareRoot = new URL('../../build/firmware/',import.meta.url);
export const sha256 = bytes => sha256HexSync(bytes);
export async function readAsset(url) {
  if (url.protocol === 'file:' && typeof process !== 'undefined' && process.versions?.node) {
    return new Uint8Array(await (await import('node:fs/promises')).readFile(url));
  }
  const response = await fetch(url);
  if (!response.ok) throw Error(`VM asset ${url.pathname}: HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}
