import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {appendFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {compile} from '@inkwing/compiler';
import {evaluate} from '@inkwing/compiler';
import {createCore,runArtifact} from '@inkwing/engine/vm/s9ke/function-fixture.mjs';
const core=await createCore();
async function differential(source,expected,options={}) {
  const artifact=compile(source,options), reference=evaluate(artifact.program), ref=Number(reference);
  if(expected!==undefined) assert.equal(ref,Number(expected),'source reference vs independent expected value');
  const execution=await runArtifact(artifact,{core});
  assert.equal(execution.value,ref,source);
  assert.equal(execution.signature[2],0xc100);
  if(process.env.C1_DIFFERENTIAL_LOG) appendFileSync(process.env.C1_DIFFERENTIAL_LOG,JSON.stringify({
    sourceSha256:createHash('sha256').update(source).digest('hex'),codeSha256:createHash('sha256').update(artifact.bytes).digest('hex'),
    signature:execution.signature,instructions:execution.instructions,codeWords:artifact.report.codeWords,
    highWaterWords:execution.highWaterWords,staticStackWords:execution.staticStackWords,
  })+'\n');
  return {artifact,execution};
}
test('three checked-in high-level examples produce exact RAM signatures',async()=>{
  for(const [file,value] of [['control',42],['addresses',0xa46a0041],['functions',0x1c22acdd]]) {
    const source=await readFile(new URL(`../examples/c1/${file}.ts`,import.meta.url),'utf8');
    await differential(source,value,{file:`examples/c1/${file}.ts`});
  }
});
for(const type of ['u16','u32']) {
  const bits=type==='u32'?32:16;
  const edges=type==='u32' ? [0n,1n,0xffffn,0x10000n,0x7fffffffn,0x80000000n,0xffff0000n,0xffffffffn] : [0n,1n,0x7fffn,0x8000n,0xfffen,0xffffn];
  test(`${type} arithmetic/bitwise boundary matrix matches BigInt and VM`,async()=>{
    for(const x of edges) for(const y of edges) for(const op of ['+','-','&','|','^']) {
      const expected=BigInt.asUintN(bits,op==='+'?x+y:op==='-'?x-y:op==='&'?x&y:op==='|'?x|y:x^y);
      await differential(`function main(): ${type} {const x: ${type}=${x}; const y: ${type}=${y}; return x ${op} y;}`,expected);
    }
  });
  test(`${type} all six unsigned comparisons include sign-bit and word-carry boundaries`,async()=>{
    for(const x of edges) for(const y of edges) for(const op of ['===','!==','<','<=','>','>=']) {
      const expected=op==='==='?x===y:op==='!=='?x!==y:op==='<'?x<y:op==='<='?x<=y:op==='>'?x>y:x>=y;
      await differential(`function main(): bool {const x: ${type}=${x}; const y: ${type}=${y}; return x ${op} y;}`,expected);
    }
  });
  test(`${type} unary operations and literal shifts use defined modulo-width semantics`,async()=>{
    for(const x of edges) {
      for(const op of ['~','-','+']) await differential(`function main(): ${type} {const x: ${type}=${x}; return ${op}x;}`,BigInt.asUintN(bits,op==='~'?~x:op==='-'?-x:x));
      for(const count of [0,1,7,8,15,16,17,31,32,33,65535]) for(const op of ['<<','>>']) {
        const n=BigInt(count & (bits-1));
        await differential(`function main(): ${type} {const x: ${type}=${x}; return x ${op} ${count};}`,BigInt.asUintN(bits,op==='<<'?x<<n:x>>n));
      }
    }
  });
}
test('bool truth table is canonical including all short-circuit paths',async()=>{
  for(const a of [false,true]) for(const b of [false,true]) {
    for(const [op,value] of [['&&',a&&b],['||',a||b],['===',a===b],['!==',a!==b]])
      await differential(`function main(): bool {const a:bool=${a}; const b:bool=${b}; return a ${op} b;}`,value);
    await differential(`function main(): bool {return !${a};}`,!a);
  }
  // If RHS is evaluated, it exceeds both reference and VM budgets.
  for(const [expression,expected] of [['false && forever()',false],['true || forever()',true]])
    await differential(`function forever():bool {while (true) {} return true;} function main():bool {return ${expression};}`,expected);
});
test('nested calls retain live arguments, locals, wide returns and lexical bindings',async()=>{
  const {artifact,execution}=await differential(`
    function leaf(a:u32,b:u16,c:u32,d:bool):u32 {
      let n:u32=a+c; if(d) {n=n+0x10000;} {const a:u32=7; n=n+a;} if(b===3){n=n-6;} return n;
    }
    function mid(v:u32):u32 {const saved:u32=v+1; return saved+leaf(v,3,leaf(1,2,3,false),true);}
    function main():u32 {return mid(0xfffffff0)+mid(0x12345678);}
  `);
  assert.ok(execution.highWaterWords<=artifact.report.stackWords);
  assert.equal(execution.finalSP,0x100); assert.equal(execution.finalFrame,0x2468);
});
test('long if/while bodies use relocated far transfers and preserve loop semantics',async()=>{
  const increments='x=x+1;'.repeat(80);
  const source=`function main():u32 {let x:u32=0; let n:u16=0; while(n<3){if(n!==1){${increments}}else{x=x+0x10000;} n=n+1;} return x;}`;
  const {artifact}=await differential(source,0x10000+160);
  assert.ok(artifact.report.codeWords>2048,'test spans short JMP range');
  const rebased=await differential(source,0x10000+160,{layout:{programBaseWord:0x5000}});
  assert.notDeepEqual(rebased.artifact.bytes,artifact.bytes,'absolute branch/call relocations change with base');
});
test('fixed-seed composed-expression differential corpus exercises function and control IR',async()=>{
  let seed=0xc1cafe31;
  const random=()=>{seed^=seed<<13; seed^=seed>>>17; seed^=seed<<5; return seed>>>0;};
  for(let n=0;n<128;n++) {
    const a=random(),b=random(),c=random(),shift=random()&31;
    const source=`function mix(a:u32,b:u32):u32 {return ((a+b)^(a-b))+(~a & b);}
      function main():u32 {let v:u32=mix(${a},${b}); let i:u16=0;
      while(i<4){if((v & 1)===0){v=(v >> ${shift})+${c};}else{v=(v << ${shift})^${c};} i=i+1;}
      return v+mix(v,${a});}`;
    await differential(source);
  }
});
test('VM and reference enforce separate instruction/evaluation budgets',async()=>{
  const a=compile('function main():u16 {while(true){} return 1;}');
  assert.throws(()=>evaluate(a.program,100),/budget.*exhausted/);
  await assert.rejects(runArtifact(a,{budget:100,core}),/did not reach fixture halt/);
});
test('static bound admits an exact-size stack and rejects one word less',async()=>{
  const source='function f(a:u32):u32 {let x:u32=a+1; return x+x;} function main():u32{return f(0xffffffff);}';
  const a=compile(source),limit=0x100+a.report.stackWords;
  const exact=compile(source,{layout:{stackLimitWord:limit}}); await runArtifact(exact,{core});
  assert.throws(()=>compile(source,{layout:{stackLimitWord:limit-1}}),/stack bound/);
});
