// Regressions from the independent G6 audit. The MCP cases speak raw JSON-RPC
// so that they observe the server, not the SDK client's own abort handling.
import {test,after} from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {appendFileSync} from 'node:fs'
import {mkdtemp,open,realpath,rm,writeFile} from 'node:fs/promises'
import {createInterface} from 'node:readline'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Pool} from './pool.mjs'
import {scan} from './scan.mjs'
import {pack,unpack} from './codec.mjs'
const root=await realpath(await mkdtemp(join(tmpdir(),'rw-regress-')))
after(()=>rm(root,{recursive:true,force:true}))
const small=join(root,'small.txt')
await writeFile(small,'x\ny\nx')
await writeFile(join(root,'big.txt'),'x\n'.repeat(1500000))

// Append to the file inside the first `times` reads, between the two checks.
async function whileGrowing(file,times,fn){
  const handle=await open(small),proto=Object.getPrototypeOf(handle),{read}=proto
  await handle.close()
  let reads=0
  proto.read=async function(...args){
    const result=await read.apply(this,args)
    if(reads++<times)appendFileSync(file,'x\n')
    return result
  }
  try{await fn()}finally{proto.read=read}
  return reads
}
test('file changed during a read is retried, then counted in full',async()=>{
  const file=join(root,'log.txt')
  await writeFile(file,'x\n')
  const reads=await whileGrowing(file,2,async()=>assert.deepEqual(await scan(file,['x']),[3]))
  assert.equal(reads,3)
})
test('file that never settles is reported, not counted',async()=>{
  const file=join(root,'busy.txt')
  await writeFile(file,'x\n')
  const reads=await whileGrowing(file,Infinity,()=>assert.rejects(scan(file,['x']),/FILE_CHANGED/))
  assert.equal(reads,5)
})

// Hold back terminate() on one lane to make the ordering deterministic.
async function abortWithSlowLane(){
  const pool=new Pool(root,2),ac=new AbortController(),gate=Promise.withResolvers()
  await pool.run(['small.txt','small.txt'],['x'])
  const {worker}=pool.lanes[0],terminate=worker.terminate.bind(worker)
  worker.terminate=async()=>{await terminate();await gate.promise}
  const state={run:false,close:false}
  const run=assert.rejects(pool.run(['big.txt','big.txt'],['x'],false,ac.signal),/CANCELLED/).then(()=>{state.run=true})
  const exits=pool.lanes.map(l=>new Promise(r=>l.worker.once('exit',r)))
  ac.abort()
  return {pool,gate,state,run,exits}
}
const settle=()=>new Promise(r=>setTimeout(r,30))
test('aborted run holds the batch lock until every lane has stopped',async()=>{
  const {pool,gate,state,run,exits}=await abortWithSlowLane()
  await Promise.all(exits);await settle()
  assert.equal(state.run,false)
  await assert.rejects(pool.run(['small.txt'],['x']),/BUSY/)
  gate.resolve();await run
  assert.deepEqual(await pool.run(['small.txt'],['x']),[{counts:[2]}])
  await pool.close()
})
test('close right after abort waits for the aborted lanes',async()=>{
  const {pool,gate,state,run,exits}=await abortWithSlowLane()
  const closed=pool.close().then(()=>{state.close=true})
  await Promise.all(exits);await settle()
  assert.equal(state.close,false)
  gate.resolve();await Promise.all([run,closed])
})
test('pack never adds an id, unpack rejects a malformed error',()=>{
  const row={counts:[1,2]}
  for(const results of [[row,row],[row,{error:'ENOENT'}],Array(20).fill({error:'ENOENT'})]){
    assert.equal(Object.hasOwn(pack({results}),'id'),false)
    assert.deepEqual(unpack(pack({results})),{results})
    assert.deepEqual(unpack(pack({id:0,results})),{id:0,results})
  }
  for(const error of [5,'',null,{}])assert.throws(()=>unpack({error}),/BAD_REPLY/)
  assert.deepEqual(unpack({id:1,error:'BUSY'}),{id:1,error:'BUSY'})
})

// Never leave a server running after a failed test: it would hang the test run.
const children=[]
after(()=>children.forEach(child=>child.kill()))
async function connect(...flags){
  const child=spawn(process.execPath,[...flags,join(import.meta.dirname,'mcp.mjs'),root],{windowsHide:true,stdio:['pipe','pipe','pipe',...flags.length?['ipc']:[]]})
  children.push(child)
  const replies=new Map(),waiting=new Map(),order=[]
  createInterface({input:child.stdout}).on('line',line=>{
    const m=JSON.parse(line);order.push(m.id);replies.set(m.id,m);waiting.get(m.id)?.(m)
  })
  const send=m=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',...m})+'\n')
  const reply=id=>replies.has(id)?replies.get(id):new Promise(r=>waiting.set(id,r))
  const start=(id,files)=>send({id,method:'tools/call',params:{name:'count_lines',arguments:{files,terms:['x'],cache:false}}})
  // Bounded, so that a server that never exits fails the test instead of hanging it.
  const closed=new Promise(r=>child.once('close',r))
  const exit=()=>Promise.race([closed,new Promise(r=>setTimeout(r,8000,'still running').unref())])
  send({id:0,method:'initialize',params:{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'rw',version:'1'}}})
  await reply(0)
  send({method:'notifications/initialized'})
  return {child,replies,order,send,reply,start,closed,exit}
}
// Every id in `expected` is answered exactly once and nothing else is sent.
// Values: an error name, or the number of result rows.
function answered(c,expected){
  assert.deepEqual(c.order.toSorted((a,b)=>a-b),[0,...Object.keys(expected).map(Number)])
  for(const [id,want] of Object.entries(expected)){
    const {result}=c.replies.get(Number(id)),body=JSON.parse(result.content[0].text)
    assert.equal(body.error??body.results.length,want,'request '+id)
    assert.equal(result.isError,typeof want==='string','request '+id)
  }
}
const counts=m=>JSON.parse(m.result.content[0].text).results
const large=Array(128).fill('big.txt')
test('server stops running work on cancel',{timeout:30000},async()=>{
  const c=await connect()
  try{
    c.start(1,large);await c.reply(1)
    let t=performance.now();c.start(2,large);await c.reply(2)
    const full=performance.now()-t
    c.start(3,large);await settle()
    t=performance.now()
    c.send({method:'notifications/cancelled',params:{requestId:3}})
    c.start(4,['small.txt'])
    assert.deepEqual(counts(await c.reply(4)),[{counts:[2]}])
    const next=performance.now()-t
    assert.ok(next<full/2,'next reply took '+next+' ms, a full batch takes '+full+' ms')
    assert.equal(c.replies.has(3),false)
  }finally{c.child.kill();await c.closed}
})
test('requests received before end of input are answered, then the server exits',{timeout:30000},async()=>{
  const c=await connect()
  try{
    for(let id=1;id<=8;id++)c.start(id,['small.txt'])
    c.child.stdin.end()
    assert.equal(await c.exit(),0)
    answered(c,Object.fromEntries(Array.from({length:8},(_,i)=>[i+1,1])))
    for(let id=1;id<=8;id++)assert.deepEqual(counts(c.replies.get(id)),[{counts:[2]}])
  }finally{c.child.kill()}
})
// Slow enough that no machine finishes one of these within the one second limit.
const slow=(c,id)=>c.send({id,method:'tools/call',params:{name:'count_lines',arguments:{files:large,terms:Array.from({length:32},(_,i)=>'x'+i),cache:false}}})
test('end of input answers every request within the time limit',{timeout:30000},async()=>{
  const c=await connect()
  try{
    c.start(1,['small.txt'])
    for(let id=2;id<=10;id++)slow(c,id)
    c.start(11,['small.txt'])
    await c.reply(1)
    const t=performance.now()
    c.child.stdin.end()
    assert.equal(await c.exit(),0)
    assert.ok(performance.now()-t<3000)
    // Eight fit in the queue. The rest are refused at once, not timed out.
    const late=Object.fromEntries([2,3,4,5,6,7,8].map(id=>[id,'SHUTDOWN_TIMEOUT']))
    answered(c,{1:1,...late,9:'BUSY',10:'BUSY',11:'BUSY'})
  }finally{c.child.kill()}
})
test('cancelled requests stay unanswered when the server times out',{timeout:30000},async()=>{
  const c=await connect()
  try{
    for(let id=1;id<=4;id++)slow(c,id)
    await settle()
    for(const requestId of [1,3])c.send({method:'notifications/cancelled',params:{requestId}})
    c.child.stdin.end()
    assert.equal(await c.exit(),0)
    answered(c,{2:'SHUTDOWN_TIMEOUT',4:'SHUTDOWN_TIMEOUT'})
  }finally{c.child.kill()}
})
test('stop signal answers unfinished requests with CLOSED',{timeout:30000},async()=>{
  // Windows cannot deliver SIGTERM, so a preload raises the event when told to.
  // Input stays open: the server has to exit on its own.
  const c=await connect('--import','data:text/javascript,'+encodeURIComponent("process.once('message',late=>{process.disconnect();process.emit('SIGTERM');process.stdin.emit('data',Buffer.from(late))})"))
  try{
    for(let id=1;id<=3;id++)slow(c,id)
    await settle()
    // The message is one more request, arriving right after the signal.
    c.child.send(JSON.stringify({jsonrpc:'2.0',id:4,method:'tools/call',params:{name:'count_lines',arguments:{files:['small.txt'],terms:['x']}}})+'\n')
    assert.equal(await c.exit(),0)
    answered(c,{1:'CLOSED',2:'CLOSED',3:'CLOSED',4:'CLOSED'})
  }finally{c.child.kill()}
})
