import {littleEndian} from '../../compiler/encoder.ts';
// Chip loader format, independent of any GPIO wiring or application assets.
export const romBootFormat={headerBytes:0x11a,rawGroup:0x8001,maxDmaWords:8192,
  marker:[0x32,0x30,0x33,0x35,0x39,0x4e,0x53,0x20],spiProgramBaseWord:0x400000} as const;
export function packRomModule(words:readonly number[],destinationWord=0x4000){
  if(!words.length||words.length>romBootFormat.maxDmaWords)throw new Error(`ROM module ${words.length} words exceeds single DMA limit 8192`);
  if(!Number.isInteger(destinationWord)||destinationWord<0x4000||destinationWord+words.length>0x8000)throw new Error('ROM module exceeds physical PRAM');
  const payload=littleEndian(words),bytes=new Uint8Array(romBootFormat.headerBytes+payload.length),v=new DataView(bytes.buffer);
  const sourceWord=romBootFormat.spiProgramBaseWord+romBootFormat.headerBytes/2,checksum=words.reduce((n,w)=>(n+w)>>>0,0);
  bytes.set(romBootFormat.marker,0x100);v.setUint16(0x108,1,true);v.setUint16(0x10a,romBootFormat.rawGroup,true);v.setUint16(0x10c,words.length,true);
  v.setUint32(0x10e,sourceWord,true);v.setUint32(0x112,destinationWord,true);v.setUint32(0x116,checksum,true);bytes.set(payload,romBootFormat.headerBytes);
  return {bytes,sourceWord,checksum};
}
