// A bare array means counts, a string means a per-file error.
// Use the shortest JSON representation by byte length, including envelope.
export function pack(reply) {
  const {results}=reply
  const envelope=Object.hasOwn(reply,'id')?{id:reply.id}:{}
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
  const options=[reply,{...envelope,rows},{...envelope,dict,refs},{...envelope,dict,runs}]
  // Columns that never change need only one number. Keep variable
  // columns in file order so a decoder does not need file names.
  if(rows.length && rows.every(row=>Array.isArray(row)&&row.length===rows[0].length)){
    const cols=rows[0].map((v,i)=>rows.every(row=>row[i]===v)?v:rows.map(row=>row[i]))
    options.push({...envelope,n:rows.length,cols})
  }
  const bytes=options.map(o=>Buffer.byteLength(JSON.stringify(o)))
  return options[bytes.indexOf(Math.min(...bytes))]
}

export function unpack(reply) {
  if(!reply || typeof reply!=='object' || Array.isArray(reply))throw Error('BAD_REPLY')
  const has=key=>Object.hasOwn(reply,key)
  const envelope=results=>has('id')?{id:reply.id,results}:{results}
  const count=v=>Number.isSafeInteger(v)&&v>=0
  const bounded=(a,max)=>Array.isArray(a)&&a.length>0&&a.length<=max
  const checkRows=rows=>{
    if(!bounded(rows,128))throw Error('BAD_SIZE')
    let width
    for(const row of rows){
      if(typeof row==='string'&&row.length)continue
      if(!bounded(row,32)||!row.every(count)|| (width!==undefined&&width!==row.length))
        throw Error('BAD_ROW')
      width=row.length
    }
  }
  const shapes=['dict','cols','rows','results','error'].filter(has)
  if(shapes.length!==1 || (!has('dict')&&(has('refs')||has('runs'))) || (has('n')&&!has('cols')))
    throw Error('BAD_REPLY')
  if(has('error')){
    if(typeof reply.error!=='string'||!reply.error)throw Error('BAD_REPLY')
    return reply
  }
  if(has('results')){
    if(!bounded(reply.results,128))throw Error('BAD_SIZE')
    checkRows(reply.results.map(r=>{
      if(r&&Array.isArray(r.counts)&&!Object.hasOwn(r,'error'))return r.counts
      if(r&&typeof r.error==='string'&&!Object.hasOwn(r,'counts'))return r.error
      throw Error('BAD_ROW')
    }))
    return reply
  }
  if(has('cols')){
    const {n,cols}=reply
    if(!Number.isInteger(n)||n<1||n>128||!bounded(cols,32)||
      cols.some(col=>Array.isArray(col)?col.length!==n||!col.every(count):!count(col)))
      throw Error('BAD_COLUMNS')
    return envelope(Array.from({length:n},(_,i)=>({counts:cols.map(col=>Array.isArray(col)?col[i]:col)})))
  }
  let rows=reply.rows
  if(has('dict')){
    const {dict,refs,runs}=reply
    checkRows(dict)
    if(has('refs')===has('runs'))throw Error('BAD_REPLY')
    const indices=has('refs')?refs:[]
    if(has('runs')){
      if(!bounded(runs,256)||runs.length%2)throw Error('BAD_RUNS')
      for(let i=0;i<runs.length;i+=2){
        const n=runs[i+1]
        if(!Number.isInteger(n)||n<1||n>128-indices.length)throw Error('BAD_RUNS')
        for(let k=0;k<n;k++)indices.push(runs[i])
      }
    }
    if(!bounded(indices,128))throw Error('BAD_SIZE')
    rows=indices.map(i=>{
      if(!Number.isInteger(i)||i<0||i>=dict.length)throw Error('BAD_REF')
      return dict[i]
    })
  }
  checkRows(rows)
  return envelope(rows.map(row=>Array.isArray(row)?{counts:[...row]}:{error:row}))
}
