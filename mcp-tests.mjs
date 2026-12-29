import {test,after} from 'node:test'
import assert from 'node:assert/strict'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import {join} from 'node:path'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {unpack} from './codec.mjs'
const root=await mkdtemp(join(tmpdir(),'rw mcp-'))
const client=new Client({name:'runweave-check',version:'1.0.0'})
const transport=new StdioClientTransport({command:process.execPath,args:[join(import.meta.dirname,'mcp.mjs'),root]})
await client.connect(transport)
after(async()=>{await client.close();await rm(root,{recursive:true,force:true})})
const file='파일 a.txt'
await writeFile(join(root,file),'한글 한글\nabc\nabc')
const request=(args={})=>client.callTool({name:'count_lines',arguments:{files:[file],terms:['한글','abc'],...args}})
const parse=r=>JSON.parse(r.content[0].text)
test('read-only inventory',async()=>{
  const {tools}=await client.listTools()
  assert.deepEqual(tools.map(t=>t.name),['count_lines'])
  assert.equal(tools[0].annotations.readOnlyHint,true)
})
test('partial errors and compact roundtrip',async()=>{
  const files=[file,'../secret','absent',file]
  const a=await request({files})
  assert.equal(a.isError,false)
  assert.deepEqual(parse(a).results,[{counts:[1,2]},{error:'BAD_PATH'},{error:'ENOENT'},{counts:[1,2]}])
  assert.deepEqual(unpack(parse(await request({files,compact:true}))).results,parse(a).results)
})
test('bad input, denied paths and all-failed requests',async()=>{
  for(const args of [{terms:[]},{files:[]},{files:['../x']},{files:[join(root,file)]},{command:'echo hi'},{terms:['a\nb']}])
    assert.equal((await request(args)).isError,true)
})
test('concurrent calls, changed file, no-match',async()=>{
  await writeFile(join(root,file),'xyz')
  const results=await Promise.all(Array.from({length:6},(_,i)=>request({terms:[i%2?'abc':'xyz']})))
  results.forEach((r,i)=>assert.deepEqual(parse(r).results,[{counts:[i%2?0:1]}]))
})
test('MCP abort followed by a successful tool call',async()=>{
  const controller=new AbortController()
  const large='cancel.txt'
  await writeFile(join(root,large),'ab\n'.repeat(50000))
  const task=client.callTool({name:'count_lines',arguments:{
    files:Array(128).fill(large),terms:['ab','b'],cache:false
  }},undefined,{signal:controller.signal,timeout:10000})
  const timer=setTimeout(()=>controller.abort(),5)
  try{await assert.rejects(task,e=>e.name==='AbortError'||/abort/i.test(e.message))}
  finally{clearTimeout(timer)}
  const next=await request({files:[large],terms:['ab','z']})
  assert.deepEqual(parse(next).results,[{counts:[50000,0]}])
})
test('invalid filename must not resolve to the replacement-character file',async()=>{
  await writeFile(join(root,'a\ufffd.txt'),'abc')
  for(const cache of [true,false])for(const compact of [true,false]){
    const files=['a\ud800.txt','a\udfff.txt','a\ufffd.txt','a\ufffd.txt']
    const res=unpack(parse(await request({files,cache,compact})))
    assert.deepEqual(res.results,[{error:'BAD_PATH'},{error:'BAD_PATH'},{counts:[0,1]},{counts:[0,1]}])
  }
})
