import {parentPort,workerData} from 'node:worker_threads'
import {search} from './search.mjs'

parentPort.on('message',async ({files,terms,cache})=>{
  const results=[]
  for(const file of files)results.push(await search(workerData,file,terms,cache))
  parentPort.postMessage(results)
})
