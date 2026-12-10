import type {Binding, Expr, FunctionDef, Loc, Program, Scalar, Stmt} from './frontend.ts';
import {width,CompileError} from './frontend.ts';
export type Instruction = {at: Loc} & (
  {op:'const'; type:Scalar; value:bigint | boolean} |
  {op:'get' | 'set'; binding:Binding} |
  {op:'unary'; operator:string; type:Scalar} |
  {op:'binary'; operator:string; operand:Scalar; type:Scalar} |
  {op:'shift'; operator:string; type:Scalar; count:number} |
  {op:'call'; name:string; params:Scalar[]; type:Scalar} |
  {op:'label' | 'jump'; label:string} |
  {op:'branch'; label:string; when:boolean} |
  {op:'return'|'drop'; type:Scalar}
);
export type FunctionIR = {definition:FunctionDef; instructions:Instruction[]; localWords:number; maxExpressionWords:number; stackWords:number|null;minimumStackWords:number};
export type ModuleIR = {functions:FunctionIR[]; entry:'main'; stackWords:number|null; minimumStackWords:number; optimization:'O0'};
export function lower(program: Program,options:{trace?:{hook:string;files:readonly string[]};entryInitFunctions?:readonly string[]}={}): ModuleIR {
  const signatures=new Map([...program.functions,...(program.natives??[])].map(f=>[f.name,f]));
  const hook=options.trace?signatures.get(options.trace.hook):undefined;
  if(options.trace&&(!hook||hook.ret!=='u16'||hook.params.map(p=>p.type).join()!=='u16,u32,u32'))throw new Error('trace hook must have (u16,u32,u32):u16 signature');
  if(options.trace&&program.functions.some(f=>f.name===options.trace!.hook&&options.trace!.files.includes(f.file??program.file)))throw new Error('trace hook cannot instrument itself');
  const fileIds=new Map((program.moduleFiles??[{file:program.file,source:program.source}]).map((f,i)=>[f.file,i]));
  for(const file of options.trace?.files??[])if(!fileIds.has(file))throw new Error('trace file is not linked: '+file);
  for(const name of options.entryInitFunctions??[]){const fn=signatures.get(name);if(!fn||fn.params.length)throw new Error('entry initializer must have no parameters: '+name);}
  const functions=program.functions.map(definition=>{
    const instructions: Instruction[]=[]; let serial=0;
    const label=()=>`${definition.name}.ir${serial++}`;
    const emit=(i:Instruction)=>instructions.push(i);
    function trace(at:Loc,code:number):void{
      if(!options.trace||!options.trace.files.includes(definition.file??program.file))return;
      if(at.line>0xffffffff)throw new CompileError(at.file??program.file,at,'trace line exceeds u32 source-location field');
      if(at.column>65535)throw new CompileError(at.file??program.file,at,'trace column exceeds 16-bit source-location field');
      emit({at,op:'const',type:'u16',value:BigInt(code)});emit({at,op:'const',type:'u32',value:BigInt(at.line)});
      emit({at,op:'const',type:'u32',value:BigInt((fileIds.get(at.file??program.file)!*65536)+at.column)});
      emit({at,op:'call',name:options.trace.hook,params:['u16','u32','u32'],type:'u16'});emit({at,op:'drop',type:'u16'});
    }
    function expr(e:Expr):void {
      const at:Loc={line:e.line,column:e.column,offset:e.offset,file:e.file??program.file}, type=e.type!;
      if (e.kind==='literal') emit({at,op:'const',type,value:e.value});
      else if (e.kind==='variable') emit({at,op:'get',binding:e.binding!});
      else if (e.kind==='call') {
        e.args.forEach(expr); emit({at,op:'call',name:e.name,params:signatures.get(e.name)!.params.map(p=>p.type),type});
      } else if (e.kind==='unary') {expr(e.expr); emit({at,op:'unary',operator:e.op,type});}
      else if (e.op==='&&' || e.op==='||') {
        const shortcut=label(), done=label(); expr(e.left);
        emit({at,op:'branch',label:shortcut,when:e.op==='||'}); expr(e.right);
        emit({at,op:'jump',label:done}); emit({at,op:'label',label:shortcut});
        emit({at,op:'const',type:'bool',value:e.op==='||'}); emit({at,op:'label',label:done});
      } else if (e.op==='<<' || e.op==='>>') {
        expr(e.left); emit({at,op:'shift',operator:e.op,type,count:Number((e.right as Extract<Expr,{kind:'literal'}>).value) & (type==='u32' ? 31 : 15)});
      } else {expr(e.left); expr(e.right); emit({at,op:'binary',operator:e.op,operand:e.left.type!,type});}
    }
    function stmt(s:Stmt):void {
      const at:Loc={line:s.line,column:s.column,offset:s.offset,file:s.file??program.file};
      if(s.kind!=='block'&&s.kind!=='while')trace(at,0xc101);
      if (s.kind==='block') s.body.forEach(stmt);
      else if (s.kind==='declare') {expr(s.init); emit({at,op:'set',binding:s.binding!});}
      else if (s.kind==='assign') {expr(s.expr); emit({at,op:'set',binding:s.binding!});}
      else if (s.kind==='return') {expr(s.expr); emit({at,op:'return',type:definition.ret});}
      else if (s.kind==='if') {
        const no=label(), done=label(); expr(s.condition); emit({at,op:'branch',label:no,when:false});
        stmt(s.yes); emit({at,op:'jump',label:done}); emit({at,op:'label',label:no});
        if (s.no) stmt(s.no); emit({at,op:'label',label:done});
      } else {
        const top=label(), done=label(); emit({at,op:'label',label:top}); trace(at,0xc101);expr(s.condition);
        emit({at,op:'branch',label:done,when:false}); stmt(s.body); emit({at,op:'jump',label:top}); emit({at,op:'label',label:done});
      }
    }
    trace({file:definition.file??program.file,line:definition.line,column:definition.column,offset:definition.offset},0xc100);stmt(definition.body);
    return {definition,instructions,localWords:definition.bindings.filter(b=>!b.parameter).reduce((n,b)=>n+width(b.type),0),maxExpressionWords:0,stackWords:0 as number|null,minimumStackWords:0};
  });
  const callPeaks=new Map<string,{name:string; depth:number}[]>();
  for (const fn of functions) {
    const code=fn.instructions, labels=new Map<string,number>();
    code.forEach((i,p)=>{if (i.op==='label') labels.set(i.label,p);});
    const visited=new Map<number,Scalar[]>(), queue:{pc:number; stack:Scalar[]}[]=[{pc:0,stack:[]}], calls:{name:string;depth:number}[]=[];
    const count=(s:Scalar[])=>s.reduce((n,t)=>n+width(t),0);
    while (queue.length) {
      const {pc,stack:incoming}=queue.pop()!;
      if (pc>=code.length) throw new Error(`IR ${fn.definition.name}: reachable fallthrough`);
      if (visited.has(pc)) {
        if (visited.get(pc)!.join()!==incoming.join()) throw new Error(`IR inconsistent value stack at ${fn.definition.name}:${pc}`);
        continue;
      }
      visited.set(pc,[...incoming]); const stack=[...incoming], i=code[pc];
      fn.maxExpressionWords=Math.max(fn.maxExpressionWords,count(stack));
      const pop=(t:Scalar)=>{if (stack.pop()!==t) throw new Error(`IR stack/type error ${fn.definition.name}:${pc}`);};
      if (i.op==='const') stack.push(i.type);
      else if (i.op==='get') stack.push(i.binding.type);
      else if (i.op==='set') pop(i.binding.type);
      else if (i.op==='unary' || i.op==='shift') {pop(i.type); stack.push(i.type);}
      else if (i.op==='binary') {pop(i.operand); pop(i.operand); stack.push(i.type);}
      else if (i.op==='call') {
        calls.push({name:i.name,depth:count(stack)}); [...i.params].reverse().forEach(pop); stack.push(i.type);
      } else if (i.op==='branch') pop('bool');
      else if(i.op==='drop')pop(i.type);
      else if (i.op==='return') {pop(i.type); if (stack.length) throw new Error('IR unbalanced return'); continue;}
      fn.maxExpressionWords=Math.max(fn.maxExpressionWords,count(stack));
      if (i.op==='jump' || i.op==='branch') queue.push({pc:labels.get(i.label)!,stack:[...stack]});
      if (i.op!=='jump') queue.push({pc:pc+1,stack});
    }
    callPeaks.set(fn.definition.name,calls);
  }
  const byName=new Map(functions.map(f=>[f.definition.name,f]));
  const active=new Set<string>();
  const bounds=new Map<string,{max:number|null;min:number}>();
  function bound(name:string):{max:number|null;min:number} {
    if(bounds.has(name))return bounds.get(name)!;
    const f=byName.get(name);
    if(!f){const n=program.natives?.find(n=>n.name===name);if(!n)throw new Error(`IR unknown native ${name}`);return {max:n.stackWords,min:n.stackWords??2};}
    if(active.has(name))throw new Error('recursive IR call graph including trace hooks: '+name);active.add(name);
    const callees=callPeaks.get(name)!.map(c=>({depth:c.depth,bound:bound(c.name)}));
    f.minimumStackWords=3+f.localWords+Math.max(f.maxExpressionWords,...callees.map(c=>c.depth+c.bound.min));
    f.stackWords=callees.some(c=>c.bound.max===null)?null:3+f.localWords+Math.max(f.maxExpressionWords,...callees.map(c=>c.depth+c.bound.max!));
    const result={max:f.stackWords,min:f.minimumStackWords};active.delete(name);bounds.set(name,result);return result;
  }
  functions.forEach(f=>bound(f.definition.name));
  const entryBounds=['main',...(options.entryInitFunctions??[])].map(bound);
  return {functions,entry:'main',stackWords:entryBounds.some(b=>b.max===null)?null:Math.max(...entryBounds.map(b=>b.max!)),minimumStackWords:Math.max(...entryBounds.map(b=>b.min)),optimization:'O0'};
}
