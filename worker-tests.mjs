import {test,after} from 'node:test'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {mkdtemp,writeFile,rm,symlink,mkdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'

const temp=await mkdtemp(join(tmpdir(),'rw-test-'))
const dir=join(temp,'root')
await mkdir(dir)
const file='파일 test.txt'
await writeFile(join(dir,file),'가나\n가가\n')
const child=spawn(process.execPath,[join(import.meta.dirname,'worker.mjs'),dir],{windowsHide:true})
const exit=once(child,'exit')
const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]()
const read=async()=>JSON.parse((await lines.next()).value)
const request=(id,over={})=>JSON.stringify({id,file,terms:['가','나','x'],...over})
const ask=async data=>{child.stdin.write(data+'\n');return read()}
after(async()=>{child.kill();await rm(temp,{recursive:true,force:true})})

test('partial UTF-8 frame',async()=>{
  const raw=Buffer.from(request(1)+'\r\n')
  const split=raw.indexOf('파')+1
  child.stdin.write(raw.subarray(0,split))
  child.stdin.write(raw.subarray(split))
  assert.deepEqual(await read(),{id:1,counts:[2,1,0]})
})
test('bad frames and oversized frame do not poison next request',async()=>{
  for(const [line,error] of [['{','BAD_JSON'],['null','BAD_ID'],['x'.repeat(65537),'LINE_TOO_LONG']])
    assert.equal((await ask(line)).error,error)
  assert.equal((await ask(request(2))).id,2)
})
test('reject absolute paths, traversal and stream names',async()=>{
  for(const path of ['../secret',join(dir,file),'name:stream'])
    assert.deepEqual(await ask(request(3,{file:path})),{id:3,error:'BAD_PATH'})
})
test('reject links pointing outside root',async t=>{
  const other=join(temp,'sibling')
  await mkdir(other)
  try { await symlink(other,join(dir,'link'),process.platform==='win32'?'junction':'dir') }
  catch(e){ if(e.code==='EPERM')return t.skip('Link creation denied'); throw e }
  assert.equal((await ask(request(4,{file:'link'}))).error,'BAD_PATH')
})
test('request failures remain isolated',async()=>{
  assert.equal((await ask(request(5,{file:'absent'}))).error,'ENOENT')
  assert.equal((await ask(request(6,{terms:[]}))).error,'Invalid literal query')
  await writeFile(join(dir,file),'x')
  assert.deepEqual(await ask(request(7)),{id:7,counts:[0,0,1]})
})
test('ordered burst and final unterminated frame',async()=>{
  child.stdin.end(Array.from({length:100},(_,i)=>request(i)).join('\n'))
  for(let i=0;i<100;i++) assert.deepEqual(await read(),{id:i,counts:[0,0,1]})
  assert.equal((await exit)[0],0)
})
