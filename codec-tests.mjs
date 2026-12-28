import {test} from 'node:test'
import {spawnSync} from 'node:child_process'
import {pack,unpack} from './codec.mjs'
import assert from 'node:assert/strict'
for(const [label,fn] of [
  ['runs',i=>i<64?{error:'ENOENT'}:{counts:[0,0,1]}],
  ['refs',i=>i%2?{error:'ENOENT'}:{counts:[0,1,2]}],
  ['rows',i=>i%2?{error:'ERR'+i}:{counts:[i]}],
  ['cols',i=>({counts:[1,i,2]})]
])test('wire parity '+label,()=>{
  const reply={id:1,results:Array.from({length:128},(_,i)=>fn(i))}
  const compressed=pack(reply)
  assert.ok(compressed[label])
  assert.deepEqual(unpack(JSON.parse(JSON.stringify(compressed))),reply)
})
test('malformed expansion rejected',()=>{
  assert.throws(()=>unpack({n:129,cols:[0]}),/BAD_COLUMNS/)
  assert.throws(()=>unpack({dict:[[1]],runs:[0,1e9]}),/BAD_RUNS/)
  assert.throws(()=>unpack({dict:[[1]],refs:[1]}),/BAD_REF/)
})
test('JSONL end-to-end with errors, cache bypass, batch then G1',()=>{
  const req={id:3,files:['scan.mjs','missing.txt','../escape','scan.mjs'],terms:['TextDecoder']}
  const input=[req,{...req,compact:true},{...req,cache:false},{id:4,file:'scan.mjs',terms:req.terms}].map(x=>JSON.stringify(x)).join('\n')
  const child=spawnSync(process.execPath,['worker.mjs'],{cwd:import.meta.dirname,input,encoding:'utf8',timeout:15000,windowsHide:true})
  assert.equal(child.status,0,child.stderr)
  const [a,b,c,d]=child.stdout.trim().split('\n').map(s=>JSON.parse(s))
  assert.deepEqual(a,unpack(b))
  assert.deepEqual(a,c)
  assert.equal(a.results[1].error,'ENOENT')
  assert.equal(a.results[2].error,'BAD_PATH')
  assert.deepEqual(a.results[0].counts,d.counts)
})
