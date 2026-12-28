import {realpath} from 'node:fs/promises'
import {isAbsolute,relative,resolve,sep} from 'node:path'
import {scan} from './scan.mjs'

import {CountIndex} from './index-cache.mjs'
const index=new CountIndex()
function outside(root,path) {
  const rel=relative(root,path)
  return isAbsolute(rel)||rel==='..'||rel.startsWith('..'+sep)
}
export async function search(root,file,terms,cache=true) {
  if(typeof file!=='string'||!file||isAbsolute(file)||/[:\0]/.test(file)
      ||outside(root,resolve(root,file)))return {error:'BAD_PATH'}
  try {
    const path=await realpath(resolve(root,file))
    if(outside(root,path))return {error:'BAD_PATH'}
    return {counts:cache===false?await scan(path,terms):await index.query(path,terms)}
  } catch(e){return {error:e.code||e.message}}
}
