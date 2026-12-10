import test from 'node:test';import assert from 'node:assert/strict';
import {sn95303Rom} from '../rom/sn95303/profile.ts';import {romSubset,sectorArguments,emitRomCall,romContractPolicy} from '../rom/sn95303/subset.ts';
import {romServices} from '../rom/sn95303/services.ts';
import {packRomModule} from '../rom/sn95303/boot-format.ts';import {Assembler} from '../compiler/encoder.ts';
test('fixed ROM metadata and ABI can be audited without ROM bytes',()=>{
 for(const image of [sn95303Rom.low,sn95303Rom.high]){assert.equal(image.bytes,2*(image.limitWord-image.startWord));assert.match(image.sha256,/^[0-9a-f]{64}$/);}
 for(const f of Object.values(romSubset))assert.ok(f.entry>=0x280000&&f.entry<0x28c000);
 for(const [name,f] of Object.entries(romSubset)){
  const service=romServices[({volumeReset:'sd.volumeReset',cacheReset:'sd.cacheReset',cardInit:'sd.cardInit',mount:'sd.mount',readSector:'sd.readSector',writeSector:'sd.writeSector'})[name]];
  assert.equal(f.entry,service.entry);assert.equal(f.words,service.argumentWords);
 }
 assert.equal(romContractPolicy.staticStackBound,null);assert.equal(romContractPolicy.stableAutomaticBindings,false);
});
test('sector arguments preserve explicit u32 and parameter-word units',()=>{
 assert.deepEqual(sectorArguments(0x3100,0x10000),[0x3100,0,1,0]);assert.deepEqual(sectorArguments(0x3000,0xffffffff),[0x3000,65535,65535,0]);
 for(const args of [[0x3f80,1],[0x3000,-1],[0x3000,0x100000000],[0x3000,1,1]])assert.throws(()=>sectorArguments(...args));
});
test('ROM caller emits independent literal far frame/cleanup vector',()=>{
 const a=new Assembler();emitRomCall(a,'readSector',[0x3100,7,0,0]);
 assert.equal(a.words[0],0xfc83);assert.deepEqual(a.words.slice(-7),[0xfd28,0x9919,0xf803,0xf803,0xf803,0xf803,0xfcc3]);
 assert.throws(()=>emitRomCall(a,'readSector',[1]));assert.throws(()=>emitRomCall(a,'cardInit',[65536]));
});
test('raw loader header has LE source/destination/checksum and exact DMA cap',()=>{
 const p=packRomModule([0xfe00,0x4040,0xffff]),v=new DataView(p.bytes.buffer);
 assert.equal(v.getUint16(0x108,true),1);assert.equal(v.getUint16(0x10a,true),0x8001);assert.equal(v.getUint16(0x10c,true),3);
 assert.equal(v.getUint32(0x10e,true),0x40008d);assert.equal(v.getUint32(0x112,true),0x4000);assert.equal(v.getUint32(0x116,true),0xfe00+0x4040+0xffff);
 assert.throws(()=>packRomModule(Array(8193).fill(0xffff)),/8192/);assert.throws(()=>packRomModule([0xffff],0x8000),/PRAM/);
});
