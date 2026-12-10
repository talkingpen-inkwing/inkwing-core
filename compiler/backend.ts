import {Assembler, enc, littleEndian} from './encoder.ts';
import type {Condition, Reg} from './encoder.ts';
import {check, parse, width,CompileError} from './frontend.ts';
import type {Binding, Program, Scalar,NativeSignature} from './frontend.ts';
import {lower} from './ir.ts';
import type {ModuleIR} from './ir.ts';
export type Layout = {programBaseWord:number; stackBaseWord:number; stackLimitWord:number; signatureBaseWord:number};
export const defaultLayout:Layout={programBaseWord:0x4000,stackBaseWord:0x100,stackLimitWord:0x700,signatureBaseWord:0x800};
export type SourceMapEntry={programWord:number; endWordExclusive:number; file:string; line:number; column:number; offset:number; function:string; irIndex:number};
export type Artifact = {
  schema:'penlab.s9ke-c1.v1'; words:number[]; bytes:Uint8Array; symbols:Record<string,number>;
  sourceMap:SourceMapEntry[]; layout:Layout; ir:ModuleIR; program:Program;
  report:{codeWords:number; codeBytes:number; stackWords:number|null; minimumStackWords:number; signatureWords:3; entryWord:number; haltWord:number; returnType:Scalar; optimization:'O0'; bootable:false; romBindings:boolean;nativeBindings:{name:string;abi:string;params:Scalar[];ret:Scalar;stackWords:number|null;romBindings:boolean;programWord:number}[];trace?:{hook:string;files:readonly string[];fileIds:{id:number;file:string}[];entryEvent:number;statementEvent:number};entryInitFunctions?:readonly string[]};
  relocations:Assembler['relocations'];
  variables:{function:string; name:string; type:Scalar; frameOffsetWords:number}[];
};
export type NativeFunction = NativeSignature & {abi:'c1-far-le16';words:readonly number[];romBindings?:boolean;
  /** Optional linker annotation owned by the fixed-board ROM adapter. */
  ramBankGuardOffsets?:readonly number[]};
export type TraceOptions={hook:string;files:readonly string[]};
export type CompileOptions={file?:string; layout?:Partial<Layout>;nativeFunctions?:NativeFunction[];codeRegion?:'pram'|'spi';allowUnboundedNativeFunctions?:boolean;trace?:TraceOptions;entryInitFunctions?:readonly string[]};
export function compile(source:string,options:CompileOptions={}):Artifact {
  const program=parse(source,options.file);
  if(program.imports?.length)throw new CompileError(program.file,program.imports[0],'static imports require the module linker');
  return compileProgram(program,options);
}
export function compileProgram(input:Program,options:CompileOptions={}):Artifact {
  const natives=options.nativeFunctions??[];
  for(const n of natives) if(n.abi!=='c1-far-le16' || !/^[A-Za-z_][A-Za-z_0-9]*$/.test(n.name) || n.name==='main'
    || (n.stackWords===null?!options.allowUnboundedNativeFunctions:!Number.isInteger(n.stackWords)||n.stackWords<2) || !n.words.length || !['bool','u16','u32'].includes(n.ret)
    || n.params.some(p=>!['bool','u16','u32'].includes(p.type))) throw new Error(`invalid trusted native descriptor ${n.name}`);
  const program=check(input,natives), ir=lower(program,{trace:options.trace,entryInitFunctions:options.entryInitFunctions}), layout={...defaultLayout,...options.layout};
  for (const [key,value] of Object.entries(layout)) if (!Number.isInteger(value)) throw new Error(`layout ${key} must be an integer word address`);
  const region=options.codeRegion??'pram',regionStart=region==='spi'?0x400000:0x4000,regionLimit=region==='spi'?0x800000:0x8000;
  if(!['pram','spi'].includes(region)||layout.programBaseWord<regionStart||layout.programBaseWord>=regionLimit)throw new Error(`code must reside in ${region} program words ${regionStart.toString(16)}..${(regionLimit-1).toString(16)}`);
  if (layout.stackBaseWord<0x100 || layout.stackLimitWord>=0x1000 || layout.stackBaseWord>=layout.stackLimitWord)
    throw new Error('C1 stack must be a nonempty range within RAM words 0x0100..0x0fff');
  if (layout.signatureBaseWord<0x10 || layout.signatureBaseWord+3>0x1000) throw new Error('C1 signature must reside below RAM word 0x1000');
  if (layout.signatureBaseWord<layout.stackLimitWord+1 && layout.signatureBaseWord+3>layout.stackBaseWord-1) throw new Error('signature overlaps stack or fixture guards');
  if (ir.minimumStackWords>layout.stackLimitWord-layout.stackBaseWord) throw new Error(`${ir.stackWords===null?'minimum stack requirement':'stack bound'} ${ir.minimumStackWords} words exceeds reserved range`);
  const a=new Assembler(), sourceMap:SourceMapEntry[]=[], variables:Artifact['variables']=[];
  const imm=(r:number,n:number)=>a.emit(...enc.imm(r,n & 65535));
  const pushResult=(t:Scalar)=>{a.emit(enc.push(2)); if (width(t)===2) a.emit(enc.push(3));};
  const popValue=(type:Scalar,low:Reg,high:Reg)=>{if (width(type)===2) a.emit(enc.pop(high)); a.emit(enc.pop(low));};
  const jump=(s:string)=>a.transfer('jump24',s);
  const branch=(c:Condition,s:string)=>a.branch(c,s);
  a.label('_entry');
  imm(0,0); [4,0x1c,0x17].forEach(s=>a.emit(enc.ioWrite(s,0))); // M0, RAM bank, MMR: modulo arithmetic
  imm(0,layout.stackBaseWord); a.emit(enc.ioWrite(0x18,0));
  for(const name of options.entryInitFunctions??[])a.transfer('call24','fn.'+name);
  a.transfer('call24','fn.main');
  const main=program.functions.find(f=>f.name==='main')!;
  if (main.ret!=='u32') imm(3,0);
  for (let i=0;i<2;i++) {imm(0,layout.signatureBaseWord+i); a.emit(enc.ioWrite(2,0),enc.store((2+i) as Reg));}
  imm(2,0xc100); imm(0,layout.signatureBaseWord+2); a.emit(enc.ioWrite(2,0),enc.store(2));
  a.label('_halt'); a.emit(enc.jmp(0,0)); // explicit fixture halt loop; VM observes a breakpoint here
  for (const fn of ir.functions) {
    const def=fn.definition, offsets=new Map<number,number>(); let local=0, parameter=0;
    const params=def.bindings.filter(b=>b.parameter), parameterWords=params.reduce((n,b)=>n+width(b.type),0);
    for (const b of def.bindings) {
      const offset=b.parameter ? parameter-parameterWords-3 : local;
      offsets.set(b.id,offset); if (b.parameter) parameter+=width(b.type); else local+=width(b.type);
      variables.push({function:def.name,name:b.name,type:b.type,frameOffsetWords:offset});
    }
    // Frame: params, return.low, return.high, saved Ix1; Ix1 points just after saved Ix1.
    a.label(`fn.${def.name}`); a.emit(enc.pushIO(3),enc.ioRead(0,0x18),enc.ioWrite(3,0));
    if (local) {imm(0,0); for (let n=0;n<local;n++) a.emit(enc.push(0));}
    const address=(offset:number)=>{
      a.emit(enc.ioRead(0,3)); imm(4,offset); a.emit(enc.alu('add',0,0,4),enc.ioWrite(2,0));
    };
    const load=(b:Binding)=>{
      for (let i=0;i<width(b.type);i++) {address(offsets.get(b.id)!+i); a.emit(enc.load(2),enc.push(2));}
    };
    const store=(b:Binding)=>{
      popValue(b.type,2,3);
      for (let i=0;i<width(b.type);i++) {address(offsets.get(b.id)!+i); a.emit(enc.store((2+i) as Reg));}
    };
    const epilogue=()=>a.emit(enc.ioRead(0,3),enc.ioWrite(0x18,0),enc.popIO(3),enc.retff);
    for (let index=0;index<fn.instructions.length;index++) {
      const i=fn.instructions[index], start=a.words.length;
      if (i.op==='label') a.label(i.label);
      else if (i.op==='jump') jump(i.label);
      else if (i.op==='branch') {
        a.emit(enc.pop(0)); imm(4,0); a.emit(enc.alu('sub',2,0,4)); branch(i.when ? 'nz' : 'z',i.label);
      } else if (i.op==='const') {
        const v=typeof i.value==='boolean' ? (i.value ? 1n : 0n) : i.value;
        imm(2,Number(v&65535n)); if (i.type==='u32') imm(3,Number(v>>16n)); pushResult(i.type);
      } else if (i.op==='get') load(i.binding);
      else if (i.op==='set') store(i.binding);
      else if (i.op==='call') {
        a.transfer('call24',`fn.${i.name}`);
        for (let n=0;n<i.params.reduce((n,t)=>n+width(t),0);n++) a.emit(enc.pop(0));
        pushResult(i.type);
      } else if (i.op==='drop') {popValue(i.type,0,1);}
      else if (i.op==='return') {popValue(i.type,2,3); epilogue();}
      else if (i.op==='unary') {
        popValue(i.type,0,1);
        if (i.operator==='!') {imm(4,1); a.emit(enc.logic('xor',2,0,4));}
        else if (i.operator==='+') {a.emit(enc.mov(2,0)); if (i.type==='u32') a.emit(enc.mov(3,1));}
        else {
          a.emit(enc.logic('not',2,0,4)); if (i.type==='u32') a.emit(enc.logic('not',3,1,5));
          if (i.operator==='-') {
            imm(4,1); a.emit(enc.alu('add',2,2,4));
            if (i.type==='u32') {imm(4,0); a.emit(enc.alu('adc',3,3,4));}
          }
        }
        pushResult(i.type);
      } else if (i.op==='shift') {
        popValue(i.type,0,1);
        if (i.type==='u16') {
          a.emit(enc.mov(2,0)); let n=i.count;
          while (n) {const step=Math.min(n,8); a.emit(enc.shift(2,2,i.operator==='<<' ? 'left' : 'right',step)); n-=step;}
        } else {
          for (let n=0;n<i.count;n++) {
            if (i.operator==='<<') {
              a.emit(enc.mov(4,0),enc.mov(5,1),enc.alu('add',2,0,4),enc.alu('adc',3,1,5),enc.mov(0,2),enc.mov(1,3));
            } else {
              imm(4,1); a.emit(enc.logic('and',2,1,4),enc.shift(2,2,'left',8),enc.shift(2,2,'left',7),enc.mov(5,2));
              a.emit(enc.shift(2,0,'right',1),enc.mov(0,2),enc.logic('or',2,0,5),enc.mov(0,2),enc.shift(3,1,'right',1),enc.mov(1,3));
            }
          }
          a.emit(enc.mov(2,0),enc.mov(3,1));
        }
        pushResult(i.type);
      } else if (i.op==='binary') {
        popValue(i.operand,4,5); popValue(i.operand,0,1);
        if (i.operator==='+' || i.operator==='-') {
          a.emit(enc.alu(i.operator==='+' ? 'add' : 'sub',2,0,4));
          if (i.operand==='u32') a.emit(enc.alu(i.operator==='+' ? 'adc' : 'sbc',3,1,5));
        } else if (['&','|','^'].includes(i.operator)) {
          const op=({'&':'and','|':'or','^':'xor'} as const)[i.operator as '&'|'|'|'^'];
          a.emit(enc.logic(op,2,0,4)); if (i.operand==='u32') a.emit(enc.logic(op,3,1,5));
        } else {
          const yes=a.fresh(), no=a.fresh(), done=a.fresh();
          if (i.operand==='u32') {
            a.emit(enc.alu('sub',2,1,5));
            if (i.operator==='===' || i.operator==='!==') branch('nz',i.operator==='===' ? no : yes);
            else {const selected=a.fresh(); branch('nz',selected); a.emit(enc.alu('sub',2,0,4)); a.label(selected);}
          }
          if (i.operand!=='u32' || i.operator==='===' || i.operator==='!==') a.emit(enc.alu('sub',2,0,4));
          if (i.operator==='===') branch('z',yes);
          else if (i.operator==='!==') branch('nz',yes);
          else if (i.operator==='<') branch('nc',yes);
          else if (i.operator==='>=') branch('c',yes);
          else if (i.operator==='<=') {branch('nc',yes); branch('z',yes);}
          else if (i.operator==='>') {branch('nc',no); branch('nz',yes);}
          else throw new Error(`backend unsupported operator ${i.operator}`);
          a.label(no); imm(2,0); jump(done); a.label(yes); imm(2,1); a.label(done);
        }
        pushResult(i.type);
      }
      if (a.words.length>start) sourceMap.push({programWord:layout.programBaseWord+start,endWordExclusive:layout.programBaseWord+a.words.length,file:i.at.file??program.file,line:i.at.line,column:i.at.column,offset:i.at.offset,function:def.name,irIndex:index});
    }
  }
  for(const native of natives){a.label(`fn.${native.name}`);a.emit(...native.words);}
  const linked=a.link(layout.programBaseWord), bytes=littleEndian(linked.words);
  if (layout.programBaseWord+linked.words.length>regionLimit) throw new Error(`code size ${linked.words.length} words exceeds ${region} layout limit ${regionLimit.toString(16)}`);
  return {schema:'penlab.s9ke-c1.v1',...linked,bytes,sourceMap,layout,ir,program,variables,relocations:a.relocations,
    report:{codeWords:linked.words.length,codeBytes:bytes.length,stackWords:ir.stackWords,minimumStackWords:ir.minimumStackWords,signatureWords:3,entryWord:linked.symbols._entry,
      haltWord:linked.symbols._halt,returnType:main.ret,optimization:'O0',bootable:false,romBindings:natives.some(n=>n.romBindings===true),
      nativeBindings:natives.map(n=>({name:n.name,abi:n.abi,params:n.params.map(p=>p.type),ret:n.ret,stackWords:n.stackWords,romBindings:n.romBindings===true,programWord:linked.symbols['fn.'+n.name]})),
      ...(options.trace?{trace:{...options.trace,fileIds:(program.moduleFiles??[{file:program.file}]).map((m,id)=>({id,file:m.file})),entryEvent:0xc100,statementEvent:0xc101}}:{}),...(options.entryInitFunctions?.length?{entryInitFunctions:options.entryInitFunctions}:{})}};
}
