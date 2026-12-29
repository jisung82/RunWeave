import {Worker} from 'node:worker_threads'
import {availableParallelism} from 'node:os'

export class Pool {
  lanes=[]
  constructor(root,width=Math.min(4,availableParallelism())){
    if(!Number.isInteger(width)||width<1||width>8)throw Error('BAD_WIDTH')
    this.root=root
    this.width=width
  }
  async run(files,terms,cache=true,signal){
    if(this.closing)throw Error('CLOSED')
    if(signal?.aborted)throw Error('CANCELLED')
    if(!Array.isArray(files)||!files.length||files.length>128)throw Error('BAD_BATCH')
    if(this.busy)throw Error('BUSY')
    this.busy=true
    let stopping
    const abort=()=>{stopping=this.stopLanes()}
    signal?.addEventListener('abort',abort,{once:true})
    try{
      // Only exact repeats within a cache-enabled request share a read.
      let positions
      if(cache!==false && files.length>1){
        const seen=new Map()
        for(const name of files)if(!seen.has(name))seen.set(name,seen.size)
        if(seen.size!==files.length){
          positions=files.map(name=>seen.get(name))
          files=[...seen.keys()]
        }
      }
      const size=Math.min(files.length,this.width)
      const output=new Array(files.length)
      // Do not release the batch lock until every posted job has settled,
      // even if one worker cannot start or clone a message.
      const jobs=await Promise.allSettled(Array.from({length:size},async (_,i)=>{
        const lane=this.lanes[i]??=this.start(i)
        const subset=files.filter((_,j)=>j%size===i)
        const results=await new Promise((resolve,reject)=>{
          lane.pending=resolve
          try{lane.worker.postMessage({files:subset,terms,cache})}
          catch(e){lane.pending=null;reject(e)}
        })
        subset.forEach((_,j)=>{output[i+size*j]=results?.[j]??{error:'LANE_EXIT'}})
      }))
      if(signal?.aborted)throw Error('CANCELLED')
      if(this.closing)throw Error('CLOSED')
      const failure=jobs.find(job=>job.status==='rejected')
      if(failure)throw failure.reason
      if(positions)return positions.map(i=>{
        const row=output[i]
        return row.counts?{counts:row.counts.slice()}:{...row}
      })
      return output
    }finally{
      signal?.removeEventListener('abort',abort)
      try{if(stopping)await stopping}finally{this.busy=false}
    }
  }
  start(i){
    const worker=new Worker(new URL('./lane.mjs',import.meta.url),{
      workerData:this.root,
      // Limit short-lived allocations per lane without changing the host's V8 flags.
      resourceLimits:{maxYoungGenerationSizeMb:12}
    })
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
  stopLanes(){
    const old=this.lanes
    this.lanes=[]
    // Include lanes that an earlier abort is still terminating.
    this.stopped=Promise.all([this.stopped,...old.map(l=>l?.worker.terminate())]).then(()=>{})
    return this.stopped
  }
  close(){
    return this.closing??=this.stopLanes()
  }
}
