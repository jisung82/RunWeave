import {open,stat} from 'node:fs/promises'
import {isUtf8} from 'node:buffer'
import {TextDecoder} from 'node:util'
import {setTimeout as delay} from 'node:timers/promises'

const limit=16n*1024n*1024n
function check(info){
  if(!info.isFile()||info.size>limit)throw Error('Expected regular file <=16 MiB')
}

// A file that is being written can change during one read. Retry a few
// times, then report FILE_CHANGED rather than return a torn result.
export async function snapshot(file,previous){
  const data=await readStable(file)
  if(previous&&previous.equals(data)){
    recycle(data)
    return previous
  }
  return data
}

// Reads may borrow a private buffer. Never share a cached snapshot
// or an in-flight read. Drop the spare after a short idle period.
let spare,expiry
export async function countFile(file,terms){
  const data=await readStable(file)
  try{return countLines(data,terms)}
  finally{recycle(data)}
}
function recycle(data){
  if(data.length<1024*1024)return
  clearTimeout(expiry)
  spare=data
  expiry=setTimeout(()=>{spare=undefined},2000).unref()
}
async function readStable(file){
  for(let attempt=1;;attempt++){
    try{return await readOnce(file)}
    catch(e){
      if(e.message!=='FILE_CHANGED'||attempt===5)throw e
      await delay(attempt*2)
    }
  }
}

// Bound the allocation even if the file grows after we check its size.
async function readOnce(file){
  check(await stat(file,{bigint:true}))
  const handle=await open(file,'r')
  try {
    const before=await handle.stat({bigint:true})
    check(before)
    const size=Number(before.size)
    let data
    if(spare?.length===size){
      data=spare
      spare=undefined
      clearTimeout(expiry)
    }else data=Buffer.alloc(size)
    let pos=0
    while(pos<data.length){
      const {bytesRead}=await handle.read(data,pos,data.length-pos,pos)
      if(!bytesRead)throw Error('FILE_CHANGED')
      pos+=bytesRead
    }
    const after=await handle.stat({bigint:true})
    const current=await stat(file,{bigint:true})
    for(const key of ['size','mtimeNs','ctimeNs','ino','dev']){
      if(before[key]!==after[key]||after[key]!==current[key])throw Error('FILE_CHANGED')
    }
    return data
  }finally{await handle.close()}
}

// Decode complete lines in bounded blocks. Only the initial UTF-8 BOM is metadata.
const block=64*1024
function addLines(data,terms,counts){
  // Skip literals absent from this block. For dense hits, scan the lines once.
  if(data.length>=4096){
    const active=terms.filter(term=>data.includes(term))
    if(!active.length)return
    if(active.length!==terms.length){
      const partial=active.map(()=>0)
      scanLines(data,active,partial)
      for(let i=0,j=0;i<terms.length;i++){
        if(terms[i]===active[j])counts[i]+=partial[j++]
      }
      return
    }
  }
  scanLines(data,terms,counts)
}

function scanLines(data,terms,counts){
  let pos=0
  while(pos<data.length){
    const end=data.indexOf('\n',pos)
    const line=data.slice(pos,end<0?data.length:end)
    for(let i=0;i<terms.length;i++)if(line.includes(terms[i]))counts[i]++
    if(end<0)break
    pos=end+1
  }
}

export function countLines(bytes,terms){
  const counts=terms.map(()=>0)
  if(bytes.length<=block){
    const data=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
    if(data.includes('\0'))throw Error('Binary input')
    addLines(data,terms,counts)
    return counts
  }
  if(!isUtf8(bytes)){
    const error=new TypeError('The encoded data was not valid for encoding utf-8')
    error.code='ERR_ENCODING_INVALID_ENCODED_DATA'
    throw error
  }
  if(bytes.includes(0))throw Error('Binary input')
  const buf=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  let start=buf[0]===0xef&&buf[1]===0xbb&&buf[2]===0xbf?3:0
  while(start<buf.length){
    let end=Math.min(start+block,buf.length)
    if(end<buf.length){
      const lf=buf.subarray(start,end).lastIndexOf(10)
      if(lf<0){
        // One oversized line. Valid UTF-8 literals match directly at byte boundaries.
        const next=buf.indexOf(10,end)
        const line=buf.subarray(start,next<0?buf.length:next)
        for(let i=0;i<terms.length;i++)if(line.includes(terms[i]))counts[i]++
        if(next<0)break
        start=next+1
        continue
      }
      end=start+lf+1
    }
    addLines(buf.toString('utf8',start,end),terms,counts)
    start=end
  }
  return counts
}
