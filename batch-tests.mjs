import {test,after} from 'node:test'
import assert from 'node:assert/strict'
import {realpath} from 'node:fs/promises'
import {Pool} from './pool.mjs'
import {scan} from './scan.mjs'
const root=await realpath(import.meta.dirname)
const pool=new Pool(root,3)
after(()=>pool.close())
test('bounds',async()=>{
  assert.throws(()=>new Pool(root,9),/BAD_WIDTH/)
  for(const files of [null,[],Array(129).fill('x')])await assert.rejects(pool.run(files,['a']),/BAD_BATCH/)
})
test('partial failures and duplicates retain input order',async()=>{
  const a=await pool.run(['scan.mjs','../outside','absent.txt','scan.mjs',false],['export','import'])
  assert.deepEqual(a,[{counts:await scan(root+'/scan.mjs',['export','import'])},{error:'BAD_PATH'},{error:'ENOENT'},a[0],{error:'BAD_PATH'}])
  assert.equal(pool.lanes.length,3)
})
test('128 jobs, stable order across lanes',async()=>{
  const files=Array.from({length:128},(_,i)=>i%2?'worker.mjs':'scan.mjs')
  const terms=['node:','await','import']
  const expected=await Promise.all(files.slice(0,2).map(f=>scan(root+'/'+f,terms)))
  assert.deepEqual(await pool.run(files,terms),files.map((_,i)=>({counts:expected[i%2]})))
})
test('lost lane is replaced on the next request',async()=>{
  const p=new Pool(root,1)
  try{
    const first=await p.run(['scan.mjs'],['export'])
    await p.lanes[0].worker.terminate()
    assert.deepEqual(await p.run(['scan.mjs'],['export']),first)
  }finally{await p.close()}
})
test('initial and replacement workers use the young generation budget',async()=>{
  const p=new Pool(root,1)
  try{
    for(let i=0;i<2;i++){
      assert.deepEqual(await p.run(['scan.mjs'],['export']),[{counts:[2]}])
      const {worker}=p.lanes[0]
      assert.equal(worker.resourceLimits.maxYoungGenerationSizeMb,12)
      if(i===0)await worker.terminate()
    }
  }finally{await p.close()}
})
test('one dispatch per distinct path only with caching, separate result arrays',async()=>{
  const p=new Pool(root,4)
  try{
    const files=Array(12).fill('scan.mjs')
    const rows=await p.run(files,['export'])
    assert.equal(p.lanes.length,1)
    assert.equal(rows.length,12)
    rows[0].counts[0]=99
    assert.deepEqual(rows[1],{counts:[2]})
    assert.deepEqual(await p.run(files,['export'],false),files.map(()=>({counts:[2]})))
    assert.equal(p.lanes.length,4)
  }finally{await p.close()}
})
