import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js'
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js'
import {z} from 'zod'
import {realpath,stat} from 'node:fs/promises'
import {isAbsolute} from 'node:path'
import {setImmediate as tick,setTimeout as delay} from 'node:timers/promises'
import {Queue} from './queue.mjs'
import {Pool} from './pool.mjs'
import {pack} from './codec.mjs'

if(!process.argv[2]||!isAbsolute(process.argv[2]))throw Error('Expected an absolute project directory')
const root=await realpath(process.argv[2])
if(!(await stat(root)).isDirectory())throw Error('Not a directory')
const pool=new Pool(root)
const server=new McpServer({name:'runweave',version:'0.6.1'})
const reply=(data,isError=false)=>({content:[{type:'text',text:JSON.stringify(data)}],isError})
const queue=new Queue()
const pending=new Set()
let closing=false

server.registerTool('count_lines',{
  description:'Count matching lines per literal (case sensitive) in project UTF-8 files. Results follow file order, counts follow term order. Check each error. Compact mode: rows are counts arrays or error strings, dict indexed by refs or runs [index,length,...], cols are per-term constants or vectors for n files.',
  inputSchema:z.object({
    files:z.array(z.string().min(1).max(1024)).min(1).max(128),
    terms:z.array(z.string().min(1).max(256).regex(/^[^\r\n\0]+$/)).min(1).max(32),
    compact:z.boolean().default(false),
    cache:z.boolean().default(true)
  }).strict(),
  annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}
},(args,{signal})=>{
  const job=count(args,signal)
  pending.add(job)
  return job.finally(()=>pending.delete(job))
})
async function count(args,signal){
  if(Buffer.byteLength(JSON.stringify(args))>65536)return reply({error:'REQUEST_TOO_LARGE'},true)
  try{
    return await queue.submit(signal,async()=>{
      const results=await pool.run(args.files,args.terms,args.cache,signal)
      return reply(args.compact?pack({results}):{results},results.every(r=>r.error))
    })
  }catch(e){
    return reply({error:['CANCELLED','BUSY','CLOSED'].includes(e.message)?e.message:'SEARCH_FAILED'},true)
  }
}
async function shutdown(){
  if(closing)return
  closing=true
  queue.close()
  await pool.close()
  await server.close()
}
// Requests already received get up to one second to finish after the client
// closes its end. Ticks let the SDK dispatch the last request and send replies.
async function drain(){
  await tick()
  await Promise.race([Promise.allSettled([...pending]),delay(1000,undefined,{ref:false})])
  await tick()
  await shutdown()
}
process.stdin.once('end',drain)
process.stdout.on('error',shutdown)
process.once('SIGTERM',shutdown)
process.once('SIGINT',shutdown)
await server.connect(new StdioServerTransport())
