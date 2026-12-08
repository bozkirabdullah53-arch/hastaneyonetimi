import React, { useState } from 'react'
import { Activity, ArrowRight, ShieldCheck } from 'lucide-react'
import { supabase } from '../lib/supabase'

export function AuthGate({ onAuthenticated, configured, demoAvailable, onDemo }) {
  const [mode, setMode] = useState('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [firstName, setFirstName] = useState('')
  const [surname, setSurname] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  const submit = async event => {
    event.preventDefault()
    setMessage('')
    if (!configured || !supabase) {
      setMessage('Güvenli sunucu yapılandırması tamamlanmadı. Bu yayın ortak hesap veya veri saklamaz.')
      return
    }
    setBusy(true)
    try {
      const result = mode === 'signup'
        ? await supabase.auth.signUp({ email: email.trim(), password, options: { data: { first_name: firstName.trim(), surname: surname.trim() } } })
        : await supabase.auth.signInWithPassword({ email: email.trim(), password })
      if (result.error) throw result.error
      if (result.data.session) onAuthenticated(result.data.session)
      else setMessage('E-posta doğrulama bağlantısı gönderildi. Doğruladıktan sonra giriş yapın.')
    } catch (error) {
      setMessage(error.message || 'Oturum işlemi tamamlanamadı.')
    } finally {
      setBusy(false)
    }
  }

  return <div className="auth-screen"><section className="auth-card"><div className="auth-brand"><span><Activity size={20}/></span><div><b>Hastane</b><small>YÖNETİM MERKEZİ</small></div></div><p className="eyebrow">GÜVENLİ ÇALIŞMA ALANI</p><h1>{configured ? (mode === 'signin' ? 'Hesabınıza giriş yapın' : 'Üyelik başvurusu') : 'Güvenli erişim hazırlanıyor'}</h1><p className="auth-description">Üyelik başvuruları global yönetici tarafından onaylanır. Onaydan sonra hesabınıza özel kurum odası açabilirsiniz.</p>{configured?<form onSubmit={submit}>{mode==='signup'&&<><label>Ad<input autoComplete="given-name" value={firstName} onChange={e=>setFirstName(e.target.value)} required/></label><label>Soyad<input autoComplete="family-name" value={surname} onChange={e=>setSurname(e.target.value)} required/></label></>}<label>E-posta<input type="email" autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)} required/></label><label>Parola<input type="password" autoComplete={mode==='signin'?'current-password':'new-password'} minLength="12" value={password} onChange={e=>setPassword(e.target.value)} required/><small>En az 12 karakter kullanın.</small></label><button className="primary auth-submit" disabled={busy}>{busy?'İşleniyor…':mode==='signin'?'Giriş yap':'Başvuruyu gönder'}<ArrowRight size={16}/></button></form>:<div className="auth-message warning" role="status">Güvenli sunucu ve üyelik veritabanı yapılandırılmadı. Üyelik başvuruları ve ortak kayıtlar henüz alınmıyor.</div>}{message&&<div className="auth-message" role="status">{message}</div>}{configured&&<button className="auth-switch" onClick={()=>{setMode(mode==='signin'?'signup':'signin');setMessage('')}}>{mode==='signin'?'Yeni üyelik başvurusu oluştur':'Zaten hesabınız var mı? Giriş yapın'}</button>}{demoAvailable&&<button className="auth-demo" onClick={onDemo}>Yerel demo modunu aç <span>Bu tarayıcıda saklanır, diğer bilgisayarlara paylaşılmaz.</span></button>}<div className="auth-security"><ShieldCheck size={16}/><span>Oda erişimi sunucuda doğrulanır. Paylaşılan veya örnek mali veri yoktur.</span></div></section></div>
}

export function MfaGate({ onReady }) {
  const [factorId, setFactorId] = useState('')
  const [qr, setQr] = useState('')
  const [secret, setSecret] = useState('')
  const [code, setCode] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [verified, setVerified] = useState(false)

  React.useEffect(() => {
    let alive = true
    async function prepare() {
      const { data: assurance, error: assuranceError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
      if (assuranceError) { if (alive) setMessage(assuranceError.message); return }
      if (assurance.currentLevel === 'aal2') { if (alive) setVerified(true); return }
      const { data: factors, error: factorsError } = await supabase.auth.mfa.listFactors()
      if (factorsError) { if (alive) setMessage(factorsError.message); return }
      const factor = factors.totp?.find(item=>item.status==='verified')
      if (factor) { if (alive) setFactorId(factor.id); return }
      const pending = factors.totp?.find(item=>item.status==='unverified')
      if (pending) { if (alive) setFactorId(pending.id); return }
      const { data, error } = await supabase.auth.mfa.enroll({factorType:'totp',friendlyName:'Hastane Yönetim Merkezi'})
      if (error) { if (alive) setMessage(error.message); return }
      if (alive) { setFactorId(data.id); setQr(data.totp.qr_code); setSecret(data.totp.secret) }
    }
    prepare()
    return ()=>{alive=false}
  }, [])

  const verify = async event => {
    event.preventDefault(); setBusy(true); setMessage('')
    try {
      const { data: challenge, error: challengeError } = await supabase.auth.mfa.challenge({factorId})
      if (challengeError) throw challengeError
      const { error } = await supabase.auth.mfa.verify({factorId,challengeId:challenge.id,code:code.replace(/\s/g,'')})
      if (error) throw error
      setVerified(true)
    } catch(error) { setMessage(error.message || 'Doğrulama başarısız oldu.') }
    finally { setBusy(false) }
  }

  if (verified) return onReady()
  return <div className="auth-screen"><section className="auth-card"><div className="auth-brand"><span><ShieldCheck size={20}/></span><div><b>İki aşamalı doğrulama</b><small>GOOGLE AUTHENTICATOR</small></div></div><p className="eyebrow">GOOGLE AUTHENTICATOR KURULUMU</p><h1>Google Authenticator’ı bağlayın</h1><p className="auth-description">Telefonunuzda Google Authenticator’ı açın ve aşağıdaki QR kodu okutun. Uygulamada görünen 6 haneli kodu girince özel çalışma alanınız açılır.</p>{qr&&<div className="mfa-qr"><img src={qr} alt="Google Authenticator için tek kullanımlık QR kodu"/><code>{secret}</code><small>QR kod okunamazsa bu anahtarı Google Authenticator’a manuel girin.</small></div>}<form onSubmit={verify}><label>Google Authenticator kodu<input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,8}" value={code} onChange={e=>setCode(e.target.value)} placeholder="000 000" required/></label><button className="primary auth-submit" disabled={busy||!factorId}>{busy?'Doğrulanıyor…':'Google Authenticator kodunu doğrula'}<ArrowRight size={16}/></button></form>{message&&<div className="auth-message warning" role="status">{message}</div>}</section></div>
}
