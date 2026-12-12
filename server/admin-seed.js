import { Pool } from 'pg'

const email=(process.env.GLOBAL_ADMIN_EMAIL||'').trim().toLowerCase()
const pool=new Pool({connectionString:process.env.ADMIN_BOOTSTRAP_DATABASE_URL,ssl:process.env.DATABASE_SSL==='true'?{rejectUnauthorized:true}:undefined})
try {
  if(!process.env.ADMIN_BOOTSTRAP_DATABASE_URL)throw new Error('Use the private database-owner connection only for this one-time bootstrap.')
  if(email!=='abdullahbozkir@gmail.com')throw new Error('Configured global admin must be abdullahbozkir@gmail.com')
  const result=await pool.query("select id,status,email_verified_at from users where email=$1",[email])
  if(!result.rowCount)throw new Error('Create the global-admin account with the normal membership flow first.')
  if(!result.rows[0].email_verified_at)throw new Error('The global-admin email must be verified before bootstrap.')
  await pool.query('insert into global_admins(user_id,email) values($1,$2) on conflict(user_id) do nothing',[result.rows[0].id,email])
  await pool.query("update users set status='approved',reviewed_at=coalesce(reviewed_at,now()),review_note='Initial global administrator bootstrap' where id=$1",[result.rows[0].id])
  console.log('Global administrator bootstrap completed for the verified configured account.')
} finally { await pool.end() }
