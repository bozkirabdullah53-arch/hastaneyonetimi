// Authorized server-side diagnostics. Only SELECT/GET; tokens remain in memory.
import assert from 'node:assert/strict'
import { createApp } from './index.js'
const {app,pool}=await createApp({logger:false})
try {
  const admins=await pool.query("select u.id from global_admins g join users u on u.id=g.user_id where lower(u.email)='abdullahbozkir@gmail.com' and u.status='approved' and u.email_verified_at is not null")
  assert.equal(admins.rowCount,1,'existing global admin retained')
  const get=async(url,user)=>{
    const token=app.jwt.sign({sub:user,mfa:true},{expiresIn:'1m'})
    const r=await app.inject({method:'GET',url:'/api'+url,headers:{authorization:`Bearer ${token}`}})
    assert.equal(r.statusCode,200,`${url}: ${r.body}`)
    return r.json()
  }
  const users=await get('/admin/users',admins.rows[0].id)
  const expected=(await pool.query('select count(*)::int as n from users')).rows[0].n
  assert.equal(users.length,expected)
  const workspaces=await pool.query("select w.id,(select wm.user_id from workspace_members wm join users u on u.id=wm.user_id where wm.workspace_id=w.id and u.status='approved' and u.email_verified_at is not null order by case when wm.role='owner' then 0 else 1 end limit 1) as member from workspaces w")
  let financial=0,audits=0
  for(const workspace of workspaces.rows){
    assert.ok(workspace.member,'workspace still has an approved member')
    const base=`/workspaces/${workspace.id}`
    financial+=(await get(base+'/financial-records',workspace.member)).records.length
    await get(base+'/budgets',workspace.member)
    const runs=(await get(base+'/audits',workspace.member)).runs
    audits+=runs.length
    for(const run of runs)await get(base+`/audits/${run.id}/details`,workspace.member)
    const output=await get(base+'/export',workspace.member)
    assert.ok(Array.isArray(output.recordRevisions))
  }
  console.log(JSON.stringify({globalAdminPreserved:true,adminUsersEndpoint:200,visibleUsers:users.length,workspaces:workspaces.rowCount,financialRecords:financial,auditRuns:audits,readOnly:true}))
}finally{await app.close();await pool.end()}
