// Local, synthetic, memory-only UI fixture. Never connects to production.
import { readFile, readdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve, extname } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import bcrypt from 'bcryptjs'
import { createApp } from '../server/index.js'
process.env.DATABASE_URL='postgres://unused-local-fixture'
process.env.ACCESS_TOKEN_SECRET='local-disposable-test-secret-'.repeat(4)
process.env.TOTP_ENCRYPTION_KEY=Buffer.alloc(32,9).toString('base64')
process.env.WEB_ORIGIN='http://127.0.0.1:15173'
const db=new PGlite()
const query=(s,p)=>db.query(s,p)
const dir=new URL('../backend/migrations/',import.meta.url)
for(const file of (await readdir(dir)).filter(x=>x.endsWith('.sql')).sort()) await db.exec(await readFile(new URL(file,dir),'utf8'))
const hash=await bcrypt.hash('LocalTest!2026-Only',4)
const admin='10000000-0000-4000-8000-000000000001',member='10000000-0000-4000-8000-000000000002'
await query("insert into users(id,email,password_hash,first_name,surname,status,email_verified_at) values($1,'abdullahbozkir@gmail.com',$3,'TEST','Admin','approved',now()),($2,'member@example.test',$3,'TEST','Member','approved',now())",[admin,member,hash])
await query("insert into global_admins(user_id,email) values($1,'abdullahbozkir@gmail.com')",[admin])
const pool={query,connect:async()=>({query,release(){}}),end:async()=>{}}
const {app}=await createApp({pool,logger:false})
const staffMode=process.argv.includes('--staff')
if(staffMode){
  const w=(await query("insert into workspaces(name,institution_type,fiscal_year,created_by) values('Test','Test',2026,$1) returning id",[member])).rows[0].id
  await query("insert into workspace_members(workspace_id,user_id,role) values($1,$2,'owner')",[w,member])
  const staff=(await query("insert into institution_staff(workspace_id,first_name,surname,source,created_by) values($1,'Test','Personel','manual',$2) returning id",[w,member])).rows[0].id
  await query("insert into operation_tasks(workspace_id,title,staff_id,created_by,priority) values($1,'Test görevi',$2,$3,'normal')",[w,staff,member])
}
const root=resolve(staffMode?'node_modules/.navigation-test':'dist')
const mime={'.html':'text/html; charset=utf-8','.js':'application/javascript','.css':'text/css','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png'}
const server=createServer(async(req,res)=>{
  try{
    if(req.url.startsWith('/api/')){
      const chunks=[];for await(const chunk of req)chunks.push(chunk)
      const response=await app.inject({method:req.method,url:req.url,headers:req.headers,...(chunks.length?{payload:Buffer.concat(chunks)}:{})})
      res.writeHead(response.statusCode,response.headers);res.end(response.rawPayload);return
    }
    const pathname=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname)
    const file=resolve(root,'.'+(pathname==='/'?'/index.html':pathname))
    if(!file.startsWith(root))throw new Error('invalid path')
    const data=await readFile(file).catch(()=>readFile(resolve(root,'index.html')))
    res.writeHead(200,{'content-type':mime[extname(file)]||'text/html','cache-control':'no-store'});res.end(data)
  }catch(error){res.writeHead(500);res.end(error.message)}
})
server.listen(15173,'127.0.0.1',()=>console.log('Synthetic UI fixture ready at http://127.0.0.1:15173'))
