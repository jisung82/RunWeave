// Generate project-local settings for a trusted checkout. Never overwrite
// existing configuration, and never change client approval settings.
import {mkdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
const root=process.cwd()
const command=process.execPath
const args=[join(import.meta.dirname,'mcp.mjs'),root]
const config={command,args}
async function create(path,content){
  try{await writeFile(path,content+'\n',{flag:'wx'});console.log('Created',path)}
  catch(e){
    if(e.code!=='EEXIST')throw e
    console.warn('Existing file left intact. Merge manually if needed:',path)
    console.warn(content)
  }
}
await create('.mcp.json',JSON.stringify({mcpServers:{runweave:{type:'stdio',...config}}},null,2))
await mkdir('.codex',{recursive:true})
await create('.codex/config.toml','[mcp_servers.runweave]\ncommand = '+JSON.stringify(command)+'\nargs = '+JSON.stringify(args))
