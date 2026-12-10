import {enc} from '../../compiler/encoder.ts';
import type {Assembler} from '../../compiler/encoder.ts';
import {romServices} from './services.ts';
const experimentalCall = (id: keyof typeof romServices, result: string) => ({
  entry: romServices[id].entry,
  words: romServices[id].argumentWords,
  result
});
export const romSubset={
  volumeReset:experimentalCall('sd.volumeReset','unspecified-register-residue'),
  cacheReset:experimentalCall('sd.cacheReset','unspecified-register-residue'),
  cardInit:experimentalCall('sd.cardInit','per-entry-raw-u16'),
  mount:experimentalCall('sd.mount','per-entry-raw-u16'),
  readSector:experimentalCall('sd.readSector','per-entry-raw-u16'),
  writeSector:experimentalCall('sd.writeSector','per-entry-raw-u16'),
} as const;
export type RomFunction=keyof typeof romSubset;
export const romContractPolicy={stableAutomaticBindings:false,staticStackBound:null,completeClobbers:null,completeMemoryFootprint:null,
  foregroundOnly:true,requireInterruptsDisabled:true,verification:'explicit media=0 VM paths; physical and exhaustive static audits pending'} as const;
export function sectorArguments(bufferRamWord:number,lbaSectorU32:number,media=0):number[]{
  if(!Number.isInteger(bufferRamWord)||bufferRamWord<0||bufferRamWord+256>0x4000)throw new Error('sector buffer must be 256 physical RAM words');
  if(!Number.isInteger(lbaSectorU32)||lbaSectorU32<0||lbaSectorU32>0xffffffff)throw new Error('LBA must fit u32 sectors');
  if(media!==0)throw new Error('only observed media=0 contract is available');
  return [bufferRamWord,lbaSectorU32&65535,Math.floor(lbaSectorU32/65536),media];
}
// Explicit experimental caller template; never invoked automatically by the frontend.
export function emitRomCall(a:Assembler,name:RomFunction,args:readonly number[]):void{
  const spec=romSubset[name];if(!spec||args.length!==spec.words)throw new Error('ROM function/parameter word contract mismatch');
  a.emit(enc.pushIO(3));for(const arg of args)a.emit(...enc.imm(0,arg),enc.push(0));
  a.emit(...enc.far('call',spec.entry));for(let i=0;i<args.length;i++)a.emit(enc.pop(0));a.emit(enc.popIO(3));
}
