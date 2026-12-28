// A bare array means counts, a string means a per-file error.
// Use the shortest JSON representation by byte length, including envelope.
export function pack(reply) {
  const {id,results}=reply
  const rows=results.map(r=>r.counts??r.error)
  const lookup=new Map(),dict=[],refs=[],runs=[]
  for(const row of rows){
    const key=JSON.stringify(row)
    if(!lookup.has(key)){lookup.set(key,dict.length);dict.push(row)}
    const ref=lookup.get(key)
    refs.push(ref)
    if(runs.at(-2)===ref)runs[runs.length-1]++
    else runs.push(ref,1)
  }
  const options=[reply,{id,rows},{id,dict,refs},{id,dict,runs}]
  // Columns that never change need only one number. Keep variable
  // columns in file order so a decoder does not need file names.
  if(rows.length && rows.every(row=>Array.isArray(row)&&row.length===rows[0].length)){
    const cols=rows[0].map((v,i)=>rows.every(row=>row[i]===v)?v:rows.map(row=>row[i]))
    options.push({id,n:rows.length,cols})
  }
  const bytes=options.map(o=>Buffer.byteLength(JSON.stringify(o)))
  return options[bytes.indexOf(Math.min(...bytes))]
}

export function unpack(reply) {
  if(reply.cols){
    const {id,n,cols}=reply
    if(!Number.isInteger(n)||n<1||n>128||!Array.isArray(cols)||cols.length>32||
      cols.some(col=>Array.isArray(col)?col.length!==n||!col.every(Number.isSafeInteger):!Number.isSafeInteger(col)))
      throw Error('BAD_COLUMNS')
    return {id,results:Array.from({length:n},(_,i)=>({counts:cols.map(col=>Array.isArray(col)?col[i]:col)}))}
  }
  if(!reply.dict&&!reply.rows)return reply
  const {id,dict,refs,runs}=reply
  let rows=reply.rows
  if(!rows){
    const indices=refs??[]
    if(!refs){
      if(!Array.isArray(runs)||runs.length%2)throw Error('BAD_RUNS')
      for(let i=0;i<runs.length;i+=2){
        const n=runs[i+1]
        if(!Number.isInteger(n)||n<1||n>128-indices.length)throw Error('BAD_RUNS')
        for(let k=0;k<n;k++)indices.push(runs[i])
      }
    }
    if(indices.length>128)throw Error('BAD_SIZE')
    rows=indices.map(i=>{
      if(!Number.isInteger(i)||i<0||i>=dict.length)throw Error('BAD_REF')
      return dict[i]
    })
  }
  return {id,results:rows.map(row=>Array.isArray(row)?{counts:[...row]}:{error:row})}
}
