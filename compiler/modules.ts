import {parse,CompileError} from './frontend.ts';
import type {Program,Expr,Stmt,Loc} from './frontend.ts';
import {compileProgram} from './backend.ts';
import type {CompileOptions} from './backend.ts';
export type ModuleLoader=(specifier:string,fromFile:string)=>{file:string;source:string};
export type PackageExports=Record<string,Record<string,string>|{module:{file:string;source:string}}>;
export function compileModules(entry:{file:string;source:string},options:CompileOptions&{loadModule:ModuleLoader;packages?:PackageExports;traceImport?:{package:string;export:string;files:readonly string[]};traceForbiddenImports?:readonly string[]}){
  const modules=new Map<string,{program:Program;names:Map<string,string>;exports:Map<string,string>;id:number}>(),loading=new Set<string>();
  const packages=options.packages??{},nativeNames=new Set((options.nativeFunctions??[]).map(n=>n.name));
  const fail=(at:Loc,file:string,message:string):never=>{throw new CompileError(at.file??file,at,message);};
  function load(unit:{file:string;source:string},at:Loc):void{
    if(loading.has(unit.file))fail(at,unit.file,`cyclic module dependency ${unit.file}`);
    if(modules.has(unit.file))return;
    if(modules.size>=100)fail(at,unit.file,'module graph exceeds 100 source files');
    const program=parse(unit.source,unit.file),id=modules.size,names=new Map<string,string>(),exports=new Map<string,string>();
    for(const f of program.functions){
      if(names.has(f.name))fail(f,unit.file,`duplicate function ${f.name}`);
      const renamed=unit.file===entry.file?f.name:`__pkg${id}$${f.name}`;names.set(f.name,renamed);if(f.exported)exports.set(f.name,renamed);
    }
    modules.set(unit.file,{program,id,names,exports});loading.add(unit.file);
    for(const imp of program.imports??[]){
      let available:Map<string,string>;
      let nativePackage=false;
      if(Object.hasOwn(packages,imp.specifier)){
        const spec=packages[imp.specifier];
        if(typeof spec.module==='object'){
          load(spec.module,imp);available=modules.get(spec.module.file)!.exports;
        }else{available=new Map(Object.entries(spec as Record<string,string>));nativePackage=true;}
      }
      else if(imp.specifier.startsWith('.')){
        let dependency:{file:string;source:string};
        try{dependency=options.loadModule(imp.specifier,unit.file);}catch(error){return fail(imp,unit.file,`cannot load ${imp.specifier}: ${String(error)}`);}
        load(dependency,imp);available=modules.get(dependency.file)!.exports;
      }else return fail(imp,unit.file,`unknown target package ${imp.specifier}; host/npm packages are not executable target code`);
      for(const name of imp.names){
        if(names.has(name.local))fail(imp,unit.file,`duplicate import/function name ${name.local}`);
        const target=available.get(name.imported);if(!target)fail(imp,unit.file,`module ${imp.specifier} does not export ${name.imported}`);
        if(nativePackage&&!nativeNames.has(target!))fail(imp,unit.file,`package binding ${name.imported} has no enabled native contract`);
        names.set(name.local,target!);
      }
    }loading.delete(unit.file);
  }
  load(entry,{line:1,column:1,offset:0,file:entry.file});
  let linkedTrace=options.trace;
  if(options.traceImport){
    const request=options.traceImport,spec=packages[request.package];let name:string|undefined;
    if(spec&&typeof spec.module==='object'){load(spec.module,{line:1,column:1,offset:0,file:entry.file});name=modules.get(spec.module.file)!.exports.get(request.export);}
    else if(spec)name=(spec as Record<string,string>)[request.export];
    if(!name)throw new Error('trace package export is unavailable');linkedTrace={hook:name,files:request.files};
  }
  function expression(e:Expr,names:Map<string,string>,file:string):void{
    if(e.kind==='call'){
      if(!names.has(e.name))fail(e,file,`unknown/unimported function ${e.name}; import an enabled package export; external/ROM ABI bindings are disabled`);
      e.name=names.get(e.name)??e.name;e.args.forEach(a=>expression(a,names,file));
    }else if(e.kind==='unary')expression(e.expr,names,file);
    else if(e.kind==='binary'){expression(e.left,names,file);expression(e.right,names,file);}
  }
  function statement(s:Stmt,names:Map<string,string>,file:string):void{
    if(s.kind==='block')s.body.forEach(c=>statement(c,names,file));
    else if(s.kind==='declare'){
      if(names.has(s.name)||nativeNames.has(s.name))fail(s,file,`variable ${s.name} shadows a function/import`);
      expression(s.init,names,file);
    }else if(s.kind==='return'||s.kind==='assign')expression(s.expr,names,file);
    else{expression(s.condition,names,file);if(s.kind==='if'){statement(s.yes,names,file);if(s.no)statement(s.no,names,file);}else statement(s.body,names,file);}
  }
  const functions:Program['functions']=[];
  for(const {program} of modules.values())if(linkedTrace?.files.includes(program.file))for(const imp of program.imports??[])if(options.traceForbiddenImports?.includes(imp.specifier))fail(imp,program.file,'SD statement logging cannot interrupt borrowed/private SDK state; use high-level file APIs or noop/manual logging');
  for(const {program,names} of modules.values())for(const f of program.functions){
    for(const p of f.params)if(names.has(p.name)||nativeNames.has(p.name))fail(f,program.file,`parameter ${p.name} shadows a function/import`);
    statement(f.body,names,program.file);f.name=names.get(f.name)!;functions.push(f);
  }
  const program:Program={functions,file:entry.file,source:entry.source,moduleFiles:[...modules.values()].map(m=>({file:m.program.file,source:m.program.source})),
    moduleExports:[...modules.values()].map(m=>({file:m.program.file,exports:Object.fromEntries(m.exports)}))};
  return compileProgram(program,{...options,trace:linkedTrace});
}
