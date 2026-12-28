import {readFile,stat} from 'node:fs/promises'
import {TextDecoder} from 'node:util'
import {validateTerms} from './scan.mjs'

// Each lane owns its own LRU. Entries are exact byte snapshots plus a lazy
// literal -> matching line count index. No filesystem timestamp shortcuts.
export class CountIndex {
  entries=new Map()
  bytes=0
  constructor(budget=16*1024*1024){this.budget=budget}
  async query(file,terms) {
    validateTerms(terms)
    const info=await stat(file)
    if(!info.isFile()||info.size>16*1024*1024)throw Error('Expected regular file <=16 MiB')
    const bytes=await readFile(file)
    if(bytes.length>16*1024*1024)throw Error('Expected regular file <=16 MiB')
    const previous=this.entries.get(file)
    const index=previous?.bytes.equals(bytes)?previous.index:new Map()
    const missing=[...new Set(terms.filter(t=>!index.has(t)))]
    if(missing.length){
      const data=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
      if(data.includes('\0'))throw Error('Binary input')
      const counts=missing.map(()=>0)
      let pos=0
      while(pos<data.length){
        const end=data.indexOf('\n',pos)
        const line=data.slice(pos,end<0?data.length:end)
        for(let i=0;i<missing.length;i++)if(line.includes(missing[i]))counts[i]++
        if(end<0)break
        pos=end+1
      }
      missing.forEach((term,i)=>index.set(term,counts[i]))
    }
    const result=terms.map(term=>index.get(term))
    while(index.size>128)index.delete(index.keys().next().value)
    this.drop(file)
    if(bytes.length<=this.budget){
      this.entries.set(file,{bytes,index})
      this.bytes+=bytes.length
      while(this.entries.size>32||this.bytes>this.budget)this.drop(this.entries.keys().next().value)
    }
    return result
  }
  drop(file){
    const entry=this.entries.get(file)
    if(entry){this.bytes-=entry.bytes.length;this.entries.delete(file)}
  }
}
