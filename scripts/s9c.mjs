#!/usr/bin/env node
import {mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import {resolve,dirname,relative} from 'node:path';
import {createHash} from 'node:crypto';
import {compileModules} from '../compiler/modules.ts';
import {evaluate} from '../compiler/reference.ts';
const json=value=>JSON.stringify(value,(_,v)=>typeof v==='bigint' ? v.toString() : v,2)+'\n';
async function main() {
  const args=process.argv.slice(2), input=args.shift(); let out,run=false;
  if (!input) throw new Error('Usage: node scripts/s9c.mjs INPUT.ts --out DIRECTORY [--run]');
  while (args.length) {
    const option=args.shift();
    if (option==='--out' && args.length) out=args.shift();
    else if (option==='--run') run=true;
    else throw new Error(`unknown/incomplete option ${option}`);
  }
  if (!out) throw new Error('--out DIRECTORY is required');
  const source=await readFile(input,'utf8');
  const loadModule=(specifier,from)=>{let path=resolve(dirname(from),specifier);if(!path.endsWith('.ts'))path+='.ts';if(relative(process.cwd(),path).startsWith('..'))throw new Error('source import is outside project root');return {file:relative(process.cwd(),path),source:readFileSync(path,'utf8')};};
  const artifact=compileModules({file:input,source},{loadModule});
  const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
  const build={schema:artifact.schema,...artifact.report,sourceFile:input,sourceSha256:hash(source),codeSha256:hash(artifact.bytes),
    node:process.version,endianness:'little',programAddressUnit:'16-bit-word',layout:artifact.layout,
    modules:artifact.program.moduleFiles.map(m=>({file:m.file,sha256:hash(m.source)}))};
  let execution;
  if (run) {
    const {runArtifact}=await import('../vm/s9ke/function-fixture.mjs');
    const reference=evaluate(artifact.program), expected=Number(typeof reference==='boolean' ? +reference : reference);
    execution={...await runArtifact(artifact),reference:expected};
    if (execution.value!==expected) throw new Error(`differential mismatch: VM=${execution.value} reference=${expected}`);
  }
  await mkdir(out,{recursive:true});
  if(!execution) await rm(resolve(out,'run.json'),{force:true});
  const outputs={
    'program.bin':artifact.bytes,
    'program.s9obj':json({schema:artifact.schema,linked:true,baseWord:artifact.layout.programBaseWord,words:artifact.words,relocations:artifact.relocations,symbols:artifact.symbols}),
    'ir.json':json(artifact.ir),
    'symbols.json':json({symbols:artifact.symbols,variables:artifact.variables}),
    'source-map.json':json(artifact.sourceMap),
    'memory-map.json':json({layout:artifact.layout,stackWords:artifact.report.stackWords,signature:'return.low, return.high, completion=0xc100',context:'C1 isolated fixture; no ROM runtime memory compatibility claimed'}),
    'build-report.json':json(build),
    ...(execution ? {'run.json':json(execution)} : {}),
  };
  await Promise.all(Object.entries(outputs).map(([name,value])=>writeFile(resolve(out,name),value)));
  console.log(json({output:resolve(out),...build,...(execution ? {execution} : {})}).trimEnd());
}
main().catch(error=>{console.error(error.message); process.exitCode=1;});
