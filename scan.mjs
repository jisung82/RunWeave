import {readFile,stat} from 'node:fs/promises'
import {TextDecoder} from 'node:util'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

export function validateTerms(terms){
  if(!Array.isArray(terms)||!terms.length||terms.length>32||
      terms.some(t=>typeof t!=='string'||!t||t.length>256||/[\r\n\0]/.test(t))) throw Error('Invalid literal query')
}
export async function scan(file,terms){
  validateTerms(terms)
  const info=await stat(file)
  if(!info.isFile()||info.size>16*1024*1024)throw Error('Expected regular file <=16 MiB')
  const data=new TextDecoder('utf-8',{fatal:true}).decode(await readFile(file))
  if(data.includes('\0'))throw Error('Binary input')
  const counts=terms.map(()=>0)
  for(const line of data.split('\n')){
    for(let i=0;i<terms.length;i++)if(line.includes(terms[i]))counts[i]++
  }
  return counts
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  console.log(JSON.stringify(await scan(process.argv[2],process.argv.slice(3))))
}
