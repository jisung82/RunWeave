// Bounded FIFO. Remove cancelled waiters immediately, even when the
// running batch hasn't returned yet. The running task owns its signal.
export class Queue {
  waiting=[]
  active=false
  closed=false
  submit(signal,fn){
    if(this.closed||signal.aborted)return Promise.reject(Error('CANCELLED'))
    if(this.waiting.length+Number(this.active)>=8)return Promise.reject(Error('BUSY'))
    return new Promise((resolve,reject)=>{
      const cancel=()=>{
        const i=this.waiting.indexOf(job)
        if(i>=0)this.waiting.splice(i,1)
        signal.removeEventListener('abort',cancel)
        reject(Error('CANCELLED'))
      }
      const job={signal,fn,resolve,reject,cancel}
      signal.addEventListener('abort',cancel,{once:true})
      this.waiting.push(job)
      this.drain()
    })
  }
  async drain(){
    if(this.active)return
    this.active=true
    try{
      while(this.waiting.length){
        const job=this.waiting.shift()
        job.signal.removeEventListener('abort',job.cancel)
        try{job.resolve(await job.fn())}
        catch(e){job.reject(e)}
      }
    }finally{this.active=false}
  }
  close(){
    this.closed=true
    for(const job of [...this.waiting])job.cancel()
  }
}
