import React, { useState } from 'react'
import { Activity, ArrowRight, ShieldCheck } from 'lucide-react'
import { enrollAuthenticator, getPublicConfig, login, messageFor, privateApiConfigured, registerMembership, verifyAuthenticator, verifyMembershipEmail } from '../lib/private-api'

export function AuthGate({ onAuthenticated }) {
  const configured=privateApiConfigured
  const params=new URLSearchParams(location.search)
  const [mode,setMode]=useState(params.has('verify')?'verify':'signin')
  const [email,setEmail]=useState('')
  const [password,setPassword]=useState('')
  const [firstName,setFirstName]=useState('')
  const [surname,setSurname]=useState('')
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const [mfa,setMfa]=useState(null)
  const [registrationEnabled,setRegistrationEnabled]=useState(false)
  React.useEffect(()=>{if(privateApiConfigured)getPublicConfig().then(config=>setRegistrationEnabled(config.membershipRegistrationEnabled)).catch(()=>setRegistrationEnabled(false))},[])

  async function submit(event){event.preventDefault();setBusy(true);setMessage('');try{
    if(!configured)throw new Error('Güvenli API adresi yapılandırılmadı. Üyelik başvurusu şu anda alınmıyor.')
    if(mode==='signup'){if(!registrationEnabled)throw new Error('Üyelik e-posta doğrulaması henüz yapılandırılmadı. Başvurular geçici olarak kapalı.');const result=await registerMembership({email,password,firstName,surname});setMessage(result.message);return}
    if(mode==='verify'){const token=params.get('verify')||new URLSearchParams(location.search).get('verify');if(!token)throw new Error('Doğrulama bağlantısı geçersiz.');const result=await verifyMembershipEmail(token);setMessage(result.message);history.replaceState({},'',location.pathname);setMode('signin');return}
    const result=await login(email,password);setMfa(result);if(result.enrollmentRequired){const setup=await enrollAuthenticator(result.challenge);setMfa({...result,...setup})}
  }catch(error){setMessage(messageFor(error))}finally{setBusy(false)}}

  if(mfa)return <MfaGate challenge={mfa.challenge} initialQr={mfa.qrDataUrl} initialSecret={mfa.manualSecret} onVerified={onAuthenticated} />
  return <div className="auth-screen"><section className="auth-card"><div className="auth-brand"><span><Activity size={20}/></span><div><b>Hastane</b><small>YÖNETİM MERKEZİ</small></div></div><p className="eyebrow">ÖZEL HASTANE ÇALIŞMA ALANI</p><h1>{!configured?'Güvenli sunucu bağlantısı gerekli':mode==='signup'?'Üyelik başvurusu':mode==='verify'?'E-posta doğrulaması':'Hesabınıza giriş yapın'}</h1><p className="auth-description">Üyelik başvuruları e-posta doğrulamasından sonra global yönetici onayına gider. Onaylı kullanıcılar Google Authenticator ile giriş yapar.</p>{!configured?<div className="auth-message warning">Kendi sunucunuzdaki güvenli API henüz yayınlanmadı. Başvurular ve gerçek veriler bu ekrandan alınmıyor.</div>:<form onSubmit={submit}>{mode==='signup'&&<><label>Ad<input value={firstName} onChange={e=>setFirstName(e.target.value)} autoComplete="given-name" required/></label><label>Soyad<input value={surname} onChange={e=>setSurname(e.target.value)} autoComplete="family-name" required/></label></>}{mode!=='verify'&&<><label>E-posta<input type="email" value={email} onChange={e=>setEmail(e.target.value)} autoComplete="email" required/></label><label>Parola<input type="password" value={password} onChange={e=>setPassword(e.target.value)} minLength="12" autoComplete={mode==='signup'?'new-password':'current-password'} required/><small>En az 12 karakter</small></label></>}<button className="primary auth-submit" disabled={busy}>{busy?'İşleniyor…':mode==='signup'?'Başvuruyu gönder':mode==='verify'?'E-postayı doğrula':'Giriş yap'}<ArrowRight size={16}/></button></form>}{message&&<div className="auth-message" role="status">{message}</div>}{configured&&<button className="auth-switch" onClick={()=>{setMessage('');setMode(mode==='signup'?'signin':'signup')}}>{mode==='signup'?'Giriş ekranına dön':registrationEnabled?'Üyelik başvurusu oluştur':'Üyelik başvuruları geçici olarak kapalı (e-posta ayarı gerekli)'}</button>}<div className="auth-security"><ShieldCheck size={16}/><span>Hastane verileri oda kimliğiyle ayrılır ve API tarafından yetkilendirilir.</span></div></section></div>
}

export function MfaGate({challenge,initialQr,initialSecret,onVerified}){
  const [qr,setQr]=useState(initialQr||'');const [secret,setSecret]=useState(initialSecret||'');const [code,setCode]=useState('');const [busy,setBusy]=useState(false);const [message,setMessage]=useState('')
  async function verify(event){event.preventDefault();setBusy(true);setMessage('');try{const session=await verifyAuthenticator(challenge,code);onVerified(session)}catch(error){setMessage(messageFor(error))}finally{setBusy(false)}}
  return <div className="auth-screen"><section className="auth-card"><div className="auth-brand"><span><ShieldCheck size={20}/></span><div><b>Google Authenticator</b><small>İKİ AŞAMALI DOĞRULAMA</small></div></div><p className="eyebrow">HESAP GÜVENLİĞİ</p><h1>Authenticator kodunu doğrulayın</h1><p className="auth-description">QR kodu Google Authenticator ile okutun, 6 haneli kodu girin. Bu cihazdan sonraki oturumlarda da kod istenir.</p>{qr&&<div className="mfa-qr"><img src={qr} alt="Google Authenticator kurulum QR kodu"/><code>{secret}</code><small>Kod anahtarı yalnız kurulum sırasında gösterilir. Güvenli yerde saklayın.</small></div>}<form onSubmit={verify}><label>6 haneli kod<input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,8}" placeholder="000 000" value={code} onChange={e=>setCode(e.target.value)} required/></label><button className="primary auth-submit" disabled={busy}>{busy?'Doğrulanıyor…':'Doğrula ve devam et'}<ArrowRight size={16}/></button></form>{message&&<div className="auth-message warning">{message}</div>}</section></div>
}

export function MembershipStatus({status,user,onSignOut,onAdmin}){const pending=status==='pending';return <div className="auth-screen"><section className="auth-card"><div className="auth-brand"><span><ShieldCheck size={20}/></span><div><b>{user?.firstName} {user?.surname}</b><small>ÜYELİK DURUMU</small></div></div><p className="eyebrow">{pending?'YÖNETİCİ ONAYI BEKLENİYOR':'ÜYELİK ERİŞİMİ'}</p><h1>{pending?'Başvurunuz alındı':'Hesap erişiminiz kapalı'}</h1><p className="auth-description">{pending?'E-posta adresiniz doğrulandı. Global yönetici üyeliğinizi onayladığında bu e-posta ile giriş yapıp hastane odanızı oluşturabilirsiniz.':'Bu üyelik şu anda uygulama odalarına erişemez. Global yönetici ile iletişime geçin.'}</p>{onAdmin&&<button className="primary" onClick={onAdmin}>Bekleyen başvuruları incele</button>}<button className="auth-switch" onClick={onSignOut}>Güvenli çıkış yap</button></section></div>}
