// Independently recovered encoder for the fixed v62 ROM under the CURRENT
// VM's N-only signed-branch policy. This is NOT a silicon branch/codec proof.
// 28881f..288823 clamp overflowing differences but keep wrapped N; predictor
// overflow at28887f..288891 selects its clamp using that same N policy.
// Smooth/full-scale/random PCM differentials cover the fixed-width cases.
// Default v62
// recording consumes121 PCM values per64-byte block. It writes120 nibbles;
// value121 updates carried predictor/index for the NEXT block's header.
// Each record starts with predictor/index zero. This differs from seeding every
// block with its first raw PCM value. See hle-next recording contract evidence.
const steps=[7,8,9,10,11,12,13,14,16,17,19,21,23,25,28,31,34,37,41,45,50,55,60,66,73,80,88,97,107,118,130,143,157,173,190,209,230,253,279,307,337,371,408,449,494,544,598,658,724,796,876,963,1060,1166,1282,1411,1552,1707,1878,2066,2272,2499,2749,3024,3327,3660,4026,4428,4871,5358,5894,6484,7132,7845,8630,9493,10442,11487,12635,13899,15289,16818,18500,20350,22385,24623,27086,29794,32767];
const changes=[-1,-1,-1,-1,2,4,6,8];
export const recordingImaFormat={format:0x11,channels:1,sampleRate:22050,byteRate:11663,blockBytes:64,samplesPerBlock:121,headerBytes:60,defaultSkipSamples:2400,branchPolicy:'current VM N-only; signed-branch XOR-overflow feature disabled',hardwareValidated:false};
export function createRecordingImaEncoder(){
 let predictor=0,index=0,blocks=0;
 return{
  block(samples){
   if(!(samples instanceof Int16Array)||samples.length!==121)throw Error('fixed REC IMA block requires exactly121 signed PCM samples');
   const bytes=new Uint8Array(64),view=new DataView(bytes.buffer);view.setInt16(0,predictor,true);bytes[2]=index;
   for(let i=0;i<121;i++){
    const fullDifference=samples[i]-predictor,wrappedDifference=((fullDifference+32768)&65535)-32768;
    let difference=fullDifference>32767||fullDifference< -32768?32767:Math.abs(wrappedDifference);const step=steps[index];let nibble=wrappedDifference<0?8:0;
    if(difference>=step){nibble|=4;difference-=step;}
    if(difference>=step>>>1){nibble|=2;difference-=step>>>1;}
    if(difference>=step>>>2)nibble|=1;
    // The encoder rounds each shifted term separately. The independently
    // validated WAV decoder uses the standard full-product reconstruction.
    const delta=Math.min(32767,(step>>>3)+((nibble&4)?step:0)+((nibble&2)?step>>>1:0)+((nibble&1)?step>>>2:0));
    const fullPredictor=predictor+(nibble&8?-delta:delta),wrappedPredictor=((fullPredictor+32768)&65535)-32768;
    predictor=fullPredictor>32767||fullPredictor< -32768?(wrappedPredictor<0?-32768:32767):wrappedPredictor;index=Math.max(0,Math.min(88,index+changes[nibble&7]));
    if(i<120)bytes[4+(i>>>1)]|=nibble<<((i&1)*4);
   }
   blocks++;return bytes;
  },
  state:()=>({predictor,index,blocks})
 };
}
export function recordingWavHeader(blocks){
 if(!Number.isInteger(blocks)||blocks<0||blocks>0xffffff)throw Error('recording block count out of range');
 const b=new Uint8Array(60),v=new DataView(b.buffer),put=(p,s)=>{for(let i=0;i<s.length;i++)b[p+i]=s.charCodeAt(i);};
 put(0,'RIFF');v.setUint32(4,52+blocks*64,true);put(8,'WAVEfmt ');v.setUint32(16,20,true);v.setUint16(20,0x11,true);v.setUint16(22,1,true);v.setUint32(24,22050,true);v.setUint32(28,11663,true);v.setUint16(32,64,true);v.setUint16(34,4,true);v.setUint16(36,2,true);v.setUint16(38,121,true);put(40,'fact');v.setUint32(44,4,true);v.setUint32(48,blocks*121,true);put(52,'data');v.setUint32(56,blocks*64,true);return b;
}
export function encodeRecordingWav(samples,{skipSamples=2400}={}){
 if(!(samples instanceof Int16Array)||!Number.isInteger(skipSamples)||skipSamples<0)throw Error('REC reference requires signed PCM and explicit nonnegative skip');
 const count=Math.max(0,Math.floor((samples.length-skipSamples)/121)),encoder=createRecordingImaEncoder(),bytes=new Uint8Array(Math.max(512,60+count*64));bytes.set(recordingWavHeader(count));
 for(let i=0;i<count;i++)bytes.set(encoder.block(samples.subarray(skipSamples+i*121,skipSamples+(i+1)*121)),60+i*64);
 return bytes;
}
