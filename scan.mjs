import {snapshot,countLines} from './snapshot.mjs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

export function validateTerms(terms){
  if(!Array.isArray(terms)||!terms.length||terms.length>32||
      terms.some(t=>typeof t!=='string'||!t||!t.isWellFormed()||t.length>256||/[\r\n\0]/.test(t))) throw Error('Invalid literal query')
}
export async function scan(file,terms){
  validateTerms(terms)
  return countLines(await snapshot(file),terms)
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  console.log(JSON.stringify(await scan(process.argv[2],process.argv.slice(3))))
}
