import Fastify from 'fastify'
import cors from '@fastify/cors'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import jwt from '@fastify/jwt'
import cookie from '@fastify/cookie'
import pg from 'pg'
import bcrypt from 'bcryptjs'
import { generateSecret, generateURI, verifySync } from 'otplib'
import QRCode from 'qrcode'
import nodemailer from 'nodemailer'
import { randomBytes, createHash, createCipheriv, createDecipheriv } from 'node:crypto'

const { Pool } = pg
const app = Fastify({ logger: true, trustProxy: true, bodyLimit: 64 * 1024 })
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 10, idleTimeoutMillis: 30000, connectionTimeoutMillis: 5000, ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined })
const accessSecret = process.env.ACCESS_TOKEN_SECRET
const encryptionKey = Buffer.from(process.env.TOTP_ENCRYPTION_KEY || '', 'base64')
const globalAdminEmail = (process.env.GLOBAL_ADMIN_EMAIL || 'abdullahbozkir@gmail.com').trim().toLowerCase()
const webOrigin = process.env.WEB_ORIGIN
const mailer = process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASSWORD ? nodemailer.createTransport({ host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), secure: process.env.SMTP_SECURE === 'true', auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD } }) : null

if (!process.env.DATABASE_URL || !accessSecret || accessSecret.length < 48 || encryptionKey.length !== 32 || !webOrigin) {
  throw new Error('DATABASE_URL, 48+ char ACCESS_TOKEN_SECRET, 32-byte base64 TOTP_ENCRYPTION_KEY and WEB_ORIGIN are required.')
}

await app.register(helmet, { contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' } })
await app.register(cors, { origin: webOrigin.split(',').map(item => item.trim()), credentials: true, methods: ['GET','POST','PATCH','DELETE','OPTIONS'] })
await app.register(rateLimit, { max: 120, timeWindow: '1 minute' })
await app.register(cookie)
await app.register(jwt, { secret: accessSecret })
app.addHook('onRequest',async(request,reply)=>{
  if(request.method==='POST'&&request.url!=='/api/health'){
    const origin=request.headers.origin
    if(origin&&!webOrigin.split(',').map(item=>item.trim()).includes(origin))return reply.code(403).send({error:'origin_not_allowed'})
    if(!request.headers['content-type']?.toLowerCase().startsWith('application/json'))return reply.code(415).send({error:'application_json_required'})
  }
})

const sha256 = value => createHash('sha256').update(value).digest('hex')
const randomToken = () => randomBytes(48).toString('base64url')
const encryptSecret = value => { const iv=randomBytes(12);const cipher=createCipheriv('aes-256-gcm',encryptionKey,iv);const data=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);return [iv.toString('base64url'),cipher.getAuthTag().toString('base64url'),data.toString('base64url')].join('.') }
const decryptSecret = value => { const [iv,tag,data]=value.split('.');const decipher=createDecipheriv('aes-256-gcm',encryptionKey,Buffer.from(iv,'base64url'));decipher.setAuthTag(Buffer.from(tag,'base64url'));return Buffer.concat([decipher.update(Buffer.from(data,'base64url')),decipher.final()]).toString('utf8') }
const cookieOptions = { httpOnly: true, secure: true, sameSite: 'strict', path: '/api/auth', maxAge: 60 * 60 * 24 * 14 }

function requireFields(body, fields) {
  for (const field of fields) if (typeof body?.[field] !== 'string' || !body[field].trim()) throw Object.assign(new Error(`${field} is required`), { statusCode: 400 })
}

async function sendVerification(email, code) {
  const link = `${webOrigin.split(',')[0].replace(/\/$/,'')}/?verify=${encodeURIComponent(code)}`
  await mailer.sendMail({ from: process.env.SMTP_FROM, to: email, subject: 'Hastane Yönetim Merkezi e-posta doğrulama', text: `Hesabınızı doğrulamak için bağlantıyı açın: ${link}\nBağlantı 30 dakika geçerlidir.`, html: `<p>Hesabınızı doğrulamak için aşağıdaki bağlantıyı açın:</p><p><a href="${link}">E-posta adresimi doğrula</a></p><p>Bağlantı 30 dakika geçerlidir.</p>` })
}

async function issueTokens(reply, user) {
  const accessToken = app.jwt.sign({ sub: user.id, email: user.email, mfa: true }, { expiresIn: '10m' })
  const refresh = randomToken()
  await pool.query('insert into refresh_sessions(user_id,token_hash,expires_at) values($1,$2,now()+interval \'14 days\')', [user.id, sha256(refresh)])
  reply.setCookie('hm_refresh', refresh, cookieOptions)
  return { accessToken, expiresIn: 600, user: { id: user.id, email: user.email, firstName: user.first_name, surname: user.surname, globalAdmin: await isGlobalAdmin(user.id) } }
}

async function authenticate(request, reply) {
  const token = request.headers.authorization?.replace(/^Bearer\s+/i,'')
  if (!token) return reply.code(401).send({ error: 'unauthorized' })
  try {
    request.auth = await app.jwt.verify(token)
    const result = await pool.query('select status,email_verified_at from users where id=$1', [request.auth.sub])
    if (!result.rowCount || !result.rows[0].email_verified_at) return reply.code(401).send({ error: 'email_not_verified' })
    if (result.rows[0].status !== 'approved') return reply.code(403).send({ error: result.rows[0].status === 'pending' ? 'membership_pending' : 'membership_not_approved' })
  } catch { return reply.code(401).send({ error: 'invalid_or_expired_token' }) }
}

async function isGlobalAdmin(userId) {
  const result=await pool.query('select 1 from global_admins g join users u on u.id=g.user_id where g.user_id=$1 and g.email=$2 and u.email=$2 and u.email_verified_at is not null and u.status=\'approved\'',[userId,globalAdminEmail])
  return result.rowCount>0
}

async function withWorkspace(request, reply, handler) {
  const workspaceId = request.headers['x-workspace-id']
  if (!workspaceId) return reply.code(400).send({ error: 'workspace_required' })
  const access = await pool.query('select role from workspace_members where workspace_id=$1 and user_id=$2', [workspaceId, request.auth.sub])
  if (!access.rowCount) return reply.code(404).send({ error: 'workspace_not_found' })
  request.workspace = { id: workspaceId, role: access.rows[0].role }
  return handler(request, reply)
}

await app.register(async api => {
  api.post('/auth/register', { config: { rateLimit: { max: 5, timeWindow: '15 minutes' } } }, async (request, reply) => {
    if(!mailer)return reply.code(503).send({error:'membership_email_not_configured'})
    requireFields(request.body, ['email','password','firstName','surname'])
    const { email, password, firstName, surname } = request.body
    const normalizedEmail = email.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) return reply.code(400).send({ error: 'invalid_email' })
    if (password.length < 12) return reply.code(400).send({ error: 'password_must_be_at_least_12_characters' })
    const passwordHash = await bcrypt.hash(password, 12)
    const verification = randomToken()
    try {
      await pool.query('insert into users(email,password_hash,first_name,surname,status,email_verification_hash,email_verification_expires) values($1,$2,$3,$4,\'pending\',$5,now()+interval \'30 minutes\')', [normalizedEmail,passwordHash,firstName.trim(),surname.trim(),sha256(verification)])
    } catch (error) {
    if (error.code === '23505') return reply.code(409).send({ error: 'email_already_registered' })
      throw error
    }
    await sendVerification(normalizedEmail, verification)
    return reply.code(202).send({ status:'verification_sent', message:'Doğrulama bağlantısı e-posta adresinize gönderildi. Üyelik, global yönetici onayından sonra etkinleşir.' })
  })

  api.post('/auth/verify-email', async (request, reply) => {
    requireFields(request.body,['token'])
    const result = await pool.query("update users set email_verified_at=now(),status='pending',email_verification_hash=null,email_verification_expires=null where email_verification_hash=$1 and email_verification_expires>now() returning id,email,first_name,surname,status", [sha256(request.body.token)])
    if (!result.rowCount) return reply.code(400).send({ error:'verification_token_invalid_or_expired' })
    return { status:result.rows[0].status, message:result.rows[0].status==='approved'?'Yönetici hesabı doğrulandı. Google Authenticator kurulumuyla devam edin.':'E-posta doğrulandı. Üyelik başvurusu yönetici onayı bekliyor.' }
  })

  api.post('/auth/login', { config: { rateLimit: { max: 8, timeWindow: '15 minutes' } } }, async (request, reply) => {
    requireFields(request.body,['email','password'])
    const result = await pool.query('select id,email,password_hash,first_name,surname,status,email_verified_at,totp_secret_ciphertext,totp_verified_at,locked_until from users where email=$1',[request.body.email.trim().toLowerCase()])
    const user = result.rows[0]
    if(user?.locked_until&&user.locked_until>new Date())return reply.code(423).send({error:'account_temporarily_locked'})
    const hash = user?.password_hash || '$2b$12$C6UzMDM.H6dfI/f/IKcEe.6M5vN7x8bI4/7sJ8tSTcT3rK3qQxq7e'
    const passwordOk = await bcrypt.compare(request.body.password,hash)
    if (!user || !passwordOk) {
      if(user)await pool.query('update users set failed_login_count=failed_login_count+1,locked_until=case when failed_login_count+1>=8 then now()+interval \'15 minutes\' else locked_until end where id=$1',[user.id])
      return reply.code(401).send({error:'invalid_credentials'})
    }
    await pool.query('update users set failed_login_count=0,locked_until=null where id=$1',[user.id])
    if (!user.email_verified_at) return reply.code(403).send({error:'email_not_verified'})
    if (user.status !== 'approved') return reply.code(403).send({error:user.status==='pending'?'membership_pending':'membership_not_approved'})
    const challenge = randomToken()
    await pool.query('delete from auth_challenges where user_id=$1',[user.id])
    await pool.query('insert into auth_challenges(user_id,challenge_hash,expires_at) values($1,$2,now()+interval \'5 minutes\')',[user.id,sha256(challenge)])
    const enrollmentRequired=!user.totp_verified_at
    if(!enrollmentRequired)return {mfaRequired:true,challenge,enrollmentRequired:false,user:{email:user.email,firstName:user.first_name,surname:user.surname}}
    return {...await createTotpEnrollment(user.id,user.email),mfaRequired:true,challenge,enrollmentRequired:true,user:{email:user.email,firstName:user.first_name,surname:user.surname}}
  })

  async function createTotpEnrollment(userId,email){const secret=generateSecret();await pool.query('update users set totp_secret_pending_ciphertext=$2 where id=$1',[userId,encryptSecret(secret)]);const uri=generateURI({issuer:'Hastane Yönetim Merkezi',label:email,secret});return {qrDataUrl:await QRCode.toDataURL(uri),manualSecret:secret}}

  api.post('/auth/mfa/enroll', async (request, reply) => {
    requireFields(request.body,['challenge'])
    const c = await pool.query('select u.id,u.email,u.first_name,u.surname from auth_challenges c join users u on u.id=c.user_id where c.challenge_hash=$1 and c.expires_at>now() and c.consumed_at is null and c.attempts<5',[sha256(request.body.challenge)])
    if (!c.rowCount) return reply.code(401).send({error:'challenge_expired'})
    return createTotpEnrollment(c.rows[0].id,c.rows[0].email)
  })

  api.post('/auth/mfa/verify', async (request, reply) => {
    requireFields(request.body,['challenge','code'])
    const c=await pool.query('select c.id as challenge_id,u.id,u.email,u.first_name,u.surname,u.totp_secret_ciphertext,u.totp_secret_pending_ciphertext,u.totp_verified_at from auth_challenges c join users u on u.id=c.user_id where c.challenge_hash=$1 and c.expires_at>now() and c.consumed_at is null and c.attempts<5',[sha256(request.body.challenge)])
    if(!c.rowCount)return reply.code(401).send({error:'challenge_expired'})
    const user=c.rows[0];const encrypted=user.totp_verified_at?user.totp_secret_ciphertext:user.totp_secret_pending_ciphertext;const secret=encrypted?decryptSecret(encrypted):null
    if(!secret||!verifySync({token:String(request.body.code).replace(/\s/g,''),secret,epochTolerance:30})){await pool.query('update auth_challenges set attempts=attempts+1 where id=$1',[user.challenge_id]);return reply.code(401).send({error:'invalid_authenticator_code'})}
    if(!user.totp_verified_at)await pool.query('update users set totp_secret_ciphertext=totp_secret_pending_ciphertext,totp_secret_pending_ciphertext=null,totp_verified_at=now() where id=$1',[user.id])
    await pool.query('update auth_challenges set consumed_at=now() where id=$1',[user.challenge_id])
    const tokens=await issueTokens(reply,{...user,globalAdmin:user.email===globalAdminEmail})
    return { ...tokens, membershipStatus:'approved' }
  })

  api.post('/auth/refresh', async (request,reply)=>{
    const refresh=request.cookies?.hm_refresh
    if(!refresh)return reply.code(401).send({error:'refresh_required'})
    const client=await pool.connect()
    try{await client.query('begin');const r=await client.query('select s.id,u.id as user_id,u.email,u.first_name,u.surname,u.status,u.email_verified_at,u.totp_verified_at from refresh_sessions s join users u on u.id=s.user_id where s.token_hash=$1 and s.expires_at>now() and s.revoked_at is null for update',[sha256(refresh)]);if(!r.rowCount||r.rows[0].status!=='approved'||!r.rows[0].email_verified_at||!r.rows[0].totp_verified_at){await client.query('rollback');reply.clearCookie('hm_refresh',{path:'/api/auth'});return reply.code(401).send({error:'session_invalid'})}const rotated=randomToken();await client.query('update refresh_sessions set revoked_at=now(),replaced_by_hash=$2 where id=$1',[r.rows[0].id,sha256(rotated)]);await client.query('insert into refresh_sessions(user_id,token_hash,expires_at) values($1,$2,now()+interval \'14 days\')',[r.rows[0].user_id,sha256(rotated)]);await client.query('commit');reply.setCookie('hm_refresh',rotated,cookieOptions);const accessToken=app.jwt.sign({sub:r.rows[0].user_id,email:r.rows[0].email,mfa:true},{expiresIn:'10m'});return {accessToken,expiresIn:600,user:{id:r.rows[0].user_id,email:r.rows[0].email,firstName:r.rows[0].first_name,surname:r.rows[0].surname,globalAdmin:r.rows[0].email===globalAdminEmail}}}catch(e){await client.query('rollback');throw e}finally{client.release()}
  })

  api.post('/auth/logout', async(request,reply)=>{const token=request.cookies?.hm_refresh;if(token)await pool.query('update refresh_sessions set revoked_at=now() where token_hash=$1',[sha256(token)]);reply.clearCookie('hm_refresh',{path:'/api/auth'});return {ok:true}})

  api.get('/me', { preHandler:authenticate }, async request=>{const r=await pool.query('select id,email,first_name,surname,status from users where id=$1',[request.auth.sub]);const user=r.rows[0];return {id:user.id,email:user.email,firstName:user.first_name,surname:user.surname,status:user.status,globalAdmin:await isGlobalAdmin(request.auth.sub)}})

  api.get('/admin/membership-requests',{preHandler:authenticate},async(request,reply)=>{if(!await isGlobalAdmin(request.auth.sub))return reply.code(403).send({error:'global_admin_required'});const result=await pool.query("select id,email,first_name,surname,requested_at from users where status='pending' and email_verified_at is not null order by requested_at");return result.rows})
  api.post('/admin/membership-requests/:id/review',{preHandler:authenticate},async(request,reply)=>{if(!await isGlobalAdmin(request.auth.sub))return reply.code(403).send({error:'global_admin_required'});if(!['approved','rejected','suspended'].includes(request.body?.decision))return reply.code(400).send({error:'invalid_decision'});const result=await pool.query('select * from review_membership_request($1,$2,$3,$4)',[request.params.id,request.body.decision,request.body.note||null,request.auth.sub]);if(!result.rowCount)return reply.code(404).send({error:'request_not_found'});return result.rows[0]})

  api.post('/workspaces',{preHandler:authenticate},async(request,reply)=>{requireFields(request.body,['name','institutionType']);const {name,institutionType,fiscalYear}=request.body;if(!Number.isInteger(Number(fiscalYear))||Number(fiscalYear)<2000||Number(fiscalYear)>2200)return reply.code(400).send({error:'invalid_fiscal_year'});const client=await pool.connect();try{await client.query('begin');const w=await client.query('insert into workspaces(name,institution_type,fiscal_year,created_by) values($1,$2,$3,$4) returning id,name,institution_type,fiscal_year',[name.trim(),institutionType,Number(fiscalYear),request.auth.sub]);await client.query('insert into workspace_members(workspace_id,user_id,role) values($1,$2,\'owner\')',[w.rows[0].id,request.auth.sub]);await client.query('commit');return reply.code(201).send(w.rows[0])}catch(error){await client.query('rollback');throw error}finally{client.release()}})
  api.get('/workspaces',{preHandler:authenticate},async request=>(await pool.query('select w.id,w.name,w.institution_type,w.fiscal_year,m.role from workspaces w join workspace_members m on m.workspace_id=w.id where m.user_id=$1 order by w.created_at',[request.auth.sub])).rows)

  api.get('/workspaces/:workspaceId/financial-records',{preHandler:authenticate},(request,reply)=>{request.headers['x-workspace-id']=request.params.workspaceId;return withWorkspace(request,reply,async(req)=>({records:(await pool.query('select id,period_month,event_type,category,amount,unit_name,measurement_basis,status,created_at from financial_records where workspace_id=$1 and voided_at is null order by period_month desc,created_at desc',[req.workspace.id])).rows}))})
  api.post('/workspaces/:workspaceId/financial-records',{preHandler:authenticate},(request,reply)=>{request.headers['x-workspace-id']=request.params.workspaceId;return withWorkspace(request,reply,async(req,res)=>{requireFields(req.body,['periodMonth','kind','category','amount','unitName']);if(!['Gelir','Gider'].includes(req.body.kind)||!/^\d{4}-\d{2}-01$/.test(req.body.periodMonth)||!Number.isFinite(Number(req.body.amount))||Number(req.body.amount)<=0)return res.code(400).send({error:'invalid_financial_record'});const result=await pool.query('insert into financial_records(workspace_id,period_month,event_type,category,amount,unit_name,measurement_basis,created_by) values($1,$2,$3,$4,$5,$6,$7,$8) returning *',[req.workspace.id,req.body.periodMonth,req.body.kind,req.body.category.trim(),Number(req.body.amount),req.body.unitName.trim(),req.body.measurementBasis==='cash'?'cash':'accrual',req.auth.sub]);return res.code(201).send(result.rows[0])})})
  api.post('/workspaces/:workspaceId/financial-records/:id/void',{preHandler:authenticate},(request,reply)=>{request.headers['x-workspace-id']=request.params.workspaceId;return withWorkspace(request,reply,async(req,res)=>{if(typeof req.body?.reason!=='string'||req.body.reason.trim().length<5)return res.code(400).send({error:'void_reason_required'});const client=await pool.connect();try{await client.query('begin');const result=await client.query("update financial_records set status='voided',void_reason=$3,voided_at=now(),updated_at=now() where id=$1 and workspace_id=$2 and status<>'closed' and voided_at is null returning id",[req.params.id,req.workspace.id,req.body.reason.trim()]);if(!result.rowCount){await client.query('rollback');return res.code(404).send({error:'record_not_found_or_closed'})}await client.query('commit');return {ok:true}}catch(error){await client.query('rollback');throw error}finally{client.release()}})})

  api.get('/health',async()=>{await pool.query('select 1');return {status:'ok'}})
  api.get('/public/config',async()=>({membershipRegistrationEnabled:Boolean(mailer),mfa:'totp',globalAdminEmail:globalAdminEmail}))
}, { prefix: '/api' })

app.setErrorHandler((error,request,reply)=>{request.log.error({err:error,requestId:request.id,route:request.routeOptions?.url},'request failed');const status=error.statusCode&&error.statusCode<500?error.statusCode:500;reply.code(status).send({error:status===500?'internal_server_error':error.message,requestId:request.id})})
await app.listen({host:'0.0.0.0',port:Number(process.env.PORT||8080)})

async function shutdown(){await app.close();await pool.end();process.exit(0)}
process.on('SIGTERM',shutdown);process.on('SIGINT',shutdown)
