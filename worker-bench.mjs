import {spawn,execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import assert from 'node:assert/strict'
const exec=promisify(execFile)
const dir=await mkdtemp(join(tmpdir(),'rw-bench-'))
const terms=['TODO','error','alpha','테스트','missing','beta']
const report={node:process.version,platform:process.platform,terms,sets:[]}
let id=0
async function measure(n){
  const file='sample.txt'
  const path=join(dir,file)
  const data=Array.from({length:n},(_,i)=>[i,i%7?'alpha':'beta',i%11?'ok':'error',i%17?'':'테스트',i%31?'':'TODO TODO'].join(' ')).join('\r\n')
  await writeFile(path,data)
  const expected=[31,11,0,17,0,7].map(x=>x?Math.ceil(n/x):0)
  expected[2]=n-expected[5]
  const cli=async()=>JSON.parse((await exec(process.execPath,[join(import.meta.dirname,'scan.mjs'),path,...terms],{windowsHide:true,timeout:15000})).stdout)
  const start=performance.now()
  const child=spawn(process.execPath,[join(import.meta.dirname,'worker.mjs'),dir],{windowsHide:true})
  const exit=once(child,'exit')
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]()
  const worker=async()=>{
    child.stdin.write(JSON.stringify({id:++id,file,terms,cache:false})+'\n')
    const reply=JSON.parse((await lines.next()).value)
    assert.equal(reply.id,id)
    return reply.counts
  }
  const watchdog=setTimeout(()=>child.kill(),60000)
  try{
    const first=await worker()
    const startupMs=performance.now()-start
    assert.deepEqual(first,expected)
    assert.deepEqual(await cli(),expected)
    const ms={cli:[],worker:[]}
    for(let i=0;i<30;i++){
      for(const fn of i%2?[worker,cli]:[cli,worker]){
        const begin=performance.now()
        const result=await fn()
        const elapsed=performance.now()-begin
        assert.deepEqual(result,expected)
        ms[fn.name].push(+elapsed.toFixed(3))
      }
    }
    child.stdin.end()
    assert.equal((await exit)[0],0)
    const stats={}
    for(const [name,a] of Object.entries(ms)){
      const s=a.slice().sort((a,b)=>a-b)
      stats[name]={median:(s[14]+s[15])/2,p95:s[28],total:a.reduce((x,y)=>x+y)}
    }
    console.log(n, startupMs,stats,'ratio',stats.cli.median/stats.worker.median)
    report.sets.push({n,bytes:Buffer.byteLength(data),expected,startupMs,ms,stats})
  }finally{clearTimeout(watchdog);if(child.exitCode===null)child.kill()}
}
try{
  for(const n of [512,65536])await measure(n)
  await writeFile(join(import.meta.dirname,'worker-results.json'),JSON.stringify(report,null,2)+'\n')
}finally{await rm(dir,{recursive:true,force:true})}
