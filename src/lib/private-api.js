const configured = import.meta.env.VITE_API_CONFIGURED === 'true' || Boolean(import.meta.env.VITE_API_BASE_URL)
const base = configured ? `${import.meta.env.VITE_API_BASE_URL.replace(/\/$/,'')}/api` : '/api'
let accessToken = sessionStorage.getItem('hm_access_token')
let currentUser = JSON.parse(sessionStorage.getItem('hm_user') || 'null')
let listeners = new Set()

function emit(){for(const listener of listeners)listener({accessToken,user:currentUser})}
async function request(path,{body,auth=true,method='GET'}={}){const headers={'Content-Type':'application/json'};if(auth&&accessToken)headers.Authorization=`Bearer ${accessToken}`;const response=await fetch(`${base}${path}`,{method,headers,credentials:'include',...(body?{body:JSON.stringify(body)}:{})});const data=await response.json().catch(()=>({}));if(!response.ok)throw Object.assign(new Error(data.error||`API ${response.status}`),{status:response.status,code:data.error});return data}
function saveSession(data){accessToken=data.accessToken;currentUser=data.user;sessionStorage.setItem('hm_access_token',accessToken);sessionStorage.setItem('hm_user',JSON.stringify(currentUser));emit()}
async function refresh(){const data=await request('/auth/refresh',{auth:false,method:'POST'});saveSession(data);return data}

export const privateApiConfigured=configured
export function messageFor(error){if(error.code==='membership_pending')return 'E-posta doğrulandı. Üyelik global yönetici onayını bekliyor.';if(error.code==='membership_not_approved')return 'Üyeliğiniz onaylı değil veya askıya alınmış.';if(error.code==='email_not_verified')return 'Önce e-postanıza gönderilen doğrulama bağlantısını açın.';if(error.code==='invalid_credentials')return 'E-posta veya parola doğru değil.';return error.message||'İşlem tamamlanamadı.'}
export async function getPublicConfig(){return request('/public/config',{auth:false})}
export function getApiSession(){return {accessToken,user:currentUser}}
export function subscribeApiSession(listener){listeners.add(listener);return()=>listeners.delete(listener)}
export async function registerMembership({email,password,firstName,surname}){return request('/auth/register',{auth:false,method:'POST',body:{email,password,firstName,surname}})}
export async function verifyMembershipEmail(token){return request('/auth/verify-email',{auth:false,method:'POST',body:{token}})}
export async function login(email,password){return request('/auth/login',{auth:false,method:'POST',body:{email,password}})}
export async function enrollAuthenticator(challenge){return request('/auth/mfa/enroll',{auth:false,method:'POST',body:{challenge}})}
export async function verifyAuthenticator(challenge,code){const data=await request('/auth/mfa/verify',{auth:false,method:'POST',body:{challenge,code}});saveSession(data);return data}
export async function apiMe(){try{return await request('/me')}catch(error){if(error.status===401&&sessionStorage.getItem('hm_user')){await refresh();return request('/me')}throw error}}
export async function logout(){try{await request('/auth/logout',{method:'POST'})}finally{accessToken=null;currentUser=null;sessionStorage.removeItem('hm_access_token');sessionStorage.removeItem('hm_user');emit()}}
export async function listWorkspaces(){return request('/workspaces')}
export async function createWorkspace(data){return request('/workspaces',{method:'POST',body:data})}
export async function listFinancialRecords(workspaceId){return request(`/workspaces/${encodeURIComponent(workspaceId)}/financial-records`)}
export async function insertFinancialRecord(workspaceId,record){return request(`/workspaces/${encodeURIComponent(workspaceId)}/financial-records`,{method:'POST',body:record})}
export async function voidFinancialRecord(workspaceId,id,reason){return request(`/workspaces/${encodeURIComponent(workspaceId)}/financial-records/${encodeURIComponent(id)}/void`,{method:'POST',body:{reason}})}
export async function listMembershipRequests(){return request('/admin/membership-requests')}
export async function reviewMembershipRequest(userId,decision,note=''){return request(`/admin/membership-requests/${encodeURIComponent(userId)}/review`,{method:'POST',body:{decision,note}})}
export async function closeRequestStream(){/* API events can be added without exposing database connectivity. */}
