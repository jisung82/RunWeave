import {spawn} from 'node:child_process'
import {join} from 'node:path'
const root=process.cwd()
const exe=process.env.CODEX_BIN || (process.platform==='win32'?'codex.exe':'codex')
const args=[join(import.meta.dirname,'mcp.mjs'),root]
const child=spawn(exe,[
  '-c','mcp_servers.runweave.command='+JSON.stringify(process.execPath),
  '-c','mcp_servers.runweave.args='+JSON.stringify(args),
  ...process.argv.slice(2)
],{stdio:'inherit'})
child.once('error',e=>{console.error(e.message);process.exitCode=1})
child.once('exit',code=>{process.exitCode=code??1})
