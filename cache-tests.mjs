import {test,after} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,utimes,stat,rm,rename} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {CountIndex} from './index-cache.mjs'
import {scan} from './scan.mjs'

const dir=await mkdtemp(join(tmpdir(),'rw-index-'))
after(()=>rm(dir,{recursive:true,force:true}))
const a=join(dir,'a'),b=join(dir,'b')
test('same size and restored timestamp, delete and recreate',async()=>{
  const c=new CountIndex()
  await writeFile(a,'abc')
  const {mtime}=await stat(a)
  assert.deepEqual(await c.query(a,['abc']),[1])
  await writeFile(a,'xyz')
  await utimes(a,mtime,mtime)
  assert.deepEqual(await c.query(a,['abc','xyz']),[0,1])
  await rename(a,b)
  await assert.rejects(c.query(a,['xyz']),{code:'ENOENT'})
  await writeFile(a,'123')
  assert.deepEqual(await c.query(a,['xyz']),[0])
})
test('invalid content never served from cache',async()=>{
  const c=new CountIndex()
  await writeFile(a,'abc')
  await c.query(a,['a'])
  await writeFile(a,'a\0b')
  await assert.rejects(c.query(a,['a']),/Binary/)
  await writeFile(a,Buffer.from([255]))
  await assert.rejects(c.query(a,['a']))
})
test('byte budget and eviction',async()=>{
  const c=new CountIndex(4)
  for(const path of [a,b]){await writeFile(path,'abc');await c.query(path,['a'])}
  assert.equal(c.bytes,3)
  assert.equal(c.entries.has(a),false)
  await writeFile(b,'abcde')
  assert.deepEqual(await c.query(b,['e']),[1])
  assert.equal(c.bytes,0)
})
test('index parity across changes, mixed hits and duplicate terms',async()=>{
  const c=new CountIndex()
  for(let i=0;i<20;i++){
    await writeFile(a,'\ufeff가나😀\r\n'.repeat(i)+'abc\nabc')
    for(const terms of [['가','abc'],['abc','abc','😀','가나','x'],['x','가']])
      assert.deepEqual(await c.query(a,terms),await scan(a,terms))
  }
  for(let i=0;i<150;i++)await c.query(a,[String(i)])
  assert.equal(c.entries.get(a).index.size,128)
})
