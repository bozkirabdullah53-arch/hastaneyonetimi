import React, { useState } from 'react'
import { Activity, ArrowRight, CheckCircle2, Eye, EyeOff, Lock, ShieldCheck } from 'lucide-react'
import { enrollAuthenticator, listPublicInstitutions, login, messageFor, privateApiConfigured, registerMembership, verifyAuthenticator, verifyMembershipEmail } from '../lib/private-api'

export function AuthGate({ onAuthenticated }) {
  const configured = privateApiConfigured
  const params = new URLSearchParams(location.search)
  const [mode, setMode] = useState(params.has('verify') ? 'verify' : 'signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [firstName, setFirstName] = useState('')
  const [surname, setSurname] = useState('')
  const [workspaceId, setWorkspaceId] = useState('')
  const [institutions, setInstitutions] = useState([])
  const [requestedRole, setRequestedRole] = useState('viewer')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [mfa, setMfa] = useState(null)

  React.useEffect(() => { if (mode === 'signup') listPublicInstitutions().then(setInstitutions).catch(() => {}) }, [mode])

  async function submit(event) {
    event.preventDefault()
    setBusy(true)
    setMessage('')
    try {
      if (!configured) throw new Error('Güvenli API adresi yapılandırılmadı.')
      if (mode === 'signup') {
        const result = await registerMembership({ email, password, firstName, surname, workspaceId, requestedRole })
        if (result.challenge) {
          setMfa(result)
          return
        }
        setMessage(result.message || 'Üyeliğiniz oluşturuldu. Giriş yapabilirsiniz.')
        setMode('signin')
        return
      }
      if (mode === 'verify') {
        const token = params.get('verify') || new URLSearchParams(location.search).get('verify')
        if (!token) throw new Error('Doğrulama bağlantısı geçersiz.')
        const result = await verifyMembershipEmail(token)
        setMessage(result.message)
        history.replaceState({}, '', location.pathname)
        setMode('signin')
        return
      }
      const result = await login(email, password)
      if (result.enrollmentRequired && !result.qrDataUrl) {
        const setup = await enrollAuthenticator(result.challenge)
        setMfa({ ...result, ...setup })
      } else {
        setMfa(result)
      }
    } catch (error) {
      setMessage(messageFor(error))
    } finally {
      setBusy(false)
    }
  }

  if (mfa) {
    return (
      <MfaGate
        challenge={mfa.challenge}
        initialQr={mfa.qrDataUrl}
        initialSecret={mfa.manualSecret}
        onVerified={onAuthenticated}
      />
    )
  }

  return (
    <div className="auth-screen">
      <div className="auth-split">
        <aside className="auth-hero">
          <div>
            <div className="auth-brand">
              <span><Activity size={20} /></span>
              <div><b>Hastane</b><small>YÖNETİM MERKEZİ</small></div>
            </div>
            <h2>Hastanenizin mali ve kalite yönetimi tek ekranda.</h2>
            <p>
              Gelir-gider takibi, bütçe-gerçekleşen analizi, 311 kaynak soruluk kalite denetimi ve denetlenebilir revizyon geçmişi.
            </p>
            <div className="auth-features">
              <div className="auth-feature"><CheckCircle2 size={16} /><span>Her kurum için tamamen izole özel çalışma odası</span></div>
              <div className="auth-feature"><CheckCircle2 size={16} /><span>Google Authenticator (TOTP) iki aşamalı koruma</span></div>
              <div className="auth-feature"><CheckCircle2 size={16} /><span>Değiştirilemez revizyon geçmişi ve gerekçeli iptal</span></div>
              <div className="auth-feature"><CheckCircle2 size={16} /><span>Yönetici onaylı üyelik, Excel ve PDF rapor</span></div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'rgba(241,245,249,0.72)' }}>
            <Lock size={14} /><span>TLS 1.3 · PostgreSQL İzole Mimari</span>
          </div>
        </aside>

        <section className="auth-card">
          <p className="eyebrow">ÖZEL HASTANE ÇALIŞMA ALANI</p>
          <h1>
            {!configured
              ? 'Güvenli sunucu bağlantısı gerekli'
              : mode === 'signup'
                ? 'Üyelik başvurusu'
                : mode === 'verify'
                  ? 'E-posta doğrulaması'
                  : 'Hesabınıza giriş yapın'}
          </h1>
          <p className="auth-description">
            {mode === 'signup'
              ? 'Başvurunuz global yönetici onayına iletilir. Onaydan sonra Google Authenticator ile güvenle giriş yapabilirsiniz.'
              : 'Onaylı hesabınızla giriş yaparak özel hastane çalışma alanınıza erişebilirsiniz.'}
          </p>
          {!configured ? (
            <div className="auth-message warning">Kendi sunucunuzdaki güvenli API henüz yayınlanmadı.</div>
          ) : (
            <form onSubmit={submit}>
              {mode === 'signup' && (
                <>
                  <label>Ad<input value={firstName} onChange={e => setFirstName(e.target.value)} autoComplete="given-name" required /></label>
                  <label>Soyad<input value={surname} onChange={e => setSurname(e.target.value)} autoComplete="family-name" required /></label>
                  <label>Kurum / hastane<select value={workspaceId} onChange={e => setWorkspaceId(e.target.value)} required><option value="">Kurum seçin</option>{institutions.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
                  <label>Başvuru rolü<select value={requestedRole} onChange={e => setRequestedRole(e.target.value)}><option value="viewer">Personel / görüntüleme</option><option value="editor">Yetkili personel</option><option value="hospital_director">Hastane / kurum müdürü</option></select></label>
                </>
              )}
              {mode !== 'verify' && (
                <>
                  <label>E-posta<input type="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" required /></label>
                  <label>
                    Parola
                    <div className="password-field">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={e => setPassword(e.target.value)}
                        minLength="12"
                        autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                        required
                      />
                      <button
                        type="button"
                        className="password-toggle"
                        aria-label={showPassword ? 'Parolayı gizle' : 'Parolayı göster'}
                        title={showPassword ? 'Parolayı gizle' : 'Parolayı göster'}
                        onClick={() => setShowPassword(v => !v)}
                      >
                        {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                    <small>En az 12 karakter</small>
                  </label>
                </>
              )}
              <button className="primary auth-submit" disabled={busy}>
                {busy ? 'İşleniyor…' : mode === 'signup' ? 'Başvuruyu gönder' : mode === 'verify' ? 'E-postayı doğrula' : 'Giriş yap'}
                <ArrowRight size={16} />
              </button>
            </form>
          )}
          {message && <div className="auth-message" role="status">{message}</div>}
          {configured && (
            <button className="auth-switch" onClick={() => { setMessage(''); setMode(mode === 'signup' ? 'signin' : 'signup') }}>
              {mode === 'signup' ? 'Giriş ekranına dön' : 'Üyelik başvurusu oluştur'}
            </button>
          )}
          <div className="auth-security">
            <ShieldCheck size={16} />
            <span>Hastane verileri oda kimliğiyle ayrılır ve API tarafından yetkilendirilir.</span>
          </div>
        </section>
      </div>
    </div>
  )
}

export function MfaGate({ challenge, initialQr, initialSecret, onVerified }) {
  const [qr] = useState(initialQr || '')
  const [secret] = useState(initialSecret || '')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  async function verify(event) {
    event.preventDefault()
    setBusy(true)
    setMessage('')
    try {
      const session = await verifyAuthenticator(challenge, code)
      onVerified(session)
    } catch (error) {
      setMessage(messageFor(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="auth-screen">
      <section className="auth-card">
        <div className="auth-brand">
          <span><ShieldCheck size={20} /></span>
          <div><b>Google Authenticator</b><small>İKİ AŞAMALI DOĞRULAMA</small></div>
        </div>
        <p className="eyebrow">HESAP GÜVENLİĞİ</p>
        <h1>Authenticator kodunu doğrulayın</h1>
        <p className="auth-description">QR kodu Google Authenticator ile okutun, 6 haneli kodu girin. Bu cihazdan sonraki oturumlarda da kod istenir.</p>
        {qr && (
          <div className="mfa-qr">
            <img src={qr} alt="Google Authenticator kurulum QR kodu" />
            <code>{secret}</code>
            <small>Kod anahtarı yalnız kurulum sırasında gösterilir. Güvenli yerde saklayın.</small>
          </div>
        )}
        <form onSubmit={verify}>
          <label>
            6 haneli kod
            <input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,8}" placeholder="000 000" value={code} onChange={e => setCode(e.target.value)} required autoFocus />
          </label>
          <button className="primary auth-submit" disabled={busy}>
            {busy ? 'Doğrulanıyor…' : 'Doğrula ve devam et'}
            <ArrowRight size={16} />
          </button>
        </form>
        {message && <div className="auth-message warning">{message}</div>}
      </section>
    </div>
  )
}

export function MembershipStatus({ status, user, onSignOut, onAdmin }) {
  const pending = status === 'pending'
  return (
    <div className="auth-screen">
      <section className="auth-card">
        <div className="auth-brand">
          <span><ShieldCheck size={20} /></span>
          <div><b>{user?.firstName} {user?.surname}</b><small>ÜYELİK DURUMU</small></div>
        </div>
        <p className="eyebrow">{pending ? 'ÜYELİK DURUMU' : 'HESAP ERİŞİMİ'}</p>
        <h1>{pending ? 'Üyelik inceleniyor' : 'Hesabınız pasife alınmış'}</h1>
        <p className="auth-description">
          Bu üyelik şu anda uygulama odalarına erişemez. Hesabınızın yeniden aktifleştirilmesi için global yönetici ile iletişime geçin.
        </p>
        {onAdmin && <button className="primary" onClick={onAdmin}>Kullanıcı yönetimini aç</button>}
        <button className="auth-switch" onClick={onSignOut}>Güvenli çıkış yap</button>
      </section>
    </div>
  )
}
