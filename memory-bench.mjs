// Run from the checkout under test. Pass a second checkout as argv[2] for comparison.
import {Pool} from './pool.mjs'
import assert from 'node:assert/strict'
import {mkdtemp,realpath,writeFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {execFileSync} from 'node:child_process'
import {pathToFileURL} from 'node:url'

const mib=n=>+(n/1048576).toFixed(1)
async function run(folder,kind){
  const Target=folder==='current'?Pool:(await import(pathToFileURL(join(folder,'pool.mjs')))).Pool
  const root=await realpath(await mkdtemp(join(tmpdir(),'rw-mem-')))
  const p=new Target(root,4)
  const large=kind==='large'||kind==='cached'
  const files=Array.from({length:large?4:40},(_,i)=>i+'.txt')
  const line='abc'.padEnd(127,'x')+'\n'
  const rows=large?131072:2
  const samples=[]
  try{
    for(const f of files)await writeFile(join(root,f),line.repeat(rows))
    const rounds=large?12:10000
    let start
    for(let i=-2;i<rounds;i++){
      if(i===0)start=performance.now()
      const names=large?files:Array.from({length:16},(_,j)=>files[(i+j+40)%40])
      const result=await p.run(names,['abc','missing'],kind==='cached'||(!large&&i%9!==0))
      assert.deepEqual(result,names.map(()=>({counts:[rows,0]})))
      if(large||(i+1)%1000===0)samples.push(mib(process.memoryUsage().rss))
    }
    return {ms:Math.round(performance.now()-start),maxSampleMiB:Math.max(...samples),lastMiB:samples.at(-1)}
  }finally{await p.close();await rm(root,{recursive:true,force:true})}
}
if(process.argv[2]==='--child'){
  console.log(JSON.stringify(await run(process.argv[3],process.argv[4])))
}else{
  const base=process.argv[2]
  for(const kind of ['large','cached','small']){
    const order=base?[base,'current']:['current']
    if(kind!=='small')order.push(...[...order].reverse())
    for(const folder of order){
      const output=execFileSync(process.execPath,[import.meta.filename,'--child',folder,kind],
        {encoding:'utf8',timeout:300000})
      console.log('RW-BENCH',kind,folder,output.trim())
    }
  }
}
