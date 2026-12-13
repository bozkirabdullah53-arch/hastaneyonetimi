import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import Advisor from './components/Advisor'
import { MessageSquare } from 'lucide-react'
import { Hub, Planning, Brief } from './components/Hub'
import { CalendarDays, TrendingUp } from 'lucide-react'
import { Tasks, Inbox, OperationStrip, useOperations } from './components/Operations'
import { ListChecks } from 'lucide-react'
import { createRoot } from 'react-dom/client'
import {
  Activity, ArrowDownRight, ArrowUpRight, BarChart3, Bell, Building2, ChevronDown,
  ClipboardCheck, Database, Download, Edit3, FileSpreadsheet, FileText, LayoutDashboard,
  Lock, Menu, Moon, Plus, Printer, Search, Settings, ShieldCheck, Smartphone, Sun, Upload,
  WalletCards, X, CheckCircle2, AlertTriangle, Trash2, Users,
} from 'lucide-react'
import './styles.css'
import './components/navigation.css'
import { Overview } from './components/Overview'
import './workspace.css'
import { AccessDialog, StaffHome } from './components/StaffAccess'
import { Decisions } from './components/Decisions'

import auditQuestionData from './audit-questions.json'
import { auditSummary, questionsForRun } from './lib/audit-model'
import { parseCsv, parseMoney } from './lib/csv'
import { CategoryDonut, ComplianceGauge } from './components/Charts'
import {
  exportAllAuditsExcel, exportAuditExcel, exportBudgetExcel, exportExecutivePdf,
  exportFinanceAndBudgetExcel, exportFinancialExcel, exportFullWorkspaceExcel,
} from './lib/exporters'
import {
  apiMe, bulkDeleteAudits, closeAudit, createAudit, createBudget, createWorkspace, deleteAudit, deleteBudget, exportWorkspaceData,
  getApiSession, getAuditDetails, importFinancialRecords, insertFinancialRecord, listAdminUserLogins, listAdminUsers, listAudits, listBudgets,
  listFinancialRecords, listWorkspaces, logout as apiLogout,
  messageFor, recheckFinding, saveAuditAnswer, setAdminUserStatus, subscribeApiSession, updateFinancialRecord,
  updateWorkspace, voidFinancialRecord, staffDirectory, changeStaffArchive, addPersonnel, addPersonnelBulk, listStaffAssignments, assignStaffDuty, revokeStaffDuty,
} from './lib/private-api'

const AuthGate = lazy(() => import('./components/AuthGate').then(m => ({ default: m.AuthGate })))
const MembershipGate = lazy(() => import('./components/AuthGate').then(m => ({ default: m.MembershipStatus })))

const navItems = [
  ['Özet', LayoutDashboard],
  ['Çalışma Alanı', CalendarDays],
  ['Görev Merkezi', ListChecks],
  ['Mali Analiz', TrendingUp],
  ['Yönetici Asistanı', MessageSquare],
  ['Bildirimler', Bell],
  ['Gelir-Gider', WalletCards],
  ['Denetim ve Kalite', ClipboardCheck],
  ['Raporlar', FileText],
  ['Bütçe', BarChart3],
  ['Ayarlar', Settings],
]

const incomeCategories = [
  'Nakit (ücretli hasta)', 'Günübirlik', 'Acil poliklinik', 'Uzman aile hekimliği',
  'Sigara bıraktırma', 'Evde sağlık', 'Dahiliye polikliniği', 'İlaç geliri',
  'Tıbbi malzeme geliri', 'Tahsilat', 'Avans', 'Diğer',
]

const expenseCategories = [
  'Elektrik', 'Su', 'Yakıt (doğalgaz)', 'Medikal gaz', 'Bakım onarım',
  'Tehlikeli ve tıbbi atık', 'Laboratuvar hizmet alımları', 'Personel', 'Tıbbi sarf',
  'İlaç', 'Laboratuvar', 'Hizmet alımı', 'Kira', 'Haberleşme',
  'Nöbet / icap / fazla mesai', 'Finansman', 'Yatırım harcaması', 'Amortisman', 'Diğer',
]

const MONTH_LABELS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık']
const MONTH_KEYS = MONTH_LABELS.map(m => m.toLocaleLowerCase('tr-TR'))

function getMonthsForYear(year) {
  const y = Number(year) || new Date().getFullYear()
  return MONTH_LABELS.map(m => `${m} ${y}`)
}

function isoToMonthLabel(iso) {
  if (!iso) return ''
  const match = String(iso).match(/^(\d{4})-(\d{2})/)
  if (!match) return String(iso)
  const y = Number(match[1])
  const m = Number(match[2])
  if (m < 1 || m > 12) return String(iso)
  return `${MONTH_LABELS[m - 1]} ${y}`
}

function monthLabelToIso(label, fallbackYear = new Date().getFullYear()) {
  const raw = String(label || '').trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return `${raw.slice(0, 7)}-01`
  if (/^\d{4}-\d{2}$/.test(raw)) return `${raw}-01`
  const dotMatch = raw.match(/^(\d{1,2})[./-](\d{4})$/)
  if (dotMatch) {
    const m = Number(dotMatch[1])
    if (m >= 1 && m <= 12) return `${dotMatch[2]}-${String(m).padStart(2, '0')}-01`
  }
  const parts = raw.toLocaleLowerCase('tr-TR').split(/\s+/)
  const monthIdx = MONTH_KEYS.indexOf(parts[0])
  const year = Number(parts[1]) || Number(fallbackYear)
  if (monthIdx >= 0 && year >= 2000 && year <= 2200) {
    return `${year}-${String(monthIdx + 1).padStart(2, '0')}-01`
  }
  return null
}

function getAllowedMonths(range, fiscalYear, monthIndex) {
  const y = Number(fiscalYear) || new Date().getFullYear()
  const idx = Math.max(0, Math.min(11, Number(monthIndex) || 0))
  if (range === 'Aylık') return [`${MONTH_LABELS[idx]} ${y}`]
  if (range === '3 Aylık') {
    const qStart = Math.floor(idx / 3) * 3
    return [0, 1, 2].map(offset => `${MONTH_LABELS[qStart + offset]} ${y}`)
  }
  if (range === '6 Aylık') {
    const hStart = idx < 6 ? 0 : 6
    return [0, 1, 2, 3, 4, 5].map(offset => `${MONTH_LABELS[hStart + offset]} ${y}`)
  }
  return getMonthsForYear(y)
}

function getPeriodHeading(range, fiscalYear, monthIndex) {
  const allowed = getAllowedMonths(range, fiscalYear, monthIndex)
  if (range === 'Yıllık') return `${fiscalYear} mali yılı`
  if (allowed.length === 1) return allowed[0]
  return `${allowed[0].split(' ')[0]} - ${allowed[allowed.length - 1]}`
}

function mapRemoteRecord(record) {
  return {
    id: record.id,
    kind: record.event_type,
    category: record.category,
    amount: Number(record.amount),
    month: isoToMonthLabel(record.period_month),
    periodMonth: record.period_month,
    unit: record.unit_name,
    measurementBasis: record.measurement_basis || 'accrual',
    source: record.source_reference || 'Manuel giriş',
    status: record.status || 'draft',
    updatedAt: record.updated_at || record.created_at,
  }
}

function mapRemoteBudget(budget) {
  return {
    id: budget.id,
    category: budget.category,
    amount: Number(budget.amount),
    month: isoToMonthLabel(budget.period_month),
    periodMonth: budget.period_month,
  }
}

function App() {
  const [session, setSession] = useState(null)
  const [sessionChecked, setSessionChecked] = useState(false)
  const [theme, setTheme] = useState(() => localStorage.getItem('hm_theme') || 'light')

  useEffect(() => subscribeApiSession(next => setSession(next.accessToken && next.user ? next : null)), [])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('hm_theme', theme)
  }, [theme])

  useEffect(() => {
    const saved = getApiSession()
    let active = true
    if (saved.accessToken && saved.user) {
      apiMe()
        .then(me => {
          if (active) setSession({ ...saved, user: { ...saved.user, ...me } })
        })
        .catch(() => {
          if (active) {
            apiLogout().catch(() => {})
            setSession(null)
          }
        })
        .finally(() => { if (active) setSessionChecked(true) })
    } else {
      setSessionChecked(true)
    }
    return () => { active = false }
  }, [])

  const handleSignOut = async () => {
    try { await apiLogout() } catch { /* ignore */ }
    setSession(null)
  }

  const toggleTheme = () => setTheme(t => (t === 'dark' ? 'light' : 'dark'))

  if (!sessionChecked) return <div className="auth-loading">Güvenli oturum kontrol ediliyor…</div>
  if (!session) {
    return (
      <Suspense fallback={<div className="auth-loading">Giriş ekranı yükleniyor…</div>}>
        <AuthGate onAuthenticated={setSession} />
      </Suspense>
    )
  }
  return (
    <Suspense fallback={<div className="auth-loading">Üyelik durumu yükleniyor…</div>}>
      <PrivateMembershipRouter session={session} onSignOut={handleSignOut} theme={theme} toggleTheme={toggleTheme} />
    </Suspense>
  )
}

function PrivateMembershipRouter({ session, onSignOut, theme, toggleTheme }) {
  const [state, setState] = useState({ loading: true, status: null, users: [], error: '', admin: false, user: null })
  const [showAdminPanel, setShowAdminPanel] = useState(true)
  const [busyId, setBusyId] = useState(null)
  const [expandedUserId, setExpandedUserId] = useState(null)
  const [userLogins, setUserLogins] = useState({})

  const refreshUsers = async () => {
    try {
      const users = await listAdminUsers()
      setState(s => ({ ...s, users, error: '' }))
    } catch (error) {
      setState(s => ({ ...s, error: messageFor(error) }))
    }
  }

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const me = await apiMe()
        if (me.globalAdmin) {
          const users = await listAdminUsers()
          if (active) setState({ loading: false, status: 'approved', users, error: '', admin: true, user: me })
        } else if (active) {
          setState({ loading: false, status: me.status, users: [], error: '', admin: false, user: me })
        }
      } catch (error) {
        if (active) setState({ loading: false, status: null, users: [], error: messageFor(error), admin: false, user: null })
      }
    })()
    return () => { active = false }
  }, [])

  const toggleUserStatus = async (userId, nextStatus) => {
    setBusyId(userId)
    try {
      const updated = await setAdminUserStatus(userId, nextStatus)
      setState(s => ({
        ...s,
        users: s.users.map(item => (item.id === userId ? { ...item, status: updated.status } : item)),
        error: '',
      }))
    } catch (error) {
      setState(s => ({ ...s, error: messageFor(error) }))
    } finally {
      setBusyId(null)
    }
  }

  const handleToggleLogins = async userId => {
    if (expandedUserId === userId) {
      setExpandedUserId(null)
      return
    }
    setExpandedUserId(userId)
    try {
      const rows = await listAdminUserLogins(userId)
      setUserLogins(prev => ({ ...prev, [userId]: rows }))
    } catch (error) {
      setState(s => ({ ...s, error: messageFor(error) }))
    }
  }

  if (state.loading) return <div className="auth-loading">Üyelik durumu doğrulanıyor…</div>
  if (state.error && !state.user) {
    return (
      <div className="auth-screen">
        <section className="auth-card">
          <div className="auth-message warning">Güvenli erişim doğrulanamadı: {state.error}</div>
          <button className="auth-switch" onClick={onSignOut}>Çıkış yap</button>
        </section>
      </div>
    )
  }

  if (state.user?.staffAccount) return <StaffHome onSignOut={onSignOut}/>
  if (state.admin && showAdminPanel) {
    const activeCount = state.users.filter(u => u.status === 'approved').length
    const passiveCount = state.users.filter(u => u.status !== 'approved').length
    return (
      <div className="auth-screen">
        <section className="auth-card membership-card" style={{ width: 'min(100%, 860px)' }}>
          <div className="auth-brand">
            <span><ShieldCheck size={20} /></span>
            <div><b>Global yönetici ({state.user?.email})</b><small>KULLANICI VE ERİŞİM YÖNETİMİ</small></div>
          </div>
          <h1>Kayıtlı kullanıcılar ({state.users.length})</h1>
          <p className="auth-description">
            Aktif: <b>{activeCount}</b> · Bekleyen / pasif: <b>{passiveCount}</b> — Kullanıcıları görüntüleyebilir, başvuruları onaylayabilir ve hesapları pasife alabilirsiniz. Hesap pasife alındığında mevcut kayıtları korunur.
          </p>
          {state.users.length ? state.users.map(item => {
            const isActive = item.status === 'approved'
            const isExpanded = expandedUserId === item.id
            const logs = userLogins[item.id] || []
            return (
              <div key={item.id} style={{ borderTop: '1px solid var(--border)', padding: '14px 0' }}>
                <div className="membership-request" style={{ borderTop: 0, padding: 0, gridTemplateColumns: '1fr auto auto auto auto' }}>
                  <div>
                    <b>{item.first_name} {item.surname} {item.is_global_admin ? '(Global Yönetici)' : ''}</b>
                    <span>{item.email}</span>
                    <small>
                      Kayıt: {new Date(item.created_at).toLocaleString('tr-TR')} · {item.workspace_count || 0} oda · MFA: {item.totp_verified_at ? 'Aktif' : 'Kurulum bekliyor'}
                    </small>
                    <small style={{ color: 'var(--brand)', marginTop: 4 }}>
                      {item.last_login_at
                        ? `Son giriş: ${item.last_location || 'Konum çözümlenemedi'} · IP: ${item.last_ip} · ${item.last_device || ''} · ${new Date(item.last_login_at).toLocaleString('tr-TR')}`
                        : 'Henüz giriş kaydı yok'}
                    </small>
                  </div>
                  <span className={`pill ${isActive ? 'green' : 'red'}`}>{isActive ? 'Aktif' : item.status === 'pending' ? 'Onay bekliyor' : 'Pasif'}</span>
                  <button type="button" onClick={() => handleToggleLogins(item.id)}>
                    {isExpanded ? 'Gizle' : `Girişler (${item.login_count || 0})`}
                  </button>
                  {item.is_global_admin ? (
                    <span />
                  ) : isActive ? (
                    <button disabled={busyId === item.id} className="reject" onClick={() => toggleUserStatus(item.id, 'suspended')}>Pasife al</button>
                  ) : (
                    <button disabled={busyId === item.id} onClick={() => toggleUserStatus(item.id, 'approved')}>{item.status === 'pending' ? 'Onayla' : 'Aktifleştir'}</button>
                  )}
                  {item.is_global_admin ? (
                    <span />
                  ) : (
                    <span />
                  )}
                </div>
                {isExpanded && (
                  <div style={{ marginTop: 10, padding: 10, borderRadius: 8, background: 'var(--bg-subtle)', border: '1px solid var(--border)', fontSize: 12 }}>
                    <b style={{ display: 'block', marginBottom: 6, color: 'var(--text)' }}>Son Giriş Geçmişi</b>
                    {logs.length === 0 ? (
                      <span style={{ color: 'var(--text-muted)' }}>Bu kullanıcı için kayıtlı giriş geçmişi bulunmuyor.</span>
                    ) : logs.map(l => (
                      <div key={l.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '5px 0', borderTop: '1px solid var(--border)', flexWrap: 'wrap' }}>
                        <span><b>{l.location_label || 'Konum yok'}</b> · IP: <code>{l.ip_address}</code> · {l.user_agent || '-'}</span>
                        <span style={{ color: 'var(--text-muted)' }}>{new Date(l.logged_in_at).toLocaleString('tr-TR')}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )
          }) : <p className="empty-memberships">Henüz kayıtlı kullanıcı yok.</p>}
          {state.error && <div className="auth-message warning">{state.error}</div>}
          <div className="admin-actions-row">
            <button className="primary" onClick={() => setShowAdminPanel(false)}>
              Uygulamaya dön <ArrowUpRight size={16} />
            </button>
          </div>
          <button className="auth-switch" onClick={onSignOut}>Güvenli çıkış yap</button>
        </section>


      </div>
    )
  }

  if (state.status !== 'approved') {
    return <MembershipGate user={state.user} status={state.status || 'suspended'} onSignOut={onSignOut} />
  }

  return (
    <AppShell
      session={{ ...session, user: state.user || session.user }}
      onSignOut={onSignOut}
      isAdmin={state.admin}
      totalUsersCount={state.users.length}
      onOpenAdmin={() => { refreshUsers(); setShowAdminPanel(true) }}
      theme={theme}
      toggleTheme={toggleTheme}
    />
  )
}

function AppShell({ session, onSignOut, isAdmin = false, totalUsersCount = 0, onOpenAdmin, theme, toggleTheme }) {
  const pageNames = [...navItems.map(([label]) => label), 'Personel']
  const routes={'Özet':'ozet','Çalışma Alanı':'calisma-alani','Görev Merkezi':'gorevler','Personel':'personel','Mali Analiz':'mali-analiz','Yönetici Asistanı':'asistan','Bildirimler':'bildirimler','Gelir-Gider':'finans','Denetim ve Kalite':'denetimler','Raporlar':'raporlar','Bütçe':'butce','Ayarlar':'ayarlar'}
  const readRoute=()=>{
    const [slug,target]=location.hash.slice(2).split('/')
    const page=pageNames.find(name=>routes[name]===slug)
    const saved=sessionStorage.getItem('hm_active_page')
    const active=page||(!location.hash&&pageNames.includes(saved)?saved:'Özet')
    const valid=/^[a-f0-9-]{36}$/.test(target)&&['Görev Merkezi','Çalışma Alanı','Gelir-Gider'].includes(active) ||
      ({'Görev Merkezi':['open','late','mine','own'],'Çalışma Alanı':['mine','review','calendar','quality','board','archive','all','links'],'Gelir-Gider':['gelir','gider']}[active]||[]).includes(target)
    return {active,taskFilter:valid?target:''}
  }
  const [{active,taskFilter},changeRoute]=useState(readRoute)
  const address=(page,target)=>'#/'+routes[page]+(target?'/'+target:'')
  function navigateOperation(page,target=''){
    if(!routes[page])return
    const url=address(page,target)
    if(location.hash!==url)history.pushState(null,'',url)
    changeRoute({active:page,taskFilter:target})
    setMenuOpen(false);setNotifOpen(false);setCmdOpen(false)
  }
  const setActive=page=>navigateOperation(page)
  const [compact,toggleCompact]=useState(false)
  useEffect(()=>{
    const previous=history.scrollRestoration
    history.scrollRestoration='manual'
    const restore=()=>{changeRoute(readRoute());setMenuOpen(false);setNotifOpen(false);setCmdOpen(false)}
    window.addEventListener('popstate',restore)
    return ()=>{history.scrollRestoration=previous;window.removeEventListener('popstate',restore)}
  },[])
  const [institution, setInstitution] = useState(null)
  const [setupOpen, setSetupOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [notifOpen, setNotifOpen] = useState(false)
  const [cmdOpen, setCmdOpen] = useState(false)
  const [cmdQuery, setCmdQuery] = useState('')
  const [installModalOpen, setInstallModalOpen] = useState(false)
  const [deferredPrompt, setDeferredPrompt] = useState(() => window.__deferredInstallPrompt || null)
  const [installBannerDismissed, setInstallBannerDismissed] = useState(() => localStorage.getItem('hm_install_dismissed') === '1')
  const [isStandalone, setIsStandalone] = useState(() => window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true)
  const [openAddRecordTrigger, setOpenAddRecordTrigger] = useState(0)
  const [openNewAuditTrigger, setOpenNewAuditTrigger] = useState(0)
  const [toast, setToast] = useState('')
  const [records, setRecords] = useState([])
  const [budgets, setBudgets] = useState([])
  const [auditRuns, setAuditRuns] = useState([])
  const [institutions,setInstitutions]=useState([])
  const preference='hm_institution_'+session?.user?.id
  const [workspaceId, setWorkspaceId] = useState(null)

  const [summaryError,setSummaryError]=useState(false)
  const [dataReady, setDataReady] = useState(false)
  const [range, setRange] = useState('Aylık')
  const [monthIndex, setMonthIndex] = useState(new Date().getMonth())

  const fiscalYear = institution?.fiscalYear || String(new Date().getFullYear())
  const canManageStaff = Boolean(session?.user?.memberships?.some(item => item.workspace_id === workspaceId && ['owner', 'hospital_director'].includes(item.role)))
  const firstName = session?.user?.firstName || ''
  const surname = session?.user?.surname || ''
  const displayName = [firstName ? `${firstName.slice(0, 1).toLocaleUpperCase('tr-TR')}.` : '', surname].filter(Boolean).join(' ') || 'Kullanıcı'
  const initials = `${firstName.slice(0, 1)}${surname.slice(0, 1)}`.toLocaleUpperCase('tr-TR') || 'K'
  const todayLabel = new Date().toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric', weekday: 'long' }).toLocaleUpperCase('tr-TR')

  const notify = message => {
    setToast(message)
    window.clearTimeout(window.__hmToastTimer)
    window.__hmToastTimer = window.setTimeout(() => setToast(''), 3200)
  }

  useEffect(() => {
    if(!dataReady)return
    if(active==='Personel'&&!canManageStaff){
      history.replaceState(null,'','#/ozet')
      changeRoute({active:'Özet',taskFilter:''})
      return
    }
    if(!location.hash||location.hash.startsWith('#/'))history.replaceState(history.state,'',address(active,taskFilter))
    sessionStorage.setItem('hm_active_page',active)
    if(active!=='Gelir-Gider')setOpenAddRecordTrigger(0)
    if(active!=='Denetim ve Kalite')setOpenNewAuditTrigger(0)
    document.title=active+' · Hastane Yönetim Merkezi'
    window.scrollTo({top:0,behavior:'instant'})
    document.querySelector('.nav-item.active')?.scrollIntoView({block:'nearest',behavior:'instant'})
  },[active,taskFilter,canManageStaff,dataReady])

  useEffect(() => {
    const syncPrompt = () => {
      if (window.__deferredInstallPrompt) setDeferredPrompt(window.__deferredInstallPrompt)
    }
    const onBeforeInstall = e => {
      e.preventDefault()
      window.__deferredInstallPrompt = e
      setDeferredPrompt(e)
    }
    const onInstalled = () => {
      window.__deferredInstallPrompt = null
      setDeferredPrompt(null)
      setIsStandalone(true)
      notify('Uygulama kısayolu başarıyla eklendi!')
    }
    syncPrompt()
    window.addEventListener('hm-install-ready', syncPrompt)
    window.addEventListener('beforeinstallprompt', onBeforeInstall)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      window.removeEventListener('hm-install-ready', syncPrompt)
      window.removeEventListener('beforeinstallprompt', onBeforeInstall)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  const isIos = /iPhone|iPad|iPod/i.test(navigator.userAgent || '')

  const handleInstallApp = async () => {
    const promptEvent = deferredPrompt || window.__deferredInstallPrompt
    if (promptEvent) {
      promptEvent.prompt()
      const choice = await promptEvent.userChoice.catch(() => null)
      if (choice?.outcome === 'accepted') {
        window.__deferredInstallPrompt = null
        setDeferredPrompt(null)
        setInstallBannerDismissed(true)
        notify('Uygulama kısayolu cihazınıza eklendi!')
      }
      return
    }
    if (isIos) {
      setInstallModalOpen(true)
      return
    }
    // Instant 1-click desktop shortcut download fallback
    const urlContent = `[InternetShortcut]\r\nURL=${window.location.origin}/\r\nIconFile=${window.location.origin}/icon-192-v2.png\r\nIconIndex=0\r\n`
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([urlContent], { type: 'application/internet-shortcut' }))
    a.download = 'Hastane Yönetim Merkezi.url'
    a.click()
    URL.revokeObjectURL(a.href)
    setInstallBannerDismissed(true)
    notify('Masaüstü kısayol dosyası indirildi; masaüstünüze taşıyıp çift tıklayabilirsiniz.')
  }

  const dismissInstallBanner = () => {
    setInstallBannerDismissed(true)
    localStorage.setItem('hm_install_dismissed', '1')
  }

  useEffect(() => {
    const onKey = e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setCmdOpen(o => !o)
        setCmdQuery('')
      } else if (e.key === 'Escape') {
        setCmdOpen(false)
        setNotifOpen(false)
        setMenuOpen(false)
        setInstallModalOpen(false)
        if (institution) setSetupOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [institution])

  const loadWorkspaceData = async wsId => {
    const [remoteRecords, remoteBudgets, remoteAudits] = await Promise.all([
      listFinancialRecords(wsId),
      listBudgets(wsId),
      listAudits(wsId),
    ])
    setRecords((remoteRecords.records || []).map(mapRemoteRecord))
    setBudgets((remoteBudgets.budgets || []).map(mapRemoteBudget))
    setAuditRuns(remoteAudits.runs || [])
  }

  useEffect(() => {
    if (!session) return
    let alive = true
    listWorkspaces()
      .then(async workspaces => {
        if (!alive) return
        setInstitutions(workspaces)
        const workspace = workspaces.find(w=>w.id===sessionStorage.getItem(preference))||workspaces[0]
        if (workspace) {
          setInstitution({ name: workspace.name, type: workspace.institution_type, fiscalYear: String(workspace.fiscal_year) })
          setWorkspaceId(workspace.id)
          await loadWorkspaceData(workspace.id)

        } else {
          setSetupOpen(true)
        }
        if (alive) { setSummaryError(false); setDataReady(true) }
      })
      .catch(error => {
        if (alive) {
          setSummaryError(true)
          setDataReady(true)
          notify(messageFor(error) || 'Güvenli veriler yüklenemedi; yeniden deneyin.')
        }
      })
    return () => { alive = false }
  }, [session])

  const saveInstitution = async data => {
    try {
      if (workspaceId) {
        const updated = await updateWorkspace(workspaceId, {
          name: data.name,
          institutionType: data.type,
          fiscalYear: Number(data.fiscalYear),
        })
        setInstitution({ name: updated.name, type: updated.institution_type, fiscalYear: String(updated.fiscal_year) })
        setSetupOpen(false)
        notify('Kurum bilgileri sunucuda güncellendi')
      } else {
        const workspace = await createWorkspace({
          name: data.name,
          institutionType: data.type,
          fiscalYear: Number(data.fiscalYear),
        })
        setWorkspaceId(workspace.id)
        setInstitution({ name: workspace.name, type: workspace.institution_type, fiscalYear: String(workspace.fiscal_year) })
        setSetupOpen(false)
        setDataReady(true)
        notify('Özel çalışma alanı sunucuda oluşturuldu')
      }
    } catch (error) {
      notify(messageFor(error))
    }
  }

  const addRecord = async record => {
    if (!workspaceId) { notify('Önce kurum çalışma alanınızı oluşturun.'); setSetupOpen(true); return false }
    const iso = monthLabelToIso(record.month, fiscalYear)
    if (!iso) { notify(`Geçersiz dönem formatı: ${record.month}`); return false }
    try {
      const saved = await insertFinancialRecord(workspaceId, {
        periodMonth: iso,
        kind: record.kind,
        category: record.category,
        amount: Number(record.amount),
        unitName: record.unit,
        measurementBasis: record.measurementBasis || 'accrual',
        sourceReference: record.source || 'Manuel giriş',
      })
      setRecords(current => [mapRemoteRecord(saved), ...current])
      return true
    } catch (error) {
      notify(messageFor(error))
      return false
    }
  }

  const editRecord = async (id, record) => {
    if (!workspaceId) return false
    const iso = monthLabelToIso(record.month, fiscalYear)
    if (!iso) { notify(`Geçersiz dönem formatı: ${record.month}`); return false }
    try {
      const saved = await updateFinancialRecord(workspaceId, id, {
        periodMonth: iso,
        kind: record.kind,
        category: record.category,
        amount: Number(record.amount),
        unitName: record.unit,
        measurementBasis: record.measurementBasis || 'accrual',
      })
      setRecords(current => current.map(item => (item.id === id ? mapRemoteRecord(saved) : item)))
      notify('Kayıt güncellendi; revizyon geçmişi kaydedildi')
      return true
    } catch (error) {
      notify(messageFor(error))
      return false
    }
  }

  const importRecordBatch = async rows => {
    if (!workspaceId) { notify('Önce kurum çalışma alanınızı oluşturun.'); return false }
    try {
      const result = await importFinancialRecords(workspaceId, rows.map(record => ({
        periodMonth: monthLabelToIso(record.month, fiscalYear), kind: record.kind,
        category: record.category, amount: record.amount, unitName: record.unit,
        measurementBasis: record.measurementBasis || 'accrual', sourceReference: record.source,
      })))
      setRecords(current => [...result.records.map(mapRemoteRecord), ...current])
      return true
    } catch (error) { notify(messageFor(error)); return false }
  }

  const removeRecord = async (id, reason) => {
    if (!workspaceId) return false
    try {
      await voidFinancialRecord(workspaceId, id, reason)
      setRecords(current => current.filter(item => item.id !== id))
      notify('Kayıt gerekçeli olarak iptal edildi; revizyon geçmişi korundu')
      return true
    } catch (error) {
      notify(messageFor(error))
      return false
    }
  }

  const addBudgetItem = async ({ category, amount, month }) => {
    if (!workspaceId) { notify('Önce çalışma alanınızı oluşturun.'); return false }
    const iso = monthLabelToIso(month, fiscalYear)
    if (!iso) { notify('Geçersiz bütçe dönemi'); return false }
    try {
      const saved = await createBudget(workspaceId, { periodMonth: iso, category, amount: Number(amount) })
      setBudgets(current => [mapRemoteBudget(saved), ...current])
      notify('Bütçe kalemi sunucuya kaydedildi')
      return true
    } catch (error) {
      notify(messageFor(error))
      return false
    }
  }

  const removeBudgetItem = async id => {
    if (!workspaceId) return
    try {
      await deleteBudget(workspaceId, id)
      setBudgets(current => current.filter(item => item.id !== id))
      notify('Bütçe kalemi arşivlendi; kayıt korundu')
    } catch (error) {
      notify(messageFor(error))
    }
  }

  const refreshAudits = async () => {
    if (!workspaceId) return
    try {
      const res = await listAudits(workspaceId)
      setAuditRuns(res.runs || [])
    } catch { /* ignore */ }
  }

  const exportAllExcel = async () => {
    if (!workspaceId) return
    try {
      const payload = await exportWorkspaceData(workspaceId)
      await exportFullWorkspaceExcel({ institution, payload })
      notify('Tüm çalışma alanı verileri Excel (.xlsx) olarak indirildi')
    } catch (error) {
      notify(messageFor(error))
    }
  }

  const exportAllPdf = async () => {
    if (!workspaceId) return
    try {
      const payload = await exportWorkspaceData(workspaceId)
      const fRecs = (payload.financialRecords || []).filter(r => !r.voided_at)
      const bRecs = (payload.budgets || []).filter(r => !r.archived_at)
      const aRuns = payload.auditRuns || []
      const fFindings = payload.findings || []
      const inc = fRecs.filter(r => r.event_type === 'Gelir').reduce((s, r) => s + Number(r.amount), 0)
      const exp = fRecs.filter(r => r.event_type === 'Gider').reduce((s, r) => s + Number(r.amount), 0)
      exportExecutivePdf({
        title: 'Hastane Yönetim Merkezi — Tam Veri Raporu',
        subtitle: `Tüm finansal kayıtlar, bütçe kalemleri, denetimler ve bulgular`,
        institution,
        metrics: [
          { label: 'Toplam Gelir', value: `₺ ${inc.toLocaleString('tr-TR')}` },
          { label: 'Toplam Gider', value: `₺ ${exp.toLocaleString('tr-TR')}` },
          { label: 'Faaliyet Dengesi', value: `₺ ${(inc - exp).toLocaleString('tr-TR')}` },
          { label: 'Denetim / Açık Bulgu', value: `${aRuns.length} / ${fFindings.filter(f => f.status !== 'closed').length}` },
        ],
        sections: [
          {
            title: `Finansal Kayıtlar (${fRecs.length})`,
            columns: ['Dönem', 'Tür', 'Kalem', 'Birim', 'Tutar (TL)', 'Kaynak'],
            rows: fRecs.map(r => [isoToMonthLabel(r.period_month), r.event_type, r.category, r.unit_name, `₺ ${Number(r.amount).toLocaleString('tr-TR')}`, r.source_reference || 'Manuel']),
          },
          {
            title: `Bütçe Kalemleri (${bRecs.length})`,
            columns: ['Dönem', 'Gider Kalemi', 'Planlanan Tutar (TL)'],
            rows: bRecs.map(b => [isoToMonthLabel(b.period_month), b.category, `₺ ${Number(b.amount).toLocaleString('tr-TR')}`]),
          },
          {
            title: `Denetim Oturumları (${aRuns.length})`,
            columns: ['Birim', 'Kapsam', 'Saha Tarihi', 'Denetçi', 'Durum'],
            rows: aRuns.map(r => [r.department, r.scope, r.fieldwork_date, r.inspector_label, r.status]),
          },
          {
            title: `Bulgular (${fFindings.length})`,
            columns: ['Soru', 'Bulgu', 'Sorumlu', 'Termin', 'Durum', 'Aksiyon'],
            rows: fFindings.map(f => [f.source_question_id, f.finding_text, f.owner_label, f.due_date, f.status, f.action_text || '-']),
          },
        ],
      })
    } catch (error) {
      notify(messageFor(error))
    }
  }

  const totalOpenFindings = useMemo(
    () => auditRuns.reduce((sum, run) => sum + Number(run.open_findings_count || 0), 0),
    [auditRuns]
  )

  const allowedMonths = useMemo(() => getAllowedMonths(range, fiscalYear, monthIndex), [range, fiscalYear, monthIndex])

  const notifications = useMemo(() => {
    const list = []
    const periodRecs = records.filter(r => allowedMonths.includes(r.month))
    const inc = periodRecs.filter(r => r.kind === 'Gelir').reduce((s, r) => s + r.amount, 0)
    const exp = periodRecs.filter(r => r.kind === 'Gider').reduce((s, r) => s + r.amount, 0)
    const bud = budgets.filter(b => allowedMonths.includes(b.month)).reduce((s, b) => s + b.amount, 0)
    if (exp > inc && periodRecs.length > 0) {
      list.push({ id: 'deficit', tone: 'red', text: `Seçili dönemde giderler gelirleri ₺ ${(exp - inc).toLocaleString('tr-TR')} aşıyor.`, target: 'Gelir-Gider' })
    }
    if (bud > 0 && exp > bud) {
      list.push({ id: 'budget', tone: 'amber', text: `Giderler bütçeyi ₺ ${(exp - bud).toLocaleString('tr-TR')} aştı.`, target: 'Bütçe' })
    }
    if (totalOpenFindings > 0) {
      list.push({ id: 'findings', tone: 'amber', text: `${totalOpenFindings} açık denetim bulgusu takip bekliyor.`, target: 'Denetim ve Kalite' })
    }
    return list
  }, [records, budgets, allowedMonths, totalOpenFindings])

  const handlePrimaryNewRecord = () => {
    setActive('Gelir-Gider')
    setOpenAddRecordTrigger(n => n + 1)
  }

  const cmdItems = useMemo(() => {
    const q = cmdQuery.trim().toLocaleLowerCase('tr-TR')
    const base = [
      ...navItems.map(([label]) => ({ id: `nav-${label}`, label: `${label} ekranına git`, meta: 'Sayfa', run: () => setActive(label) })),
      { id: 'act-add', label: 'Yeni gelir/gider kaydı ekle', meta: 'Hızlı İşlem', run: handlePrimaryNewRecord },
      { id: 'act-excel', label: 'Tüm verileri Excel (.xlsx) olarak indir', meta: 'Dışa Aktarım', run: exportAllExcel },
      { id: 'act-pdf', label: 'Tüm verileri PDF olarak dışa aktar', meta: 'Dışa Aktarım', run: exportAllPdf },
      { id: 'act-install', label: 'Masaüstü / Mobil kısayol oluştur', meta: 'Uygulama', run: handleInstallApp },
      { id: 'act-audit', label: 'Yeni kalite denetimi başlat', meta: 'Hızlı İşlem', run: () => { setActive('Denetim ve Kalite'); setOpenNewAuditTrigger(n => n + 1) } },
      ...(canManageStaff ? [{ id: 'nav-Personel', label: 'Personel ekranına git', meta: 'Sayfa', run: () => setActive('Personel') }] : []),
      { id: 'act-theme', label: theme === 'dark' ? 'Açık temaya geç' : 'Koyu temaya geç', meta: 'Görünüm', run: toggleTheme },
    ]
    const recMatches = q
      ? records
          .filter(r => `${r.category} ${r.unit} ${r.month}`.toLocaleLowerCase('tr-TR').includes(q))
          .slice(0, 6)
          .map(r => ({
            id: `rec-${r.id}`,
            label: `${r.category} · ₺ ${r.amount.toLocaleString('tr-TR')}`,
            meta: `${r.kind} · ${r.month}`,
            run: () => navigateOperation('Gelir-Gider',r.id),
          }))
      : []
    return [...base.filter(i => !q || i.label.toLocaleLowerCase('tr-TR').includes(q)), ...recMatches]
  }, [cmdQuery, records, theme])

  const ops=useOperations(workspaceId,active)
  const lateCount=['owner','hospital_director'].includes(ops.data?.role)?Number(ops.data.overdue)||0:0
  const groups=[['Genel',['Özet','Çalışma Alanı','Bildirimler']],['Operasyon',['Görev Merkezi',...(canManageStaff?['Personel']:[]),'Denetim ve Kalite']],['Mali yönetim',['Gelir-Gider','Bütçe','Mali Analiz']],['Yönetim',['Raporlar','Yönetici Asistanı','Ayarlar']]]
  const captions={'Çalışma Alanı':'İşlerinizi, onayları ve kurum takvimini yönetin.','Görev Merkezi':'Görevleri atayın, süreleri ve ilerlemeyi izleyin.','Mali Analiz':'Kategori farklarını ve yıl sonu senaryosunu inceleyin.','Bildirimler':'Kurum duyuruları ve size özel güncellemeler.','Yönetici Asistanı':'Kurum kayıtlarından gündem ve iş yükü özeti alın.','Gelir-Gider':'Dönem kayıtlarını inceleyin ve mali hareketleri yönetin.','Denetim ve Kalite':'Denetimleri planlayın, bulguları izleyin ve sonuçları doğrulayın.','Raporlar':'Seçili dönem için rapor hazırlayın ve dışa aktarın.','Bütçe':'Planlanan ve gerçekleşen harcamaları karşılaştırın.','Ayarlar':'Kurum bilgileri, uygulama tercihleri ve veri çıktıları.'}
  const periodPage=['Özet','Gelir-Gider','Bütçe','Raporlar'].includes(active)

  if (!dataReady) return <div className="auth-loading">Özel oda ve kayıtlar yükleniyor…</div>

  return (
    <div className={compact?"app-shell compact-nav":"app-shell"}>
      <div className={menuOpen ? 'sidebar-backdrop open' : 'sidebar-backdrop'} onClick={() => setMenuOpen(false)} />
      <aside className={menuOpen ? 'sidebar open' : 'sidebar'}>
        <div className="brand">
          <button className="brand-home" aria-label="Yönetim Özeti ana sayfasına git" onClick={() => { setActive('Özet'); setMenuOpen(false) }}>
            <img src="/icon-192-v2.png" alt="Hastane Yönetim Merkezi" className="brand-mark" style={{ padding: 0, objectFit: 'cover' }} />
            <div><strong>Hastane</strong><span>YÖNETİM MERKEZİ</span></div>
          </button>
          <button className="icon-btn close-menu" onClick={() => setMenuOpen(false)} aria-label="Menüyü kapat"><X size={18} /></button>
        </div>

        {institutions.length>1&&<select className="ws-switch" aria-label="Kurum değiştir" value={workspaceId||''} onChange={e=>{if(window.confirm('Kurum değiştirilsin mi? Kaydedilmemiş form alanları kapanacak.')){sessionStorage.setItem(preference,e.target.value);window.location.reload()}}}>{institutions.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}</select>}
        <button className="workspace" onClick={() => setSetupOpen(true)}>
          <div className="workspace-icon"><Building2 size={16} /></div>
          <div><small>ÇALIŞMA ALANI · {fiscalYear}</small><b>{institution?.name || 'Kurum bilgisi gerekli'}</b></div>
          <ChevronDown size={15} />
        </button>

        <nav aria-label="Ana menü">
          {groups.map(([group,pages])=><React.Fragment key={group}><small className="nav-group">{group}</small>{pages.map(label=>{
            const Icon=label==='Personel'?Users:navItems.find(([name])=>name===label)[1]
            return <button key={label} title={label} aria-label={label} aria-current={active===label?'page':undefined} className={active === label ? 'nav-item active' : 'nav-item'} onClick={() => { setActive(label); setMenuOpen(false) }}>
              <Icon size={18} />
              <span>{label}</span>
              {label === 'Denetim ve Kalite' && totalOpenFindings > 0 && <i>{totalOpenFindings}</i>}
            </button>
          })}</React.Fragment>)}
        </nav>

        <div className="sidebar-foot">
          {!isStandalone && (
            <button className="outline sidebar-admin-btn" onClick={handleInstallApp}>
              <Smartphone size={14} /> Kısayol Oluştur / Yükle
            </button>
          )}
          {isAdmin && (
            <button className="outline sidebar-admin-btn" onClick={onOpenAdmin}>
              <ShieldCheck size={14} /> Kullanıcı Yönetimi {totalUsersCount > 0 ? `(${totalUsersCount})` : ''}
            </button>
          )}
          <div className="security"><ShieldCheck size={16} /><span>Özel API · MFA korumalı</span></div>
          <div className="user">
            <div className="avatar">{initials}</div>
            <div className="user-label"><b>{displayName}</b><small>{isAdmin ? 'Global Yönetici' : 'Üye'}</small></div>
            <button className="text-btn" onClick={onSignOut}>Çıkış</button>
          </div>
        </div>
      </aside>

      <main className="main" data-page={active}>
        <header className="topbar">
          <div className="topbar-left">
            <button aria-label="Menüyü aç" className="icon-btn menu-toggle" onClick={() => setMenuOpen(true)}><Menu size={21} /></button>
            <button className="icon-btn collapse-menu" aria-label={compact?'Menüyü genişlet':'Menüyü daralt'} onClick={()=>toggleCompact(v=>!v)}><Menu size={18}/></button><div className="breadcrumbs"><button className="text-btn" onClick={()=>setActive('Özet')}>Ana sayfa</button><b>/</b><strong>{active}</strong></div>
            <button className="cmd-trigger" onClick={() => { setCmdOpen(true); setCmdQuery('') }}>
              <Search size={14} /><span>Hızlı ara…</span><kbd>Ctrl K</kbd>
            </button>
          </div>

          <div className="top-actions">
            {(periodPage||active==='Yönetici Asistanı')&&<select className="period-select" aria-label="Ay seçimi" value={monthIndex} onChange={e => setMonthIndex(Number(e.target.value))}>
              {MONTH_LABELS.map((m, idx) => <option key={m} value={idx}>{m} {fiscalYear}</option>)}
            </select>}
            {periodPage&&<select className="period-select" aria-label="Rapor dönemi" value={range} onChange={e => setRange(e.target.value)}>
              <option value="Aylık">Aylık</option>
              <option value="3 Aylık">3 Aylık</option>
              <option value="6 Aylık">6 Aylık</option>
              <option value="Yıllık">Yıllık</option>
            </select>}
            <button className="icon-btn" aria-label="Temayı değiştir" title={theme === 'dark' ? 'Açık tema' : 'Koyu tema'} onClick={toggleTheme}>
              {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <div className="notif-wrap">
              <button className="icon-btn notification" aria-label="Bildirimler" onClick={() => setNotifOpen(o => !o)}>
                <Bell size={18} />
                {(notifications.length > 0 || lateCount>0 || ops.data?.unread>0) && <i></i>}
              </button>
              {notifOpen && (
                <div className="notif-popover" role="dialog" aria-label="Bildirimler">
                  <div className="notif-head">
                    <b>Kurum uyarıları ({notifications.length})</b>
                    <button className="text-btn" onClick={() => setNotifOpen(false)}>Kapat</button>
                  </div>
                  <button className="notif-item" onClick={()=>{setNotifOpen(false);setActive('Bildirimler')}}><Bell size={15}/>Gelen kutusu · {ops.data?.unread??'—'} okunmamış</button>
                  {lateCount>0&&<button className="notif-item" onClick={()=>{setNotifOpen(false);navigateOperation('Görev Merkezi','late')}}>
                    <AlertTriangle size={15} color="#dc2626"/><span>{lateCount} geciken görev · İncele</span>
                  </button>}
                  {notifications.length === 0 && !lateCount && ops.data?.unread===0 ? (
                    <div className="notif-item"><CheckCircle2 size={15} color="#0d9488" /><span>Şu anda bekleyen bir uyarı bulunmuyor.</span></div>
                  ) : notifications.map(n => (
                    <button key={n.id} className="notif-item" onClick={() => { setNotifOpen(false); setActive(n.target) }}>
                      <AlertTriangle size={15} color={n.tone === 'red' ? '#dc2626' : '#d97706'} />
                      <span>{n.text}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="top-avatar">{initials}</div>
          </div>
        </header>

        <div className="content">
          {active==='Özet' && !isStandalone && !installBannerDismissed && (
            <div className="install-banner">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: '1 1 220px' }}>
                <img src="/icon-192-v2.png" alt="" style={{ width: 32, height: 32, borderRadius: 8, flex: 'none' }} />
                <span><b>Kısayol eklensin mi?</b> Hastane Yönetim Merkezi'ni tek tıkla cihazınıza ekleyin.</span>
              </div>
              <div className="data-actions">
                <button className="primary" style={{ padding: '7px 14px', fontSize: 12 }} onClick={handleInstallApp}>Evet, Ekle</button>
                <button className="outline" style={{ padding: '7px 12px', fontSize: 12 }} onClick={dismissInstallBanner}>Hayır</button>
              </div>
            </div>
          )}
          {active!=='Personel'&&<div className="page-heading">
            <div>
              <p className="eyebrow">{todayLabel}</p>
              <h1>{active === 'Özet' ? 'Yönetim Özeti' : active}</h1>
              <p className="subheading">{captions[active]||'Hastanenizin mali ve operasyonel görünümü tek ekranda.'}</p>
            </div>
            {active==='Özet' && <div className="data-actions">
              <button className="outline" onClick={exportAllExcel}><FileSpreadsheet size={15} /> Tüm veriler · Excel</button>
              <button className="outline" onClick={exportAllPdf}><Printer size={15} /> Yönetim özeti · PDF</button>
              <button className="primary" onClick={handlePrimaryNewRecord}><Plus size={17} /> Gelir / gider ekle</button>
            </div>}
          </div>}

          {active==='Çalışma Alanı' && <Hub key={workspaceId+taskFilter} ops={ops} initial={taskFilter} navigate={navigateOperation}/>}
          {active==='Yönetici Asistanı'&&<Advisor key={workspaceId} ops={ops} navigate={navigateOperation} records={records} budgets={budgets} year={fiscalYear} month={monthIndex}/>}
          {active==='Mali Analiz' && <Planning records={records} budgets={budgets} year={fiscalYear} month={monthIndex} navigate={setActive}/>}
          {active==='Görev Merkezi' && <Tasks navigate={navigateOperation} key={workspaceId+taskFilter} ops={ops} initial={taskFilter}/>}
          {active==='Bildirimler' && <Inbox key={workspaceId} ops={ops} navigate={navigateOperation} isAdmin={isAdmin}/>}
          {active === 'Özet' && summaryError && <section className="panel" role="alert">Özet yüklenemedi. <button className="outline" onClick={()=>window.location.reload()}>Yeniden dene</button></section>}
          {active === 'Özet' && !summaryError && (
            <Dashboard selectMonth={i=>{setMonthIndex(i);setRange('Aylık')}} ops={ops} navigateOperation={navigateOperation}
              records={records}
              budgets={budgets}
              auditRuns={auditRuns}
              range={range}
              fiscalYear={fiscalYear}
              monthIndex={monthIndex}
              onNavigate={setActive}
              onStartAudit={() => { setActive('Denetim ve Kalite'); setOpenNewAuditTrigger(n => n + 1) }}
            />
          )}
          {active === 'Gelir-Gider' && (
            <FinanceHubPage key={workspaceId+taskFilter} initial={taskFilter} clearTarget={()=>setActive('Gelir-Gider')}
              institution={institution}
              records={records}
              range={range}
              setRange={setRange}
              fiscalYear={fiscalYear}
              monthIndex={monthIndex}
              addRecord={addRecord}
              importRecordBatch={importRecordBatch}
              editRecord={editRecord}
              removeRecord={removeRecord}
              notify={notify}
              openTrigger={openAddRecordTrigger}
            />
          )}
          {active === 'Bütçe' && (
            <BudgetPage
              institution={institution}
              records={records}
              budgets={budgets}
              addBudgetItem={addBudgetItem}
              removeBudgetItem={removeBudgetItem}
              range={range}
              setRange={setRange}
              fiscalYear={fiscalYear}
              monthIndex={monthIndex}
              notify={notify}
            />
          )}
          {active === 'Denetim ve Kalite' && (
            <AuditPage
              institution={institution}
              workspaceId={workspaceId}
              auditRuns={auditRuns}
              onRunsChanged={refreshAudits}
              notify={notify}
              openNewTrigger={openNewAuditTrigger}
              userDisplayName={displayName}
            />
          )}
          {active === 'Raporlar' && (
            <ReportsPage
              institution={institution}
              workspaceId={workspaceId}
              records={records}
              budgets={budgets}
              auditRuns={auditRuns}
              notify={notify}
              range={range}
              setRange={setRange}
              fiscalYear={fiscalYear}
              monthIndex={monthIndex}
              onExportAllExcel={exportAllExcel}
              onExportAllPdf={exportAllPdf}
            />
          )}
          {active === 'Ayarlar' && (
            <SettingsPage
              institution={institution}
              workspaceId={workspaceId}
              onSave={saveInstitution}
              onExportAllExcel={exportAllExcel}
              onExportAllPdf={exportAllPdf}
              onInstallApp={handleInstallApp}
              isStandalone={isStandalone}
              notify={notify}
            />
          )}
          {active === 'Personel' && canManageStaff && (
            <StaffPage key={workspaceId} workspaceId={workspaceId} notify={notify} />
          )}
        </div>
      </main>

      {cmdOpen && (
        <div className="modal-backdrop" onClick={() => setCmdOpen(false)}>
          <div className="cmd-modal" onClick={e => e.stopPropagation()} role="dialog" aria-label="Hızlı arama">
            <div className="cmd-input-row">
              <Search size={17} color="var(--text-muted)" />
              <input value={cmdQuery} onChange={e => setCmdQuery(e.target.value)} placeholder="Sayfa, işlem veya finansal kayıt ara…" autoFocus />
              <button className="icon-btn" onClick={() => setCmdOpen(false)}><X size={16} /></button>
            </div>
            <div className="cmd-results">
              {cmdItems.length === 0 ? (
                <div style={{ padding: 20, textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>Sonuç bulunamadı.</div>
              ) : cmdItems.map(item => (
                <button key={item.id} className="cmd-item" onClick={() => { setCmdOpen(false); item.run() }}>
                  <span>{item.label}</span>
                  <small>{item.meta}</small>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {installModalOpen && (
        <div className="modal-backdrop" onClick={() => setInstallModalOpen(false)}>
          <section className="setup-modal" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true">
            <button type="button" className="modal-close icon-btn" onClick={() => setInstallModalOpen(false)}><X size={18} /></button>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 14 }}>
              <img src="/icon-192-v2.png" alt="Uygulama ikonu" style={{ width: 54, height: 54, borderRadius: 14 }} />
              <div>
                <p className="eyebrow" style={{ marginBottom: 2 }}>ANA EKRANA EKLE</p>
                <h2 style={{ fontSize: 19 }}>iPhone / iPad Kısayolu</h2>
              </div>
            </div>
            <p className="setup-copy">
              Alt çubuktaki <b>Paylaş (↑)</b> simgesine dokunun ve <b>"Ana Ekrana Ekle"</b> seçeneğini onaylayın.
            </p>
            <button className="primary setup-save" onClick={() => setInstallModalOpen(false)}>Tamam</button>
          </section>
        </div>
      )}

      {toast && <div className="toast"><ShieldCheck size={17} />{toast}</div>}
      {setupOpen && (
        <InstitutionSetup
          initial={institution}
          isEdit={Boolean(workspaceId)}
          onSave={saveInstitution}
          onClose={institution ? () => setSetupOpen(false) : null}
        />
      )}
    </div>
  )
}

function InstitutionSetup({ initial, isEdit, onSave, onClose }) {
  const [name, setName] = useState(initial?.name || '')
  const [type, setType] = useState(initial?.type || '')
  const [fiscalYear, setFiscalYear] = useState(initial?.fiscalYear || String(new Date().getFullYear()))
  const valid = name.trim().length >= 2 && type && fiscalYear

  return (
    <div className="modal-backdrop">
      <section className="setup-modal" role="dialog" aria-modal="true" aria-labelledby="setup-title">
        {onClose && <button className="modal-close icon-btn" onClick={onClose} aria-label="Kapat"><X size={18} /></button>}
        <div className="setup-icon"><Building2 size={23} /></div>
        <p className="eyebrow">{isEdit ? 'ÇALIŞMA ALANI AYARLARI' : 'İLK KURULUM'}</p>
        <h2 id="setup-title">{isEdit ? 'Çalışma alanınızı güncelleyin' : 'Çalışma alanınızı tanımlayın'}</h2>
        <p className="setup-copy">Kurum bilgileri yalnızca sizin özel odanızda saklanır. Örnek hastane veya hazır finansal kayıt kullanılmaz.</p>
        <label>Hastane / kurum adı<input value={name} onChange={e => setName(e.target.value)} placeholder="Örn. kurumunuzun adı" autoFocus /></label>
        <label>
          Kurum tipi
          <select value={type} onChange={e => setType(e.target.value)}>
            <option value="">Seçiniz</option>
            <option>Devlet hastanesi</option>
            <option>Şehir hastanesi</option>
            <option>Özel hastane</option>
            <option>Üniversite hastanesi</option>
            <option>Diğer</option>
          </select>
        </label>
        <label>
          Mali yıl
          <select value={fiscalYear} onChange={e => setFiscalYear(e.target.value)}>
            {['2025', '2026', '2027', '2028'].map(year => <option key={year}>{year}</option>)}
          </select>
        </label>
        <button className="primary setup-save" disabled={!valid} onClick={() => onSave({ name: name.trim(), type, fiscalYear })}>
          <ShieldCheck size={17} /> {isEdit ? 'Değişiklikleri kaydet' : 'Güvenli çalışma alanını oluştur'}
        </button>
      </section>
    </div>
  )
}

function Dashboard({ selectMonth, ops, navigateOperation, records, budgets, auditRuns, range, fiscalYear, monthIndex, onNavigate, onStartAudit }) {
  const allowedMonths = getAllowedMonths(range, fiscalYear, monthIndex)
  const periodRecords = records.filter(item => allowedMonths.includes(item.month))
  const expense = periodRecords.filter(item => item.kind === 'Gider').reduce((sum, item) => sum + item.amount, 0)
  const plans = budgets.filter(b => allowedMonths.includes(b.month))
  const budgetTotal = plans.reduce((sum,b)=>sum+Math.round(b.amount*100),0)/100
  const openFindings = auditRuns.reduce((s,r)=>s+Number(r.open_findings_count||0),0)
  return (
    <>
      <Overview records={records} months={MONTH_LABELS} year={fiscalYear} month={monthIndex} allowed={allowedMonths} period={getPeriodHeading(range,fiscalYear,monthIndex)} budget={budgetTotal} hasPlan={plans.length>0} navigate={navigateOperation} selectMonth={selectMonth}/>
      <OperationStrip ops={ops} navigate={navigateOperation} budget={budgetTotal} expense={expense}/>
      <Brief ops={ops} navigate={navigateOperation}/>
      <div className="lower-grid">
        <Decisions records={periodRecords} plans={plans} period={getPeriodHeading(range,fiscalYear,monthIndex)}
          navigate={navigateOperation} findings={openFindings} overdue={ops.data?.overdue}/>
        <section className="panel audits">
          <div className="panel-head">
            <div><p className="eyebrow">DENETİM VE KALİTE</p><h2>Son kontroller</h2></div>
            <button className="text-btn" onClick={() => onNavigate('Denetim ve Kalite')}>Denetimlere git <ArrowUpRight size={14} /></button>
          </div>
          {auditRuns.length === 0 ? (
            <div className="data-empty compact-empty">
              <ClipboardCheck size={22} />
              <b>Henüz denetim kaydı yok</b>
              <span>Başlatılan denetimler ve açık bulgular burada listelenecek.</span>
            </div>
          ) : (
            auditRuns.slice(0, 3).map(run => (
              <div className="audit-row" key={run.id}>
                <span className="source-dot"></span>
                <div className="audit-copy">
                  <b>{run.department} · {run.scope}</b>
                  <span>{run.fieldwork_date} · {run.answer_count || 0} yanıt · {run.inspector_label}</span>
                </div>
                <span className={`pill ${Number(run.open_findings_count) > 0 ? 'red' : 'green'}`}>
                  {Number(run.open_findings_count) > 0 ? `${run.open_findings_count} bulgu` : 'Açık bulgu yok'}
                </span>
              </div>
            ))
          )}
          <button className="outline wide" onClick={onStartAudit}><Plus size={16} /> Yeni denetim başlat</button>
        </section>
      </div>

      <div className="privacy-note">
        <ShieldCheck size={16} />
        <span>Kurum kayıtlarına erişim, üyelik ve rol izinlerine göre belirlenir.</span>
        <button onClick={() => onNavigate('Ayarlar')}>Ayarlar ve yedekleme</button>
      </div>
    </>
  )
}

function Metric({ label, value, change, up, warning, onClick }) {
  const Tag=onClick?'button':'div'
  return (
    <Tag onClick={onClick} className={onClick?'metric ops-link':'metric'}>
      <span className="metric-label">{label}</span>
      <strong>{value}</strong>
      <span className={warning ? 'metric-change warning' : up ? 'metric-change up' : 'metric-change down'}>
        {!warning && onClick && (up ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />)} {change}
      </span>
    </Tag>
  )
}

function FinanceHubPage({ initial, clearTarget, institution, records, range, setRange, fiscalYear, monthIndex, addRecord, importRecordBatch, editRecord, removeRecord, notify, openTrigger }) {
  const yearMonths = getMonthsForYear(fiscalYear)
  const [formOpen, setFormOpen] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [voidTarget, setVoidTarget] = useState(null)
  const [voidReason, setVoidReason] = useState('')
  const [kind, setKind] = useState('Gider')
  const [category, setCategory] = useState('Elektrik')
  const [customCategory, setCustomCategory] = useState('')
  const [amount, setAmount] = useState('')
  const [month, setMonth] = useState(yearMonths[new Date().getMonth()] || yearMonths[0])
  const [unit, setUnit] = useState('Genel yönetim')
  const [measurementBasis, setMeasurementBasis] = useState('accrual')
  const [importRows, setImportRows] = useState(null)
  const [importing, setImporting] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [kindFilter, setKindFilter] = useState(initial==='gelir'?'Gelir':initial==='gider'?'Gider':'Tümü')
  const selectedRecord=initial?.length===36?initial:null
  const [scopeMode, setScopeMode] = useState(selectedRecord?'all':'period')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (openTrigger > 0) openCreateModal()
  }, [openTrigger])

  const openCreateModal = () => {
    setEditingId(null)
    setKind('Gider')
    setCategory('Elektrik')
    setCustomCategory('')
    setAmount('')
    setMonth(yearMonths[new Date().getMonth()] || yearMonths[0])
    setUnit('Genel yönetim')
    setMeasurementBasis('accrual')
    setFormOpen(true)
  }

  const openEditModal = record => {
    const list = record.kind === 'Gelir' ? incomeCategories : expenseCategories
    setEditingId(record.id)
    setKind(record.kind)
    if (list.includes(record.category)) {
      setCategory(record.category)
      setCustomCategory('')
    } else {
      setCategory('Diğer')
      setCustomCategory(record.category)
    }
    setAmount(String(record.amount))
    setMonth(record.month || yearMonths[0])
    setUnit(record.unit || 'Genel yönetim')
    setMeasurementBasis(record.measurementBasis || 'accrual')
    setFormOpen(true)
  }

  const allowedMonths = getAllowedMonths(range, fiscalYear, monthIndex)
  const periodLabel = scopeMode === 'all' ? 'Tüm Kayıtlar' : getPeriodHeading(range, fiscalYear, monthIndex)

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLocaleLowerCase('tr-TR')
    return records.filter(r =>
      (!selectedRecord||r.id===selectedRecord) &&
      (scopeMode === 'all' || allowedMonths.includes(r.month)) &&
      (kindFilter === 'Tümü' || r.kind === kindFilter) &&
      (!q || `${r.category} ${r.unit} ${r.month} ${r.source}`.toLocaleLowerCase('tr-TR').includes(q))
    )
  }, [records, scopeMode, allowedMonths, kindFilter, searchQuery])

  const totalIncome = filteredRecords.filter(item => item.kind === 'Gelir').reduce((sum, item) => sum + item.amount, 0)
  const totalExpense = filteredRecords.filter(item => item.kind === 'Gider').reduce((sum, item) => sum + item.amount, 0)
  const selectedCategory = category === 'Diğer' ? customCategory.trim() : category

  const categories = useMemo(() => {
    return [...new Set(filteredRecords.map(item => `${item.kind}|${item.category}`))]
      .map(key => {
        const [type, name] = key.split('|')
        const matches = filteredRecords.filter(item => item.kind === type && item.category === name)
        return { type, name, total: matches.reduce((s, i) => s + i.amount, 0), count: matches.length }
      })
      .sort((a, b) => b.total - a.total)
  }, [filteredRecords])

  const downloadSampleCsv = () => {
    const sample = [
      'Tür;Kalem;Tutar;Dönem;Birim',
      `Gelir;Acil poliklinik;245000;Ocak ${fiscalYear};Acil Servis`,
      `Gider;Elektrik;68400;Ocak ${fiscalYear};Teknik Hizmetler`,
      `Gider;Tıbbi sarf;112500;Şubat ${fiscalYear};Ameliyathane`,
    ].join('\n')
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob(['\uFEFF' + sample], { type: 'text/csv;charset=utf-8' }))
    link.download = `ornek-finansal-sablon-${fiscalYear}.csv`
    link.click()
    URL.revokeObjectURL(link.href)
    notify('Örnek CSV şablonu indirildi')
  }

  const handleExportPdf = () => {
    exportExecutivePdf({
      title: 'Gelir-Gider Raporu',
      subtitle: `Dönem: ${periodLabel} · ${filteredRecords.length} kayıt`,
      institution,
      metrics: [
        { label: 'Toplam Gelir', value: `₺ ${totalIncome.toLocaleString('tr-TR')}` },
        { label: 'Toplam Gider', value: `₺ ${totalExpense.toLocaleString('tr-TR')}` },
        { label: 'Faaliyet Dengesi', value: `₺ ${(totalIncome - totalExpense).toLocaleString('tr-TR')}` },
        { label: 'Kayıt Sayısı', value: String(filteredRecords.length) },
      ],
      sections: [
        {
          title: 'Gelir ve Gider Hareketleri',
          columns: ['Dönem', 'Tür', 'Kalem', 'Birim', 'Tutar (TL)', 'Kaynak'],
          rows: filteredRecords.map(r => [r.month, r.kind, r.category, r.unit, `₺ ${r.amount.toLocaleString('tr-TR')}`, r.source]),
        },
      ],
    })
  }

  const submit = async event => {
    event.preventDefault()
    if (saving || !amount || Number(amount) <= 0 || !selectedCategory) return
    setSaving(true)
    const payload = { kind, category: selectedCategory, amount: Number(amount), month, unit, measurementBasis, source: 'Manuel giriş' }
    const ok = await (editingId ? editRecord(editingId, payload) : addRecord(payload)).finally(() => setSaving(false))
    if (ok) {
      if (!editingId) notify('Kayıt güvenli çalışma alanına kaydedildi')
      setFormOpen(false)
      setEditingId(null)
      setAmount('')
      setCustomCategory('')
    }
  }

  const confirmVoid = async event => {
    event.preventDefault()
    if (saving || !voidTarget || voidReason.trim().length < 5) return
    setSaving(true)
    const ok = await removeRecord(voidTarget.id, voidReason.trim()).finally(() => setSaving(false))
    if (ok) {
      setVoidTarget(null)
      setVoidReason('')
    }
  }

  const previewFinanceCsv = async event => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    let rows
    try { rows = parseCsv(await file.text()) } catch (error) { notify(error.message); return }
    const headers = rows[0].map(value => value.toLocaleLowerCase('tr-TR'))
    const kindIndex = headers.findIndex(v => ['tür', 'tur', 'type'].includes(v))
    const categoryIndex = headers.findIndex(v => ['kalem', 'kategori', 'category'].includes(v))
    const amountIndex = headers.findIndex(v => ['tutar', 'amount', 'tl'].includes(v))
    const monthIndex = headers.findIndex(v => ['dönem', 'donem', 'ay', 'month'].includes(v))
    const unitIndex = headers.findIndex(v => ['birim', 'maliyet merkezi', 'unit'].includes(v))
    if (kindIndex < 0 || categoryIndex < 0 || amountIndex < 0) {
      setImportRows({ valid: [], errors: ['Başlık satırında Tür, Kalem ve Tutar sütunları zorunludur.'], file: file.name })
      return
    }
    const valid = []
    const errors = []
    rows.slice(1).forEach((cols, index) => {
      const kindValue = cols[kindIndex]?.toLocaleLowerCase('tr-TR')
      const value = parseMoney(cols[amountIndex])
      const rawMonth = cols[monthIndex] || month
      const iso = monthLabelToIso(rawMonth, fiscalYear)
      if (cols.length !== headers.length || !['gelir', 'gider'].includes(kindValue) || !cols[categoryIndex] || !Number.isFinite(value) || value <= 0 || !iso) {
        errors.push(`${index + 2}. satır: tür, kalem, dönem veya tutar geçersiz.`)
        return
      }
      valid.push({
        kind: kindValue === 'gelir' ? 'Gelir' : 'Gider',
        category: cols[categoryIndex],
        amount: value,
        month: isoToMonthLabel(iso),
        unit: cols[unitIndex] || 'Belirtilmedi',
        source: `CSV: ${file.name}`,
      })
    })
    const key=r=>JSON.stringify([r.kind,r.category.trim(),r.month,(r.unit??'').trim(),Math.round(r.amount*100)])
    const seen=new Set(records.map(key))
    for(const r of valid){r.duplicate=seen.has(key(r));seen.add(key(r))}
    setImportRows({ valid, errors, file: file.name })
  }

  const commitImport = async () => {
    if (!importRows?.valid.length || importing) return
    if(importRows.valid.some(r=>r.duplicate)&&!window.confirm('Olası mükerrer satırlar da kaydedilecek. Devam edilsin mi?'))return
    setImporting(true)
    let okCount = 0
    let failCount = 0
    const failed = []
    for (let i = 0; i < importRows.valid.length; i += 100) {
      const batch = importRows.valid.slice(i, i + 100)
      const ok = await importRecordBatch(batch)
      if (ok) okCount += batch.length
      else { failCount += batch.length; failed.push(...batch) }
    }
    setImporting(false)
    setImportRows(failed.length ? { ...importRows, valid: failed } : null)
    notify(failCount ? `${okCount} satır kaydedildi, ${failCount} satır başarısız oldu.` : `${okCount} CSV satırı sunucuya kaydedildi.`)
  }

  return (
    <>
      <div className="report-toolbar">
        <div><p className="eyebrow">GELİR-GİDER VE VERİ YÖNETİMİ · {periodLabel}</p><h2>Kayıtlar ve kalem dağılımı</h2></div>
        <div className="range-tabs">
          <button className={scopeMode === 'all' ? 'range-tab active' : 'range-tab'} onClick={() => setScopeMode('all')}>Tümü ({records.length})</button>
          {['Aylık', '3 Aylık', '6 Aylık', 'Yıllık'].map(item => (
            <button key={item} className={scopeMode === 'period' && range === item ? 'range-tab active' : 'range-tab'} onClick={() => { setScopeMode('period'); setRange(item) }}>{item}</button>
          ))}
          <button className="outline" onClick={async () => {
              try { await exportFinancialExcel({ institution, records: filteredRecords, periodLabel }); notify('Gelir-Gider Excel (.xlsx) indirildi') }
              catch { notify('Excel hazırlanamadı. Bağlantınızı kontrol edip tekrar deneyin.') }
            }}><FileSpreadsheet size={15} /> Excel</button>
          <button className="outline" onClick={handleExportPdf}><Printer size={15} /> PDF</button>
        </div>
      </div>

      <div className="data-summary">
        <div><span>Gösterilen kayıt</span><b>{filteredRecords.length}</b></div>
        <div><span>Toplam gelir</span><b className="positive">₺ {totalIncome.toLocaleString('tr-TR')}</b></div>
        <div><span>Toplam gider</span><b>₺ {totalExpense.toLocaleString('tr-TR')}</b></div>
        <div><span>Faaliyet dengesi</span><b className={totalIncome >= totalExpense ? 'positive' : 'negative'}>₺ {(totalIncome - totalExpense).toLocaleString('tr-TR')}</b></div>
      </div>

      {filteredRecords.length > 0 && (
        <div className="settings-grid" style={{ marginBottom: 18 }}>
          <section className="panel">
            <div className="panel-head"><div><p className="eyebrow">GİDER DAĞILIMI</p><h2>En yüksek gider kalemleri</h2></div></div>
            <CategoryDonut items={categories.filter(c => c.type === 'Gider')} emptyText="Seçili görünümde gider kaydı yok." />
          </section>
          <section className="panel">
            <div className="panel-head"><div><p className="eyebrow">GELİR DAĞILIMI</p><h2>En yüksek gelir kalemleri</h2></div></div>
            <CategoryDonut items={categories.filter(c => c.type === 'Gelir')} emptyText="Seçili görünümde gelir kaydı yok." />
          </section>
        </div>
      )}

      <section className="panel data-panel">
        <div className="panel-head">
          <div><p className="eyebrow">KAYIT YÖNETİMİ</p><h2>Gelir ve gider hareketleri</h2></div>
          <div className="data-actions">
            <button className="outline" onClick={downloadSampleCsv}><Download size={14} /> Örnek CSV</button>
            <label className="outline upload-button"><Upload size={14} /> CSV içe aktar<input type="file" accept=".csv,text/csv" onChange={previewFinanceCsv} /></label>
            <button className="primary" onClick={openCreateModal}><Plus size={16} /> Kayıt ekle</button>
          </div>
        </div>

        <div className="filter-bar">
          {selectedRecord&&<button className="outline" onClick={clearTarget}>Kayıt seçimini temizle</button>}
          <div className="filter-search">
            <Search size={15} color="var(--text-muted)" />
            <input value={searchQuery} onChange={e => setSearchQuery(e.target.value)} placeholder="Kalem, birim, dönem veya kaynak ara…" />
          </div>
          <select className="kind-filter" value={kindFilter} onChange={e => setKindFilter(e.target.value)}>
            <option value="Tümü">Tüm türler</option>
            <option value="Gelir">Yalnız Gelir</option>
            <option value="Gider">Yalnız Gider</option>
          </select>
        </div>

        {importRows && (
          <div className="import-preview">
            <div>
              <b>{importRows.file} · içe aktarım önizlemesi</b>
              <span>{importRows.valid.length} geçerli satır · {importRows.errors.length} hatalı satır</span>
            </div>
            {importRows.valid.some(r=>r.duplicate)&&<div role="alert">Olası mükerrer · {importRows.valid.filter(r=>r.duplicate).length} satır <button className="outline" disabled={importing} onClick={()=>setImportRows({...importRows,valid:importRows.valid.filter(r=>!r.duplicate)})}>Önizlemeden çıkar</button></div>}
            <details><summary>Satırları incele</summary><div style={{maxHeight:240,overflow:'auto'}}>{importRows.valid.map((r,i)=><p key={i}>{r.duplicate?'Tekrar olabilir · ':''}{r.month} · {r.kind} · {r.category} · {r.unit} · {r.amount.toLocaleString('tr-TR')} ₺</p>)}</div></details>
            {importRows.errors.slice(0, 10).map(error => <small className="import-error" key={error}>{error}</small>)}
            <div className="import-actions">
              <button className="outline" disabled={importing} onClick={() => setImportRows(null)}>İptal</button>
              <button className="primary" disabled={!importRows.valid.length || importing} onClick={commitImport}>
                {importing ? 'Kaydediliyor…' : 'Geçerli satırları kaydet'}
              </button>
            </div>
          </div>
        )}

        {filteredRecords.length === 0 ? (
          <div className="data-empty">
            <Database size={26} />
            <b>{records.length === 0 ? 'Henüz finansal kayıt yok' : 'Seçili dönemde / filtrede kayıt bulunamadı'}</b>
            <span>{records.length === 0 ? 'İlk kaydınızı ekleyin veya örnek CSV şablonunu indirip toplu aktarın.' : 'Üstten "Tümü" sekmesine geçerek diğer aylardaki kayıtları görebilirsiniz.'}</span>
            {records.length === 0 && <button className="text-btn" onClick={openCreateModal}>İlk kaydı ekle <ArrowUpRight size={14} /></button>}
          </div>
        ) : (
          <div className="record-table">
            <div className="record-head"><span>Tür / Kalem</span><span>Dönem</span><span>Birim</span><span>Tutar</span><span>İşlem</span></div>
            {filteredRecords.map(record => (
              <div className="record-row" key={record.id}>
                <div><b>{record.category}</b><small>{record.kind} · {record.source}</small></div>
                <span>{record.month}</span>
                <span>{record.unit}</span>
                <strong className={record.kind === 'Gelir' ? 'positive' : ''}>₺ {record.amount.toLocaleString('tr-TR')}</strong>
                <div className="record-actions">
                  <button className="icon-btn" aria-label="Kaydı düzenle" onClick={() => openEditModal(record)}><Edit3 size={15} /></button>
                  <button className="icon-btn danger" aria-label="Kaydı iptal et" onClick={() => { setVoidTarget(record); setVoidReason('') }}><Trash2 size={15} /></button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {formOpen && (
        <div className="modal-backdrop">
          <form className="setup-modal record-form" onSubmit={submit}>
            <button type="button" className="modal-close icon-btn" onClick={() => setFormOpen(false)}><X size={18} /></button>
            <div className="setup-icon"><WalletCards size={23} /></div>
            <p className="eyebrow">{editingId ? 'KAYIT DÜZENLEME' : 'YENİ FİNANSAL KAYIT'}</p>
            <h2>{editingId ? 'Finansal kaydı güncelle' : 'Aylık kayıt ekle'}</h2>
            <p className="setup-copy">Gelir veya gider kalemini seçin. Listede bulunmayan bir kalem için Diğer seçeneğini kullanabilirsiniz.</p>
            <label>
              Olay türü
              <select value={kind} onChange={e => { const next = e.target.value; setKind(next); setCategory(next === 'Gelir' ? incomeCategories[0] : expenseCategories[0]); setCustomCategory('') }}>
                <option>Gider</option>
                <option>Gelir</option>
              </select>
            </label>
            <label>
              Gelir / gider kalemi
              <select value={category} onChange={e => { setCategory(e.target.value); if (e.target.value !== 'Diğer') setCustomCategory('') }}>
                {(kind === 'Gelir' ? incomeCategories : expenseCategories).map(item => <option key={item}>{item}</option>)}
              </select>
            </label>
            {category === 'Diğer' && (
              <label>Yeni kalem adı<input value={customCategory} onChange={e => setCustomCategory(e.target.value)} placeholder="Kalem adını yazın" autoFocus required /></label>
            )}
            <label>Tutar (TL)<input type="number" min="0.01" step="0.01" value={amount} onChange={e => setAmount(e.target.value)} placeholder="0,00" required /></label>
            <label>
              Dönem
              <select value={month} onChange={e => setMonth(e.target.value)}>
                {yearMonths.map(item => <option key={item}>{item}</option>)}
              </select>
            </label>
            <label>
              Ölçüm esası
              <select value={measurementBasis} onChange={e => setMeasurementBasis(e.target.value)}>
                <option value="accrual">Tahakkuk esası</option>
                <option value="cash">Nakit / tahsilat esası</option>
              </select>
            </label>
            <label>Birim / maliyet merkezi<input value={unit} onChange={e => setUnit(e.target.value)} required /></label>
            <button className="primary setup-save" disabled={saving || !selectedCategory}>
              <CheckCircle2 size={17} /> {editingId ? 'Değişiklikleri kaydet' : 'Kaydı oluştur'}
            </button>
          </form>
        </div>
      )}

      {voidTarget && (
        <div className="modal-backdrop">
          <form className="setup-modal" onSubmit={confirmVoid}>
            <button type="button" className="modal-close icon-btn" onClick={() => setVoidTarget(null)}><X size={18} /></button>
            <div className="setup-icon"><AlertTriangle size={23} /></div>
            <p className="eyebrow">GEREKÇELİ İPTAL (VOID)</p>
            <h2>Kaydı iptal et</h2>
            <p className="setup-copy">
              <b>{voidTarget.category}</b> ({voidTarget.month} · ₺ {voidTarget.amount.toLocaleString('tr-TR')}) kaydı silinmez, revizyon geçmişi korunarak iptal edilir.
            </p>
            <label>
              İptal gerekçesi (en az 5 karakter)
              <input value={voidReason} onChange={e => setVoidReason(e.target.value)} placeholder="Örn. Hatalı tutar girişi nedeniyle düzeltme" minLength={5} required autoFocus />
            </label>
            <button className="primary setup-save" disabled={saving || voidReason.trim().length < 5}>
              <Trash2 size={16} /> Kaydı gerekçeli iptal et
            </button>
          </form>
        </div>
      )}
    </>
  )
}

function BudgetPage({ institution, records, budgets, addBudgetItem, removeBudgetItem, range, setRange, fiscalYear, monthIndex, notify }) {
  const yearMonths = getMonthsForYear(fiscalYear)
  const [category, setCategory] = useState('Elektrik')
  const [amount, setAmount] = useState('')
  const [month, setMonth] = useState(yearMonths[monthIndex] || yearMonths[0])

  useEffect(() => {
    setMonth(yearMonths[monthIndex] || yearMonths[0])
  }, [fiscalYear, monthIndex])

  const allowedMonths = getAllowedMonths(range, fiscalYear, monthIndex)
  const periodLabel = getPeriodHeading(range, fiscalYear, monthIndex)
  const actuals = records.filter(r => r.kind === 'Gider' && allowedMonths.includes(r.month))
  const budgetItems = budgets.filter(b => allowedMonths.includes(b.month))
  const budgetTotal = budgetItems.reduce((s, b) => s + b.amount, 0)
  const actualTotal = actuals.reduce((s, r) => s + r.amount, 0)
  const variance = actualTotal - budgetTotal

  const categoryComparison = useMemo(() => {
    const names = [...new Set([...budgetItems.map(b => b.category), ...actuals.map(a => a.category)])]
    return names.map(name => {
      const planned = budgetItems.filter(b => b.category === name).reduce((s, b) => s + b.amount, 0)
      const spent = actuals.filter(a => a.category === name).reduce((s, a) => s + a.amount, 0)
      const pct = planned > 0 ? (spent / planned) * 100 : (spent > 0 ? 100 : 0)
      return { name, planned, spent, pct }
    }).sort((a, b) => b.spent - a.spent)
  }, [budgetItems, actuals])

  const save = async e => {
    e.preventDefault()
    if (!amount || Number(amount) <= 0) return
    const ok = await addBudgetItem({ category, amount: Number(amount), month })
    if (ok) setAmount('')
  }

  const handleBudgetPdf = () => {
    exportExecutivePdf({
      title: 'Bütçe ve Gerçekleşen Raporu',
      subtitle: `Dönem: ${periodLabel} (${range})`,
      institution,
      metrics: [
        { label: 'Planlanan Bütçe', value: `₺ ${budgetTotal.toLocaleString('tr-TR')}` },
        { label: 'Gerçekleşen Gider', value: `₺ ${actualTotal.toLocaleString('tr-TR')}` },
        { label: 'Sapma', value: `₺ ${variance.toLocaleString('tr-TR')}` },
        { label: 'Gerçekleşme Oranı', value: budgetTotal ? `%${(actualTotal / budgetTotal * 100).toFixed(1)}` : '-' },
      ],
      sections: [
        {
          title: 'Kalem Bazlı Bütçe Karşılaştırması',
          columns: ['Gider Kalemi', 'Planlanan (TL)', 'Gerçekleşen (TL)', 'Sapma (TL)', 'Oran'],
          rows: categoryComparison.map(c => [c.name, `₺ ${c.planned.toLocaleString('tr-TR')}`, `₺ ${c.spent.toLocaleString('tr-TR')}`, `₺ ${(c.spent - c.planned).toLocaleString('tr-TR')}`, c.planned ? `%${c.pct.toFixed(1)}` : '-']),
        },
      ],
    })
  }

  return (
    <>
      <div className="report-toolbar">
        <div><p className="eyebrow">BÜTÇE-GERÇEKLEŞEN · {periodLabel}</p><h2>{range} karşılaştırması</h2></div>
        <div className="range-tabs">
          {['Aylık', '3 Aylık', '6 Aylık', 'Yıllık'].map(x => (
            <button key={x} className={range === x ? 'range-tab active' : 'range-tab'} onClick={() => setRange(x)}>{x}</button>
          ))}
          <button className="outline" onClick={async () => {
              try { await exportBudgetExcel({ institution, budgets: budgetItems, records: actuals, periodLabel }); notify('Bütçe Excel (.xlsx) indirildi') }
              catch { notify('Excel hazırlanamadı. Bağlantınızı kontrol edip tekrar deneyin.') }
            }}><FileSpreadsheet size={15} /> Excel</button>
          <button className="outline" onClick={handleBudgetPdf}><Printer size={15} /> PDF</button>
        </div>
      </div>

      <section className="report-metrics">
        <Metric label="Bütçe" value={budgetTotal ? `₺ ${budgetTotal.toLocaleString('tr-TR')}` : 'Bütçe girilmedi'} change={`${budgetItems.length} kalem`} warning={!budgetTotal} />
        <Metric label="Gerçekleşen gider" value={`₺ ${actualTotal.toLocaleString('tr-TR')}`} change={`${actuals.length} kayıt`} up={false} />
        <Metric label="Sapma" value={budgetTotal ? `₺ ${variance.toLocaleString('tr-TR')}` : 'Hesaplanamaz'} change={budgetTotal ? (variance > 0 ? 'Bütçe aşıldı' : 'Bütçe içinde') : 'Bütçe verisi gerekli'} warning={budgetTotal > 0 && variance > 0} up={variance <= 0} />
        <Metric label="Gerçekleşme" value={budgetTotal ? `%${(actualTotal / budgetTotal * 100).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}` : 'Hesaplanamaz'} change="Gerçekleşen / bütçe" warning={!budgetTotal || actualTotal>budgetTotal} />
      </section>
      {budgetTotal>0&&<div className="plan-track"><b>{actualTotal>budgetTotal?'Bütçe aşımı':'Kalan bütçe'} · {Math.abs(actualTotal-budgetTotal).toLocaleString('tr-TR',{style:'currency',currency:'TRY'})}</b><progress aria-label="Bütçe kullanımı" max={budgetTotal} value={Math.min(actualTotal,budgetTotal)} className={actualTotal>budgetTotal?'over':''}/></div>}

      <div className="report-grid">
        <section className="panel">
          <div className="panel-head"><div><p className="eyebrow">BÜTÇE KALEMLERİ</p><h2>Gider planı ekle</h2></div></div>
          <form className="budget-form" onSubmit={save}>
            <label>Gider kalemi<select value={category} onChange={e => setCategory(e.target.value)}>{expenseCategories.map(x => <option key={x}>{x}</option>)}</select></label>
            <label>Dönem<select value={month} onChange={e => setMonth(e.target.value)}>{yearMonths.map(m => <option key={m}>{m}</option>)}</select></label>
            <label>Aylık bütçe (TL)<input type="number" min="0.01" step="0.01" value={amount} onChange={e => setAmount(e.target.value)} placeholder="0,00" required /></label>
            <button className="primary"><Plus size={16} /> Bütçeyi kaydet</button>
          </form>
          {budgetItems.length > 0 && (
            <div className="record-table">
              <div className="record-head"><span>Kalem</span><span>Dönem</span><span>Tür</span><span>Bütçe</span><span>Sil</span></div>
              {budgetItems.map(b => (
                <div className="record-row" key={b.id}>
                  <div><b>{b.category}</b><small>Sunucu bütçe kaydı</small></div>
                  <span>{b.month}</span>
                  <span>Gider</span>
                  <strong>₺ {b.amount.toLocaleString('tr-TR')}</strong>
                  <div className="record-actions">
                    <button className="icon-btn danger" aria-label="Bütçeyi sil" onClick={() => removeBudgetItem(b.id)}><Trash2 size={15} /></button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="panel report-alerts">
          <div className="panel-head"><div><p className="eyebrow">KALEM BAZLI KULLANIM</p><h2>Bütçe gerçekleşme oranları</h2></div></div>
          {!budgetTotal ? (
            <div className="alert-row neutral"><AlertTriangle size={16} /><span>Bütçe tutarı girilmediği için sapma hesaplanmıyor. Bütçe yokluğu sıfır bütçe kabul edilmez.</span></div>
          ) : variance > 0 ? (
            <div className="alert-row danger-alert"><AlertTriangle size={16} /><span>Giderler bütçeyi ₺ {variance.toLocaleString('tr-TR')} aştı.</span></div>
          ) : (
            <div className="alert-row good-alert"><CheckCircle2 size={16} /><span>Gerçekleşen gider toplam bütçe sınırları içinde.</span></div>
          )}
          <div style={{ marginTop: 8 }}>
            {categoryComparison.map(c => (
              <div className="budget-cat-row" key={c.name}>
                <div className="budget-cat-top">
                  <b>{c.name}</b>
                  <span>₺ {c.spent.toLocaleString('tr-TR')} / {c.planned ? `₺ ${c.planned.toLocaleString('tr-TR')}` : 'Bütçe yok'}</span>
                </div>
                <div className="budget-progress">
                  <i className={c.planned > 0 && c.pct > 100 ? 'over' : c.pct >= 80 ? 'warn' : 'ok'} style={{ width: `${Math.min(100, c.pct)}%` }} />
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </>
  )
}

function AuditPage({ institution, workspaceId, auditRuns, onRunsChanged, notify, openNewTrigger, userDisplayName }) {
  const [selectedRunId, setSelectedRunId] = useState(auditRuns[0]?.id || '')
  const [newRunOpen, setNewRunOpen] = useState(false)
  const [department, setDepartment] = useState('Kalite Yönetim Birimi')
  const [scope, setScope] = useState('Dönemsel iç denetim')
  const [fieldworkDate, setFieldworkDate] = useState(new Date().toISOString().slice(0, 10))
  const [inspectorLabel, setInspectorLabel] = useState(userDisplayName || 'Denetçi')
  const [runSourceId, setRunSourceId] = useState('all')
  const [source, setSource] = useState('all')
  const [answerFilter, setAnswerFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [answers, setAnswers] = useState({})
  const [loadingDetails, setLoadingDetails] = useState(false)
  const [checkedRuns, setCheckedRuns] = useState([])
  const [deleteConfirm, setDeleteConfirm] = useState(null)
  const [deleting, setDeleting] = useState(false)

  useEffect(() => {
    if (openNewTrigger > 0) setNewRunOpen(true)
  }, [openNewTrigger])

  useEffect(() => {
    if (!auditRuns.length) {
      setSelectedRunId('')
      setCheckedRuns([])
      return
    }
    if (!selectedRunId || !auditRuns.some(r => r.id === selectedRunId)) {
      setSelectedRunId(auditRuns[0].id)
    }
    setCheckedRuns(prev => prev.filter(id => auditRuns.some(r => r.id === id)))
  }, [auditRuns, selectedRunId])

  const toggleRunCheck = id => {
    setCheckedRuns(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]))
  }

  const toggleAllRuns = () => {
    if (checkedRuns.length === auditRuns.length) setCheckedRuns([])
    else setCheckedRuns(auditRuns.map(r => r.id))
  }

  const executeDeleteRuns = async () => {
    if (!workspaceId || !deleteConfirm?.ids?.length || deleting) return
    setDeleting(true)
    try {
      if (deleteConfirm.ids.length === 1) {
        await deleteAudit(workspaceId, deleteConfirm.ids[0])
      } else {
        await bulkDeleteAudits(workspaceId, deleteConfirm.ids)
      }
      const deletedSet = new Set(deleteConfirm.ids)
      setCheckedRuns(prev => prev.filter(id => !deletedSet.has(id)))
      if (deletedSet.has(selectedRunId)) setSelectedRunId('')
      setDeleteConfirm(null)
      await onRunsChanged()
      notify(deleteConfirm.ids.length === 1 ? 'Denetim arşivlendi; yanıtlar ve bulgular korundu.' : `${deleteConfirm.ids.length} denetim arşivlendi; veriler korundu.`)
    } catch (err) {
      notify(messageFor(err))
    } finally {
      setDeleting(false)
    }
  }

  useEffect(() => {
    if (!workspaceId || !selectedRunId) { setAnswers({}); return }
    let alive = true
    setLoadingDetails(true)
    getAuditDetails(workspaceId, selectedRunId)
      .then(data => {
        if (!alive) return
        const map = {}
        const findingByQ = {}
        for (const f of data.findings || []) findingByQ[f.source_question_id] = f
        for (const a of data.answers || []) {
          const f = findingByQ[a.source_question_id]
          map[a.source_question_id] = {
            answer: a.answer,
            answerMeaning: a.answer_meaning,
            reason: a.ud_reason || '',
            finding: f?.finding_text || '',
            owner: f?.owner_label || '',
            due: f?.due_date || '',
            action: f?.action_text || '',
            recheck: f?.recheck_due_date || '',
            findingId: f?.id, findingStatus: f?.status,
          }
        }
        setAnswers(map)
      })
      .catch(err => notify(messageFor(err)))
      .finally(() => { if (alive) setLoadingDetails(false) })
    return () => { alive = false }
  }, [workspaceId, selectedRunId])

  const selectedRun = auditRuns.find(r => r.id === selectedRunId)

  const handleCreateRun = async e => {
    e.preventDefault()
    if (!workspaceId) return
    try {
      const created = await createAudit(workspaceId, { sourceId: runSourceId, department, scope, fieldworkDate, inspectorLabel })
      await onRunsChanged()
      setSelectedRunId(created.id)
      setNewRunOpen(false)
      notify('Yeni denetim oturumu oluşturuldu')
    } catch (err) {
      notify(messageFor(err))
    }
  }

  const persistAnswer = async (question, nextValue) => {
    if (!workspaceId || !selectedRunId) {
      notify('Yanıtı sunucuya kaydetmek için önce bir denetim oturumu başlatın.')
      return false
    }
    if (nextValue.answer === 'UD' && (!nextValue.reason || nextValue.reason.trim().length < 3)) return false
    try {
      const saved = await saveAuditAnswer(workspaceId, selectedRunId, {
        sourceQuestionId: question.id,
        answer: nextValue.answer,
        answerMeaning: question.answerMeaning || 'compliance',
        udReason: nextValue.answer === 'UD' ? nextValue.reason : undefined,
        finding: nextValue.answer === 'Hayır' && nextValue.finding?.trim().length >= 3 ? {
          findingText: nextValue.finding.trim(),
          ownerLabel: nextValue.owner?.trim() || 'Atanmadı',
          dueDate: nextValue.due || undefined,
          actionText: nextValue.action?.trim() || undefined,
          recheckDueDate: nextValue.recheck || undefined,
        } : undefined,
      })
      setAnswers(curr => ({ ...curr, [question.id]: { ...nextValue,
        findingId: saved.finding?.id || nextValue.findingId,
        findingStatus: saved.finding?.status || nextValue.findingStatus,
      } }))
      await onRunsChanged()
      return true
    } catch (err) {
      notify(messageFor(err))
      return false
    }
  }

  const scopedQuestions = questionsForRun(auditQuestionData.questions, selectedRun)
  const summary = auditSummary(answers, scopedQuestions)
  const { yes: yesCount, no: noCount, score: complianceScore, answered } = summary
  const isClosed = selectedRun?.status === 'closed'
  const finishRun = async () => {
    try { await closeAudit(workspaceId, selectedRunId); await onRunsChanged(); notify('Denetim kapatıldı; kayıtlar korundu.') }
    catch (error) { notify(messageFor(error)) }
  }
  const finishFinding = async (question, value) => {
    if (!value.findingId) { notify('Önce bulguyu kaydedin.'); return false }
    try {
      await recheckFinding(workspaceId, value.findingId, {
        actionText: value.action, recheckEvidenceReference: value.recheckEvidence,
        recheckedByLabel: userDisplayName || 'Denetçi', recheckResult: 'passed',
      })
      setAnswers(curr => ({ ...curr, [question.id]: { ...value, findingStatus: 'closed' } }))
      await onRunsChanged(); notify('Tekrar kontrol kaydedildi ve bulgu kapatıldı.'); return true
    } catch (error) { notify(messageFor(error)); return false }
  }

  const questions = scopedQuestions.filter(q => {
    const a = answers[q.id]?.answer
    const matchSource = source === 'all' || q.sourceId === source
    const matchSearch = !search || `${q.code} ${q.text}`.toLocaleLowerCase('tr-TR').includes(search.toLocaleLowerCase('tr-TR'))
    const matchStatus = answerFilter === 'all' ? true : answerFilter === 'unanswered' ? !a : a === answerFilter
    return matchSource && matchSearch && matchStatus
  })

  const groups = auditQuestionData.criteria.filter(group =>
    (source === 'all' || group.sourceId === source) &&
    group.questionIds.some(id => questions.some(q => q.id === id))
  )

  const handleAuditPdf = () => {
    const answeredRows = scopedQuestions
      .filter(q => answers[q.id]?.answer)
      .map(q => {
        const a = answers[q.id]
        return [q.code, q.text, a.answer, a.finding || a.reason || '-', a.owner || '-', a.due || '-']
      })
    exportExecutivePdf({
      title: 'Kalite ve Denetim Raporu',
      subtitle: selectedRun ? `${selectedRun.department} · ${selectedRun.scope} (${selectedRun.fieldwork_date})` : 'Denetim Özeti',
      institution,
      metrics: [
        { label: 'Uyum Skoru', value: complianceScore !== null ? `%${Math.round(complianceScore)}` : '-' },
        { label: 'Yanıtlanan', value: `${answered} / ${scopedQuestions.length}` },
        { label: 'Evet / Uyumlu', value: String(yesCount) },
        { label: 'Hayır / Bulgu', value: String(noCount) },
      ],
      sections: [
        {
          title: 'Yanıtlanan Denetim Soruları ve Bulgular',
          columns: ['Kod', 'Soru', 'Yanıt', 'Bulgu / Gerekçe', 'Sorumlu', 'Termin'],
          rows: answeredRows,
        },
      ],
    })
  }

  return (
    <>
      <div className="audit-summary">
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <ComplianceGauge score={complianceScore} answered={answered} total={scopedQuestions.length} />
        </div>
        <div><span>Aktif denetim oturumu</span><b>{auditRuns.length}</b></div>
        <div><span>Evet / Uyumlu</span><b className="positive">{yesCount}</b></div>
        <div><span>Hayır · İnceleme gerekli</span><b className={noCount ? 'negative' : 'warning-text'}>{noCount}</b></div>
      </div>

      <section className="panel audit-workspace">
        <div className="audit-intro">
          <div>
            <p className="eyebrow">SUNUCU BAĞLANTILI KONTROL LİSTESİ</p>
            <h2>Denetim ve Kalite</h2>
            <p>Yanıtlar ve bulgular doğrudan sunucudaki PostgreSQL veritabanına kaydedilir.</p>
          </div>
          <div className="data-actions">
            <button className="outline" disabled={!selectedRunId} onClick={async () => {
              try { await exportAuditExcel({ institution, run: selectedRun, answers, questions: auditQuestionData.questions }); notify('Denetim Excel (.xlsx) indirildi') }
              catch { notify('Excel hazırlanamadı. Bağlantınızı kontrol edip tekrar deneyin.') }
            }}><FileSpreadsheet size={15} /> Excel</button>
            <button className="outline" disabled={!selectedRunId} onClick={handleAuditPdf}><Printer size={15} /> PDF</button>
            <button className="outline" disabled={!selectedRunId || isClosed || loadingDetails} onClick={finishRun}>{isClosed ? 'Denetim kapalı' : 'Denetimi kapat'}</button>
            <button className="primary" onClick={() => setNewRunOpen(true)}><Plus size={16} /> Yeni denetim</button>
          </div>
        </div>

        <div className="audit-run-bar">
          <label>
            Aktif denetim oturumu
            <select value={selectedRunId} onChange={e => setSelectedRunId(e.target.value)} disabled={auditRuns.length === 0}>
              {auditRuns.length === 0 ? <option value="">Henüz denetim oturumu yok — yeni denetim başlatın</option> : auditRuns.map(run => (
                <option key={run.id} value={run.id}>
                  {run.department} · {run.scope} ({run.fieldwork_date}) — {run.answer_count || 0} yanıt
                </option>
              ))}
            </select>
          </label>
          {loadingDetails && <span className="pill amber">Yükleniyor…</span>}
        </div>

        {auditRuns.length > 0 && (
          <div style={{ margin: '12px 0 18px', border: '1px solid var(--border)', borderRadius: 10, padding: 12, background: 'var(--bg-subtle)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', paddingBottom: 10, borderBottom: '1px solid var(--border)' }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12, fontWeight: 700, cursor: 'pointer', color: 'var(--text)' }}>
                <input type="checkbox" checked={checkedRuns.length === auditRuns.length && auditRuns.length > 0} onChange={toggleAllRuns} />
                <span>Tüm denetim raporlarını seç ({auditRuns.length})</span>
              </label>
              <div className="data-actions">
                {checkedRuns.length > 0 && (
                  <button
                    type="button"
                    className="outline danger"
                    style={{ borderColor: 'var(--danger-border)', background: 'var(--danger-bg)' }}
                    onClick={() => setDeleteConfirm({ ids: [...checkedRuns], label: `${checkedRuns.length} adet seçili denetim raporu` })}
                  >
                    <Trash2 size={14} /> Seçilenleri arşivle ({checkedRuns.length})
                  </button>
                )}
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
              {auditRuns.map(run => {
                const isSelected = run.id === selectedRunId
                return (
                  <div
                    key={run.id}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', borderRadius: 8,
                      background: isSelected ? 'var(--bg-active)' : 'var(--bg-elevated)',
                      border: `1px solid ${isSelected ? 'var(--brand)' : 'var(--border)'}`,
                    }}
                  >
                    <input type="checkbox" checked={checkedRuns.includes(run.id)} onChange={() => toggleRunCheck(run.id)} aria-label={`${run.department} seç`} />
                    <button type="button" onClick={() => setSelectedRunId(run.id)} style={{ flex: 1, textAlign: 'left', minWidth: 0 }}>
                      <b style={{ display: 'block', fontSize: 13, color: 'var(--text)' }}>{run.department} · {run.scope}</b>
                      <small style={{ color: 'var(--text-muted)', fontSize: 11 }}>
                        {run.fieldwork_date} · {run.inspector_label} · {run.answer_count || 0} yanıt · {run.open_findings_count || 0} açık bulgu
                      </small>
                    </button>
                    {isSelected && <span className="pill green">Aktif</span>}
                    <button
                      type="button"
                      className="icon-btn danger"
                      aria-label="Denetim raporunu arşivle"
                      title="Denetimi verileriyle birlikte arşivle"
                      onClick={() => setDeleteConfirm({ ids: [run.id], label: `${run.department} · ${run.scope} (${run.fieldwork_date})` })}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        <div className="audit-coverage">
          {auditQuestionData.sources.map(item => {
            const count = auditQuestionData.questions.filter(q => q.sourceId === item.id).length
            return (
              <div key={item.id}>
                <span>{item.name}</span>
                <b>{count} / {item.count}</b>
                <i style={{ width: `${Math.min(100, count / Math.max(1, item.count) * 100)}%` }} />
              </div>
            )
          })}
        </div>

        <div className="audit-filter">
          <label>
            Kaynak belge
            <select value={source} onChange={e => setSource(e.target.value)}>
              <option value="all">Denetim kapsamındaki tüm sorular ({scopedQuestions.length})</option>
              {auditQuestionData.sources.filter(item => scopedQuestions.some(q => q.sourceId === item.id)).map(item => {
                const count = auditQuestionData.questions.filter(q => q.sourceId === item.id).length
                return <option key={item.id} value={item.id}>{item.name} ({count} / {item.count})</option>
              })}
            </select>
          </label>
          <label>
            Yanıt durumu
            <select value={answerFilter} onChange={e => setAnswerFilter(e.target.value)}>
              <option value="all">Tümü ({questions.length})</option>
              <option value="unanswered">Yanıtlanmamış</option>
              <option value="Evet">Evet</option>
              <option value="Hayır">Hayır</option>
              <option value="UD">UD (Uygulanamaz)</option>
            </select>
          </label>
          <label>Ara<input value={search} onChange={e => setSearch(e.target.value)} placeholder="Ölçüt veya soru içinde ara" /></label>
        </div>

        {!selectedRunId ? (
          <div className="audit-empty">
            <ClipboardCheck size={26} />
            <b>Denetime başlamak için bir oturum oluşturun</b>
            <span>Sorulara vereceğiniz yanıtlar ve bulgular seçtiğiniz denetim oturumu altında sunucuda saklanır.</span>
            <button className="primary" onClick={() => setNewRunOpen(true)}><Plus size={15} /> İlk denetimi başlat</button>
          </div>
        ) : (
          <div className="criterion-groups">
            {groups.map(group => (
              <details key={group.id} className="criterion-group">
                <summary>
                  <b>{group.code}</b>
                  <span>{group.title}</span>
                  <small>{group.questionIds.filter(id => questions.some(q => q.id === id)).length} soru · {group.sourceName}</small>
                </summary>
                <div className="question-list">
                  {group.questionIds
                    .map(id => auditQuestionData.questions.find(q => q.id === id))
                    .filter(item => item && questions.some(q => q.id === item.id))
                    .map(item => (
                      <AuditQuestion
                        key={item.id}
                        item={item}
                        value={answers[item.id] || {}}
                        onSave={val => persistAnswer(item, val)}
                        onCloseFinding={val => finishFinding(item, val)}
                        disabled={isClosed || loadingDetails}
                        notify={notify}
                      />
                    ))}
                </div>
              </details>
            ))}
          </div>
        )}
      </section>

      {newRunOpen && (
        <div className="modal-backdrop">
          <form className="setup-modal" onSubmit={handleCreateRun}>
            <button type="button" className="modal-close icon-btn" onClick={() => setNewRunOpen(false)}><X size={18} /></button>
            <div className="setup-icon"><ClipboardCheck size={23} /></div>
            <p className="eyebrow">YENİ DENETİM OTURUMU</p>
            <h2>Denetim başlat</h2>
            <label>Birim / Bölüm<input value={department} onChange={e => setDepartment(e.target.value)} required /></label>
            <label>Kapsam<input value={scope} onChange={e => setScope(e.target.value)} required /></label>
            <label>Saha tarihi<input type="date" value={fieldworkDate} onChange={e => setFieldworkDate(e.target.value)} required /></label>
            <label>Denetçi<input value={inspectorLabel} onChange={e => setInspectorLabel(e.target.value)} required /></label>
            <label>
              Kaynak kapsamı
              <select value={runSourceId} onChange={e => setRunSourceId(e.target.value)}>
                <option value="all">Tüm kaynaklar</option>
                {auditQuestionData.sources.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            <button className="primary setup-save"><CheckCircle2 size={17} /> Denetimi oluştur</button>
          </form>
        </div>
      )}

      {deleteConfirm && (
        <div className="modal-backdrop" onClick={() => !deleting && setDeleteConfirm(null)}>
          <section className="setup-modal" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true">
            <button type="button" className="modal-close icon-btn" disabled={deleting} onClick={() => setDeleteConfirm(null)}><X size={18} /></button>
            <div className="setup-icon" style={{ background: 'var(--danger-bg)', color: 'var(--danger)' }}><AlertTriangle size={23} /></div>
            <p className="eyebrow">DENETİM ARŞİVLEME</p>
            <h2>Denetimi arşivlemek istiyor musunuz?</h2>
            <p className="setup-copy">
              <b>{deleteConfirm.label}</b> aktif listeden kaldırılır. Denetim, yanıtlar, bulgular ve işlem geçmişi korunur; veri dışa aktarımında yer alır.
            </p>
            <div className="data-actions" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="outline" disabled={deleting} onClick={() => setDeleteConfirm(null)}>Vazgeç</button>
              <button type="button" className="primary" style={{ background: '#dc2626' }} disabled={deleting} onClick={executeDeleteRuns}>
                <Trash2 size={15} /> {deleting ? 'Arşivleniyor…' : 'Arşivle'}
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  )
}

function AuditQuestion({ item, value, onSave, onCloseFinding, disabled, notify }) {
  const [local, setLocal] = useState(value)
  const [findingOpen, setFindingOpen] = useState(Boolean(value.finding))
  const [saving, setSaving] = useState(false)
  const statusQuestion = item.answerMeaning === 'finding-status'

  useEffect(() => { setLocal(value) }, [value])

  const save = async next => {
    if (saving || disabled) return false
    setSaving(true)
    try {
      const ok = await onSave(next)
      if (ok) { setLocal(next); notify('Yanıt sunucuya kaydedildi') }
      else setLocal(value)
      return ok
    } finally { setSaving(false) }
  }
  const choose = answer => {
    const next = {
      ...local,
      answer,
      answerMeaning: item.answerMeaning || 'compliance',
      reason: answer === 'UD' ? (local.reason || '') : '',
    }
    if (answer === 'UD') setLocal(next)
    else save(next)
  }

  return (
    <fieldset className="question-row" disabled={disabled || saving} style={{ border: 0, margin: 0, minWidth: 0 }}>
      <div className="question-copy">
        <b>{item.code}</b>
        <div style={{ flex: 1 }}>
          <span>{item.text}</span>
          <small className="question-source">{item.sourceName} · {item.sheet ? `${item.sheet}, satır ${item.row}` : `s.${item.page}`} · soru {item.order}</small>
          {statusQuestion && <small className="finding-hint"><AlertTriangle size={13} /> Durum sorusu: Hayır yanıtı otomatik uygunsuzluk oluşturmaz.</small>}
          {local.answer === 'UD' && (
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <input className="inline-reason" value={local.reason || ''} onChange={e => setLocal({ ...local, reason: e.target.value })} placeholder="Uygulanamaz gerekçesi (en az 3 karakter)" />
              <button type="button" className="outline" onClick={() => {
                if ((local.reason || '').trim().length < 3) { notify('UD gerekçesi en az 3 karakter olmalıdır.'); return }
                save(local)
              }}>Kaydet</button>
            </div>
          )}
          {local.answer === 'Hayır' && !statusQuestion && (
            <>
              <button type="button" className="text-btn finding-toggle" onClick={() => setFindingOpen(!findingOpen)}>
                {findingOpen ? 'Bulgu ayrıntısını gizle' : 'Bulgu ve aksiyon oluştur'}
              </button>
              {findingOpen && (
                <div className="finding-fields">
                  <input placeholder="Bulgu ve kanıt özeti (en az 3 karakter)" value={local.finding || ''} onChange={e => setLocal({ ...local, finding: e.target.value })} />
                  <input placeholder="Sorumlu adı / rolü" value={local.owner || ''} onChange={e => setLocal({ ...local, owner: e.target.value })} />
                  <label>Termin<input type="date" value={local.due || ''} onChange={e => setLocal({ ...local, due: e.target.value })} /></label>
                  <label>Tekrar kontrol<input type="date" value={local.recheck || ''} onChange={e => setLocal({ ...local, recheck: e.target.value })} /></label>
                  <input style={{ gridColumn: '1 / -1' }} placeholder="Düzeltici faaliyet / aksiyon" value={local.action || ''} onChange={e => setLocal({ ...local, action: e.target.value })} />
                  <div className="finding-save-row">
                    <button type="button" className="primary" onClick={() => {
                      if ((local.finding || '').trim().length < 3) { notify('Bulgu özeti en az 3 karakter olmalıdır.'); return }
                      save(local)
                    }}>Bulguyu kaydet</button>
                  </div>
                </div>
              )}
            </>
          )}
          {local.findingId && local.findingStatus !== 'closed' && (
            <div className="finding-fields">
              <span>Açık bulgu: {local.finding || 'Aksiyon ve tekrar kontrol bekleniyor'}</span>
              <input placeholder="Tamamlanan düzeltici faaliyet" value={local.action || ''} onChange={e => setLocal({ ...local, action: e.target.value })} />
              <input placeholder="Tekrar kontrol kanıtı / belge referansı (en az 3 karakter)" value={local.recheckEvidence || ''} onChange={e => setLocal({ ...local, recheckEvidence: e.target.value })} />
              <button type="button" className="outline" onClick={async () => {
                if ((local.action || '').trim().length < 3 || (local.recheckEvidence || '').trim().length < 3) { notify('Aksiyon ve tekrar kontrol kanıtı en az 3 karakter olmalıdır.'); return }
                setSaving(true)
                try { if (await onCloseFinding(local)) setLocal({ ...local, findingStatus: 'closed' }) } finally { setSaving(false) }
              }}>Tekrar kontrol başarılı · Bulguyu kapat</button>
            </div>
          )}
          {local.findingStatus === 'closed' && <span className="pill green">Bulgu kapatıldı</span>}
        </div>
      </div>
      <div className="answer-buttons">
        {['Evet', 'Hayır', 'UD'].map(answer => (
          <button key={answer} type="button" className={local.answer === answer ? `answer selected ${answer === 'Hayır' ? 'no' : answer === 'UD' ? 'ud' : 'yes'}` : 'answer'} onClick={() => choose(answer)}>
            {answer}
          </button>
        ))}
      </div>
    </fieldset>
  )
}

function ReportsPage({ institution, workspaceId, records, budgets, auditRuns, notify, range, setRange, fiscalYear, monthIndex, onExportAllExcel, onExportAllPdf }) {
  const [selectedAuditId, setSelectedAuditId] = useState('all')
  const [auditBusy, setAuditBusy] = useState(false)
  const allowedMonths = getAllowedMonths(range, fiscalYear, monthIndex)
  const periodRecords = records.filter(item => allowedMonths.includes(item.month))
  const periodBudgets = budgets.filter(item => allowedMonths.includes(item.month))
  const income = periodRecords.filter(item => item.kind === 'Gelir').reduce((sum, item) => sum + item.amount, 0)
  const expense = periodRecords.filter(item => item.kind === 'Gider').reduce((sum, item) => sum + item.amount, 0)
  const budgetTotal = periodBudgets.reduce((sum, item) => sum + item.amount, 0)
  const balance = income - expense
  const hasData = periodRecords.length > 0
  const periodLabel = getPeriodHeading(range, fiscalYear, monthIndex)

  const handleFinanceBudgetPdf = () => {
    const expenseNames = [...new Set([...periodBudgets.map(b => b.category), ...periodRecords.filter(r => r.kind === 'Gider').map(r => r.category)])]
    const budgetRows = expenseNames.map(name => {
      const planned = periodBudgets.filter(b => b.category === name).reduce((s, b) => s + b.amount, 0)
      const actual = periodRecords.filter(r => r.kind === 'Gider' && r.category === name).reduce((s, r) => s + r.amount, 0)
      return [name, `₺ ${planned.toLocaleString('tr-TR')}`, `₺ ${actual.toLocaleString('tr-TR')}`, `₺ ${(actual - planned).toLocaleString('tr-TR')}`, planned ? `%${((actual / planned) * 100).toFixed(1)}` : '-']
    })
    exportExecutivePdf({
      title: `Mali Rapor (Gelir-Gider ve Bütçe) — ${periodLabel}`,
      subtitle: `${range} mali performans ve bütçe-gerçekleşen raporu`,
      institution,
      metrics: [
        { label: 'Dönem Geliri', value: `₺ ${income.toLocaleString('tr-TR')}` },
        { label: 'Dönem Gideri', value: `₺ ${expense.toLocaleString('tr-TR')}` },
        { label: 'Faaliyet Dengesi', value: `₺ ${balance.toLocaleString('tr-TR')}` },
        { label: 'Planlanan Bütçe', value: budgetTotal ? `₺ ${budgetTotal.toLocaleString('tr-TR')}` : 'Girilmedi' },
      ],
      sections: [
        {
          title: `Gelir ve Gider Kayıtları (${periodRecords.length})`,
          columns: ['Dönem', 'Tür', 'Kalem', 'Birim', 'Tutar (TL)', 'Kaynak'],
          rows: periodRecords.map(r => [r.month, r.kind, r.category, r.unit, `₺ ${r.amount.toLocaleString('tr-TR')}`, r.source]),
        },
        {
          title: 'Bütçe - Gerçekleşen Karşılaştırması',
          columns: ['Gider Kalemi', 'Planlanan Bütçe (TL)', 'Gerçekleşen Gider (TL)', 'Sapma (TL)', 'Oran'],
          rows: budgetRows,
        },
      ],
    })
  }

  const handleAuditReportExport = async format => {
    if (!workspaceId || auditBusy) return
    setAuditBusy(true)
    try {
      if (selectedAuditId === 'all') {
        const payload = await exportWorkspaceData(workspaceId)
        if (format === 'excel') {
          await exportAllAuditsExcel({ institution, payload })
          notify('Denetim ve Kalite raporu (Excel .xlsx) indirildi')
        } else {
          const runs = payload.auditRuns || []
          const findings = payload.findings || []
          const answers = payload.auditAnswers || []
          exportExecutivePdf({
            title: 'Denetim ve Kalite Raporu (Tüm Oturumlar)',
            subtitle: `${runs.length} denetim oturumu · ${answers.length} yanıt · ${findings.length} bulgu`,
            institution,
            metrics: [
              { label: 'Denetim Oturumu', value: String(runs.length) },
              { label: 'Toplam Yanıt', value: String(answers.length) },
              { label: 'Açık Bulgu', value: String(findings.filter(f => f.status !== 'closed').length) },
              { label: 'Kapalı Bulgu', value: String(findings.filter(f => f.status === 'closed').length) },
            ],
            sections: [
              {
                title: `Denetim Oturumları (${runs.length})`,
                columns: ['Birim / Bölüm', 'Kapsam', 'Saha Tarihi', 'Denetçi', 'Durum'],
                rows: runs.map(r => [r.department, r.scope, r.fieldwork_date, r.inspector_label, r.status]),
              },
              {
                title: `Tespit Edilen Bulgular ve Aksiyonlar (${findings.length})`,
                columns: ['Soru ID', 'Bulgu', 'Sorumlu', 'Termin', 'Durum', 'Düzeltici Aksiyon'],
                rows: findings.map(f => [f.source_question_id, f.finding_text, f.owner_label, f.due_date, f.status, f.action_text || '-']),
              },
            ],
          })
        }
      } else {
        const details = await getAuditDetails(workspaceId, selectedAuditId)
        const map = {}
        const findingByQ = {}
        for (const f of details.findings || []) findingByQ[f.source_question_id] = f
        for (const a of details.answers || []) {
          const f = findingByQ[a.source_question_id]
          map[a.source_question_id] = {
            answer: a.answer,
            answerMeaning: a.answer_meaning,
            reason: a.ud_reason || '',
            finding: f?.finding_text || '',
            owner: f?.owner_label || '',
            due: f?.due_date || '',
            action: f?.action_text || '',
            recheck: f?.recheck_due_date || '',
          }
        }
        if (format === 'excel') {
          await exportAuditExcel({ institution, run: details.run, answers: map, questions: auditQuestionData.questions })
          notify('Seçili denetim raporu (Excel .xlsx) indirildi')
        } else {
          const runQuestions = questionsForRun(auditQuestionData.questions, details.run)
          const { yes, no, score, answered } = auditSummary(map, runQuestions)
          const answeredRows = runQuestions
            .filter(q => map[q.id]?.answer)
            .map(q => [q.code, q.text, map[q.id].answer, map[q.id].finding || map[q.id].reason || '-', map[q.id].owner || '-', map[q.id].due || '-'])
          exportExecutivePdf({
            title: `Denetim ve Kalite Raporu — ${details.run.department}`,
            subtitle: `${details.run.scope} · Saha Tarihi: ${details.run.fieldwork_date} · Denetçi: ${details.run.inspector_label}`,
            institution,
            metrics: [
              { label: 'Uyum Skoru', value: score === null ? '-' : `%${Math.round(score)}` },
              { label: 'Yanıtlanan Soru', value: `${answered} / ${runQuestions.length}` },
              { label: 'Evet / Uyumlu', value: String(yes) },
              { label: 'Hayır / Bulgu', value: String(no) },
            ],
            sections: [
              {
                title: 'Denetim Soruları ve Bulgular',
                columns: ['Kod', 'Soru', 'Yanıt', 'Bulgu / Gerekçe', 'Sorumlu', 'Termin'],
                rows: answeredRows,
              },
            ],
          })
        }
      }
    } catch (err) {
      notify(messageFor(err))
    } finally {
      setAuditBusy(false)
    }
  }

  return (
    <>
      <div className="report-toolbar">
        <div><p className="eyebrow">AYRI RAPORLAMA MERKEZİ</p><h2>{periodLabel}</h2></div>
        <div className="range-tabs">
          {['Aylık', '3 Aylık', '6 Aylık', 'Yıllık'].map(item => (
            <button key={item} className={range === item ? 'range-tab active' : 'range-tab'} onClick={() => setRange(item)}>{item}</button>
          ))}
        </div>
      </div>

      <div className="settings-grid" style={{ marginBottom: 18 }}>
        <section className="panel">
          <div className="panel-head">
            <div><p className="eyebrow">MALİ RAPORLAMA</p><h2>Gelir-Gider & Bütçe Raporu</h2></div>
            <span className="pill green">{periodLabel}</span>
          </div>
          <p className="settings-description" style={{ marginTop: 6 }}>
            Yalnızca seçili dönemin gelir-gider hareketlerini ve bütçe-gerçekleşen karşılaştırmasını içerir (denetim verileri karışmaz).
          </p>
          <div className="data-actions">
            <button className="primary" onClick={handleFinanceBudgetPdf}><Printer size={15} /> Gelir-Gider & Bütçe (PDF)</button>
            <button className="outline" onClick={async () => {
              try { await exportFinanceAndBudgetExcel({ institution, records: periodRecords, budgets: periodBudgets, periodLabel }); notify('Mali Rapor (Excel .xlsx) indirildi') }
              catch { notify('Excel hazırlanamadı. Bağlantınızı kontrol edip tekrar deneyin.') }
            }}><FileSpreadsheet size={15} /> Gelir-Gider & Bütçe (Excel)</button>
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <div><p className="eyebrow">KALİTE & DENETİM RAPORLAMA</p><h2>Denetim ve Kalite Raporu</h2></div>
            <span className="pill amber">{auditRuns.length} oturum</span>
          </div>
          <p className="settings-description" style={{ marginTop: 6, marginBottom: 10 }}>
            Yalnızca denetim oturumları, uyum skoru, yanıtlanan sorular ve açık bulguları içerir (mali veriler karışmaz).
          </p>
          <div style={{ marginBottom: 12 }}>
            <select className="kind-filter" style={{ width: '100%' }} value={selectedAuditId} onChange={e => setSelectedAuditId(e.target.value)}>
              <option value="all">Tüm denetim oturumları ({auditRuns.length})</option>
              {auditRuns.map(run => (
                <option key={run.id} value={run.id}>{run.department} · {run.scope} ({run.fieldwork_date})</option>
              ))}
            </select>
          </div>
          <div className="data-actions">
            <button className="primary" disabled={auditBusy} onClick={() => handleAuditReportExport('pdf')}><Printer size={15} /> Denetim ve Kalite (PDF)</button>
            <button className="outline" disabled={auditBusy} onClick={() => handleAuditReportExport('excel')}><FileSpreadsheet size={15} /> Denetim ve Kalite (Excel)</button>
          </div>
        </section>
      </div>

      {!hasData && (
        <div className="report-empty">
          <FileText size={22} />
          <b>Dönem mali grafiği için veri gerekli</b>
          <span>Gelir-Gider bölümünden kayıt eklediğinizde aşağıdaki dönem özeti otomatik hesaplanır.</span>
        </div>
      )}

      <section className="report-metrics">
        <Metric label="Dönem geliri" value={`₺ ${income.toLocaleString('tr-TR')}`} change={hasData ? 'Kayıtlardan hesaplandı' : 'Veri yok'} up />
        <Metric label="Dönem gideri" value={`₺ ${expense.toLocaleString('tr-TR')}`} change={hasData ? `${periodRecords.filter(i => i.kind === 'Gider').length} kayıt` : 'Veri yok'} up={false} />
        <Metric label="Faaliyet dengesi" value={`₺ ${balance.toLocaleString('tr-TR')}`} change={balance===0?'Dengede':balance>0?'Gelir fazlası':'Gider fazlası'} up={balance >= 0} />
        <Metric label="Gelir / gider" value={expense ? `${(income / expense * 100).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}%` : 'Hesaplanamaz'} change={expense ? 'Dönem oranı' : 'Gider paydası yok'} warning={!expense} />
      </section>

      <div className="report-grid">
        <section className="panel report-chart">
          <div className="panel-head"><div><p className="eyebrow">KARŞILAŞTIRMA</p><h2>Gelir ve gider dağılımı</h2></div><span className="report-source">Kaynak: Gelir-Gider</span></div>
          <div className="comparison-chart">
            <div className="comparison-bar income" style={{ height: `${Math.max(8, Math.min(100, income ? income / Math.max(income, expense, 1) * 100 : 8))}%` }}>
              <b>₺ {income.toLocaleString('tr-TR')}</b><span>Gelir</span>
            </div>
            <div className="comparison-bar expense" style={{ height: `${Math.max(8, Math.min(100, expense ? expense / Math.max(income, expense, 1) * 100 : 8))}%` }}>
              <b>₺ {expense.toLocaleString('tr-TR')}</b><span>Gider</span>
            </div>
          </div>
        </section>

        <section className="panel report-alerts">
          <div className="panel-head"><div><p className="eyebrow">BİRLEŞİK ARŞİV (İSTEĞE BAĞLI)</p><h2>Tam Kurum Paketi</h2></div></div>
          <div className="alert-row neutral"><Database size={16} /><span>{periodRecords.length} finansal kayıt, {periodBudgets.length} bütçe kalemi ve {auditRuns.length} denetim oturumu mevcut.</span></div>
          <p className="settings-description" style={{ margin: '10px 0 14px' }}>
            İsterseniz tüm modülleri tek bir arşiv dosyasında da dışa aktarabilirsiniz:
          </p>
          <div className="data-actions">
            <button className="outline" onClick={onExportAllPdf}><Printer size={15} /> Tam Paket (PDF)</button>
            <button className="outline" onClick={onExportAllExcel}><FileSpreadsheet size={15} /> Tam Paket (Excel)</button>
          </div>
        </section>
      </div>
    </>
  )
}

const accessText={active:'Aktif',disabled:'Erişim kapalı',expired:'Parola süresi doldu',temporary:'Geçici parola',none:'Hesap yok'}
function StaffPage({ workspaceId, notify }) {
  const [directory,setDirectory]=useState([])
  const [archived,showArchive]=useState(false)
  const [confirmArchive,askArchive]=useState(false)
  const [revision,refresh]=useState(0)
  const [failed,setFailed]=useState(false)
  const staff=directory.filter(row=>!!row.archived_at===archived)

  const inputRef = React.useRef(null)
  const [preview, setPreview] = useState([])
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(null)
  const [ended,setEnded]=useState([])
  const [ending,setEnding]=useState(null)
  const [loaded,setLoaded]=useState(false)
  const [assignments, setAssignments] = useState([])
  const [dutyOpen, setDutyOpen] = useState(false)
  const [passwordOpen, setPasswordOpen] = useState(false)
  const [duty, setDuty] = useState({ key: 'mutemet', label: 'Mutemet' })
  const [single, setSingle] = useState({ firstName: '', surname: '', email: '', title: '', department: '', phone: '', employeeCode: '', password: '' })

  useEffect(()=>{
    if(!workspaceId||selected)return
    let current=true
    staffDirectory(workspaceId).then(rows=>{if(current){setDirectory(rows);setFailed(false)}})
      .catch(()=>{if(current)setFailed(true)})
    return ()=>{current=false}
  },[workspaceId,revision,selected])
  async function toggleArchive(){
    if(busy||!selected)return
    setBusy(true)
    try{
      const saved=await changeStaffArchive(workspaceId,selected)
      setDirectory(rows=>rows.map(row=>row.id===saved.id?{...row,...saved,has_duty:false,access_state:row.access_state==='none'?'none':'disabled'}:row))
      notify(saved.archived_at?'Personel arşivlendi.':'Personel kadroya geri alındı. Erişim açılmadı.')
    }catch(e){notify(e.status===409?'Kayıt değişti. Listeyi kontrol edin.':messageFor(e))}
    finally{setBusy(false);askArchive(false);setSelected(null)}
  }
  const importVersion = React.useRef(0)
  const downloadTemplate = async () => {
    try {
      const XLSX = await import('xlsx')
      const wb = XLSX.utils.book_new()
      const rows = [{ Ad: 'Ayşe', Soyad: 'Yılmaz', Eposta: 'ayse@example.com', Unvan: 'Hemşire', Birim: 'Acil Servis', Telefon: '', SicilNo: '' }]
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Personel')
      XLSX.writeFile(wb, 'personel-yukleme-sablonu.xlsx')
    } catch { notify('Personel şablonu hazırlanamadı. Lütfen tekrar deneyin.') }
  }

  const readFile = event => {
    const file = event.target.files?.[0]
    if (!file) return
    const version = ++importVersion.current
    event.target.value = ''
    setPreview([])
    const reader = new FileReader()
    reader.onerror = () => { if (version === importVersion.current) notify('Dosya okunamadı') }
    reader.onload = async e => {
      try {
        const XLSX = await import('xlsx')
        if (version !== importVersion.current) return
        const workbook = XLSX.read(e.target.result, { type: 'array' })
        const rows = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { defval: '' })
        setPreview(rows.map(row => ({ firstName: row.Ad || row.ad || row.firstName || '', surname: row.Soyad || row.soyad || row.surname || '', title: row.Unvan || row.unvan || row.title || '', department: row.Birim || row.birim || row.department || '', email: row.Eposta || row.eposta || row.email || '', phone: row.Telefon || row.telefon || row.phone || '', employeeCode: row.SicilNo || row.sicilNo || row.employeeCode || '', nationalId: row.TCNo || row.tcNo || row.nationalId || '' })))
      } catch { notify('Excel dosyası okunamadı') }
    }
    reader.readAsArrayBuffer(file)
  }

  const upload = async () => {
    if (!preview.length || busy) return
    setBusy(true)
    try {
      const result = await addPersonnelBulk(workspaceId, preview)
      showArchive(false);refresh(n=>n+1)
      setPreview([])
      if (inputRef.current) inputRef.current.value = ''
      notify(`${result.count} personel kaydı işlendi`)
    } catch (error) { notify(messageFor(error)) } finally { setBusy(false) }
  }

  const addSingle = async event => {
    event.preventDefault()
    setBusy(true)
    try {
      const result = await addPersonnel(workspaceId, single)
      showArchive(false);setQuery('');setMissingUnit(false);refresh(n=>n+1)
      setSingle({ firstName: '', surname: '', email: '', title: '', department: '', phone: '', employeeCode: '', password: '' })
      setAdding(false)
      notify('Personel kaydedildi. Hesap açmak için personeli seçip görev atayın.')
    } catch (error) { notify(messageFor(error)) } finally { setBusy(false) }
  }

  const [adding,setAdding]=useState(false)
  const [missingUnit,setMissingUnit] = useState(false)
  const visibleStaff = staff.filter(row => !missingUnit || !row.department).filter(row => `${row.first_name} ${row.surname} ${row.title || ''} ${row.department || ''} ${row.employee_code || ''}`.toLocaleLowerCase('tr-TR').includes(query.toLocaleLowerCase('tr-TR')))
  const selectStaff = row => { setDuty({key:'mutemet',label:'Mutemet'}); setLoaded(false); setEnded([]); setEnding(null); setAssignments([]); setSelected(row) }
  useEffect(()=>{
    if(!selected)return
    let active=true
    listStaffAssignments(workspaceId,selected.id,true).then(items=>{
      if(!active)return
      setAssignments(items.filter(row=>!row.revoked_at))
      setEnded(items.filter(row=>row.revoked_at))
      setLoaded(true)
    }).catch(()=>{if(active)notify('Görev listesi alınamadı. Kartı yeniden açın.')})
    return ()=>{active=false}
  },[workspaceId,selected])
  async function endDuty(){
    if(busy||!ending||!selected)return
    setBusy(true)
    try{
      const result=await revokeStaffDuty(workspaceId,selected.id,ending.id)
      setAssignments(rows=>rows.filter(row=>row.id!==ending.id))
      setEnded(rows=>[{...ending,revoked_at:result.revoked_at},...rows])
      notify(result.accessClosed?'Görevlendirme kaldırıldı ve bağlı erişim kapatıldı.':'Görevlendirme kaldırıldı.')
    }catch(error){
      notify(error.status===409?'Görevlendirme değişmiş. Kartı yeniden açın.':messageFor(error))
    }finally{setBusy(false);setEnding(null)}
  }
  const saveDuty = async event => { event.preventDefault(); setBusy(true); try { const item = await assignStaffDuty(workspaceId, selected.id, duty.key, duty.label); setAssignments(prev => [...prev.filter(x => x.assignment_key !== item.assignment_key), item]); setDutyOpen(false); notify('Görev ataması kaydedildi.') } catch (error) { notify(messageFor(error)) } finally { setBusy(false) } }

  return <div className="page-content staff-page">
    <div className="staff-hero"><div><p className="eyebrow">KURUM PERSONELİ · YÖNETİM</p><h1>Personel</h1><p className="subheading">Personelinizi tek ekrandan yönetin, görev atayın ve güvenli geçici erişim oluşturun.</p></div><div className="staff-actions"><button className="outline" onClick={downloadTemplate}><Download size={15} /> Şablonu indir</button><button className="primary" onClick={()=>setAdding(true)}><Plus size={16}/> Personel ekle</button><label className="outline"><Upload size={15} /> Excel yükle<input ref={inputRef} type="file" accept=".xlsx,.xls,.csv" onChange={readFile} hidden /></label></div></div>
    <div role="group" aria-label="Personel listeleri" className="directory-tabs">
      {[false,true].map(value=><button key={String(value)} className="outline" aria-pressed={archived===value}
        onClick={()=>{showArchive(value);setQuery('');setMissingUnit(false);refresh(n=>n+1)}}>
        {value?'Arşiv':'Kadro'} ({directory.filter(r=>!!r.archived_at===value).length})</button>)}
      <button className="text-btn" onClick={()=>refresh(n=>n+1)}>Listeyi yenile</button>
    </div>
    {failed&&<p role="alert">Liste güncellenemedi. Sonuçları doğrulamak için listeyi yenileyin.</p>}
    <div className="staff-kpis"><div><span>Toplam personel</span><strong>{staff.length}</strong><small>{archived?'Arşiv':'Kurum kadrosu'}</small></div><div><span>Birim veya unvanı kayıtlı</span><strong>{staff.filter(x => x.title || x.department).length}</strong><small>Personel profilleri</small></div><div><span>Farklı birim</span><strong>{new Set(staff.map(x=>x.department).filter(Boolean)).size}</strong><small>Kayıtlı birimler</small></div><div><span>Birim bilgisi eksik</span><strong>{staff.filter(x=>!x.department).length}</strong><small>Tamamlanacak profiller</small></div></div>
    <div className="staff-grid"><section className="staff-directory panel"><div className="staff-toolbar"><div><p className="eyebrow">PERSONEL DİZİNİ</p><h2>{visibleStaff.length} kayıt görüntüleniyor</h2></div><button className="unit-filter" aria-pressed={missingUnit} onClick={()=>setMissingUnit(!missingUnit)}>Birimi eksik · {staff.filter(x=>!x.department).length}</button><div className="staff-search"><Search size={16} /><input type="search" aria-label="Personel ara" value={query} onChange={e => setQuery(e.target.value)} placeholder="Ad, birim veya sicil no ara" /></div></div><div className="staff-table"><div className="staff-row staff-row-head"><span>Personel</span><span>Görev / Birim</span><span>İletişim</span><span>Durum</span></div>{visibleStaff.map(row => <button className={`staff-row ${selected?.id === row.id ? 'is-selected' : ''}`} key={row.id} onClick={() => selectStaff(row)}><span className="staff-name"><i>{`${row.first_name?.[0] || ''}${row.surname?.[0] || ''}`}</i><b>{row.first_name} {row.surname}<small>{row.employee_code || 'Sicil no girilmedi'}</small></b></span><span><b>{row.title || 'Görev tanımlanmadı'}</b><small>{row.department || 'Birim belirtilmedi'}</small></span><span><b>{row.email || 'E-posta yok'}</b><small>{row.phone || 'Telefon yok'}</small></span><span><em className="directory-status" data-state={archived?'archive':row.access_state}>{archived?'Arşivlenmiş':accessText[row.access_state]||'Durum bilinmiyor'}</em><small>{archived?new Date(row.archived_at).toLocaleDateString('tr-TR'):row.has_duty?'Görevli':'Görevsiz'}</small></span></button>)}{!visibleStaff.length && <div className="staff-empty"><Users size={28} /><b>Personel bulunamadı</b><span>Arama kriterinizi değiştirin veya yeni kayıt ekleyin.</span></div>}</div></section>{adding&&<div className="modal-backdrop staff-drawer"><aside className="staff-side" role="dialog" aria-modal="true" aria-label="Personel ekle" onKeyDown={e=>{if(e.key==='Escape'&&!busy)setAdding(false)}}><section className="panel staff-add"><div className="panel-head"><div><p className="eyebrow">HIZLI KAYIT</p><h2>Personel ekle</h2></div><button type="button" className="icon-btn" aria-label="Kapat" disabled={busy} onClick={()=>setAdding(false)}><X size={18}/></button></div><form onSubmit={addSingle}><div className="two-fields"><label>Ad<input autoFocus value={single.firstName} onChange={e => setSingle({ ...single, firstName: e.target.value })} required /></label><label>Soyad<input value={single.surname} onChange={e => setSingle({ ...single, surname: e.target.value })} required /></label></div><label>E-posta<input type="email" value={single.email} onChange={e => setSingle({ ...single, email: e.target.value })} /></label><div className="two-fields"><label>Ünvan<input value={single.title} onChange={e => setSingle({ ...single, title: e.target.value })} /></label><label>Birim<input value={single.department} onChange={e => setSingle({ ...single, department: e.target.value })} /></label></div><button className="primary full-width" disabled={busy}><Plus size={15} /> Personeli kaydet</button></form></section><section className="panel staff-bulk"><FileSpreadsheet size={22} /><div><b>Toplu personel aktarımı</b><p>Excel şablonunu indirin, doldurun ve tek işlemde yükleyin.</p></div><button className="outline full-width" onClick={downloadTemplate}>Excel şablonunu indir</button></section></aside></div>}</div>
    {preview.length > 0 && <section className="panel staff-preview"><div className="panel-head"><div><p className="eyebrow">AKTARIM ÖNİZLEMESİ</p><h2>{preview.length} kayıt hazır</h2></div><button className="primary" disabled={busy} onClick={upload}>{busy ? 'Kaydediliyor…' : 'Aktarımı onayla'}</button></div><div className="table-wrap"><table><thead><tr><th>Ad Soyad</th><th>Ünvan</th><th>Birim</th><th>E-posta</th><th>Sicil No</th></tr></thead><tbody>{preview.slice(0, 20).map((row, i) => <tr key={i}><td>{row.firstName} {row.surname}</td><td>{row.title || '-'}</td><td>{row.department || '-'}</td><td>{row.email || '-'}</td><td>{row.employeeCode || '-'}</td></tr>)}</tbody></table></div></section>}
    {selected && !passwordOpen && !dutyOpen && !ending && !confirmArchive && <div className="modal-backdrop"><section className="staff-detail-modal"><button className="modal-close" onClick={() => setSelected(null)}><X size={18} /></button><div className="staff-detail-head"><i>{`${selected.first_name?.[0] || ''}${selected.surname?.[0] || ''}`}</i><div><p className="eyebrow">PERSONEL DETAYI</p><h2>{selected.first_name} {selected.surname}</h2><span>{selected.title || 'Görev tanımlanmadı'} · {selected.department || 'Birim belirtilmedi'}</span></div></div><div className="duty-list"><p className="eyebrow">ATANAN GÖREVLER</p>{!loaded?<small>Görevlendirmeler bekleniyor…</small>:assignments.length ? assignments.map(item =>
        <div key={item.id} className="duty-entry"><span className="duty-chip">{item.assignment_label}</span>
          <button className="text-btn" disabled={busy} onClick={()=>setEnding(item)} aria-label={item.assignment_label+' görevlendirmesini kaldır'}>Görevlendirmeyi kaldır</button>
        </div>) : <small>Aktif görevlendirme yok.</small>}
      {ended.length>0&&<details className="duty-history"><summary>Geçmiş görevlendirmeler ({ended.length})</summary>
        {ended.map(item=><p key={item.id}><b>{item.assignment_label}</b> · {[item.assigned_at,item.revoked_at].map(v=>new Date(v).toLocaleString('tr-TR',{timeZone:'Europe/Istanbul',dateStyle:'short',timeStyle:'short'})).join(' – ')}</p>)}
      </details>}</div><div className="detail-actions">{!selected.archived_at&&<><button className="primary" disabled={!loaded||busy} onClick={() => setDutyOpen(true)}><ShieldCheck size={15} /> Görev ata</button><button className="outline" disabled={!loaded||busy} onClick={() => setPasswordOpen(true)}><Lock size={15} /> Personel hesabı</button></>}
      <button className="outline" disabled={busy||!Number.isInteger(selected.archive_revision)} onClick={()=>askArchive(true)}>{selected.archived_at?'Kadroya geri al':'Personeli arşivle'}</button>
    </div></section></div>}
    {confirmArchive&&selected&&<div className="modal-backdrop"><section role="alertdialog" aria-modal="true" aria-labelledby="archive-title" className="staff-detail-modal access-card">
      <h2 id="archive-title">{selected.archived_at?'Personel kadroya geri alınsın mı?':'Personel arşivlensin mi?'}</h2>
      <b>{selected.first_name} {selected.surname}</b>
      <p>{selected.archived_at?'Görevlendirmeler ve personel hesabı kapalı kalır. Gerekirse yeniden görev ve erişim tanımlayın.':'Görevlendirmeler sona erer, bağlı personel hesabı kapanır. Geçmiş ve açık işler korunur. Açık işler otomatik devredilmez. Ayrı yönetici veya kurum üyelikleri değişmez.'}</p>
      <div className="detail-actions"><button autoFocus className="outline" disabled={busy} onClick={()=>askArchive(false)}>Vazgeç</button>
      <button className="primary" disabled={busy} onClick={toggleArchive}>{selected.archived_at?'Geri al':'Arşivle'}</button></div>
    </section></div>}
    {dutyOpen && <div className="modal-backdrop"><section className="setup-modal"><button className="modal-close" onClick={() => setDutyOpen(false)}><X size={18} /></button><p className="eyebrow">YETKİLENDİRME</p><h2>Görev ata</h2><form onSubmit={saveDuty}><label>Görev<select value={duty.key} onChange={e => setDuty({ key: e.target.value, label: e.target.value==='custom'?'':e.target.options[e.target.selectedIndex].text })}><option value="mutemet">Mutemet</option><option value="quality">Toplam Kalite</option><option value="accrual">Tahakkuk</option><option value="income">Gelir Tahakkuk</option><option value="inventory">Ayniyat</option><option value="custom">Diğer görev</option></select></label>{duty.key==='custom'&&<label>Görev tanımı<input value={duty.label} onChange={e=>setDuty({...duty,label:e.target.value})} minLength={2} maxLength={100} required/></label>}<button className="primary setup-save" disabled={busy}>Görevi kaydet</button></form></section></div>}
    {ending&&selected&&<div className="modal-backdrop"><section role="alertdialog" aria-modal="true" aria-labelledby="end-title" className="staff-detail-modal access-card">
      <h2 id="end-title">Görevlendirme kaldırılsın mı?</h2>
      <p><b>{selected.first_name} {selected.surname}</b> · {ending.assignment_label}</p>
      <p>Bu göreve bağlı personel hesabı varsa erişimi kapanır ve oturumları sonlandırılır. Diğer görevlendirmeler, personel kaydı, işler ve işlem geçmişi korunur.</p>
      <div className="detail-actions"><button autoFocus className="outline" disabled={busy} onClick={()=>setEnding(null)}>Vazgeç</button>
      <button className="primary" disabled={busy} onClick={endDuty}>Görevlendirmeyi kaldır</button></div>
    </section></div>}
    {passwordOpen && selected && <AccessDialog workspaceId={workspaceId} person={selected} duties={assignments} setDuties={setAssignments} close={()=>setPasswordOpen(false)}/>}
  </div>
}

function SettingsPage({ institution, workspaceId, onSave, onExportAllExcel, onExportAllPdf, onInstallApp, isStandalone, notify }) {
  const [name, setName] = useState(institution?.name || '')
  const [type, setType] = useState(institution?.type || 'Devlet hastanesi')
  const [year, setYear] = useState(institution?.fiscalYear || String(new Date().getFullYear()))
  const [exporting, setExporting] = useState(false)

  useEffect(() => {
    if (institution) {
      setName(institution.name || '')
      setType(institution.type || 'Devlet hastanesi')
      setYear(institution.fiscalYear || String(new Date().getFullYear()))
    }
  }, [institution])

  const save = e => {
    e.preventDefault()
    onSave({ name: name.trim(), type, fiscalYear: year })
  }

  const downloadServerBackup = async () => {
    if (!workspaceId || exporting) return
    setExporting(true)
    try {
      const payload = await exportWorkspaceData(workspaceId)
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `hastane-sunucu-yedegi-${new Date().toISOString().slice(0, 10)}.json`
      a.click()
      URL.revokeObjectURL(a.href)
      notify('Sunucu veri yedeği (JSON) indirildi')
    } catch (error) {
      notify(messageFor(error))
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="settings-grid">
      <section className="panel">
        <div className="panel-head"><div><p className="eyebrow">KURUM PROFİLİ</p><h2>Kurum bilgilerini düzenle</h2></div></div>
        <form className="settings-form" onSubmit={save}>
          <label>Hastane / kurum adı<input value={name} onChange={e => setName(e.target.value)} required /></label>
          <label>
            Kurum tipi
            <select value={type} onChange={e => setType(e.target.value)}>
              <option>Devlet hastanesi</option>
              <option>Şehir hastanesi</option>
              <option>Özel hastane</option>
              <option>Üniversite hastanesi</option>
              <option>Diğer</option>
            </select>
          </label>
          <label>
            Mali yıl
            <select value={year} onChange={e => setYear(e.target.value)}>
              {['2025', '2026', '2027', '2028'].map(y => <option key={y}>{y}</option>)}
            </select>
          </label>
          <button className="primary"><CheckCircle2 size={16} /> Kurum bilgilerini kaydet</button>
        </form>
      </section>

      <section className="panel">
        <div className="panel-head"><div><p className="eyebrow">VERİ ÇIKTISI & KISAYOL</p><h2>Excel, PDF ve Uygulama Kısayolu</h2></div></div>
        <p className="settings-description">
          Çalışma alanınızdaki tüm verileri tek seferde çok sayfalı Excel çalışma kitabı, resmi PDF raporu veya ham JSON veri çıktısı olarak indirebilirsiniz.
        </p>
        <div className="data-actions" style={{ marginBottom: 16 }}>
          <button className="primary" disabled={!workspaceId} onClick={onExportAllExcel}><FileSpreadsheet size={15} /> Tüm Veriler (Excel .xlsx)</button>
          <button className="outline" disabled={!workspaceId} onClick={onExportAllPdf}><Printer size={15} /> Tüm Veriler (PDF)</button>
          <button className="outline" disabled={!workspaceId || exporting} onClick={downloadServerBackup}><Download size={15} /> JSON Veri Çıktısı</button>
        </div>
        {!isStandalone && (
          <div className="local-warning" style={{ marginTop: 12, alignItems: 'center' }}>
            <img src="/icon-192-v2.png" alt="Uygulama ikonu" style={{ width: 40, height: 40, borderRadius: 10 }} />
            <div style={{ flex: 1 }}>
              <b style={{ display: 'block', color: 'var(--text)' }}>Masaüstü & Mobil Kısayol</b>
              <span>Uygulamayı telefonunuza veya bilgisayar masaüstüne tek tıkla ekleyin.</span>
            </div>
            <button className="outline" onClick={onInstallApp}><Smartphone size={14} /> Kısayol Ekle</button>
          </div>
        )}
        <div className="local-warning">
          <ShieldCheck size={16} />
          <span>Tüm mali değişiklikler ve gerekçeli iptaller veritabanında değiştirilemez revizyon geçmişiyle saklanır.</span>
        </div>
      </section>
    </div>
  )
}

createRoot(document.getElementById('root')).render(<App />)
