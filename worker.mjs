// One trusted local client, one response per line. No network listener.
import {once} from 'node:events'
import {realpath} from 'node:fs/promises'
import {Pool} from './pool.mjs'
import {search} from './search.mjs'

import {pack} from './codec.mjs'
const root = await realpath(process.argv[2] ?? process.cwd())
const limit = 64 * 1024
const buffer = Buffer.alloc(limit)
const decoder = new TextDecoder('utf-8', {fatal:true})
let size = 0, overflow = false

const pool=new Pool(root)
async function handle(line) {
  if (!line) return {id:null, error:'LINE_TOO_LONG'}
  let req
  try { req = JSON.parse(decoder.decode(line)) }
  catch { return {id:null, error:'BAD_JSON'} }
  if (!Number.isSafeInteger(req?.id)) return {id:null, error:'BAD_ID'}
  const {id,file,terms,files,cache}=req
  if(files===undefined)return {id,...await search(root,file,terms,cache)}
  try {
    const results=await pool.run(files,terms,cache)
    return req.compact===true?pack({id,results}):{id,results}
  } catch(e){return {id,error:e.message}}
}
async function respond() {
  const result = await handle(overflow ? null : buffer.subarray(0,size))
  size = 0
  overflow = false
  if (!process.stdout.write(JSON.stringify(result)+'\n')) await once(process.stdout,'drain')
}

try {
for await (const chunk of process.stdin) {
  let pos = 0
  while (pos < chunk.length) {
    const end = chunk.indexOf(10,pos)
    const part = chunk.subarray(pos,end < 0 ? chunk.length : end)
    if (size + part.length > limit) overflow = true
    if (!overflow) size += part.copy(buffer,size)
    if (end < 0) break
    await respond()
    pos = end+1
  }
}
if (size || overflow) await respond()
} finally { await pool.close() }
