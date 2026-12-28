import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import assert from 'node:assert/strict'
process.chdir(import.meta.dirname)
const read=f=>readFileSync(f,'utf8')
const report=JSON.parse(read('results.json'))
assert.equal(report.state,'pass')
assert.equal(report.done,196)
const nodes={}
const sandbox={document:{getElementById:id=>nodes[id]??={},createElement:()=>({}),head:{append(){}}}}
sandbox.window=sandbox
vm.runInNewContext(read('index.html').split('<script>')[1].split('</script>')[0],sandbox)
vm.runInNewContext(read('live.js'),sandbox)
assert.equal(vm.runInNewContext('JSON.stringify(last)',sandbox),JSON.stringify(report))
assert.equal(nodes.cards.innerHTML.match(/<article>/g).length,2)
for(const s of report.sets){
 for(const [key,times] of Object.entries(s.results)){
  assert.equal(times.length,14);assert(times.every(x=>x>0))
  const arr=times.slice().sort((a,b)=>a-b)
  const m=(arr[6]+arr[7])/2
  console.log(s.n,key,m.toFixed(2),Math.max(...times))
  assert(nodes.cards.innerHTML.includes(m.toFixed(2)+' ms'))
 }
}
nodes.metric.onclick()
assert(nodes.sub.textContent.includes('P95'))
console.log('stored G0 report and dashboard logic OK (does not test the current search code)')

