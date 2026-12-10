import {readAsset,sha256,firmwareRoot as root} from './assets.mjs';
const manifest=JSON.parse(new TextDecoder().decode(await readAsset(new URL('manifest.json',root))));
const wasm=await readAsset(new URL('s9ke.wasm',root));
export const coreSha256=sha256(wasm);
if (coreSha256!==manifest.core.sha256) throw new Error('C1 VM core identity mismatch');
const compiled=await WebAssembly.compile(wasm);
export async function createCore() {
  const instance=await WebAssembly.instantiate(compiled,{});
  return instance.exports;
}
export async function runArtifact(artifact,{budget=200000,core:providedCore}={}) {
  if (!Number.isInteger(budget) || budget<1 || budget>10000000) throw new Error('VM budget must be 1..10000000 instructions');
  const core=providedCore ?? await createCore(), {layout,report}=artifact;
  core.s9_reset(report.entryWord); core.s9_set(11,0); // no DSP, HAL, trace acceleration or V62 observers
  artifact.words.forEach((w,i)=>core.s9_write(0,layout.programBaseWord+i,w));
  const savedFrame=0x2468;
  core.s9_write(2,3,savedFrame); core.s9_write(2,0x18,layout.stackBaseWord);
  core.s9_write(1,layout.stackBaseWord-1,0xa55a); core.s9_write(1,layout.stackLimitWord,0x5aa5);
  // Dirty initial modes check that the generated fixture stub establishes its own arithmetic/index mode.
  core.s9_write(2,0x17,0x4000); core.s9_write(2,4,17); core.s9_write(2,0x1c,1);
  core.s9_set(12,report.haltWord);
  let highWater=layout.stackBaseWord, count=0;
  while (count<budget && core.s9_get(1)===0) {
    core.s9_step(); count++;
    const sp=core.s9_read(2,0x18); highWater=Math.max(highWater,sp);
    if (sp<layout.stackBaseWord || sp>layout.stackLimitWord) throw new Error(`VM stack escaped reserved range at PC 0x${core.s9_get(0).toString(16)}`);
  }
  if (core.s9_get(1)!==5 || core.s9_get(0)!==report.haltWord)
    throw new Error(`VM did not reach fixture halt within ${budget}: status=${core.s9_get(1)} PC=0x${core.s9_get(0).toString(16)} last=0x${core.s9_get(3).toString(16)} opcode=0x${core.s9_get(4).toString(16)}`);
  const finalSP=core.s9_read(2,0x18), finalFrame=core.s9_read(2,3);
  if (finalSP!==layout.stackBaseWord || finalFrame!==savedFrame) throw new Error('VM ABI did not restore SP/Ix1');
  if (core.s9_read(1,layout.stackBaseWord-1)!==0xa55a || core.s9_read(1,layout.stackLimitWord)!==0x5aa5) throw new Error('VM stack guard changed');
  if (highWater-layout.stackBaseWord>report.stackWords) throw new Error('VM exceeded static stack bound');
  const signature=Array.from({length:3},(_,i)=>core.s9_read(1,layout.signatureBaseWord+i));
  if (signature[2]!==0xc100) throw new Error('VM completion signature missing');
  return {kind:'isolated-function-fixture',signature,value:signature[0]+signature[1]*65536,instructions:core.s9_get(2),
    highWaterWords:highWater-layout.stackBaseWord,staticStackWords:report.stackWords,finalSP,finalFrame,coreSha256,bootable:false,hardwareValidated:false};
}
