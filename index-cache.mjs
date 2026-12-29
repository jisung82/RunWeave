import {snapshot,countLines} from './snapshot.mjs'
import {validateTerms} from './scan.mjs'

// Each lane owns its own LRU. Entries are exact byte snapshots plus a lazy
// literal -> matching line count index. No filesystem timestamp shortcuts.
export class CountIndex {
  entries=new Map()
  bytes=0
  constructor(budget=16*1024*1024){
    if(!Number.isSafeInteger(budget)||budget<0)throw Error('BAD_BUDGET')
    this.budget=budget
  }
  async query(file,terms) {
    validateTerms(terms)
    const previous=this.entries.get(file)
    const bytes=await snapshot(file,previous?.bytes)
    const index=previous?.bytes===bytes?previous.index:new Map()
    const missing=[...new Set(terms.filter(t=>!index.has(t)))]
    if(missing.length){
      const counts=countLines(bytes,missing)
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
