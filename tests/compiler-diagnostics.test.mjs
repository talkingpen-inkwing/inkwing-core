import test from 'node:test';
import assert from 'node:assert/strict';
import {compile} from '../compiler/backend.ts';

test('unsupported syntax and types have file/line/column diagnostics',()=>{
  for(const body of ['let x:number=1; return x;','let x:u16; return x;','return 2*3;','return 1/2;','return 1%2;',
    'return [1];','return "str";','for(;;){} return 1;','return 1.5;','let x:u16=0; x++; return x;',
    'return 1 == 1;','return (1 as u16);','return rom.call();','return (()=>1)();']) {
    assert.throws(()=>compile(`function main():u16 {\n${body}\n}`,{file:'bad.ts'}),/bad\.ts:\d+:\d+:/,body);
  }
  for(const source of ['import x from "rom"; function main():u16{return 0;}','function main():void {}',
    'const x:u16=1; function main():u16{return x;}','function main():u16 { /* never closed']) assert.throws(()=>compile(source),/input\.ts:\d+:\d+:/);
});
test('mixed types, invalid bool coercion and out-of-range literals cannot silently truncate',()=>{
  for(const body of ['return 65536;','return 0x100000000;','let b:bool=1; return 1;','if(1){return 1;} return 0;',
    'const a:u32=1; return a;','const a:u16=1; const b:u32=2; return a+b;','return true+false;',
    'const n:u16=2; return 1<<n;','return !1;','let b:bool=true; return ~b;']) assert.throws(()=>compile(`function main():u16{${body}}`));
});
test('binding, function ABI and control-flow errors are diagnosed',()=>{
  const sources=[
    'function main():u16{return missing;}',
    'function main():u16{const x:u16=x; return x;}',
    'function main():u16{const x:u16=1; x=2; return x;}',
    'function main():u16{let x:u16=1; let x:u16=2; return x;}',
    'function main():u16{if(true){let x:u16=1;} return x;}',
    'function main():u16{if(true) let x:u16=1; return x;}',
    'function main():u16{if(true){return 1;}}',
    'function main():u16{return 1; return 2;}',
    'function f(a:u16):u16{return a;} function main():u16{return f();}',
    'function f(a:u16,a:u16):u16{return a;} function main():u16{return f(1,2);}',
    'function main(a:u16):u16{return a;}',
    'function main():u16{return 1;} function main():u16{return 2;}',
    'function f():u16{return 1;} function main():u16{const f:u16=2; return f();}',
  ];
  sources.forEach(source=>assert.throws(()=>compile(source)));
  assert.throws(()=>compile('function main():u16{return rom_sd_initialize(0);}'),/external\/ROM ABI bindings are disabled/);
});
test('direct, mutual and even unreachable recursion are rejected for bounded stack',()=>{
  for(const source of [
    'function main():u16{return main();}',
    'function a():u16{return b();} function b():u16{return a();} function main():u16{return a();}',
    'function recurse():u16{return recurse();} function main():u16{return 1;}',
  ]) assert.throws(()=>compile(source),/recursive call graph/);
});
test('memory overlap, noninteger units, PRAM overflow and undersized stack are rejected',()=>{
  const simple='function main():u32{return 0xffffffff;}';
  for(const layout of [{programBaseWord:0x3fff},{programBaseWord:0x8000},{programBaseWord:0x4000*2},
    {programBaseWord:0x7fff},{programBaseWord:0x4000+0.5},{stackLimitWord:0x100},{stackLimitWord:0x1001},
    {signatureBaseWord:0x100},{signatureBaseWord:0x700},{signatureBaseWord:0xfd},{signatureBaseWord:0xfff},{stackLimitWord:0x101}]) assert.throws(()=>compile(simple,{layout}));
});
test('source and symbol maps describe emitted word ranges and frame locations',()=>{
  const a=compile('function add(a:u32):u32 {const b:u32=1; return a+b;}\nfunction main():u32{return add(0x10000);}',{file:'map.ts'});
  assert.ok(a.symbols['fn.add']>=0x4000);
  assert.ok(a.sourceMap.some(m=>m.function==='main' && m.line===2 && m.file==='map.ts'));
  for(const m of a.sourceMap) assert.ok(m.programWord>=0x4000 && m.endWordExclusive>m.programWord && m.endWordExclusive<=0x4000+a.words.length);
  assert.equal(a.variables.find(v=>v.function==='add' && v.name==='a').frameOffsetWords,-5);
  assert.equal(a.variables.find(v=>v.name==='b').frameOffsetWords,0);
  assert.equal(a.report.codeBytes,2*a.report.codeWords);
  assert.equal(a.report.bootable,false); assert.equal(a.report.romBindings,false); assert.equal(a.report.optimization,'O0');
});
