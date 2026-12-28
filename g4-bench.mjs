import {Pool} from './pool.mjs'
import {pack,unpack} from './codec.mjs'
import {getEncoding} from 'js-tiktoken'
import {scan} from './scan.mjs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdtemp,writeFile,realpath,rm} from 'node:fs/promises'
import assert from 'node:assert/strict'

const root=await realpath(await mkdtemp(join(tmpdir(),'rw-g4-')))
const serial=new Pool(root,1),parallel=new Pool(root)
const files=Array.from({length:8},(_,i)=>i+'.txt')
const terms=['TODO','error','alpha','테스트','missing','beta']
const report={node:process.version,width:parallel.width,files:files.length,terms,rounds:16,ms:{},tokens:{}}
try {
  const expected=[]
  for(const [i,file] of files.entries()){
    const path=join(root,file)
    const lines=Array.from({length:48000},(_,n)=>[n,n%7?'alpha':'beta',n%11?'ok':'error',n%17?'':'테스트',n%(31+i)?'':'TODO TODO'].join(' '))
    await writeFile(path,lines.join('\r\n'))
    expected.push({counts:await scan(path,terms)})
  }
  const cases={
    serial:()=>serial.run(files,terms,false),
    parallel:()=>parallel.run(files,terms,false),
    cached:()=>parallel.run(files,terms,true),
  }
  const names=Object.keys(cases)
  for(const k of names){
    const t=performance.now()
    const out=await cases[k]()
    report.ms[k]={first:performance.now()-t,samples:[]}
    assert.deepEqual(out,expected)
  }
  for(let i=0;i<report.rounds;i++){
    for(let j=0;j<names.length;j++){
      const k=names[(i+j)%names.length]
      const t=performance.now()
      const result=await cases[k]()
      report.ms[k].samples.push(+(performance.now()-t).toFixed(3))
      assert.deepEqual(result,expected)
    }
  }
  for(const [k,row] of Object.entries(report.ms)){
    const sorted=row.samples.slice().sort((a,b)=>a-b)
    row.median=(sorted[7]+sorted[8])/2
    row.p95=sorted[15]
    console.log(k,row.first,row.median,row.p95)
  }
  const inputs={
    unique:expected,
    varied:Array.from({length:64},(_,i)=>terms.map((_,j)=>(i*137+j*17)%997)).map(counts=>({counts})),
    repeated:Array(64).fill(expected[0]),
    mixed:Array.from({length:64},(_,i)=>i%9?expected[i%4]:{error:'ENOENT'}),
    sparse:Array.from({length:64},(_,i)=>i%10?{counts:terms.map(()=>0)}:expected[i%8])
  }
  for(const encoding of ['o200k_base','cl100k_base']){
    const enc=getEncoding(encoding)
    const size=o=>enc.encode(JSON.stringify(o)).length
    const table=report.tokens[encoding]={}
    for(const [name,results] of Object.entries(inputs)){
      const full={id:1,results},wire=pack(full)
      assert.deepEqual(unpack(JSON.parse(JSON.stringify(wire))),full)
      const before=size(full),after=size(wire)
      table[name]={before,after,savedPercent:+(100*(1-after/before)).toFixed(2)}
    }
    console.log(encoding,table)
  }
  await writeFile(join(import.meta.dirname,'g4-results.json'),JSON.stringify(report,null,2)+'\n')
}finally{
  await Promise.all([serial.close(),parallel.close()])
  await rm(root,{recursive:true,force:true})
}
