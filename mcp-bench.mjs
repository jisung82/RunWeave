import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import {join} from 'node:path'
import {getEncoding} from 'js-tiktoken'
import assert from 'node:assert/strict'
import {scan} from './scan.mjs'
import {unpack} from './codec.mjs'
const root=import.meta.dirname
const files=['scan.mjs','index-cache.mjs','codec.mjs','pool.mjs','lane.mjs','search.mjs','worker.mjs','mcp.mjs']
const terms=['import','const ','await','export','async','throw ']
const counts=await Promise.all(files.map(f=>scan(join(root,f),terms)))
const enc=getEncoding('o200k_base')
const client=new Client({name:'rw-bench',version:'1.0.0'})
const start=performance.now()
await client.connect(new StdioClientTransport({command:process.execPath,args:[join(root,'mcp.mjs'),root]}))
try {
  const inventory=await client.listTools()
  const ready=performance.now()-start
  async function measure(mode){
    const t=performance.now()
    const responses=[]
    for(const group of mode==='single'?files.map(f=>[f]):[files]){
      const r=await client.callTool({name:'count_lines',arguments:{files:group,terms,compact:mode==='compact'}})
      assert.equal(r.isError,false)
      responses.push(r.content[0].text)
    }
    const ms=performance.now()-t
    assert.deepEqual(responses.flatMap(x=>unpack(JSON.parse(x)).results.map(r=>r.counts)),counts)
    return {ms,tokens:responses.reduce((n,t)=>n+enc.encode(t).length,0)}
  }
  console.log('connect+list ms',ready,'schema JSON tokens',enc.encode(JSON.stringify(inventory.tools)).length)
  console.log('first batch ms',(await measure('batch')).ms)
  const modes=['single','batch','compact']
  const stats={single:[],batch:[],compact:[]}
  for(const m of modes)await measure(m)
  for(let i=0;i<21;i++)for(let j=0;j<3;j++){
    const mode=modes[(i+j)%3]
    stats[mode].push(await measure(mode))
  }
  for(const [mode,runs] of Object.entries(stats)){
    const sorted=runs.map(r=>r.ms).sort((a,b)=>a-b)
    console.log(mode,{median:sorted[10],p95:sorted[19],responseTokens:runs[0].tokens})
  }
}finally{await client.close()}
