export type Scalar = 'bool' | 'u16' | 'u32';
export type Loc = {line: number; column: number; offset: number; file?:string};
export type Expr = Loc & {type?: Scalar} & (
  {kind: 'literal'; value: bigint | boolean} |
  {kind: 'variable'; name: string; binding?: Binding} |
  {kind: 'unary'; op: string; expr: Expr} |
  {kind: 'binary'; op: string; left: Expr; right: Expr} |
  {kind: 'call'; name: string; args: Expr[]}
);
export type Stmt = Loc & (
  {kind: 'block'; body: Stmt[]} |
  {kind: 'declare'; name: string; scalar: Scalar; mutable: boolean; init: Expr; binding?: Binding} |
  {kind: 'assign'; name: string; expr: Expr; binding?: Binding} |
  {kind: 'if'; condition: Expr; yes: Stmt; no?: Stmt} |
  {kind: 'while'; condition: Expr; body: Stmt} |
  {kind: 'return'; expr: Expr}
);
export type Binding = {id: number; name: string; type: Scalar; mutable: boolean; parameter: boolean};
export type FunctionDef = Loc & {name: string; exported?:boolean; params: {name: string; type: Scalar}[]; ret: Scalar; body: Stmt; bindings: Binding[]; calls: string[]};
export type NativeSignature = {name:string; params:{name:string;type:Scalar}[];ret:Scalar;stackWords:number|null};
export type ImportDef=Loc&{specifier:string;names:{imported:string;local:string}[]};
export type Program = {functions: FunctionDef[]; source: string; file: string; natives?:NativeSignature[];imports?:ImportDef[];moduleFiles?:{file:string;source:string}[];moduleExports?:{file:string;exports:Record<string,string>}[]};
type Token = Loc & {text: string};
export class CompileError extends Error {
  constructor(file: string, at: Loc, message: string) {
    super(`${file}:${at.line}:${at.column}: ${message}`); this.name = 'CompileError';
  }
}
export const width = (type: Scalar): number => type === 'u32' ? 2 : 1;
const keywords = new Set(['function','let','const','return','if','else','while','true','false','export','import','void','bool','u16','u32']);
const precedence: Record<string, number> = {'||':1,'&&':2,'|':3,'^':4,'&':5,'===':6,'!==':6,'<':7,'<=':7,'>':7,'>=':7,'<<':8,'>>':8,'+':9,'-':9};
export function parse(source: string, file = 'input.ts'): Program {
  const tokens: Token[] = [];
  let offset = 0, line = 1, column = 1;
  const loc = (): Loc => ({offset, line, column,file});
  const consume = (s: string) => { for (const c of s) { offset+=c.length; if (c === '\n') {line++; column=1;} else column+=c.length; } };
  while (offset < source.length) {
    const rest = source.slice(offset), at = loc();
    const space = rest.match(/^\s+|^\/\/[^\n]*/)?.[0];
    if (space) {consume(space); continue;}
    if (rest.startsWith('/*')) {
      const end = rest.indexOf('*/', 2);
      if (end < 0) throw new CompileError(file, at, 'unterminated comment');
      consume(rest.slice(0, end + 2)); continue;
    }
    const token = rest.match(/^(?:"[^"\n\\]*"|'[^'\n\\]*'|0[xX][0-9a-fA-F]+|[0-9]+|[A-Za-z_][A-Za-z_0-9]*|===|!==|<=|>=|<<|>>|&&|\|\||[{}():;,=+\-~!&|^<>])/)?.[0];
    if (!token) throw new CompileError(file, at, `unsupported token ${JSON.stringify(rest[0])}`);
    tokens.push({...at,text:token}); consume(token);
    if (tokens.length > 100000) throw new CompileError(file, at, 'source exceeds 100000 token budget');
  }
  tokens.push({...loc(), text:'<eof>'});
  let pos = 0;
  const peek = () => tokens[pos];
  const take = () => tokens[pos++];
  const fail = (message: string): never => {throw new CompileError(file, peek(), message);};
  const accept = (s: string) => peek().text === s ? (take(), true) : false;
  const expect = (s: string) => {if (!accept(s)) fail(`expected '${s}', got '${peek().text}'`);};
  const identifier = () => {
    if (!/^[A-Za-z_][A-Za-z_0-9]*$/.test(peek().text) || keywords.has(peek().text)) fail('expected identifier');
    return take().text;
  };
  const scalar = (): Scalar => {
    if (!['bool','u16','u32'].includes(peek().text)) fail(`unsupported type '${peek().text}'; expected bool, u16 or u32`);
    return take().text as Scalar;
  };
  function expression(min = 0): Expr {
    const at = {...peek()}; let e: Expr;
    if (['!','~','-','+'].includes(peek().text)) {
      const op = take().text; e = {...at,kind:'unary',op,expr:expression(10)};
    } else if (accept('(')) { e = expression(); expect(')'); }
    else if (/^(0[xX][0-9a-fA-F]+|[0-9]+)$/.test(peek().text)) {
      const text = take().text;
      if (/^0[0-9]+$/.test(text)) fail('legacy octal/leading-zero literals are unsupported');
      e = {...at,kind:'literal',value:BigInt(text)};
    } else if (peek().text === 'true' || peek().text === 'false') {
      e = {...at,kind:'literal',value:take().text === 'true'};
    } else {
      const name = identifier();
      if (accept('(')) {
        const args: Expr[] = [];
        if (!accept(')')) {do {args.push(expression());} while (accept(',')); expect(')');}
        e = {...at,kind:'call',name,args};
      } else e = {...at,kind:'variable',name};
    }
    while ((precedence[peek().text] ?? -1) >= min) {
      const op = take().text;
      e = {...e,kind:'binary',op,left:e,right:expression(precedence[op]+1)};
    }
    return e;
  }
  function statement(): Stmt {
    const at = {...peek()};
    if (accept('{')) {
      const body: Stmt[] = [];
      while (!accept('}')) {if (peek().text === '<eof>') fail('unterminated block'); body.push(statement());}
      return {...at,kind:'block',body};
    }
    if (peek().text === 'let' || peek().text === 'const') {
      const mutable = take().text === 'let', name = identifier(); expect(':'); const type = scalar(); expect('=');
      const init = expression(); expect(';'); return {...at,kind:'declare',name,scalar:type,mutable,init};
    }
    if (accept('return')) {const expr = expression(); expect(';'); return {...at,kind:'return',expr};}
    if (accept('if')) {
      expect('('); const condition = expression(); expect(')'); const yes = statement();
      const no = accept('else') ? statement() : undefined;
      return {...at,kind:'if',condition,yes,no};
    }
    if (accept('while')) {expect('('); const condition=expression(); expect(')'); return {...at,kind:'while',condition,body:statement()};}
    const name = identifier(); expect('='); const expr = expression(); expect(';'); return {...at,kind:'assign',name,expr};
  }
  const functions: FunctionDef[] = [],imports:ImportDef[]=[];
  while (peek().text !== '<eof>') {
    const at = {...peek()};
    if(accept('import')){
      expect('{');const names:ImportDef['names']=[];
      do{const imported=identifier(),local=accept('as')?identifier():imported;names.push({imported,local});}while(accept(','));
      expect('}');expect('from');const quoted=peek();
      if(!/^["'][A-Za-z_0-9@./-]+["']$/.test(quoted.text))fail('module specifier must be a static quoted path/package name');
      take();const specifier=quoted.text.slice(1,-1);expect(';');imports.push({...at,specifier,names});continue;
    }
    const exported=accept('export');expect('function'); const name=identifier(); expect('(');
    const params: FunctionDef['params'] = [];
    if (!accept(')')) {
      do {const name=identifier(); expect(':'); params.push({name,type:scalar()});} while (accept(',')); expect(')');
    }
    expect(':'); const ret = scalar();
    if (peek().text !== '{') fail('expected function body');
    functions.push({...at,name,...(exported?{exported:true}:{}),params,ret,body:statement(),bindings:[],calls:[]});
  }
  return {functions,source,file,...(imports.length?{imports}:{})};
}

export function check(program: Program,natives:NativeSignature[]=[]): Program {
  const functions = new Map<string,FunctionDef>();
  const error = (at: Loc, message: string): never => {throw new CompileError(at.file??program.file, at, message);};
  for (const fn of program.functions) {
    if (functions.has(fn.name)) error(fn, `duplicate function ${fn.name}`);
    functions.set(fn.name, fn);
  }
  program.natives=natives;
  for(const n of natives){
    const at={line:1,column:1,offset:0};
    if(functions.has(n.name)) error(at,`duplicate native/function ${n.name}`);
    functions.set(n.name,{...at,...n,bindings:[],calls:[],body:{...at,kind:'block',body:[]}});
  }
  const main = functions.get('main');
  if (!main || main.params.length) error(main ?? {line:1,column:1,offset:0}, 'entry must be main() with no parameters');
  for (const fn of program.functions) {
    fn.bindings=[]; fn.calls=[];
    const scopes = [new Map<string,Binding>()];
    const find = (name: string, at: Loc): Binding => {
      for (const scope of [...scopes].reverse()) {const b=scope.get(name); if (b) return b;}
      return error(at, `unknown variable ${name}`);
    };
    const bind = (name: string, type: Scalar, mutable: boolean, parameter: boolean, at: Loc): Binding => {
      const scope = scopes[scopes.length-1];
      if (functions.has(name)) error(at, `variable ${name} shadows a function; function values are unsupported`);
      if (scope.has(name)) error(at, `duplicate variable ${name}`);
      const b = {id:fn.bindings.length,name,type,mutable,parameter}; fn.bindings.push(b); scope.set(name,b); return b;
    };
    fn.params.forEach(p=>bind(p.name,p.type,true,true,fn));
    const hint = (e: Expr): Scalar | undefined => {
      if (e.kind==='variable') return find(e.name,e).type;
      if (e.kind==='call') return functions.get(e.name)?.ret;
      if (e.kind==='literal') return typeof e.value === 'boolean' ? 'bool' : e.value>65535n ? 'u32' : undefined;
      if (e.kind==='unary') return e.op==='!' ? 'bool' : hint(e.expr);
      return ['===','!==','<','<=','>','>=','&&','||'].includes(e.op) ? 'bool' : hint(e.left) ?? hint(e.right);
    };
    function expr(e: Expr, expected?: Scalar): Scalar {
      let type: Scalar;
      if (e.kind==='literal') {
        if (typeof e.value==='boolean') type='bool';
        else {
          type=expected ?? (e.value>65535n ? 'u32' : 'u16');
          if (type==='bool') error(e,'integers cannot be used as bool');
          if (e.value < 0 || e.value > (type==='u32' ? 0xffffffffn : 65535n)) error(e,`literal does not fit ${type}`);
        }
      } else if (e.kind==='variable') {e.binding=find(e.name,e); type=e.binding.type;}
      else if (e.kind==='call') {
        const callee=functions.get(e.name);
        if (!callee) return error(e,`unknown function ${e.name}; external/ROM ABI bindings are disabled in C1`);
        if (e.args.length!==callee.params.length) error(e,`function ${e.name} expects ${callee.params.length} arguments`);
        e.args.forEach((a,i)=>expr(a,callee.params[i].type)); fn.calls.push(e.name); type=callee.ret;
      } else if (e.kind==='unary') {
        type=expr(e.expr,e.op==='!' ? 'bool' : expected);
        if (e.op!=='!' && type==='bool') error(e,`operator ${e.op} requires integer`);
      } else if (e.op==='&&' || e.op==='||') {
        expr(e.left,'bool'); expr(e.right,'bool'); type='bool';
      } else if (e.op==='<<' || e.op==='>>') {
        type=expr(e.left,expected);
        if (type==='bool') error(e,'shift requires integer');
        if (e.right.kind!=='literal' || typeof e.right.value!=='bigint') error(e.right,'C1 shift count must be an integer literal');
        expr(e.right,'u16');
      } else {
        const comparison=['===','!==','<','<=','>','>='].includes(e.op);
        const target=hint(e.left) ?? hint(e.right) ?? (comparison ? undefined : expected);
        const operand=expr(e.left,target); expr(e.right,operand);
        if (operand==='bool' && !['===','!=='].includes(e.op)) error(e,`operator ${e.op} requires integer`);
        type=comparison ? 'bool' : operand;
      }
      e.type=type;
      if (expected && type!==expected) error(e,`type mismatch: expected ${expected}, got ${type}; implicit conversions are disabled`);
      return type;
    }
    function statement(s: Stmt): boolean {
      if (s.kind==='block') {
        scopes.push(new Map()); let returned=false;
        for (const child of s.body) {if (returned) error(child,'unreachable statement after return'); returned=statement(child);}
        scopes.pop(); return returned;
      }
      if (s.kind==='declare') {
        expr(s.init,s.scalar); s.binding=bind(s.name,s.scalar,s.mutable,false,s); return false;
      }
      if (s.kind==='assign') {
        s.binding=find(s.name,s); if (!s.binding.mutable) error(s,`cannot assign const ${s.name}`);
        expr(s.expr,s.binding.type); return false;
      }
      if (s.kind==='return') {expr(s.expr,fn.ret); return true;}
      expr(s.condition,'bool');
      const scoped = (child: Stmt) => {scopes.push(new Map()); const r=statement(child); scopes.pop(); return r;};
      if (s.kind==='while') {scoped(s.body); return false;}
      const yes=scoped(s.yes), no=s.no ? scoped(s.no) : false; return yes && no;
    }
    if (!statement(fn.body)) error(fn,`function ${fn.name} must return on all paths`);
  }
  const active=new Set<string>(), done=new Set<string>();
  function visit(name: string): void {
    const fn=functions.get(name)!;
    if (active.has(name)) error(fn,`recursive call graph at ${name}; C1 requires a statically bounded stack`);
    if (done.has(name)) return;
    active.add(name); fn.calls.forEach(visit); active.delete(name); done.add(name);
  }
  program.functions.forEach(f=>visit(f.name));
  return program;
}
