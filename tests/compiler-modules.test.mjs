import test from 'node:test';import assert from 'node:assert/strict';
import {compile} from '../compiler/backend.ts';import {compileModules} from '../compiler/modules.ts';import {evaluate} from '../compiler/reference.ts';
const bundle=(source,files={},options={})=>compileModules({file:'main.ts',source},{loadModule:(specifier)=>{const file=specifier.replace(/^\.\//,'')+'.ts';if(!files[file])throw new Error('missing '+file);return {file,source:files[file]};},...options});
test('static imports, aliases and same-name private functions link without board/VM',()=>{
 const a=bundle('import {work as a} from "./a";import {work as b} from "./b";function main():u32{return a()+b();}',{
  'a.ts':'function helper():u32{return 0x10000;}export function work():u32{return helper()+1;}',
  'b.ts':'function helper():u32{return 0xffff;}export function work():u32{return helper()+2;}',
 });
 assert.equal(evaluate(a.program),131074n);assert.equal(a.program.moduleFiles.length,3);
 assert.ok(a.sourceMap.some(m=>m.file==='a.ts'));assert.ok(a.sourceMap.some(m=>m.file==='b.ts'));
 assert.equal(new Set(a.program.functions.map(f=>f.name)).size,5);
 const exportsA=a.program.moduleExports.find(m=>m.file==='a.ts').exports,exportsB=a.program.moduleExports.find(m=>m.file==='b.ts').exports;
 assert.deepEqual(Object.keys(exportsA),['work']);assert.deepEqual(Object.keys(exportsB),['work']);
 assert.notEqual(exportsA.work,exportsB.work);assert.ok(a.symbols['fn.'+exportsA.work]>0);assert.ok(a.symbols['fn.'+exportsB.work]>0);
});
test('named pure source packages and source error locations remain independent',()=>{
 const a=bundle('import {sum} from "@core/math";function main():u32{return sum(65535,1);}',{}, {packages:{'@core/math':{module:{file:'pkg/math.ts',source:'export function sum(a:u32,b:u32):u32{return a+b;}'}}}});
 assert.equal(evaluate(a.program),65536n);
 assert.throws(()=>bundle('import {f} from "./bad";function main():u16{return f();}',{'bad.ts':'export function f():u16 {\nreturn missing;\n}'}),/bad\.ts:2:\d+: unknown variable/);
});
test('module errors reject unexported names, cycles, shadowing and host packages',()=>{
 const simple='function main():u16{return 0;}';
 for(const [source,files] of [
  ['import {f} from "./none";'+simple,{}],['import {f} from "./a";'+simple,{'a.ts':'function f():u16{return 1;}'}],
  ['import {f} from "npm-unsafe";'+simple,{}],['import {f as x,f as x} from "./a";'+simple,{'a.ts':'export function f():u16{return 1;}'}],
  ['import {f} from "./a";function main():u16{let f:u16=1;return f();}',{'a.ts':'export function f():u16{return 1;}'}],
  ['import {f} from "./a";'+simple,{'a.ts':'import {g} from "./b";export function f():u16{return g();}','b.ts':'import {f} from "./a";export function g():u16{return f();}'}],
  ['import {f} from',{}],
 ])assert.throws(()=>bundle(source,files),/\.ts:\d+:\d+:/);
 assert.throws(()=>bundle('import {f} from "@rom/test";'+simple,{}, {packages:{'@rom/test':{f:'not_enabled'}}}),/no enabled native contract/);
});
test('backend rebases SPI XIP calls and rejects range overflow without truncation',()=>{
 const source='function add(x:u32):u32{return x+1;}function main():u32{return add(65535);}';
 const a=compile(source,{codeRegion:'spi',layout:{programBaseWord:0x400200}});
 assert.equal(evaluate(a.program),65536n);assert.equal(a.symbols._entry,0x400200);
 assert.ok(a.relocations.filter(r=>r.kind==='call24').every(r=>a.words[r.offsetWords]===0xfd40));
 assert.throws(()=>compile(source,{layout:{programBaseWord:0x400200}}),/pram/);
 assert.throws(()=>compile(source,{codeRegion:'spi',layout:{programBaseWord:0x7fffff}}),/layout limit/);
});
