import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';
import {enc,littleEndian} from '@inkwing/engine/compiler/encoder.js';
test('layer-1 encoder matches 32 fixed reviewed vectors without loading VM/ROM/board',async()=>{
 const fixture=JSON.parse(await readFile(new URL('./fixtures/c1-encoding.json',import.meta.url)));
 for(const v of fixture.vectors){const value=typeof enc[v.method]==='function'?enc[v.method](...v.args):enc[v.method];assert.deepEqual(Array.isArray(value)?value:[value],v.words,v.name);}
});
test('layer-1 address width, LE and signed relocation boundaries are independent',()=>{
 assert.deepEqual([...littleEndian([0xfd40,0x0200])],[0x40,0xfd,0,2]);
 assert.equal(enc.jmp(0x5000,0x5800),0x87ff);assert.equal(enc.jcc('z',0x5000,0x4f81),0x9080);
 assert.throws(()=>enc.jmp(0x5000,0x5801),/displacement/);assert.throws(()=>enc.far('call',0x1000000),/word address/);
});
