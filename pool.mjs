import {Worker} from 'node:worker_threads'
import {availableParallelism} from 'node:os'

// A single JSONL client sends one batch at a time. Each lane handles a
// disjoint, stable subset of positions and stays alive between batches.
export class Pool {
  lanes = []
  constructor(root, width=Math.min(4,availableParallelism())) {
    if (!Number.isInteger(width) || width<1 || width>8) throw Error('BAD_WIDTH')
    this.root=root
    this.width=width
  }
  async run(files,terms,cache=true) {
    if (!Array.isArray(files)||!files.length||files.length>128) throw Error('BAD_BATCH')
    if (this.busy) throw Error('BUSY')
    this.busy=true
    try {
      const size=Math.min(files.length,this.width)
      const output=new Array(files.length)
      await Promise.all(Array.from({length:size},async (_,i)=>{
        const lane=this.lanes[i] ??= this.start(i)
        const subset=files.filter((_,j)=>j%size===i)
        const results=await new Promise(resolve=>{
          lane.pending=resolve
          lane.worker.postMessage({files:subset,terms,cache})
        })
        subset.forEach((_,j)=>{output[i+size*j]=results?.[j]??{error:'LANE_EXIT'}})
      }))
      return output
    } finally { this.busy=false }
  }
  start(i) {
    const worker=new Worker(new URL('./lane.mjs',import.meta.url),{workerData:this.root})
    const lane={worker}
    const settle=value=>{lane.pending?.(value);lane.pending=null}
    worker.on('message',settle)
    const failed=()=>{
      if(this.lanes[i]===lane)this.lanes[i]=null
      settle(null)
    }
    worker.on('error',failed)
    worker.on('exit',failed)
    return lane
  }
  async close() {
    await Promise.all(this.lanes.map(l=>l?.worker.terminate()))
    this.lanes=[]
  }
}
