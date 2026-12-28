import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtemp,writeFile,rm,rename} from 'node:fs/promises'
import {join} from 'node:path'
import {homedir,tmpdir} from 'node:os'
import {scan} from './scan.mjs'
import assert from 'node:assert/strict'
process.chdir(import.meta.dirname)
const run=promisify(execFile)
const bash=process.env.SILL_BASH||join(homedir(),'AppData/Local/Programs/sill/bash.exe')
const tmp=await mkdtemp(join(tmpdir(),'silllab-'))
const opts={cwd:tmp,timeout:15000,windowsHide:true}
const cmd=async s=>(await run(bash,['-c',s],opts)).stdout.trim()
const terms=['TODO','error','alpha','테스트','missing','beta']
const queries=terms.map((t,i)=>"v=$(rg --no-config -F -c -- '"+t+"' sample.txt); r=$?; if [ $r -le 1 ]; then echo "+i+" \${v:-0}; else echo "+i+" FAIL; fi")
function parse(output){
  const rows=output.trim().split(/\r?\n/).sort()
  assert.equal(rows.length,terms.length)
  return rows.map((row,i)=>{assert.match(row,new RegExp('^'+i+' [0-9]+$'));return Number(row.split(' ')[1])})
}
const file=join(tmp,'sample.txt')
const direct=terms.map(t=>"rg --no-config --include-zero -Fc -- '"+t+"' sample.txt || test $? = 1 || exit 2").join('\n')
const awk="awk '{"+terms.map((t,i)=>'if(index($0,"'+t+'")) a['+i+']++;').join('')+"} END {for(i=0;i<6;i++) print a[i]+0}' sample.txt"
async function numbers(command){
  const raw=await cmd(command)
  assert.match(raw,/^\d+(\r?\n\d+){5}$/)
  return raw.split(/\r?\n/).map(Number)
}
const methods={
  direct:()=>numbers(direct),
  awk:()=>numbers(awk),
  separate:async()=>{let rows=[];for(const q of queries)rows.push(await cmd(q));return parse(rows.join('\n'))},
  batch:async()=>parse(await cmd(queries.join('\n'))),
  parallel:async()=>parse(await cmd(queries.map(q=>'('+q+') &').join('\n')+'\nwait')),
  cli:async()=>JSON.parse((await run(process.execPath,[join(import.meta.dirname,'scan.mjs'),file,...terms],opts)).stdout),
  hot:()=>scan(file,terms)
}
const names=Object.keys(methods)
const report={state:'running',rounds:14,terms,done:0,total:196,sets:[],node:process.version}
async function publish(){
  await writeFile('live.tmp','window.showReport('+JSON.stringify(report)+')')
  await rename('live.tmp','live.js')
}
try{
  report.sill=(await run(bash,['--version'],opts)).stdout.trim()
  report.rg=(await cmd('rg --version')).split(/\r?\n/)[0]
  await publish()
  for(const n of [512,65536]){
    const rows=Array.from({length:n},(_,i)=>[i,i%7?'alpha':'beta',i%11?'ok':'error',i%17?'':'테스트',i%31?'':'TODO TODO'].join(' '))
    const data=rows.join('\r\n')
    await writeFile(file,data)
    const expected=[31,11,0,17,0,7].map(x=>x?Math.ceil(n/x):0)
    expected[2]=n-expected[5]
    const set={n,bytes:Buffer.byteLength(data),expected,results:Object.fromEntries(names.map(k=>[k,[]]))}
    report.sets.push(set)
    for(let r=-1;r<report.rounds;r++){
      for(let j=0;j<names.length;j++){
        const k=names[(j+r+names.length)%names.length]
        const start=performance.now()
        const out=await methods[k]()
        const ms=performance.now()-start
        assert.deepEqual(out,expected,k+' '+JSON.stringify(out))
        if(r>=0){set.results[k].push(+ms.toFixed(3));report.done++;await publish()}
      }
    }
    console.log(n, Object.fromEntries(names.map(k=>{const a=set.results[k].slice().sort((x,y)=>x-y);return [k,(a[6]+a[7])/2]})))
  }
  report.state='pass'
  await writeFile('results.json',JSON.stringify(report,null,2))
}catch(e){report.state='fail';report.error=e.message;throw e}
finally{await publish();await rm(tmp,{recursive:true,force:true})}
