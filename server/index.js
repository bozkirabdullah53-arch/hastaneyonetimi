import { operations } from './operations.js'
import Fastify from 'fastify'
import cors from '@fastify/cors'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import jwt from '@fastify/jwt'
import cookie from '@fastify/cookie'
import pg from 'pg'
import {staffRoutes,staffName,staffState} from './staff-access.js'
import bcrypt from 'bcryptjs'
import { generateSecret, generateURI, verifySync } from 'otplib'
import QRCode from 'qrcode'
import nodemailer from 'nodemailer'
import { randomBytes, createHash, createCipheriv, createDecipheriv } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

const { Pool } = pg
const inventory = JSON.parse(await readFile(new URL('../src/audit-questions.json', import.meta.url), 'utf8'))
const questionById = new Map(inventory.questions.map(q => [q.id, q]))
export async function createApp({ pool: suppliedPool, logger = true } = {}) {
const app = Fastify({ logger, trustProxy: true, bodyLimit: 256 * 1024 })
const pool = suppliedPool || new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
  ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: true } : undefined,
})
const accessSecret = process.env.ACCESS_TOKEN_SECRET
const encryptionKey = Buffer.from(process.env.TOTP_ENCRYPTION_KEY || '', 'base64')
const globalAdminEmail = (process.env.GLOBAL_ADMIN_EMAIL || 'abdullahbozkir@gmail.com').trim().toLowerCase()
const webOrigin = process.env.WEB_ORIGIN
const allowedOrigins = (webOrigin || '').split(',').map(item => item.trim()).filter(Boolean)
const mailer = process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASSWORD
  ? nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === 'true',
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD },
    })
  : null

if (!process.env.DATABASE_URL || !accessSecret || accessSecret.length < 48 || encryptionKey.length !== 32 || !webOrigin) {
  throw new Error('DATABASE_URL, 48+ char ACCESS_TOKEN_SECRET, 32-byte base64 TOTP_ENCRYPTION_KEY and WEB_ORIGIN are required.')
}

await app.register(helmet, { contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' } })
await app.register(cors, { origin: allowedOrigins, credentials: true, methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] })
await app.register(rateLimit, { max: 120, timeWindow: '1 minute' })
await app.register(cookie)
await app.register(jwt, { secret: accessSecret })

// Allow empty JSON bodies cleanly on POST/PUT/PATCH (e.g. /auth/refresh, /auth/logout)
app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
  if (!body || !body.trim()) return done(null, {})
  try {
    done(null, JSON.parse(body))
  } catch (err) {
    err.statusCode = 400
    done(err, undefined)
  }
})

app.addHook('onRequest', async (request, reply) => {
  const mutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)
  if (mutating && request.url !== '/api/health') {
    const origin = request.headers.origin
    if (origin && !allowedOrigins.includes(origin)) return reply.code(403).send({ error: 'origin_not_allowed' })
    if (request.method !== 'DELETE' && !request.headers['content-type']?.toLowerCase().startsWith('application/json')) {
      return reply.code(415).send({ error: 'application_json_required' })
    }
  }
})

const sha256 = value => createHash('sha256').update(value).digest('hex')
const randomToken = () => randomBytes(48).toString('base64url')
const encryptSecret = value => {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', encryptionKey, iv)
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return [iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), data.toString('base64url')].join('.')
}
const decryptSecret = value => {
  const [iv, tag, data] = value.split('.')
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey, Buffer.from(iv, 'base64url'))
  decipher.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8')
}
const cookieOptions = { httpOnly: true, secure: true, sameSite: 'strict', path: '/api/auth', maxAge: 60 * 60 * 24 * 14 }
const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function requireFields(body, fields) {
  for (const field of fields) {
    if (typeof body?.[field] !== 'string' || !body[field].trim()) {
      throw Object.assign(new Error(`${field} is required`), { statusCode: 400 })
    }
  }
}

function requireUuid(value, name = 'id') {
  if (typeof value !== 'string' || !uuidRegex.test(value)) {
    throw Object.assign(new Error(`invalid_${name}`), { statusCode: 400 })
  }
}

function randomTemporaryPassword() {
  return `Hm-${randomBytes(12).toString('base64url')}`
}

function validDate(value, monthly = false) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || (monthly && !value.endsWith('-01'))) return false
  const date = new Date(`${value}T12:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

async function actorTransaction(actor, handler) {
  const client = await pool.connect()
  try {
    await client.query('begin')
    await client.query("select set_config('app.actor_id',$1,true)", [actor])
    const result = await handler(client)
    await client.query('commit')
    return result
  } catch (error) { await client.query('rollback'); throw error }
  finally { client.release() }
}

function extractClientIp(request) {
  const xff = request.headers['x-forwarded-for']
  const raw = (typeof xff === 'string' && xff.split(',')[0]?.trim()) || request.headers['x-real-ip'] || request.ip || 'unknown'
  return String(raw).replace(/^::ffff:/, '').slice(0, 64)
}

function summarizeDevice(ua = '') {
  const s = String(ua)
  const browser = /Edg\//i.test(s) ? 'Edge' : /Chrome\//i.test(s) ? 'Chrome' : /Firefox\//i.test(s) ? 'Firefox' : /Safari\//i.test(s) ? 'Safari' : 'Tarayıcı'
  const os = /iPhone|iPad/i.test(s) ? 'iOS' : /Android/i.test(s) ? 'Android' : /Windows/i.test(s) ? 'Windows' : /Mac OS/i.test(s) ? 'macOS' : /Linux/i.test(s) ? 'Linux' : 'Cihaz'
  return `${browser} / ${os}`
}

async function resolveLocationLabel(ip) {
  return /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1$)/.test(ip || '') ? 'Yerel Ağ' : null
}

async function recordUserLogin(userId, request) {
  try {
    const ip = extractClientIp(request)
    const device = summarizeDevice(request.headers['user-agent'] || '')
    const location = await resolveLocationLabel(ip)
    await pool.query(
      'insert into user_login_logs(user_id,ip_address,location_label,user_agent) values($1,$2,$3,$4)',
      [userId, ip, location, device]
    )
  } catch (err) {
    request.log.warn({ err }, 'login log insert skipped')
  }
}

async function sendVerification(email, code) {
  const link = `${allowedOrigins[0].replace(/\/$/, '')}/?verify=${encodeURIComponent(code)}`
  await mailer.sendMail({
    from: process.env.SMTP_FROM,
    to: email,
    subject: 'Hastane Yönetim Merkezi e-posta doğrulama',
    text: `Hesabınızı doğrulamak için bağlantıyı açın: ${link}\nBağlantı 30 dakika geçerlidir.`,
    html: `<p>Hesabınızı doğrulamak için aşağıdaki bağlantıyı açın:</p><p><a href="${link}">E-posta adresimi doğrula</a></p><p>Bağlantı 30 dakika geçerlidir.</p>`,
  })
}

async function isGlobalAdmin(userId) {
  const result = await pool.query(
    "select 1 from global_admins g join users u on u.id=g.user_id where g.user_id=$1 and g.email=$2 and u.email=$2 and u.email_verified_at is not null and u.status='approved'",
    [userId, globalAdminEmail]
  )
  return result.rowCount > 0
}

async function issueTokens(reply, user) {
  const accessToken = app.jwt.sign({ sub: user.id, email: user.email, generation:user.generation, mfa: true }, { expiresIn: '10m' })
  const refresh = randomToken()
  await pool.query("insert into refresh_sessions(user_id,token_hash,expires_at) values($1,$2,now()+interval '14 days')", [user.id, sha256(refresh)])
  reply.setCookie('hm_refresh', refresh, cookieOptions)
  return {
    accessToken,
    expiresIn: 600,
    user: {
      id: user.id,
      email: user.email,
      firstName: user.first_name,
      surname: user.surname,
      globalAdmin: await isGlobalAdmin(user.id),
    },
  }
}

async function authenticate(request, reply) {
  const token = request.headers.authorization?.replace(/^Bearer\s+/i, '')
  if (!token) return reply.code(401).send({ error: 'unauthorized' })
  try {
    request.auth = await app.jwt.verify(token)
    if (request.auth.mfa !== true) return reply.code(401).send({ error: 'mfa_required' })
    const result = await pool.query('select status,email_verified_at,email from users where id=$1', [request.auth.sub])
    if (!result.rowCount || !result.rows[0].email_verified_at) return reply.code(401).send({ error: 'email_not_verified' })
    if (staffName(result.rows[0].email)) {
      const a = await staffState(pool,request.auth.sub)
      if (!a || a.expired || a.generation !== request.auth.generation) return reply.code(403).send({error:'staff_access_inactive'})
      if (!['/api/me','/api/staff/password','/api/staff/home','/api/staff/seen','/api/staff/action'].includes(request.routeOptions.url))
        return reply.code(403).send({error:'staff_access_limited'})
      request.staff = a
    }
    if (result.rows[0].status !== 'approved') return reply.code(403).send({ error: result.rows[0].status === 'pending' ? 'membership_pending' : 'membership_not_approved' })
  } catch {
    return reply.code(401).send({ error: 'invalid_or_expired_token' })
  }
}

async function withWorkspace(request, reply, handler, { write = false } = {}) {
  const workspaceId = request.params?.workspaceId || request.headers['x-workspace-id']
  if (!workspaceId) return reply.code(400).send({ error: 'workspace_required' })
  requireUuid(workspaceId, 'workspace_id')
  const access = await pool.query('select role from workspace_members where workspace_id=$1 and user_id=$2', [workspaceId, request.auth.sub])
  if (!access.rowCount) return reply.code(404).send({ error: 'workspace_not_found' })
  const role = access.rows[0].role
  if (write && !['owner', 'hospital_director', 'editor'].includes(role)) return reply.code(403).send({ error: 'write_permission_required' })
  request.workspace = { id: workspaceId, role }
  return handler(request, reply)
}

async function withDirectorWorkspace(request, reply, handler) {
  const workspaceId = request.params?.workspaceId
  if (!workspaceId) return reply.code(400).send({ error: 'workspace_required' })
  requireUuid(workspaceId, 'workspace_id')
  const access = await pool.query("select role from workspace_members where workspace_id=$1 and user_id=$2 and role='hospital_director'", [workspaceId, request.auth.sub])
  if (!access.rowCount) return reply.code(403).send({ error: 'hospital_director_required' })
  request.workspace = { id: workspaceId, role: access.rows[0].role }
  return handler(request, reply)
}

await app.register(async api => {
  operations(api, { pool, authenticate, withWorkspace, actorTransaction, requireUuid, isGlobalAdmin })
  // --- AUTH ---
  api.post('/auth/register', { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } }, async (request, reply) => {
    requireFields(request.body, ['email', 'password', 'firstName', 'surname'])
    const { email, password, firstName, surname } = request.body
    const normalizedEmail = email.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) return reply.code(400).send({ error: 'invalid_email' })
    if (password.length < 12) return reply.code(400).send({ error: 'password_must_be_at_least_12_characters' })
    const passwordHash = await bcrypt.hash(password, 12)
    try {
      await pool.query(
        "insert into users(email,password_hash,first_name,surname,status) values($1,$2,$3,$4,'pending')",
        [normalizedEmail, passwordHash, firstName.trim(), surname.trim()]
      )
    } catch (error) {
      if (error.code === '23505') return reply.code(409).send({ error: 'email_already_registered' })
      throw error
    }
    return reply.code(202).send({ status: 'pending', message: 'Başvurunuz alındı. Global yönetici hesabınızı onayladıktan sonra giriş yapıp Google Authenticator kurulumunu tamamlayabilirsiniz.' })
  })

  api.post('/auth/verify-email', async (request, reply) => {
    requireFields(request.body, ['token'])
    const result = await pool.query(
      "update users set email_verified_at=now(),status='pending',email_verification_hash=null,email_verification_expires=null where email_verification_hash=$1 and email_verification_expires>now() returning id,email,first_name,surname,status",
      [sha256(request.body.token)]
    )
    if (!result.rowCount) return reply.code(400).send({ error: 'verification_token_invalid_or_expired' })
    return {
      status: result.rows[0].status,
      message: result.rows[0].status === 'approved'
        ? 'Yönetici hesabı doğrulandı. Google Authenticator kurulumuyla devam edin.'
        : 'E-posta doğrulandı. Üyelik başvurusu yönetici onayı bekliyor.',
    }
  })

  api.post('/auth/login', { config: { rateLimit: { max: 8, timeWindow: '15 minutes' } } }, async (request, reply) => {
    requireFields(request.body, ['email', 'password'])
    const result = await pool.query(
      'select id,email,password_hash,first_name,surname,status,email_verified_at,totp_secret_ciphertext,totp_verified_at,locked_until from users where email=$1',
      [request.body.email.trim().toLowerCase()]
    )
    const user = result.rows[0]
    if (user?.locked_until && user.locked_until > new Date()) return reply.code(423).send({ error: 'account_temporarily_locked' })
    const hash = user?.password_hash || '$2b$12$C6UzMDM.H6dfI/f/IKcEe.6M5vN7x8bI4/7sJ8tSTcT3rK3qQxq7e'
    const passwordOk = await bcrypt.compare(request.body.password, hash)
    if (!user || !passwordOk) {
      if (user) {
        await pool.query(
          "update users set failed_login_count=failed_login_count+1,locked_until=case when failed_login_count+1>=8 then now()+interval '15 minutes' else locked_until end where id=$1",
          [user.id]
        )
      }
      return reply.code(401).send({ error: 'invalid_credentials' })
    }
    await pool.query('update users set failed_login_count=0,locked_until=null where id=$1', [user.id])
    if (user.status !== 'approved') return reply.code(403).send({ error: user.status === 'pending' ? 'membership_pending' : 'membership_not_approved' })
    if (!user.email_verified_at) return reply.code(403).send({ error: 'email_not_verified' })
    if (staffName(user.email)) {
      const a = await staffState(pool,user.id)
      if (!a || a.expired) return reply.code(403).send({error:'staff_access_inactive'})
    }
    const challenge = randomToken()
    await pool.query('delete from auth_challenges where user_id=$1', [user.id])
    await pool.query("insert into auth_challenges(user_id,challenge_hash,expires_at) values($1,$2,now()+interval '5 minutes')", [user.id, sha256(challenge)])
    const enrollmentRequired = !user.totp_verified_at
    if (!enrollmentRequired) {
      return { mfaRequired: true, challenge, enrollmentRequired: false, user: { email: user.email, firstName: user.first_name, surname: user.surname } }
    }
    return {
      ...(await createTotpEnrollment(user.id, user.email)),
      mfaRequired: true,
      challenge,
      enrollmentRequired: true,
      user: { email: user.email, firstName: user.first_name, surname: user.surname },
    }
  })

  async function createTotpEnrollment(userId, email) {
    const candidate = encryptSecret(generateSecret())
    const result = await pool.query(
      'update users set totp_secret_pending_ciphertext=coalesce(totp_secret_pending_ciphertext,$2) where id=$1 and totp_verified_at is null returning totp_secret_pending_ciphertext',
      [userId, candidate]
    )
    if (!result.rowCount) throw Object.assign(new Error('authenticator_already_enrolled'), { statusCode: 409 })
    const secret = decryptSecret(result.rows[0].totp_secret_pending_ciphertext)
    const uri = generateURI({ issuer: 'Hastane Yönetim Merkezi', label: email, secret })
    return { qrDataUrl: await QRCode.toDataURL(uri), manualSecret: secret }
  }

  api.post('/auth/mfa/enroll', async (request, reply) => {
    requireFields(request.body, ['challenge'])
    const c = await pool.query(
      'select u.id,u.email,u.first_name,u.surname from auth_challenges c join users u on u.id=c.user_id where c.challenge_hash=$1 and c.expires_at>now() and c.consumed_at is null and c.attempts<5',
      [sha256(request.body.challenge)]
    )
    if (!c.rowCount) return reply.code(401).send({ error: 'challenge_expired' })
    return createTotpEnrollment(c.rows[0].id, c.rows[0].email)
  })

  api.post('/auth/mfa/verify', async (request, reply) => {
    requireFields(request.body, ['challenge', 'code'])
    const c = await pool.query(
      "select c.id as challenge_id,u.id,u.email,u.first_name,u.surname,u.totp_secret_ciphertext,u.totp_secret_pending_ciphertext,u.totp_verified_at from auth_challenges c join users u on u.id=c.user_id where c.challenge_hash=$1 and c.expires_at>now() and c.consumed_at is null and c.attempts<5 and u.status='approved' and u.email_verified_at is not null",
      [sha256(request.body.challenge)]
    )
    if (!c.rowCount) return reply.code(401).send({ error: 'challenge_expired' })
    const user = c.rows[0]
    const encrypted = user.totp_verified_at ? user.totp_secret_ciphertext : user.totp_secret_pending_ciphertext
    const secret = encrypted ? decryptSecret(encrypted) : null
    let validCode = false
    const code = String(request.body.code).replace(/\s/g, '')
    if (secret && /^\d{6}$/.test(code)) {
      try { validCode = verifySync({ token: code, secret, epochTolerance: 30 }).valid === true } catch { validCode = false }
    }
    if (!validCode) {
      await pool.query('update auth_challenges set attempts=least(attempts+1,5) where id=$1', [user.challenge_id])
      return reply.code(401).send({ error: 'invalid_authenticator_code' })
    }
    if (staffName(user.email)) {
      const a = await staffState(pool,user.id)
      if (!a || a.expired) return reply.code(403).send({error:'staff_access_inactive'})
      user.generation = a.generation
    }
    const consumed = await pool.query('update auth_challenges set consumed_at=now() where id=$1 and consumed_at is null returning id', [user.challenge_id])
    if (!consumed.rowCount) return reply.code(401).send({ error: 'challenge_expired' })
    if (!user.totp_verified_at) {
      await pool.query('update users set totp_secret_ciphertext=totp_secret_pending_ciphertext,totp_secret_pending_ciphertext=null,totp_verified_at=now() where id=$1', [user.id])
    }
    await recordUserLogin(user.id, request)
    const tokens = await issueTokens(reply, user)
    return { ...tokens, membershipStatus: 'approved' }
  })

  api.post('/auth/refresh', async (request, reply) => {
    const refresh = request.cookies?.hm_refresh
    if (!refresh) return reply.code(401).send({ error: 'refresh_required' })
    const client = await pool.connect()
    try {
      await client.query('begin')
      const r = await client.query(
        'select s.id,u.id as user_id,u.email,u.first_name,u.surname,u.status,u.email_verified_at,u.totp_verified_at from refresh_sessions s join users u on u.id=s.user_id where s.token_hash=$1 and s.expires_at>now() and s.revoked_at is null for update',
        [sha256(refresh)]
      )
      if (!r.rowCount || r.rows[0].status !== 'approved' || !r.rows[0].email_verified_at || !r.rows[0].totp_verified_at) {
        await client.query('rollback')
        reply.clearCookie('hm_refresh', { path: '/api/auth' })
        return reply.code(401).send({ error: 'session_invalid' })
      }
      const staff = staffName(r.rows[0].email)
      const a = staff ? await staffState(client,r.rows[0].user_id) : null
      if (staff && (!a || a.expired)) {
        await client.query('rollback')
        return reply.code(401).send({error:'staff_access_inactive'})
      }
      const rotated = randomToken()
      await client.query('update refresh_sessions set revoked_at=now(),replaced_by_hash=$2 where id=$1', [r.rows[0].id, sha256(rotated)])
      await client.query("insert into refresh_sessions(user_id,token_hash,expires_at) values($1,$2,now()+interval '14 days')", [r.rows[0].user_id, sha256(rotated)])
      await client.query('commit')
      reply.setCookie('hm_refresh', rotated, cookieOptions)
      const accessToken = app.jwt.sign({ sub: r.rows[0].user_id, email: r.rows[0].email, generation:a?.generation, mfa: true }, { expiresIn: '10m' })
      return {
        accessToken,
        expiresIn: 600,
        user: {
          id: r.rows[0].user_id,
          email: r.rows[0].email,
          firstName: r.rows[0].first_name,
          surname: r.rows[0].surname,
          globalAdmin: await isGlobalAdmin(r.rows[0].user_id),
        },
      }
    } catch (e) {
      await client.query('rollback')
      throw e
    } finally {
      client.release()
    }
  })

  api.post('/auth/logout', async (request, reply) => {
    const token = request.cookies?.hm_refresh
    if (token) await pool.query('update refresh_sessions set revoked_at=now() where token_hash=$1', [sha256(token)])
    reply.clearCookie('hm_refresh', { path: '/api/auth' })
    return { ok: true }
  })

  // --- USER & ADMIN ---
  api.get('/me', { preHandler: authenticate }, async request => {
    const r = await pool.query('select id,email,first_name,surname,status from users where id=$1', [request.auth.sub])
    const user = r.rows[0]
    return {
      id: user.id,
      email: user.email,
      firstName: user.first_name,
      surname: user.surname,
      status: user.status,
      staffAccount: !!request.staff,
      globalAdmin: await isGlobalAdmin(request.auth.sub),
      memberships: (await pool.query('select wm.workspace_id,wm.role,w.name,w.institution_type from workspace_members wm join workspaces w on w.id=wm.workspace_id where wm.user_id=$1 order by w.created_at', [request.auth.sub])).rows,
    }
  })

  api.get('/admin/users', { preHandler: authenticate }, async (request, reply) => {
    if (!(await isGlobalAdmin(request.auth.sub))) return reply.code(403).send({ error: 'global_admin_required' })
    const result = await pool.query(
      `select u.id,u.email,u.first_name,u.surname,u.status,u.totp_verified_at,u.created_at,u.reviewed_at,
        (lower(u.email)=$1) as is_global_admin,
        (select count(*)::int from workspace_members wm where wm.user_id=u.id) as workspace_count,
        (select count(*)::int from user_login_logs l where l.user_id=u.id) as login_count,
        ll.ip_address as last_ip,
        ll.location_label as last_location,
        ll.user_agent as last_device,
        ll.logged_in_at as last_login_at
       from users u
       left join lateral (
         select ip_address,location_label,user_agent,logged_in_at
         from user_login_logs where user_id=u.id order by logged_in_at desc limit 1
       ) ll on true
       order by u.created_at desc`,
      [globalAdminEmail]
    )
    return result.rows
  })

  api.get('/admin/users/:id/logins', { preHandler: authenticate }, async (request, reply) => {
    if (!(await isGlobalAdmin(request.auth.sub))) return reply.code(403).send({ error: 'global_admin_required' })
    requireUuid(request.params.id, 'user_id')
    const result = await pool.query(
      'select id,ip_address,location_label,user_agent,logged_in_at from user_login_logs where user_id=$1 order by logged_in_at desc limit 15',
      [request.params.id]
    )
    return result.rows
  })

  api.delete('/admin/users/:id', { preHandler: authenticate }, async (request, reply) => {
    if (!(await isGlobalAdmin(request.auth.sub))) return reply.code(403).send({ error: 'global_admin_required' })
    return reply.code(409).send({ error: 'user_delete_disabled_use_suspend' })
  })

  api.post('/admin/users/:id/status', { preHandler: authenticate }, async (request, reply) => {
    if (!(await isGlobalAdmin(request.auth.sub))) return reply.code(403).send({ error: 'global_admin_required' })
    requireUuid(request.params.id, 'user_id')
    const nextStatus = request.body?.status
    if (!['approved', 'suspended'].includes(nextStatus)) return reply.code(400).send({ error: 'invalid_status' })
    if (request.params.id === request.auth.sub) return reply.code(400).send({ error: 'cannot_suspend_self' })
    const client = await pool.connect()
    try {
      await client.query('begin')
      const updated = await client.query(
        "update users set status=$1,email_verified_at=case when $1='approved' then coalesce(email_verified_at,now()) else email_verified_at end,reviewed_at=now(),reviewed_by=$2,review_note=case when $1='approved' and email_verified_at is null then 'Global yönetici tarafından doğrulandı' else review_note end,updated_at=now() where id=$3 and lower(email)<>$4 returning id,email,first_name,surname,status",
        [nextStatus, request.auth.sub, request.params.id, globalAdminEmail]
      )
      if (!updated.rowCount) {
        await client.query('rollback')
        return reply.code(404).send({ error: 'user_not_found' })
      }
      if (nextStatus === 'suspended') {
        await client.query('update refresh_sessions set revoked_at=now() where user_id=$1 and revoked_at is null', [request.params.id])
      }
      await client.query('commit')
      return updated.rows[0]
    } catch (error) {
      await client.query('rollback')
      throw error
    } finally {
      client.release()
    }
  })

  api.get('/admin/membership-requests', { preHandler: authenticate }, async (request, reply) => {
    if (!(await isGlobalAdmin(request.auth.sub))) return reply.code(403).send({ error: 'global_admin_required' })
    const result = await pool.query("select u.id,u.email,u.first_name,u.surname,u.requested_at,mr.workspace_id,mr.requested_role,w.name as workspace_name,w.institution_type from users u left join membership_requests mr on mr.user_id=u.id and mr.status='pending' left join workspaces w on w.id=mr.workspace_id where u.status='pending' and u.email_verified_at is not null order by u.requested_at")
    return result.rows
  })

  api.post('/admin/membership-requests/:id/review', { preHandler: authenticate }, async (request, reply) => {
    if (!(await isGlobalAdmin(request.auth.sub))) return reply.code(403).send({ error: 'global_admin_required' })
    requireUuid(request.params.id, 'user_id')
    if (!['approved', 'rejected', 'suspended'].includes(request.body?.decision)) return reply.code(400).send({ error: 'invalid_decision' })
    const result = await pool.query('select * from review_membership_request($1,$2,$3,$4)', [request.params.id, request.body.decision, request.body.note || null, request.auth.sub])
    if (!result.rowCount) return reply.code(404).send({ error: 'request_not_found' })
    return result.rows[0]
  })

  // --- WORKSPACES ---
  api.post('/workspaces', { preHandler: authenticate }, async (request, reply) => {
    requireFields(request.body, ['name', 'institutionType'])
    const { name, institutionType, fiscalYear } = request.body
    const year = Number(fiscalYear)
    if (!Number.isInteger(year) || year < 2000 || year > 2200) return reply.code(400).send({ error: 'invalid_fiscal_year' })
    const client = await pool.connect()
    try {
      await client.query('begin')
      const w = await client.query(
        'insert into workspaces(name,institution_type,fiscal_year,created_by) values($1,$2,$3,$4) returning id,name,institution_type,fiscal_year',
        [name.trim(), institutionType.trim(), year, request.auth.sub]
      )
      await client.query("insert into workspace_members(workspace_id,user_id,role) values($1,$2,'owner')", [w.rows[0].id, request.auth.sub])
      await client.query('commit')
      return reply.code(201).send(w.rows[0])
    } catch (error) {
      await client.query('rollback')
      throw error
    } finally {
      client.release()
    }
  })

  api.get('/workspaces', { preHandler: authenticate }, async request => (
    await pool.query(
      'select w.id,w.name,w.institution_type,w.fiscal_year,m.role from workspaces w join workspace_members m on m.workspace_id=w.id where m.user_id=$1 order by w.created_at',
      [request.auth.sub]
    )
  ).rows)

  api.get('/workspaces/:workspaceId/personnel', { preHandler: authenticate }, (request, reply) =>
    withWorkspace(request, reply, async req => {
      if (!['owner', 'hospital_director'].includes(req.workspace.role)) return reply.code(403).send({ error: 'director_permission_required' })
      reply.header('Cache-Control','no-store')
      return (await pool.query(`select s.id,s.national_id,s.first_name,s.surname,s.title,s.department,s.email,s.phone,
        s.employee_code,s.source,s.created_at,s.archived_at,s.archive_revision,
        exists(select 1 from institution_staff_assignments x where x.staff_id=s.id and x.workspace_id=s.workspace_id and x.revoked_at is null) as has_duty,
        case when a.user_id is null then 'none'
          when s.archived_at is not null or a.disabled or d.id is null or u.status<>'approved'
            or u.email_verified_at is null or u.locked_until>now() then 'disabled'
          when a.expires_at<=now() then 'expired' when a.expires_at is not null then 'temporary'
          else 'active' end as access_state
        from institution_staff s left join operation_staff_access a on a.staff_id=s.id and a.workspace_id=s.workspace_id
        left join users u on u.id=a.user_id
        left join institution_staff_assignments d on d.id=a.assignment_id and d.staff_id=s.id and d.workspace_id=s.workspace_id and d.revoked_at is null
        where s.workspace_id=$1 and ($2::boolean or s.archived_at is null) order by s.surname,s.first_name`,
        [req.workspace.id,req.query.includeArchived==='1'])).rows
    })
  )

  api.post('/workspaces/:workspaceId/personnel/bulk', { preHandler: authenticate }, (request, reply) =>
    withWorkspace(request, reply, async req => {
      if (!['owner', 'hospital_director'].includes(req.workspace.role)) return reply.code(403).send({ error: 'director_permission_required' })
      const rows = request.body?.rows
      if (!Array.isArray(rows) || rows.length < 1 || rows.length > 2000) return reply.code(400).send({ error: 'invalid_staff_rows' })
      const client = await pool.connect()
      try {
        await client.query('begin')
        const created = []
        for (const row of rows) {
          if (!row?.firstName?.trim() || !row?.surname?.trim()) throw Object.assign(new Error('staff_name_required'), { statusCode: 400 })
          const saved = await client.query(`insert into institution_staff(workspace_id,national_id,first_name,surname,title,department,email,phone,employee_code,source,created_by) values($1,nullif(trim($2),''),trim($3),trim($4),coalesce(trim($5),''),coalesce(trim($6),''),nullif(lower(trim($7)),''),nullif(trim($8),''),nullif(trim($9),''),'excel',$10) on conflict (workspace_id,national_id) do update set first_name=excluded.first_name,surname=excluded.surname,title=excluded.title,department=excluded.department,email=excluded.email,phone=excluded.phone,employee_code=excluded.employee_code,updated_at=now() where institution_staff.archived_at is null returning id,national_id,first_name,surname,title,department,email,phone,employee_code,source,created_at`, [req.workspace.id,row.nationalId || '',row.firstName,row.surname,row.title || '',row.department || '',row.email || '',row.phone || '',row.employeeCode || '',req.auth.sub])
          if(!saved.rowCount)throw Object.assign(new Error('archived_staff'),{statusCode:409})
          created.push(saved.rows[0])
        }
        await client.query('commit')
        return { rows: created, count: created.length }
      } catch (error) { await client.query('rollback'); throw error } finally { client.release() }
    })
  )

  api.post('/workspaces/:workspaceId/personnel', { preHandler: authenticate }, (request, reply) =>
    withWorkspace(request, reply, async req => {
      if (!['owner', 'hospital_director'].includes(req.workspace.role)) return reply.code(403).send({ error: 'director_permission_required' })
      const row = request.body || {}
      if (!row.firstName?.trim() || !row.surname?.trim()) return reply.code(400).send({ error: 'staff_name_required' })
      const result = await pool.query(`insert into institution_staff(workspace_id,national_id,first_name,surname,title,department,email,phone,employee_code,source,created_by) values($1,nullif(trim($2),''),trim($3),trim($4),coalesce(trim($5),''),coalesce(trim($6),''),nullif(lower(trim($7)),''),nullif(trim($8),''),nullif(trim($9),''),'manual',$10) returning id,national_id,first_name,surname,title,department,email,phone,employee_code,source,created_at`, [req.workspace.id,row.nationalId || '',row.firstName,row.surname,row.title || '',row.department || '',row.email || '',row.phone || '',row.employeeCode || '',req.auth.sub])
      return reply.code(201).send(result.rows[0])
    })
  )

  api.get('/workspaces/:workspaceId/personnel/:staffId/assignments', { preHandler: authenticate }, (request, reply) =>
    withWorkspace(request, reply, async req => {
      if (!['owner', 'hospital_director'].includes(req.workspace.role)) return reply.code(403).send({ error: 'director_permission_required' })
      reply.header('Cache-Control','no-store')
      return (await pool.query(`select id,assignment_key,assignment_label,assigned_at,revoked_at
        from institution_staff_assignments where workspace_id=$1 and staff_id=$2
        and (revoked_at is null or $3::boolean) order by revoked_at desc nulls first,assignment_label`,
        [req.workspace.id,request.params.staffId,req.query.history==='1'])).rows
    })
  )

  api.post('/workspaces/:workspaceId/personnel/:staffId/assignments', { preHandler: authenticate }, (request, reply) =>
    withWorkspace(request, reply, async req => {
      if (!['owner', 'hospital_director'].includes(req.workspace.role)) return reply.code(403).send({ error: 'director_permission_required' })
      const requested = String(request.body?.assignmentKey || '').trim().toLowerCase()
      const key = requested==='custom' ? 'custom_'+randomBytes(8).toString('hex') : requested
      const label = String(request.body?.assignmentLabel || '').trim()
      if (!/^[a-z0-9_-]{2,40}$/.test(key) || label.length < 2 || label.length > 100) return reply.code(400).send({ error: 'invalid_assignment' })
      requireUuid(request.params.staffId,'staff_id')
      const db=await pool.connect()
      const ids=[request.params.staffId,req.workspace.id]
      try{
        await db.query('begin')
        if(!(await db.query('select id from institution_staff where id=$1 and workspace_id=$2 and archived_at is null for update',ids)).rowCount){
          await db.query('rollback')
          return reply.code(404).send({error:'staff_not_found'})
        }
        // A revoked assignment is immutable. Keep a distinct key for every new tenure.
        const previous=await db.query(`select id,assignment_key,assignment_label,assigned_at,revoked_at
          from institution_staff_assignments where staff_id=$1 and workspace_id=$2
          and (assignment_key=$3 or starts_with(assignment_key,$3||':'))`,[...ids,key])
        const current=previous.rows.find(row=>!row.revoked_at)
        if(current){
          await db.query('commit')
          if(current.assignment_label!==label)return reply.code(409).send({error:'assignment_changed'})
          return reply.code(201).send(current)
        }
        const uniqueKey=previous.rowCount?key+':'+randomBytes(8).toString('hex'):key
        const result=await db.query(`insert into institution_staff_assignments(staff_id,workspace_id,assignment_key,assignment_label,assigned_by)
          values($1,$2,$3,$4,$5) returning id,assignment_key,assignment_label,assigned_at`,[...ids,uniqueKey,label,req.auth.sub])
        await db.query('commit')
        return reply.code(201).send(result.rows[0])
      }catch(e){await db.query('rollback');throw e}finally{db.release()}
    })
  )

  staffRoutes(api,{pool,authenticate,withWorkspace,requireUuid,randomTemporaryPassword})

  api.post('/workspaces/:workspaceId/staff/import', { preHandler: authenticate }, async (request, reply) => {
    requireUuid(request.params.workspaceId, 'workspace_id')
    const rows = request.body?.rows
    if (!Array.isArray(rows) || !rows.length || rows.length > 500) return reply.code(400).send({ error: 'invalid_staff_import_batch' })
    const access = await pool.query('select role from workspace_members where workspace_id=$1 and user_id=$2', [request.params.workspaceId, request.auth.sub])
    if (!access.rowCount || !['owner', 'hospital_director'].includes(access.rows[0].role)) return reply.code(403).send({ error: 'staff_management_required' })
    const client = await pool.connect(); const created = []; const existing = []; const errors = []
    try {
      await client.query('begin')
      for (let index = 0; index < rows.length; index += 1) {
        const row = rows[index] || {}; const email = String(row.email || '').trim().toLowerCase()
        const firstName = String(row.firstName || '').trim(); const surname = String(row.surname || '').trim()
        const password = String(row.password || ''); const role = String(row.role || 'viewer').trim()
        if (!/^\S+@\S+\.\S+$/.test(email) || !firstName || !surname || password.length < 12 || !['editor', 'viewer'].includes(role)) {
          errors.push({ row: index + 2, email, error: 'Ad, soyad, geçerli e-posta, en az 12 karakter parola ve editor/viewer rolü zorunludur.' }); continue
        }
        const found = await client.query('select id from users where email=$1', [email])
        if (found.rowCount) {
          const member = await client.query('select 1 from workspace_members where workspace_id=$1 and user_id=$2', [request.params.workspaceId, found.rows[0].id])
          if (!member.rowCount) await client.query('insert into membership_requests(user_id,workspace_id,requested_role) values($1,$2,$3) on conflict(user_id,workspace_id) do nothing', [found.rows[0].id, request.params.workspaceId, role])
          existing.push({ row: index + 2, email, status: member.rowCount ? 'already_member' : 'membership_request_created' }); continue
        }
        const passwordHash = await bcrypt.hash(password, 12)
        const inserted = await client.query("insert into users(email,password_hash,first_name,surname,status) values($1,$2,$3,$4,'pending') returning id,email,first_name,surname,status", [email, passwordHash, firstName, surname])
        await client.query('insert into membership_requests(user_id,workspace_id,requested_role) values($1,$2,$3)', [inserted.rows[0].id, request.params.workspaceId, role])
        created.push(inserted.rows[0])
      }
      if (errors.length) { await client.query('rollback'); return reply.code(400).send({ error: 'staff_import_validation_failed', errors }) }
      await client.query('commit'); return { created, existing, count: created.length, existingCount: existing.length }
    } catch (error) { await client.query('rollback'); throw error } finally { client.release() }
  })

  api.patch('/workspaces/:workspaceId', { preHandler: authenticate }, (request, reply) =>
    withWorkspace(request, reply, async (req, res) => {
      requireFields(req.body, ['name', 'institutionType'])
      const year = Number(req.body.fiscalYear)
      if (!Number.isInteger(year) || year < 2000 || year > 2200) return res.code(400).send({ error: 'invalid_fiscal_year' })
      const updated = await pool.query(
        'update workspaces set name=$1,institution_type=$2,fiscal_year=$3,updated_at=now() where id=$4 returning id,name,institution_type,fiscal_year',
        [req.body.name.trim(), req.body.institutionType.trim(), year, req.workspace.id]
      )
      if (!updated.rowCount) return res.code(404).send({ error: 'workspace_not_found' })
      return updated.rows[0]
    }, { write: true })
  )

  // --- FINANCIAL RECORDS ---
  api.get('/workspaces/:workspaceId/financial-records', { preHandler: authenticate }, (request, reply) =>
    withWorkspace(request, reply, async req => ({
      records: (
        await pool.query(
          "select id,to_char(period_month,'YYYY-MM-DD') as period_month,event_type,category,subcategory,amount,unit_name,measurement_basis,source_reference,status,created_at,updated_at from financial_records where workspace_id=$1 and voided_at is null order by period_month desc,created_at desc",
          [req.workspace.id]
        )
      ).rows,
    }))
  )

  api.post('/workspaces/:workspaceId/financial-records', { preHandler: authenticate }, (request, reply) =>
    withWorkspace(request, reply, async (req, res) => {
      requireFields(req.body, ['periodMonth', 'kind', 'category', 'unitName'])
      const numericAmount = Number(req.body.amount)
      if (
        !['Gelir', 'Gider'].includes(req.body.kind) ||
        !validDate(req.body.periodMonth, true) ||
        !Number.isFinite(numericAmount) ||
        numericAmount <= 0
      ) {
        return res.code(400).send({ error: 'invalid_financial_record' })
      }
      const sourceRef = typeof req.body.sourceReference === 'string' && req.body.sourceReference.trim() ? req.body.sourceReference.trim().slice(0, 160) : null
      const result = await pool.query(
        "insert into financial_records(workspace_id,period_month,event_type,category,amount,unit_name,measurement_basis,source_reference,created_by) values($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id,to_char(period_month,'YYYY-MM-DD') as period_month,event_type,category,subcategory,amount,unit_name,measurement_basis,source_reference,status,created_at,updated_at",
        [
          req.workspace.id,
          req.body.periodMonth,
          req.body.kind,
          req.body.category.trim(),
          numericAmount,
          req.body.unitName.trim(),
          req.body.measurementBasis === 'cash' ? 'cash' : 'accrual',
          sourceRef,
          req.auth.sub,
        ]
      )
      return res.code(201).send(result.rows[0])
    }, { write: true })
  )

  api.patch('/workspaces/:workspaceId/financial-records/:id', { preHandler: authenticate }, (request, reply) =>
    withWorkspace(request, reply, async (req, res) => {
      requireUuid(req.params.id, 'record_id')
      requireFields(req.body, ['periodMonth', 'kind', 'category', 'unitName'])
      const numericAmount = Number(req.body.amount)
      if (
        !['Gelir', 'Gider'].includes(req.body.kind) ||
        !validDate(req.body.periodMonth, true) ||
        !Number.isFinite(numericAmount) ||
        numericAmount <= 0
      ) {
        return res.code(400).send({ error: 'invalid_financial_record' })
      }
      const result = await actorTransaction(req.auth.sub, client => client.query(
        "update financial_records set period_month=$1,event_type=$2,category=$3,amount=$4,unit_name=$5,measurement_basis=$6,updated_at=now() where id=$7 and workspace_id=$8 and status<>'closed' and voided_at is null returning id,to_char(period_month,'YYYY-MM-DD') as period_month,event_type,category,subcategory,amount,unit_name,measurement_basis,source_reference,status,created_at,updated_at",
        [
          req.body.periodMonth,
          req.body.kind,
          req.body.category.trim(),
          numericAmount,
          req.body.unitName.trim(),
          req.body.measurementBasis === 'cash' ? 'cash' : 'accrual',
          req.params.id,
          req.workspace.id,
        ]
      ))
      if (!result.rowCount) return res.code(404).send({ error: 'record_not_found_or_closed' })
      return result.rows[0]
    }, { write: true })
  )

  api.post('/workspaces/:workspaceId/financial-records/import', { preHandler: authenticate }, (request, reply) =>
    withWorkspace(request, reply, async (req, res) => {
      const records = req.body?.records
      if (!Array.isArray(records) || !records.length || records.length > 100) return res.code(400).send({ error: 'invalid_import_batch' })
      for (const record of records) {
        requireFields(record, ['periodMonth', 'kind', 'category', 'unitName'])
        if (!validDate(record.periodMonth, true) || !['Gelir', 'Gider'].includes(record.kind) || !Number.isFinite(Number(record.amount)) || Number(record.amount) <= 0) return res.code(400).send({ error: 'invalid_financial_record' })
      }
      const saved = await actorTransaction(req.auth.sub, async client => {
        const rows = []
        for (const record of records) {
          const result = await client.query("insert into financial_records(workspace_id,period_month,event_type,category,amount,unit_name,measurement_basis,source_reference,created_by) values($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id,to_char(period_month,'YYYY-MM-DD') as period_month,event_type,category,amount,unit_name,measurement_basis,source_reference,status,created_at,updated_at", [req.workspace.id, record.periodMonth, record.kind, record.category.trim(), Number(record.amount), record.unitName.trim(), record.measurementBasis === 'cash' ? 'cash' : 'accrual', String(record.sourceReference || 'CSV').slice(0, 160), req.auth.sub])
          rows.push(result.rows[0])
        }
        return rows
      })
      return res.code(201).send({ records: saved })
    }, { write: true })
  )

  api.post('/workspaces/:workspaceId/financial-records/:id/void', { preHandler: authenticate }, (request, reply) =>
    withWorkspace(request, reply, async (req, res) => {
      requireUuid(req.params.id, 'record_id')
      if (typeof req.body?.reason !== 'string' || req.body.reason.trim().length < 5) {
        return res.code(400).send({ error: 'void_reason_required' })
      }
      const client = await pool.connect()
      try {
        await client.query('begin')
        await client.query("select set_config('app.actor_id',$1,true)", [req.auth.sub])
        const result = await client.query(
          "update financial_records set status='voided',void_reason=$3,voided_at=now(),updated_at=now() where id=$1 and workspace_id=$2 and status<>'closed' and voided_at is null returning id",
          [req.params.id, req.workspace.id, req.body.reason.trim()]
        )
        if (!result.rowCount) {
          await client.query('rollback')
          return res.code(404).send({ error: 'record_not_found_or_closed' })
        }
        await client.query('commit')
        return { ok: true }
      } catch (error) {
        await client.query('rollback')
        throw error
      } finally {
        client.release()
      }
    }, { write: true })
  )

  // --- BUDGETS ---
  api.get('/workspaces/:workspaceId/budgets', { preHandler: authenticate }, (request, reply) =>
    withWorkspace(request, reply, async req => ({
      budgets: (
        await pool.query(
          "select id,to_char(period_month,'YYYY-MM-DD') as period_month,category,amount,created_at from budgets where workspace_id=$1 and archived_at is null order by period_month desc,created_at desc",
          [req.workspace.id]
        )
      ).rows,
    }))
  )

  api.post('/workspaces/:workspaceId/budgets', { preHandler: authenticate }, (request, reply) =>
    withWorkspace(request, reply, async (req, res) => {
      requireFields(req.body, ['periodMonth', 'category'])
      const numericAmount = Number(req.body.amount)
      if (!validDate(req.body.periodMonth, true) || !Number.isFinite(numericAmount) || numericAmount < 0) {
        return res.code(400).send({ error: 'invalid_budget' })
      }
      const result = await pool.query(
        "insert into budgets(workspace_id,period_month,category,amount,created_by) values($1,$2,$3,$4,$5) returning id,to_char(period_month,'YYYY-MM-DD') as period_month,category,amount,created_at",
        [req.workspace.id, req.body.periodMonth, req.body.category.trim(), numericAmount, req.auth.sub]
      )
      return res.code(201).send(result.rows[0])
    }, { write: true })
  )

  api.delete('/workspaces/:workspaceId/budgets/:id', { preHandler: authenticate }, (request, reply) =>
    withWorkspace(request, reply, async (req, res) => {
      requireUuid(req.params.id, 'budget_id')
      const result = await pool.query('update budgets set archived_at=now(),archived_by=$3 where id=$1 and workspace_id=$2 and archived_at is null returning id', [req.params.id, req.workspace.id, req.auth.sub])
      if (!result.rowCount) return res.code(404).send({ error: 'budget_not_found' })
      return { ok: true }
    }, { write: true })
  )

  // --- AUDITS & FINDINGS ---
  api.get('/workspaces/:workspaceId/audits', { preHandler: authenticate }, (request, reply) =>
    withWorkspace(request, reply, async req => ({
      runs: (
        await pool.query(
          `select r.id,r.source_id,r.template_version,r.department,r.scope,to_char(r.fieldwork_date,'YYYY-MM-DD') as fieldwork_date,r.inspector_label,r.status,r.created_at,
            (select count(*)::int from audit_answers a where a.audit_run_id=r.id) as answer_count,
            (select count(*)::int from findings f where f.audit_run_id=r.id and f.status<>'closed') as open_findings_count
           from audit_runs r where r.workspace_id=$1 and r.archived_at is null order by r.created_at desc`,
          [req.workspace.id]
        )
      ).rows,
    }))
  )

  api.post('/workspaces/:workspaceId/audits', { preHandler: authenticate }, (request, reply) =>
    withWorkspace(request, reply, async (req, res) => {
      requireFields(req.body, ['sourceId', 'department', 'scope', 'fieldworkDate', 'inspectorLabel'])
      if (!validDate(req.body.fieldworkDate)) return res.code(400).send({ error: 'invalid_fieldwork_date' })
      if (req.body.sourceId !== 'all' && !inventory.sources.some(s => s.id === req.body.sourceId)) return res.code(400).send({ error: 'invalid_audit_source' })
      const templateVersion = typeof req.body.templateVersion === 'string' && req.body.templateVersion.trim() ? req.body.templateVersion.trim() : '2026.1'
      const result = await pool.query(
        "insert into audit_runs(workspace_id,source_id,template_version,department,scope,fieldwork_date,inspector_label,status,created_by) values($1,$2,$3,$4,$5,$6,$7,'in_progress',$8) returning id,source_id,template_version,department,scope,to_char(fieldwork_date,'YYYY-MM-DD') as fieldwork_date,inspector_label,status,created_at",
        [req.workspace.id, req.body.sourceId.trim(), templateVersion, req.body.department.trim(), req.body.scope.trim(), req.body.fieldworkDate, req.body.inspectorLabel.trim(), req.auth.sub]
      )
      return res.code(201).send({ ...result.rows[0], answer_count: 0, open_findings_count: 0 })
    }, { write: true })
  )

  api.delete('/workspaces/:workspaceId/audits/:runId', { preHandler: authenticate }, (request, reply) =>
    withWorkspace(request, reply, async (req, res) => {
      requireUuid(req.params.runId, 'run_id')
      const result = await pool.query(
        'select id from delete_workspace_audit_runs($1, array[$2]::uuid[], $3)',
        [req.workspace.id, req.params.runId, req.auth.sub]
      )
      if (!result.rowCount) return res.code(404).send({ error: 'audit_run_not_found' })
      return { ok: true, deletedIds: result.rows.map(r => r.id) }
    }, { write: true })
  )

  api.post('/workspaces/:workspaceId/audits/bulk-delete', { preHandler: authenticate }, (request, reply) =>
    withWorkspace(request, reply, async (req, res) => {
      const ids = req.body?.runIds
      if (!Array.isArray(ids) || ids.length === 0 || ids.length > 100) {
        return res.code(400).send({ error: 'invalid_run_ids' })
      }
      for (const id of ids) requireUuid(id, 'run_id')
      const result = await pool.query(
        'select id from delete_workspace_audit_runs($1, $2::uuid[], $3)',
        [req.workspace.id, ids, req.auth.sub]
      )
      return { ok: true, deletedCount: result.rowCount, deletedIds: result.rows.map(r => r.id) }
    }, { write: true })
  )

  api.get('/workspaces/:workspaceId/audits/:runId/details', { preHandler: authenticate }, (request, reply) =>
    withWorkspace(request, reply, async (req, res) => {
      requireUuid(req.params.runId, 'run_id')
      const run = await pool.query(
        "select id,source_id,template_version,department,scope,to_char(fieldwork_date,'YYYY-MM-DD') as fieldwork_date,inspector_label,status,created_at from audit_runs where id=$1 and workspace_id=$2",
        [req.params.runId, req.workspace.id]
      )
      if (!run.rowCount) return res.code(404).send({ error: 'audit_run_not_found' })
      const answers = await pool.query(
        'select id,source_question_id,answer,answer_meaning,ud_reason,evidence_reference,sample_plan,note,updated_at from audit_answers where audit_run_id=$1 and workspace_id=$2',
        [req.params.runId, req.workspace.id]
      )
      const findings = await pool.query(
        "select id,source_question_id,answer_id,finding_text,evidence_reference,owner_label,to_char(due_date,'YYYY-MM-DD') as due_date,status,action_text,action_evidence_reference,to_char(recheck_due_date,'YYYY-MM-DD') as recheck_due_date,rechecked_by_label,recheck_result,recheck_evidence_reference,closed_at,created_at from findings where audit_run_id=$1 and workspace_id=$2 order by created_at desc",
        [req.params.runId, req.workspace.id]
      )
      const checks=await pool.query(`select e.id,e.occurred_at,e.event_type,e.details->>'findingId' as finding_id,
        e.details->>'evidence' as evidence,e.details->>'action' as action,
        concat_ws(' ',u.first_name,u.surname) as reviewer
        from audit_events e join users u on u.id=e.actor_id
        where e.workspace_id=$1 and e.audit_run_id=$2 and e.event_type in ('finding_closed','recheck_failed')
        order by e.id desc`,[req.workspace.id,req.params.runId])
      return { run: run.rows[0], answers: answers.rows, findings: findings.rows, checks:checks.rows }
    })
  )

  api.put('/workspaces/:workspaceId/audits/:runId/answers', { preHandler: authenticate }, (request, reply) =>
    withWorkspace(request, reply, async (req, res) => {
      requireUuid(req.params.runId, 'run_id')
      requireFields(req.body, ['sourceQuestionId', 'answer'])
      const { sourceQuestionId, answer, udReason, evidenceReference, note, finding } = req.body
      if (!['Evet', 'Hayır', 'UD'].includes(answer)) return res.code(400).send({ error: 'invalid_audit_answer' })
      const question = questionById.get(sourceQuestionId)
      if (!question) return res.code(400).send({ error: 'invalid_source_question' })
      const meaning = question.answerMeaning || 'compliance'
      if (answer === 'UD' && (!udReason || udReason.trim().length < 3)) {
        return res.code(400).send({ error: 'ud_reason_required' })
      }
      const client = await pool.connect()
      try {
        await client.query('begin')
        const run = await client.query('select status,source_id,archived_at from audit_runs where id=$1 and workspace_id=$2 for update', [req.params.runId, req.workspace.id])
        if (!run.rowCount) { await client.query('rollback'); return res.code(404).send({ error: 'audit_run_not_found' }) }
        if (run.rows[0].status === 'closed' || run.rows[0].archived_at) { await client.query('rollback'); return res.code(409).send({ error: 'audit_run_closed' }) }
        if (run.rows[0].source_id !== 'all' && run.rows[0].source_id !== question.sourceId) { await client.query('rollback'); return res.code(400).send({ error: 'question_outside_audit_scope' }) }
        if (finding?.dueDate && !validDate(finding.dueDate) || finding?.recheckDueDate && !validDate(finding.recheckDueDate)) { await client.query('rollback'); return res.code(400).send({ error: 'invalid_finding_date' }) }

        const savedAnswer = await client.query(
          `insert into audit_answers(workspace_id,audit_run_id,source_question_id,answer,answer_meaning,ud_reason,evidence_reference,note,created_by,updated_at)
           values($1,$2,$3,$4,$5,$6,$7,$8,$9,now())
           on conflict(audit_run_id,source_question_id) do update
           set answer=excluded.answer,answer_meaning=excluded.answer_meaning,ud_reason=excluded.ud_reason,evidence_reference=excluded.evidence_reference,note=excluded.note,updated_at=now()
           returning id,source_question_id,answer,answer_meaning,ud_reason,evidence_reference,note,updated_at`,
          [
            req.workspace.id,
            req.params.runId,
            sourceQuestionId.trim(),
            answer,
            meaning,
            answer === 'UD' ? udReason.trim() : null,
            typeof evidenceReference === 'string' && evidenceReference.trim() ? evidenceReference.trim() : null,
            typeof note === 'string' && note.trim() ? note.trim() : null,
            req.auth.sub,
          ]
        )

        let savedFinding = null
        if (answer === 'Hayır' && meaning !== 'finding-status' && finding && typeof finding.findingText === 'string' && finding.findingText.trim().length >= 3) {
          const ownerLabel = (finding.ownerLabel || '').trim() || 'Atanmadı'
          const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(finding.dueDate || '') ? finding.dueDate : new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10)
          const recheckDue = /^\d{4}-\d{2}-\d{2}$/.test(finding.recheckDueDate || '') ? finding.recheckDueDate : null
          const existing = await client.query(
            'select id from findings where audit_run_id=$1 and workspace_id=$2 and source_question_id=$3 order by created_at desc limit 1',
            [req.params.runId, req.workspace.id, sourceQuestionId.trim()]
          )
          if (existing.rowCount) {
            const upd = await client.query(
              "update findings set finding_text=$1,owner_label=$2,due_date=$3,action_text=$4,recheck_due_date=$5 where id=$6 and status<>'closed' returning id,source_question_id,answer_id,finding_text,owner_label,to_char(due_date,'YYYY-MM-DD') as due_date,status,action_text,to_char(recheck_due_date,'YYYY-MM-DD') as recheck_due_date",
              [finding.findingText.trim(), ownerLabel, dueDate, finding.actionText?.trim() || null, recheckDue, existing.rows[0].id]
            )
            savedFinding = upd.rows[0] || null
          } else {
            const ins = await client.query(
              "insert into findings(workspace_id,audit_run_id,source_question_id,answer_id,finding_text,owner_label,due_date,action_text,recheck_due_date,created_by) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id,source_question_id,answer_id,finding_text,owner_label,to_char(due_date,'YYYY-MM-DD') as due_date,status,action_text,to_char(recheck_due_date,'YYYY-MM-DD') as recheck_due_date",
              [req.workspace.id, req.params.runId, sourceQuestionId.trim(), savedAnswer.rows[0].id, finding.findingText.trim(), ownerLabel, dueDate, finding.actionText?.trim() || null, recheckDue, req.auth.sub]
            )
            savedFinding = ins.rows[0]
          }
        }
        await client.query('commit')
        return { answer: savedAnswer.rows[0], finding: savedFinding }
      } catch (error) {
        await client.query('rollback')
        throw error
      } finally {
        client.release()
      }
    }, { write: true })
  )

  api.post('/workspaces/:workspaceId/audits/:runId/close', { preHandler: authenticate }, (request, reply) =>
    withWorkspace(request, reply, async (req, res) => {
      requireUuid(req.params.runId, 'run_id')
      return actorTransaction(req.auth.sub, async client => {
        const run = (await client.query('select id,source_id,status,archived_at from audit_runs where id=$1 and workspace_id=$2 for update', [req.params.runId, req.workspace.id])).rows[0]
        if (!run) return res.code(404).send({ error: 'audit_run_not_found' })
        if (run.status === 'closed' || run.archived_at) return res.code(409).send({ error: 'audit_run_closed' })
        const required = inventory.questions.filter(q => run.source_id === 'all' || q.sourceId === run.source_id)
        const answers = await client.query('select source_question_id from audit_answers where audit_run_id=$1 and workspace_id=$2', [run.id, req.workspace.id])
        const answered = new Set(answers.rows.map(a => a.source_question_id))
        if (required.some(q => !answered.has(q.id))) return res.code(409).send({ error: 'audit_answers_incomplete' })
        const open = await client.query("select id from findings where audit_run_id=$1 and workspace_id=$2 and status<>'closed'", [run.id, req.workspace.id])
        if (open.rowCount) return res.code(409).send({ error: 'audit_has_open_findings' })
        await client.query("update audit_runs set status='closed' where id=$1", [run.id])
        await client.query("insert into audit_events(workspace_id,audit_run_id,actor_id,event_type) values($1,$2,$3,'closed')", [req.workspace.id, run.id, req.auth.sub])
        return { ok: true }
      })
    }, { write: true })
  )

  api.post('/workspaces/:workspaceId/findings/:findingId/recheck', { preHandler: authenticate }, (request, reply) =>
    withWorkspace(request, reply, async (req, res) => {
      requireUuid(req.params.findingId, 'finding_id')
      requireFields(req.body, ['actionText', 'recheckEvidenceReference', 'recheckedByLabel', 'recheckResult'])
      if (req.body.actionText.trim().length < 3 || req.body.recheckEvidenceReference.trim().length < 3 || !['passed', 'failed'].includes(req.body.recheckResult)) return res.code(400).send({ error: 'invalid_recheck' })
      return actorTransaction(req.auth.sub, async client => {
        const finding = (await client.query('select f.id,f.audit_run_id,f.status,r.status as run_status,r.archived_at from findings f join audit_runs r on r.id=f.audit_run_id where f.id=$1 and f.workspace_id=$2 for update', [req.params.findingId, req.workspace.id])).rows[0]
        if (!finding) return res.code(404).send({ error: 'finding_not_found' })
        if (finding.status === 'closed' || finding.run_status === 'closed' || finding.archived_at) return res.code(409).send({ error: 'audit_run_closed' })
        const passed = req.body.recheckResult === 'passed'
        if(passed && (await client.query("select to_regclass('operation_cases') as cases")).rows[0].cases &&
          (await client.query("select 1 from operation_cases where workspace_id=$1 and finding_id=$2 and stage not in ('approved','archived') limit 1",[req.workspace.id,finding.id])).rowCount)
          return res.code(409).send({error:'open_corrective_actions'})
        await client.query('update findings set action_text=$1,recheck_evidence_reference=$2,rechecked_by_label=$3,recheck_result=$4,status=$5,closed_at=case when $6 then now() else null end,closed_by=case when $6 then $7::uuid else null end where id=$8', [req.body.actionText.trim(), req.body.recheckEvidenceReference.trim(), req.body.recheckedByLabel.trim(), req.body.recheckResult, passed ? 'closed' : 'recheck_failed', passed, req.auth.sub, finding.id])
        const logged=await client.query('insert into audit_events(workspace_id,audit_run_id,actor_id,event_type,details) values($1,$2,$3,$4,$5) returning id,occurred_at,event_type', [req.workspace.id, finding.audit_run_id, req.auth.sub, passed ? 'finding_closed' : 'recheck_failed', JSON.stringify({ findingId: finding.id, action:req.body.actionText.trim(), evidence: req.body.recheckEvidenceReference.trim() })])
        return { ok: true, status: passed ? 'closed' : 'recheck_failed', check:logged.rows[0] }
      })
    }, { write: true })
  )

  // --- EXPORT / BACKUP ---
  api.get('/workspaces/:workspaceId/export', { preHandler: authenticate }, (request, reply) =>
    withWorkspace(request, reply, async req => {
      const [ws, records, budgets, runs, answers, findings, revisions, events] = await Promise.all([
        pool.query('select id,name,institution_type,fiscal_year,currency,created_at,updated_at from workspaces where id=$1', [req.workspace.id]),
        pool.query("select id,to_char(period_month,'YYYY-MM-DD') as period_month,event_type,category,amount,unit_name,measurement_basis,source_reference,status,voided_at,void_reason,created_at,updated_at from financial_records where workspace_id=$1 order by period_month desc", [req.workspace.id]),
        pool.query("select id,to_char(period_month,'YYYY-MM-DD') as period_month,category,amount,archived_at,created_at from budgets where workspace_id=$1 order by period_month desc", [req.workspace.id]),
        pool.query("select id,source_id,template_version,department,scope,to_char(fieldwork_date,'YYYY-MM-DD') as fieldwork_date,inspector_label,status,archived_at,created_at from audit_runs where workspace_id=$1 order by created_at desc", [req.workspace.id]),
        pool.query('select id,audit_run_id,source_question_id,answer,answer_meaning,ud_reason,evidence_reference,note,updated_at from audit_answers where workspace_id=$1', [req.workspace.id]),
        pool.query("select id,audit_run_id,source_question_id,finding_text,owner_label,to_char(due_date,'YYYY-MM-DD') as due_date,status,action_text,to_char(recheck_due_date,'YYYY-MM-DD') as recheck_due_date,created_at from findings where workspace_id=$1", [req.workspace.id]),
        pool.query('select id,entity_type,entity_id,operation,actor_id,before_state,after_state,occurred_at from record_revisions where workspace_id=$1 order by id', [req.workspace.id]),
        pool.query('select id,audit_run_id,actor_id,event_type,details,occurred_at from audit_events where workspace_id=$1 order by id', [req.workspace.id]),
      ])
      return {
        exportedAt: new Date().toISOString(),
        workspace: ws.rows[0],
        financialRecords: records.rows,
        budgets: budgets.rows,
        auditRuns: runs.rows,
        auditAnswers: answers.rows,
        findings: findings.rows,
        recordRevisions: revisions.rows,
        auditEvents: events.rows,
      }
    })
  )

  // --- HEALTH & PUBLIC CONFIG ---
  api.get('/health', async () => {
    await pool.query('select 1')
    return { status: 'ok' }
  })

  api.get('/public/config', async () => ({
    membershipRegistrationEnabled: true,
    emailVerificationRequired: false,
    approvalRequired: true,
    releaseId: '20261212-workflows-v1',
    mfa: 'totp',
    globalAdminEmail,
  }))
}, { prefix: '/api' })

app.setErrorHandler((error, request, reply) => {
  request.log.error({ err: error, requestId: request.id, route: request.routeOptions?.url }, 'request failed')
  const status = error.statusCode && error.statusCode < 500 ? error.statusCode : 500
  reply.code(status).send({ error: status === 500 ? 'internal_server_error' : error.message, requestId: request.id })
})

await app.ready()
return { app, pool }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { app, pool } = await createApp()
  await app.listen({ host: '0.0.0.0', port: Number(process.env.PORT || 8080) })
  const shutdown = async () => { await app.close(); await pool.end(); process.exit(0) }
  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
}
