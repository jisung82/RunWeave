import {open,stat} from 'node:fs/promises'
import {TextDecoder} from 'node:util'
import {setTimeout as delay} from 'node:timers/promises'

const limit=16n*1024n*1024n
function check(info){
  if(!info.isFile()||info.size>limit)throw Error('Expected regular file <=16 MiB')
}

// A file that is being written can change during one read. Retry a few
// times, then report FILE_CHANGED rather than return a torn result.
export async function snapshot(file){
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
    const data=Buffer.alloc(Number(before.size))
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

export function countLines(bytes,terms){
  const data=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
  if(data.includes('\0'))throw Error('Binary input')
  const counts=terms.map(()=>0)
  let pos=0
  while(pos<data.length){
    const end=data.indexOf('\n',pos)
    const line=data.slice(pos,end<0?data.length:end)
    for(let i=0;i<terms.length;i++)if(line.includes(terms[i]))counts[i]++
    if(end<0)break
    pos=end+1
  }
  return counts
}
