import {test,after} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,realpath,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {CountIndex} from './index-cache.mjs'
import {scan} from './scan.mjs'
import {Pool} from './pool.mjs'
import {Queue} from './queue.mjs'
import {pack,unpack} from './codec.mjs'
const root=await realpath(await mkdtemp(join(tmpdir(),'rw-deep-')))
after(()=>rm(root,{recursive:true,force:true}))
const path=join(root,'a.txt')
const index=new CountIndex()

test('G5 stale lane reply after partial post failure',async()=>{
  const p=new Pool(root,2)
  try{
    await writeFile(path,'x')
    await writeFile(join(root,'b.txt'),'x'.repeat(1500000)+'\nx\nx')
    await assert.rejects(p.run(['a.txt',()=>{}],['x']),{name:'DataCloneError'})
    assert.deepEqual(await p.run(['b.txt','b.txt'],['x']),[{counts:[3]},{counts:[3]}])
  }finally{await p.close()}
})
test('close is a barrier and is idempotent',async()=>{
  const p=new Pool(root,2)
  const run=p.run(['a.txt'],['x'])
  const stop=p.close()
  assert.equal(stop,p.close())
  await assert.rejects(p.run(['a.txt'],['x']),/CLOSED/)
  await assert.rejects(run,/CLOSED/)
  await stop
  await assert.rejects(p.run(['a.txt'],['x']),/CLOSED/)
  assert.equal(p.lanes.length,0)
})
test('abort active work, recover for next batch',async()=>{
  const p=new Pool(root,2)
  try{
    const ac=new AbortController()
    const run=p.run(Array(128).fill('b.txt'),['x'],false,ac.signal)
    await assert.rejects(p.run(['a.txt'],['x']),/BUSY/)
    ac.abort()
    await assert.rejects(run,/CANCELLED/)
    assert.equal(p.lanes.length,0)
    assert.deepEqual(await p.run(['a.txt'],['x']),[{counts:[1]}])
  }finally{await p.close()}
})
test('cancelled queue entries immediately free all seven waiting slots',async()=>{
  const q=new Queue(),live=new AbortController(),cancel=new AbortController()
  const gate=Promise.withResolvers()
  const first=q.submit(live.signal,()=>gate.promise)
  const waiting=Array.from({length:7},()=>assert.rejects(q.submit(cancel.signal,()=>assert.fail()),/CANCELLED/))
  await assert.rejects(q.submit(live.signal,()=>0),/BUSY/)
  cancel.abort()
  assert.equal(q.waiting.length,0)
  const order=[]
  const next=Array.from({length:7},(_,i)=>q.submit(live.signal,()=>order.push(i)))
  gate.resolve()
  await Promise.all([first,...waiting,...next])
  assert.deepEqual(order,[0,1,2,3,4,5,6])
  q.close()
  await assert.rejects(q.submit(live.signal,()=>0),/CANCELLED/)
})
test('reject unpaired surrogate without rejecting emoji',async()=>{
  await writeFile(path,'😀')
  for(const fn of [scan,index.query.bind(index)]){
    await assert.rejects(fn(path,['\ud83d']),/Invalid/)
    assert.deepEqual(await fn(path,['😀']),[1])
  }
})
test('exact byte limit, over limit, and empty lines',async()=>{
  const bytes=Buffer.alloc(16*1024*1024,10)
  bytes[0]=120
  await writeFile(path,bytes)
  for(const fn of [scan,index.query.bind(index)])assert.deepEqual(await fn(path,['x']),[1])
  await writeFile(path,'x',{flag:'a'})
  for(const fn of [scan,index.query.bind(index)])await assert.rejects(fn(path,['x']),/16 MiB/)
  assert.throws(()=>new CountIndex(-1),/BAD_BUDGET/)
})
test('reject malformed counts, conflicting envelopes and sizes',()=>{
  for(const msg of [{dict:[null],refs:[0]},{cols:[-1],n:1},{rows:[[1.5]]},{rows:[[0],[1,2]]},
    {rows:Array(129).fill([1])},{rows:[[1]],cols:[2],n:1},{results:[{counts:[-1]}]},
    {dict:[[1]],refs:[0],runs:[0,1]},{rows:[Array(33).fill(1)]}])
    assert.throws(()=>unpack(msg),/BAD_/)
})
test('1000 deterministic wire round trips with and without id',()=>{
  let seed=11
  const rand=n=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)>>>8)%n
  for(let k=0;k<1000;k++){
    const w=1+rand(32)
    const results=Array.from({length:1+rand(128)},()=>rand(7)===0?{error:'ENOENT'}:
      {counts:Array.from({length:w},()=>rand(1+k%11))})
    const a=k%2?{id:k,results}:{results}
    assert.deepEqual(unpack(JSON.parse(JSON.stringify(pack(a)))),a)
  }
})
test('independent oracle for 200 edits with BOM, CRLF, Unicode and duplicate terms',async()=>{
  for(let i=0;i<200;i++){
    const lines=Array.from({length:1+i%50},(_,j)=>['a+a','ab','한글','😀','', 'x x'][(j*i+i)%6])
    const terms=['a','+','한','😀','x','a','absent']
    const expected=terms.map(t=>lines.filter(row=>row.indexOf(t)>=0).length)
    await writeFile(path,(i%3?'':'\ufeff')+lines.join(i%2?'\r\n':'\n'))
    assert.deepEqual(await scan(path,terms),expected)
    assert.deepEqual(await index.query(path,terms),expected)
  }
})

test('block boundaries, very long lines, BOM and UTF-8 agree with whole-file oracle',async()=>{
  const terms=['😀','한','x','x','absent','\ufeff','한😀','abc','xy']
  for(const offset of [-5,-1,0,1,8,65536]){
    const text='\ufeff'+'x'.repeat(65535)+'\n\ufeff한😀\r\n'+'y'.repeat(65536+offset)+
      '한😀abc\n'+('ab한😀x\r\n'.repeat(24000))+'한😀abc'
    await writeFile(path,text)
    const lines=text.slice(1).split('\n')
    const expected=terms.map(t=>lines.filter(l=>l.includes(t)).length)
    assert.deepEqual(await scan(path,terms),expected)
    assert.deepEqual(await index.query(path,terms),expected)
  }
})
test('large input validates the tail even if all terms are absent',async()=>{
  const prefix=Buffer.alloc(200000,97)
  for(const [tail,error] of [[[0],/Binary/],[[255],/encoded data/],[[0,240],/encoded data/]]){
    await writeFile(path,Buffer.concat([prefix,Buffer.from(tail)]))
    await assert.rejects(scan(path,['missing']),error)
  }
})
test('spare buffers do not alias parallel reads or cached bytes',async()=>{
  const a=join(root,'large-a'),b=join(root,'large-b')
  const size=1024*1024
  await Promise.all([writeFile(a,'a'.repeat(size)),writeFile(b,'b'.repeat(size))])
  const terms=['a','b']
  const c=new CountIndex()
  for(let i=0;i<4;i++){
    assert.deepEqual(await c.query(a,terms),[1,0])
    assert.deepEqual(await Promise.all([scan(b,terms),scan(a,terms),c.query(b,terms)]),
      [[0,1],[1,0],[0,1]])
    assert.equal(c.entries.get(a).bytes[0],97)
    assert.equal(c.entries.get(b).bytes[0],98)
  }
  await writeFile(a,'b'.repeat(size))
  assert.deepEqual(await c.query(a,terms),[0,1])
})

test('sparse and dense literals preserve order across changing blocks',async()=>{
  const text='a\n'.repeat(32768)+'한😀\r\n'.repeat(12000)+'z'.repeat(66000)
  const terms=['z','b','한','a','한','a','😀','\ufeff']
  await writeFile(path,text)
  const expected=[1,0,12000,32768,12000,32768,12000,0]
  assert.deepEqual(await scan(path,terms),expected)
  assert.deepEqual(await index.query(path,terms),expected)
})
