import {test,after} from 'node:test'
import assert from 'node:assert/strict'
import {writeFile,mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {scan} from './scan.mjs'
const dir=await mkdtemp(join(tmpdir(),'lab-test-'))
after(()=>rm(dir,{recursive:true,force:true}))
const file=join(dir,'공백 test.txt')
for(const [name,data,terms,expected] of [
 ['empty','',['x'],[0]],
 ['unicode and CRLF','안녕 안녕\r\n안녕\nhello',['안녕','hello','없음'],[2,1,0]],
 ['literal','.*\na\n--\n$(echo)',['.*','--','$(echo)'],[1,1,1]],
 ['duplicate','aaaa\nab',['aa','aa','a'],[1,1,2]],
 ['BOM','\ufeffabc\n',['abc','\ufeff'],[1,0]]
])test(name,async()=>{await writeFile(file,data);assert.deepEqual(await scan(file,terms),expected)})
test('invalid requests',async()=>{for(const t of [[],[''],['a\nb'],Array(33).fill('x')])await assert.rejects(scan(file,t),/Invalid/)})
test('binary',async()=>{await writeFile(file,'a\0b');await assert.rejects(scan(file,['a']),/Binary/)})
test('invalid utf8',async()=>{await writeFile(file,Buffer.from([255]));await assert.rejects(scan(file,['a']),/encoded data/)})
test('change visible',async()=>{for(const s of ['one','two']){await writeFile(file,s);assert.deepEqual(await scan(file,['two']),[+(s==='two')])}})
test('missing',async()=>await assert.rejects(scan(join(dir,'missing'),['a']),{code:'ENOENT'}))
