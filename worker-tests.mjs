import {test,after} from 'node:test'
import {spawn,spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {mkdtemp,writeFile,rm,symlink,mkdir,lstat,realpath,stat} from 'node:fs/promises'
import {tmpdir,homedir} from 'node:os'
import {join,dirname,relative,sep} from 'node:path'
import {randomUUID} from 'node:crypto'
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
test('nested files and missing files inside root keep their normal results',async()=>{
  await mkdir(join(dir,'nested'))
  await writeFile(join(dir,'nested','sample'),'x')
  for(const cache of [true,false]){
    const files=['nested/sample','nested/missing']
    assert.deepEqual(await ask(request(8,{files,cache})),
      {id:8,results:[{counts:[0,0,1]},{error:'ENOENT'}]})
  }
})
test('reject links pointing outside root before resolving children',async t=>{
  const other=join(temp,'sibling')
  await mkdir(other)
  await writeFile(join(other,'sample'),'x')
  let root=dir, link='link'
  try { await symlink(other,join(dir,link),process.platform==='win32'?'junction':'dir') }
  catch(e){
    if(e.code!=='EPERM'||process.platform!=='win32')throw e
    // Read-only fallback on Windows hosts that deny junction creation.
    root=await realpath(dirname(homedir()))
    link='All Users'
    const junction=join(root,link)
    assert.ok((await lstat(junction)).isSymbolicLink())
    assert.ok((await stat(junction)).isDirectory())
    assert.ok(relative(root,await realpath(junction)).startsWith('..'+sep))
    t.diagnostic('Using existing Windows All Users junction')
  }
  const files=[link,join(link,randomUUID())]
  if(root===dir)files.push(join(link,'sample'))
  const input=[request(4,{file:link}),request(9,{files,cache:false}),request(10,{files})]
  const result=spawnSync(process.execPath,[join(import.meta.dirname,'worker.mjs'),root],
    {input:input.join('\n')+'\n',encoding:'utf8',timeout:10000,windowsHide:true})
  assert.equal(result.status,0,result.error?.message??result.stderr)
  const results=files.map(()=>({error:'BAD_PATH'}))
  assert.deepEqual(result.stdout.trim().split('\n').map(line=>JSON.parse(line)),
    [{id:4,error:'BAD_PATH'},{id:9,results},{id:10,results}])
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
