import {mkdtemp,realpath,writeFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
import {Pool} from './pool.mjs'
import {pack,unpack} from './codec.mjs'
const root=await realpath(await mkdtemp(join(tmpdir(),'rw-stress-')))
const p=new Pool(root,4)
const files=Array.from({length:40},(_,i)=>i+'.txt')
const lengths=files.map((_,i)=>i+1)
const update=i=>writeFile(join(root,files[i]),'abc 한글\n'.repeat(lengths[i]))
const checkpoints=[]
const mib=n=>+(n/1048576).toFixed(2)
const sample=round=>{
  global.gc?.()
  const {rss,heapUsed}=process.memoryUsage()
  checkpoints.push({round,rssMiB:mib(rss),mainHeapMiB:mib(heapUsed),lanes:p.lanes.length})
}
try{
  await Promise.all(files.map((_,i)=>update(i)))
  for(let round=1;round<=500;round++){
    if(round%5===0){
      const i=(round/5)%files.length
      lengths[i]++
      await update(i)
    }
    const ids=Array.from({length:16},(_,i)=>(round+i)%files.length)
    const inputs=ids.map(i=>files[i])
    const expected=ids.map(i=>({counts:[lengths[i],lengths[i],0]}))
    if(round%7===0){inputs.push('absent');expected.push({error:'ENOENT'})}
    const results=await p.run(inputs,['abc','한글','absent'],round%9!==0)
    assert.deepEqual(results,expected)
    assert.deepEqual(unpack(JSON.parse(JSON.stringify(pack({results})))),{results:expected})
    if(round%100===0)sample(round)
  }
}finally{await p.close();await rm(root,{recursive:true,force:true})}
sample('closed')
assert.equal(p.lanes.length,0)
console.log(JSON.stringify({node:process.version,forcedGC:!!global.gc,checkpoints},null,2))
