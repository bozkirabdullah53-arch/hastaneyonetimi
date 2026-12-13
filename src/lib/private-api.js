const configured = import.meta.env.VITE_API_CONFIGURED !== 'false'
const base = `${(import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '')}/api`
let accessToken = sessionStorage.getItem('hm_access_token')
let currentUser = null
try { currentUser = JSON.parse(sessionStorage.getItem('hm_user') || 'null') } catch { sessionStorage.removeItem('hm_user') }
const listeners = new Set()
let refreshPromise = null

function emit() {
  for (const listener of listeners) listener({ accessToken, user: currentUser })
}

function saveSession(data) {
  accessToken = data.accessToken
  currentUser = data.user
  sessionStorage.setItem('hm_access_token', accessToken)
  sessionStorage.setItem('hm_user', JSON.stringify(currentUser))
  emit()
}

function clearSession() {
  accessToken = null
  currentUser = null
  sessionStorage.removeItem('hm_access_token')
  sessionStorage.removeItem('hm_user')
  emit()
}

async function rawRequest(path, { body, auth = true, method = 'GET' } = {}) {
  const hasJsonBody = ['POST', 'PUT', 'PATCH'].includes(method)
  const headers = {}
  if (hasJsonBody) headers['Content-Type'] = 'application/json'
  if (auth && accessToken) headers.Authorization = `Bearer ${accessToken}`
  const response = await fetch(`${base}${path}`, {
    method,
    headers,
    credentials: 'include',
    ...(hasJsonBody ? { body: JSON.stringify(body ?? {}) } : {}),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw Object.assign(new Error(data.error || `API ${response.status}`), {
      status: response.status,
      code: data.error,
      retryAfter: Number(response.headers.get('retry-after')) || 0,
    })
  }
  return data
}

async function refresh() {
  if (!refreshPromise) {
    refreshPromise = rawRequest('/auth/refresh', { auth: false, method: 'POST', body: {} })
      .then(data => {
        saveSession(data)
        return data
      })
      .finally(() => {
        refreshPromise = null
      })
  }
  return refreshPromise
}

export async function request(path, options = {}) {
  const { auth = true } = options
  try {
    return await rawRequest(path, options)
  } catch (error) {
    if (auth && error.status === 401 && sessionStorage.getItem('hm_user')) {
      try {
        await refresh()
        return await rawRequest(path, options)
      } catch {
        clearSession()
      }
    }
    throw error
  }
}

export const privateApiConfigured = configured

export function messageFor(error) {
  if(error.code==='open_corrective_actions')return 'Bu bulguyla ilgili tüm faaliyetler onaylanmadan bulgu kapatılamaz. Çalışma Alanı → DÖF takibi bölümünü kontrol edin.'
  if (!error) return 'İşlem tamamlanamadı.'
  if (error.code === 'invalid_authenticator_code') return 'Doğrulama kodu eşleşmedi. Bu ekrandaki QR koduna bağlı Google Authenticator kaydını kullanın ve telefonunuzun tarih/saatini otomatik olarak ayarlayın.'
  if (error.code === 'challenge_expired') return 'Giriş isteğinin süresi doldu. Yeniden giriş yapın; Authenticator kaydınız korunur.'
  if (error.status === 429) return `Çok fazla giriş denemesi yapıldı. ${Math.max(1, Math.ceil((error.retryAfter || 60) / 60))} dakika sonra yeniden deneyin.`
  if (error.status >= 500) return 'Sunucuda işlem tamamlanamadı. Lütfen daha sonra tekrar deneyin.'
  if (error.code === 'account_temporarily_locked') return 'Çok fazla hatalı deneme nedeniyle hesap geçici olarak kilitlendi. 15 dakika sonra tekrar deneyin.'
  if (error.code === 'membership_pending') return 'Üyeliğiniz global yönetici onayını bekliyor.'
  if (error.code === 'membership_not_approved') return 'Üyeliğiniz onaylı değil veya askıya alınmış.'
  if (error.code === 'email_not_verified') return 'Önce e-postanıza gönderilen doğrulama bağlantısını açın.'
  if (error.code === 'email_already_registered') return 'Bu e-posta adresi ile zaten bir kayıt bulunuyor.'
  if (error.code === 'verification_token_invalid_or_expired') return 'Doğrulama bağlantısı geçersiz veya süresi dolmuş.'
  if (error.code === 'staff_access_inactive') return 'Erişim kapalı veya geçici parolanın süresi doldu. Yöneticinize başvurun.'
  if (error.code === 'invalid_password_change') return 'Geçici parolanızı kontrol edin. Yeni parola farklı ve en az 12 karakter olmalı.'
  if (error.code === 'invalid_credentials') return 'Kullanıcı adı, e-posta veya parola doğru değil.'
  if (error.code === 'write_permission_required') return 'Bu çalışma alanında değişiklik yapma yetkiniz bulunmuyor (yalnız görüntüleme).'
  if (error.code === 'invalid_financial_record') return 'Finansal kayıt bilgileri geçersiz. Dönem, tutar ve kalem alanlarını kontrol edin.'
  if (error.code === 'record_not_found_or_closed') return 'Kayıt bulunamadı veya kapatılmış/iptal edilmiş.'
  if (error.code === 'void_reason_required') return 'İptal gerekçesi en az 5 karakter olmalıdır.'
  if (error.code === 'invalid_budget') return 'Bütçe bilgileri geçersiz. Dönem, kalem ve tutarı kontrol edin.'
  if (error.code === 'ud_reason_required') return 'Uygulanamaz (UD) yanıtı için en az 3 karakterlik gerekçe yazılmalıdır.'
  if (error.code === 'audit_run_closed') return 'Kapatılmış denetim üzerinde değişiklik yapılamaz.'
  if (error.code === 'audit_answers_incomplete') return 'Denetimi kapatmadan önce kapsamındaki tüm soruları yanıtlayın.'
  if (error.code === 'audit_has_open_findings') return 'Denetimi kapatmadan önce açık bulguların aksiyon ve tekrar kontrolünü tamamlayın.'
  if (error.code === 'question_outside_audit_scope') return 'Bu soru seçili denetimin kaynak kapsamında değil.'
  if (error.code === 'user_delete_disabled_use_suspend') return 'Kayıtları korumak için kullanıcı silinmez. Hesabı pasife alabilirsiniz.'
  return error.message || 'İşlem tamamlanamadı.'
}

export async function getPublicConfig() { return request('/public/config', { auth: false }) }
export function getApiSession() { return { accessToken, user: currentUser } }
export function subscribeApiSession(listener) { listeners.add(listener); return () => listeners.delete(listener) }

export async function registerMembership({ email, password, firstName, surname }) {
  return request('/auth/register', { auth: false, method: 'POST', body: { email, password, firstName, surname } })
}
export async function verifyMembershipEmail(token) {
  return request('/auth/verify-email', { auth: false, method: 'POST', body: { token } })
}
export async function login(email, password) {
  return request('/auth/login', { auth: false, method: 'POST', body: { email, password } })
}
export async function enrollAuthenticator(challenge) {
  return request('/auth/mfa/enroll', { auth: false, method: 'POST', body: { challenge } })
}
export async function verifyAuthenticator(challenge, code) {
  const data = await request('/auth/mfa/verify', { auth: false, method: 'POST', body: { challenge, code } })
  saveSession(data)
  return data
}
export async function apiMe() {
  return request('/me')
}
export async function logout() {
  try {
    await rawRequest('/auth/logout', { method: 'POST', body: {} })
  } finally {
    clearSession()
  }
}

export async function listWorkspaces() { return request('/workspaces') }
export async function listPersonnel(workspaceId) { return request(`/workspaces/${encodeURIComponent(workspaceId)}/personnel`) }
export async function addPersonnel(workspaceId, data) { return request(`/workspaces/${encodeURIComponent(workspaceId)}/personnel`, { method: 'POST', body: data }) }
export async function addPersonnelBulk(workspaceId, rows) { return request(`/workspaces/${encodeURIComponent(workspaceId)}/personnel/bulk`, { method: 'POST', body: { rows } }) }
export async function listStaffAssignments(workspaceId, staffId, history=false) { return request(`/workspaces/${encodeURIComponent(workspaceId)}/personnel/${encodeURIComponent(staffId)}/assignments`+(history?'?history=1':'')) }
export async function assignStaffDuty(workspaceId, staffId, assignmentKey, assignmentLabel) { return request(`/workspaces/${encodeURIComponent(workspaceId)}/personnel/${encodeURIComponent(staffId)}/assignments`, { method: 'POST', body: { assignmentKey, assignmentLabel } }) }
export async function importStaff(workspaceId, rows) { return request(`/workspaces/${encodeURIComponent(workspaceId)}/staff/import`, { method: 'POST', body: { rows } }) }
export async function listStaff(workspaceId) { return listPersonnel(workspaceId) }
export async function bulkAddStaff(workspaceId, rows) { return addPersonnelBulk(workspaceId, rows) }
export async function createWorkspace(data) { return request('/workspaces', { method: 'POST', body: data }) }
export async function updateWorkspace(workspaceId, data) {
  return request(`/workspaces/${encodeURIComponent(workspaceId)}`, { method: 'PATCH', body: data })
}

export async function listFinancialRecords(workspaceId) {
  return request(`/workspaces/${encodeURIComponent(workspaceId)}/financial-records`)
}
export async function insertFinancialRecord(workspaceId, record) {
  return request(`/workspaces/${encodeURIComponent(workspaceId)}/financial-records`, { method: 'POST', body: record })
}
export async function importFinancialRecords(workspaceId, records) {
  return request(`/workspaces/${encodeURIComponent(workspaceId)}/financial-records/import`, { method: 'POST', body: { records } })
}
export async function updateFinancialRecord(workspaceId, id, record) {
  return request(`/workspaces/${encodeURIComponent(workspaceId)}/financial-records/${encodeURIComponent(id)}`, { method: 'PATCH', body: record })
}
export async function voidFinancialRecord(workspaceId, id, reason) {
  return request(`/workspaces/${encodeURIComponent(workspaceId)}/financial-records/${encodeURIComponent(id)}/void`, { method: 'POST', body: { reason } })
}

export async function listBudgets(workspaceId) {
  return request(`/workspaces/${encodeURIComponent(workspaceId)}/budgets`)
}
export async function createBudget(workspaceId, data) {
  return request(`/workspaces/${encodeURIComponent(workspaceId)}/budgets`, { method: 'POST', body: data })
}
export async function deleteBudget(workspaceId, id) {
  return request(`/workspaces/${encodeURIComponent(workspaceId)}/budgets/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export async function listAudits(workspaceId) {
  return request(`/workspaces/${encodeURIComponent(workspaceId)}/audits`)
}
export async function createAudit(workspaceId, data) {
  return request(`/workspaces/${encodeURIComponent(workspaceId)}/audits`, { method: 'POST', body: data })
}
export async function getAuditDetails(workspaceId, runId) {
  return request(`/workspaces/${encodeURIComponent(workspaceId)}/audits/${encodeURIComponent(runId)}/details`)
}
export async function saveAuditAnswer(workspaceId, runId, payload) {
  return request(`/workspaces/${encodeURIComponent(workspaceId)}/audits/${encodeURIComponent(runId)}/answers`, { method: 'PUT', body: payload })
}
export async function closeAudit(workspaceId, runId) {
  return request(`/workspaces/${encodeURIComponent(workspaceId)}/audits/${encodeURIComponent(runId)}/close`, { method: 'POST', body: {} })
}
export async function recheckFinding(workspaceId, findingId, payload) {
  return request(`/workspaces/${encodeURIComponent(workspaceId)}/findings/${encodeURIComponent(findingId)}/recheck`, { method: 'POST', body: payload })
}
export async function deleteAudit(workspaceId, runId) {
  return request(`/workspaces/${encodeURIComponent(workspaceId)}/audits/${encodeURIComponent(runId)}`, { method: 'DELETE' })
}
export async function bulkDeleteAudits(workspaceId, runIds) {
  return request(`/workspaces/${encodeURIComponent(workspaceId)}/audits/bulk-delete`, { method: 'POST', body: { runIds } })
}

export async function exportWorkspaceData(workspaceId) {
  return request(`/workspaces/${encodeURIComponent(workspaceId)}/export`)
}

export async function listAdminUsers() { return request('/admin/users') }
export async function listAdminUserLogins(userId) {
  return request(`/admin/users/${encodeURIComponent(userId)}/logins`)
}
export async function setAdminUserStatus(userId, status) {
  return request(`/admin/users/${encodeURIComponent(userId)}/status`, { method: 'POST', body: { status } })
}
export async function deleteAdminUser(userId) {
  return request(`/admin/users/${encodeURIComponent(userId)}`, { method: 'DELETE' })
}
export async function listMembershipRequests() { return request('/admin/membership-requests') }
export async function reviewMembershipRequest(userId, decision, note = '') {
  return request(`/admin/membership-requests/${encodeURIComponent(userId)}/review`, { method: 'POST', body: { decision, note } })
}
export async function closeRequestStream() { /* reserved */ }

export function revokeStaffDuty(workspaceId,staffId,id){
  return request(`/workspaces/${encodeURIComponent(workspaceId)}/personnel/${encodeURIComponent(staffId)}/assignments/${encodeURIComponent(id)}/revoke`,{method:'POST',body:{}})
}

export function changeStaffArchive(workspaceId,row){
  return request(`/workspaces/${encodeURIComponent(workspaceId)}/personnel/${encodeURIComponent(row.id)}/archive`,
    {method:'POST',body:{archived:!row.archived_at,revision:row.archive_revision}})
}
export function staffDirectory(workspaceId){
  return request(`/workspaces/${encodeURIComponent(workspaceId)}/personnel?includeArchived=1`)
}
