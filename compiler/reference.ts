// Source-level BigInt evaluator: no ISA, word pairs, registers, flags or IR.
import type {Expr, Program, Scalar, Stmt} from './frontend.ts';
type Value = bigint | boolean;
const normalize=(v:bigint,type:Scalar)=>BigInt.asUintN(type==='u32' ? 32 : 16,v);
export function evaluate(program:Program,budget=100000,natives:Record<string,(args:Value[])=>Value>={}):Value {
  const functions=new Map(program.functions.map(f=>[f.name,f])); let remaining=budget;
  const tick=()=>{if (--remaining<0) throw new Error(`reference execution budget ${budget} exhausted`);};
  function call(name:string,args:Value[]):Value {
    tick(); const fn=functions.get(name);
    if(!fn){
      const native=natives[name],signature=program.natives?.find(n=>n.name===name);
      if(!native || !signature) throw new Error(`reference native ${name} requires an independent oracle`);
      const value=native(args);
      if(signature.ret==='bool' ? typeof value!=='boolean' : typeof value!=='bigint' || normalize(value,signature.ret)!==value) throw new Error(`reference native ${name} returned invalid ${signature.ret}`);
      return value;
    }
    const locals=new Map<number,Value>();
    fn.bindings.filter(b=>b.parameter).forEach((b,i)=>locals.set(b.id,args[i]));
    function expr(e:Expr):Value {
      tick();
      if (e.kind==='literal') return e.value;
      if (e.kind==='variable') {
        if (!locals.has(e.binding!.id)) throw new Error('reference uninitialized variable');
        return locals.get(e.binding!.id)!;
      }
      if (e.kind==='call') return call(e.name,e.args.map(expr));
      if (e.kind==='unary') {
        const v=expr(e.expr);
        if (e.op==='!') return !v;
        if (e.op==='+') return v;
        return normalize(e.op==='-' ? -(v as bigint) : ~(v as bigint),e.type!);
      }
      const a=expr(e.left);
      if (e.op==='&&') return a ? expr(e.right) : false;
      if (e.op==='||') return a ? true : expr(e.right);
      const b=expr(e.right), x=a as bigint, y=b as bigint;
      switch (e.op) {
        case '===': return a===b; case '!==': return a!==b;
        case '<': return x<y; case '<=': return x<=y; case '>': return x>y; case '>=': return x>=y;
        case '+': return normalize(x+y,e.type!); case '-': return normalize(x-y,e.type!);
        case '&': return normalize(x&y,e.type!); case '|': return normalize(x|y,e.type!); case '^': return normalize(x^y,e.type!);
        case '<<': return normalize(x << (y & (e.type==='u32' ? 31n : 15n)),e.type!);
        case '>>': return normalize(x >> (y & (e.type==='u32' ? 31n : 15n)),e.type!);
        default: throw new Error(`reference unsupported operator ${e.op}`);
      }
    }
    function stmt(s:Stmt):{value:Value} | undefined {
      tick();
      if (s.kind==='block') {for (const child of s.body) {const r=stmt(child); if (r) return r;} return;}
      if (s.kind==='declare') {locals.set(s.binding!.id,expr(s.init)); return;}
      if (s.kind==='assign') {locals.set(s.binding!.id,expr(s.expr)); return;}
      if (s.kind==='return') return {value:expr(s.expr)};
      if (s.kind==='if') return expr(s.condition) ? stmt(s.yes) : s.no ? stmt(s.no) : undefined;
      while (expr(s.condition)) {tick(); const r=stmt(s.body); if (r) return r;}
    }
    const result=stmt(fn.body); if (!result) throw new Error(`reference missing return in ${name}`);
    return result.value;
  }
  return call('main',[]);
}
