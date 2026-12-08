import { supabase } from './supabase'

function requireClient() {
  if (!supabase) throw new Error('Güvenli sunucu henüz yapılandırılmadı.')
  return supabase
}

export async function getCurrentWorkspace() {
  const client = requireClient()
  const { data: { user }, error: userError } = await client.auth.getUser()
  if (userError) throw userError
  if (!user) return null
  const { data, error } = await client.from('workspaces').select('*').eq('owner_id', user.id).maybeSingle()
  if (error) throw error
  return data
}

export async function ensureMembershipRequest() {
  const client = requireClient()
  const { data, error } = await client.rpc('submit_membership_request')
  if (error) throw error
  return data
}

export async function getMembershipStatus() {
  const client = requireClient()
  const { data, error } = await client.rpc('current_membership_status')
  if (error) throw error
  return data
}

export async function isGlobalAdmin() {
  const client = requireClient()
  const { data, error } = await client.rpc('is_global_admin')
  if (error) throw error
  return data === true
}

export async function getPendingMembershipRequests() {
  const client = requireClient()
  const { data, error } = await client.from('membership_requests').select('user_id,email,first_name,surname,status,requested_at').eq('status','pending').order('requested_at')
  if (error) throw error
  return data
}

export async function reviewMembershipRequest(userId, decision, note = '') {
  const client = requireClient()
  const { data, error } = await client.rpc('review_membership_request', { target_user: userId, decision, note })
  if (error) throw error
  return data
}

export async function createWorkspace({ institutionName, institutionType, fiscalYear }) {
  const client = requireClient()
  const { data, error } = await client.rpc('create_private_workspace', {
    p_institution_name: institutionName,
    p_institution_type: institutionType,
    p_fiscal_year: Number(fiscalYear),
  })
  if (error) throw error
  return data
}

export async function listFinancialRecords(workspaceId) {
  const client = requireClient()
  const { data, error } = await client.from('financial_records').select('*').eq('workspace_id', workspaceId).order('period_month', { ascending: false })
  if (error) throw error
  return data
}

export async function insertFinancialRecord(workspaceId, record) {
  const client = requireClient()
  const { data, error } = await client.from('financial_records').insert({
    workspace_id: workspaceId,
    period_month: `${record.monthYear}-${String(record.monthNumber).padStart(2,'0')}-01`,
    event_type: record.kind,
    category: record.category,
    amount: record.amount,
    source: record.source === 'Manuel giriş' ? 'Manuel giriş' : 'CSV içe aktarma',
    unit_name: record.unit,
    measurement_basis: record.measurementBasis || 'accrual',
    status: 'draft',
  }).select().single()
  if (error) throw error
  return data
}

export async function deleteFinancialRecord(id) {
  const client = requireClient()
  const { error } = await client.rpc('void_financial_record', { target_id: id, reason: 'Kullanıcı tarafından düzeltme amacıyla iptal edildi.' })
  if (error) throw error
}

export async function subscribeToAuth(callback) {
  const client = requireClient()
  return client.auth.onAuthStateChange((event, session) => callback(event, session))
}
