import { auditSummary, questionsForRun } from './audit-model'

function autoCols(rows) {
  if (!rows.length) return []
  const keys = Object.keys(rows[0])
  return keys.map(k => ({
    wch: Math.min(48, Math.max(k.length + 3, ...rows.slice(0, 200).map(r => String(r[k] ?? '').length + 2))),
  }))
}

function appendSheet(XLSX, wb, name, rows) {
  const safeRows = rows.length ? rows : [{ Bilgi: 'Bu bölümde henüz kayıt bulunmuyor.' }]
  const ws = XLSX.utils.json_to_sheet(safeRows)
  ws['!cols'] = autoCols(safeRows)
  XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31))
}

function fileDate() {
  return new Date().toISOString().slice(0, 10)
}

function esc(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

export async function exportFinancialExcel({ institution, records, periodLabel }) {
  const XLSX = await import('xlsx')
  const wb = XLSX.utils.book_new()
  const income = records.filter(r => r.kind === 'Gelir').reduce((s, r) => s + Number(r.amount), 0)
  const expense = records.filter(r => r.kind === 'Gider').reduce((s, r) => s + Number(r.amount), 0)

  appendSheet(XLSX, wb, 'Özet', [
    { Alan: 'Kurum', Değer: institution?.name || '-' },
    { Alan: 'Kurum Tipi', Değer: institution?.type || '-' },
    { Alan: 'Dönem', Değer: periodLabel },
    { Alan: 'Toplam Gelir (TL)', Değer: income },
    { Alan: 'Toplam Gider (TL)', Değer: expense },
    { Alan: 'Faaliyet Dengesi (TL)', Değer: income - expense },
    { Alan: 'Kayıt Sayısı', Değer: records.length },
    { Alan: 'Oluşturma Tarihi', Değer: new Date().toLocaleString('tr-TR') },
  ])

  appendSheet(XLSX,
    wb,
    'Gelir-Gider Kayıtları',
    records.map(r => ({
      Tür: r.kind,
      Kalem: r.category,
      Dönem: r.month,
      Birim: r.unit,
      'Tutar (TL)': Number(r.amount),
      'Ölçüm Esası': r.measurementBasis === 'cash' ? 'Nakit / Tahsilat' : 'Tahakkuk',
      Kaynak: r.source,
    }))
  )

  XLSX.writeFile(wb, `hastane-gelir-gider-${fileDate()}.xlsx`)
}

export async function exportBudgetExcel({ institution, budgets, records, periodLabel }) {
  const XLSX = await import('xlsx')
  const wb = XLSX.utils.book_new()
  const names = [...new Set([...budgets.map(b => b.category), ...records.filter(r => r.kind === 'Gider').map(r => r.category)])]
  const comparison = names.map(name => {
    const planned = budgets.filter(b => b.category === name).reduce((s, b) => s + Number(b.amount), 0)
    const actual = records.filter(r => r.kind === 'Gider' && r.category === name).reduce((s, r) => s + Number(r.amount), 0)
    return {
      Kalem: name,
      'Planlanan Bütçe (TL)': planned,
      'Gerçekleşen Gider (TL)': actual,
      'Sapma (TL)': actual - planned,
      'Gerçekleşme (%)': planned > 0 ? Number(((actual / planned) * 100).toFixed(1)) : 0,
    }
  })

  appendSheet(XLSX, wb, 'Bütçe-Gerçekleşen', comparison)
  appendSheet(XLSX,
    wb,
    'Bütçe Kalemleri',
    budgets.map(b => ({
      Kurum: institution?.name || '-',
      Dönem: b.month,
      'Gider Kalemi': b.category,
      'Planlanan Tutar (TL)': Number(b.amount),
    }))
  )
  XLSX.writeFile(wb, `hastane-butce-${periodLabel.replace(/\s+/g, '-')}-${fileDate()}.xlsx`)
}

export async function exportAuditExcel({ institution, run, answers, questions }) {
  const XLSX = await import('xlsx')
  const wb = XLSX.utils.book_new()
  questions = questionsForRun(questions, run)
  const { yes, no, ud, score } = auditSummary(answers, questions)

  appendSheet(XLSX, wb, 'Denetim Özeti', [
    { Alan: 'Kurum', Değer: institution?.name || '-' },
    { Alan: 'Birim / Bölüm', Değer: run?.department || '-' },
    { Alan: 'Kapsam', Değer: run?.scope || '-' },
    { Alan: 'Saha Tarihi', Değer: run?.fieldwork_date || '-' },
    { Alan: 'Denetçi', Değer: run?.inspector_label || '-' },
    { Alan: 'Evet', Değer: yes },
    { Alan: 'Hayır (Uygunsuzluk)', Değer: no },
    { Alan: 'UD (Uygulanamaz)', Değer: ud },
    { Alan: 'Uyum Oranı (%)', Değer: score === null ? 'Hesaplanamaz' : Number(score.toFixed(1)) },
  ])

  appendSheet(XLSX,
    wb,
    'Sorular ve Bulgular',
    questions.map(q => {
      const a = answers[q.id] || {}
      return {
        'Denetim ID': run?.id,
        'Soru ID': q.id,
        Kod: q.code,
        Kaynak: q.sourceName,
        Soru: q.text,
        Yanıt: a.answer || 'Yanıtlanmadı',
        'UD Gerekçesi': a.reason || '',
        Bulgu: a.finding || '',
        Sorumlu: a.owner || '',
        Termin: a.due || '',
        'Düzeltici Aksiyon': a.action || '',
        'Tekrar Kontrol': a.recheck || '',
      }
    })
  )

  XLSX.writeFile(wb, `hastane-denetim-${fileDate()}.xlsx`)
}

export async function exportFinanceAndBudgetExcel({ institution, records, budgets, periodLabel }) {
  const XLSX = await import('xlsx')
  const wb = XLSX.utils.book_new()
  const income = records.filter(r => r.kind === 'Gelir').reduce((s, r) => s + Number(r.amount), 0)
  const expense = records.filter(r => r.kind === 'Gider').reduce((s, r) => s + Number(r.amount), 0)
  const budgetTotal = budgets.reduce((s, b) => s + Number(b.amount), 0)

  appendSheet(XLSX, wb, 'Mali Özet', [
    { Alan: 'Kurum', Değer: institution?.name || '-' },
    { Alan: 'Dönem', Değer: periodLabel },
    { Alan: 'Toplam Gelir (TL)', Değer: income },
    { Alan: 'Toplam Gider (TL)', Değer: expense },
    { Alan: 'Faaliyet Dengesi (TL)', Değer: income - expense },
    { Alan: 'Planlanan Bütçe (TL)', Değer: budgetTotal },
    { Alan: 'Bütçe Sapması (TL)', Değer: budgetTotal ? expense - budgetTotal : 0 },
    { Alan: 'Oluşturma Tarihi', Değer: new Date().toLocaleString('tr-TR') },
  ])

  appendSheet(XLSX,
    wb,
    'Gelir-Gider Kayıtları',
    records.map(r => ({
      Dönem: r.month,
      Tür: r.kind,
      Kalem: r.category,
      Birim: r.unit,
      'Tutar (TL)': Number(r.amount),
      'Ölçüm Esası': r.measurementBasis === 'cash' ? 'Nakit / Tahsilat' : 'Tahakkuk',
      Kaynak: r.source,
    }))
  )

  const names = [...new Set([...budgets.map(b => b.category), ...records.filter(r => r.kind === 'Gider').map(r => r.category)])]
  appendSheet(XLSX,
    wb,
    'Bütçe-Gerçekleşen',
    names.map(name => {
      const planned = budgets.filter(b => b.category === name).reduce((s, b) => s + Number(b.amount), 0)
      const actual = records.filter(r => r.kind === 'Gider' && r.category === name).reduce((s, r) => s + Number(r.amount), 0)
      return {
        'Gider Kalemi': name,
        'Planlanan Bütçe (TL)': planned,
        'Gerçekleşen Gider (TL)': actual,
        'Sapma (TL)': actual - planned,
        'Gerçekleşme (%)': planned > 0 ? Number(((actual / planned) * 100).toFixed(1)) : 0,
      }
    })
  )

  XLSX.writeFile(wb, `hastane-mali-butce-raporu-${fileDate()}.xlsx`)
}

export async function exportAllAuditsExcel({ institution, payload }) {
  const XLSX = await import('xlsx')
  const wb = XLSX.utils.book_new()
  const runs = payload.auditRuns || []
  const answers = payload.auditAnswers || []
  const findings = payload.findings || []

  appendSheet(XLSX, wb, 'Denetim Oturumları', runs.map(r => ({
    'Denetim ID': r.id,
    Kurum: institution?.name || '-',
    Birim: r.department,
    Kapsam: r.scope,
    'Saha Tarihi': r.fieldwork_date,
    Denetçi: r.inspector_label,
    Durum: r.status,
  })))

  appendSheet(XLSX, wb, 'Denetim Yanıtları', answers.map(a => ({
    'Denetim ID': a.audit_run_id,
    'Soru ID': a.source_question_id,
    Yanıt: a.answer,
    'UD Gerekçesi': a.ud_reason || '',
    Kanıt: a.evidence_reference || '',
    Not: a.note || '',
  })))

  appendSheet(XLSX, wb, 'Bulgular', findings.map(f => ({
    'Denetim ID': f.audit_run_id,
    'Bulgu ID': f.id,
    'Soru ID': f.source_question_id,
    Bulgu: f.finding_text,
    Sorumlu: f.owner_label,
    Termin: f.due_date,
    Durum: f.status,
    Aksiyon: f.action_text || '',
    'Tekrar Kontrol': f.recheck_due_date || '',
  })))

  XLSX.writeFile(wb, `hastane-denetim-kalite-raporu-${fileDate()}.xlsx`)
}

export async function exportFullWorkspaceExcel({ institution, payload }) {
  const XLSX = await import('xlsx')
  const wb = XLSX.utils.book_new()
  const records = payload.financialRecords || []
  const budgets = payload.budgets || []
  const runs = payload.auditRuns || []
  const answers = payload.auditAnswers || []
  const findings = payload.findings || []

  const income = records.filter(r => !r.voided_at && r.event_type === 'Gelir').reduce((s, r) => s + Number(r.amount), 0)
  const expense = records.filter(r => !r.voided_at && r.event_type === 'Gider').reduce((s, r) => s + Number(r.amount), 0)

  appendSheet(XLSX, wb, 'Yönetici Özeti', [
    { Alan: 'Kurum Adı', Değer: payload.workspace?.name || institution?.name || '-' },
    { Alan: 'Kurum Tipi', Değer: payload.workspace?.institution_type || institution?.type || '-' },
    { Alan: 'Mali Yıl', Değer: payload.workspace?.fiscal_year || institution?.fiscalYear || '-' },
    { Alan: 'Dışa Aktarım Tarihi', Değer: new Date().toLocaleString('tr-TR') },
    { Alan: 'Toplam Gelir (TL)', Değer: income },
    { Alan: 'Toplam Gider (TL)', Değer: expense },
    { Alan: 'Net Faaliyet Dengesi (TL)', Değer: income - expense },
    { Alan: 'Finansal Kayıt Adedi', Değer: records.length },
    { Alan: 'Bütçe Kalemi Adedi', Değer: budgets.length },
    { Alan: 'Denetim Oturumu Adedi', Değer: runs.length },
    { Alan: 'Açık Bulgu Adedi', Değer: findings.filter(f => f.status !== 'closed').length },
  ])

  appendSheet(XLSX, wb, 'Finansal Kayıtlar', records.map(r => ({
    'Kayıt ID': r.id,
    Durum: r.status,
    'İptal Gerekçesi': r.void_reason || '',
    Dönem: r.period_month,
    Tür: r.event_type,
    Kalem: r.category,
    'Tutar (TL)': Number(r.amount),
    Birim: r.unit_name,
    Esas: r.measurement_basis === 'cash' ? 'Nakit' : 'Tahakkuk',
    Kaynak: r.source_reference || 'Manuel giriş',
    Durum: r.status,
  })))

  appendSheet(XLSX, wb, 'Bütçe Planı', budgets.map(b => ({
    'Bütçe ID': b.id,
    'Arşiv Tarihi': b.archived_at || '',
    Dönem: b.period_month,
    Kalem: b.category,
    'Tutar (TL)': Number(b.amount),
  })))

  appendSheet(XLSX, wb, 'Denetim Oturumları', runs.map(r => ({
    'Denetim ID': r.id,
    'Arşiv Tarihi': r.archived_at || '',
    Birim: r.department,
    Kapsam: r.scope,
    'Saha Tarihi': r.fieldwork_date,
    Denetçi: r.inspector_label,
    Durum: r.status,
  })))

  appendSheet(XLSX, wb, 'Denetim Yanıtları', answers.map(a => ({
    'Denetim ID': a.audit_run_id,
    'Soru ID': a.source_question_id,
    Yanıt: a.answer,
    'UD Gerekçesi': a.ud_reason || '',
    Kanıt: a.evidence_reference || '',
    Not: a.note || '',
  })))

  appendSheet(XLSX, wb, 'Bulgular', findings.map(f => ({
    'Denetim ID': f.audit_run_id,
    'Bulgu ID': f.id,
    'Soru ID': f.source_question_id,
    Bulgu: f.finding_text,
    Sorumlu: f.owner_label,
    Termin: f.due_date,
    Durum: f.status,
    Aksiyon: f.action_text || '',
    'Tekrar Kontrol': f.recheck_due_date || '',
  })))

  appendSheet(XLSX, wb, 'Mali Revizyon Geçmişi', (payload.recordRevisions || []).map(r => ({
    'Revizyon ID': r.id, 'Kayıt ID': r.entity_id, İşlem: r.operation,
    'İşlemi Yapan ID': r.actor_id, Tarih: r.occurred_at,
    Önce: JSON.stringify(r.before_state), Sonra: JSON.stringify(r.after_state),
  })))
  appendSheet(XLSX, wb, 'Denetim İşlem Geçmişi', (payload.auditEvents || []).map(r => ({
    'Denetim ID': r.audit_run_id, İşlem: r.event_type, 'İşlemi Yapan ID': r.actor_id,
    Tarih: r.occurred_at, Ayrıntı: JSON.stringify(r.details),
  })))
  XLSX.writeFile(wb, `hastane-tum-veriler-${fileDate()}.xlsx`)
}

export function exportExecutivePdf({ title, subtitle, institution, metrics = [], sections = [] }) {
  const win = window.open('', '_blank', 'width=1024,height=780')
  if (!win) {
    window.print()
    return
  }

  const metricHtml = metrics.length
    ? `<div class="kpis">${metrics.map(m => `<div class="kpi"><span>${esc(m.label)}</span><strong>${esc(m.value)}</strong></div>`).join('')}</div>`
    : ''

  const sectionsHtml = sections.map(sec => {
    const head = sec.columns.map(c => `<th>${esc(c)}</th>`).join('')
    const body = sec.rows.length
      ? sec.rows.map(row => `<tr>${row.map(cell => `<td>${esc(cell)}</td>`).join('')}</tr>`).join('')
      : `<tr><td colspan="${sec.columns.length}" style="text-align:center;color:#64748b;padding:18px;">Bu bölümde kayıt bulunmuyor.</td></tr>`
    return `<section><h2>${esc(sec.title)}</h2><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></section>`
  }).join('')

  win.document.write(`<!doctype html><html lang="tr"><head><meta charset="utf-8" /><title>${esc(title)}</title>
  <style>
    @page { size: A4; margin: 14mm; }
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; margin: 0; font-size: 11px; line-height: 1.45; }
    header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #0f2942; padding-bottom: 12px; margin-bottom: 18px; }
    header h1 { margin: 0; font-size: 19px; color: #0f2942; }
    header p { margin: 4px 0 0; color: #475569; font-size: 11px; }
    .meta { text-align: right; color: #475569; font-size: 10px; }
    .meta b { display: block; color: #0f2942; font-size: 12px; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 18px; }
    .kpi { border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px 12px; background: #f8fafc; }
    .kpi span { display: block; color: #64748b; font-size: 10px; margin-bottom: 4px; }
    .kpi strong { font-size: 15px; color: #0f2942; font-variant-numeric: tabular-nums; }
    section { margin-bottom: 18px; page-break-inside: auto; }
    h2 { font-size: 13px; color: #0f2942; margin: 0 0 8px; padding-left: 8px; border-left: 3px solid #0d9488; }
    table { width: 100%; border-collapse: collapse; font-size: 10.5px; }
    th { background: #0f2942; color: #fff; text-align: left; padding: 7px 8px; font-weight: 600; }
    td { border-bottom: 1px solid #e2e8f0; padding: 6px 8px; vertical-align: top; }
    tr:nth-child(even) td { background: #f8fafc; }
    footer { margin-top: 20px; border-top: 1px solid #cbd5e1; padding-top: 8px; display: flex; justify-content: space-between; color: #64748b; font-size: 9.5px; }
  </style></head><body>
    <header>
      <div>
        <h1>${esc(title)}</h1>
        <p>${esc(subtitle || 'Hastane Yönetim Merkezi Resmi Çıktısı')}</p>
      </div>
      <div class="meta">
        <b>${esc(institution?.name || 'Hastane Çalışma Alanı')}</b>
        <span>${esc(institution?.type || '')} · Mali Yıl ${esc(institution?.fiscalYear || '')}</span><br/>
        <span>Oluşturma: ${esc(new Date().toLocaleString('tr-TR'))}</span>
      </div>
    </header>
    ${metricHtml}
    ${sectionsHtml}
    <footer>
      <span>Hastane Yönetim Merkezi · Güvenli Sunucu Raporu</span>
      <span>PDF olarak kaydetmek için yazdırma penceresinde "PDF olarak kaydet" seçin</span>
    </footer>
    <script>window.onload = function () { setTimeout(function () { window.print(); }, 250); };</script>
  </body></html>`)
  win.document.close()
}
