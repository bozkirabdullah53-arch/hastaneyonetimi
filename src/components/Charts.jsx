import React, { useState } from 'react'

const MONTH_LABELS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık']
const MONTH_SHORT = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara']
const PALETTE = ['#0d9488', '#0284c7', '#6366f1', '#f59e0b', '#ec4899', '#64748b']

function compactTL(val) {
  if (val >= 1_000_000) return `₺${(val / 1_000_000).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}M`
  if (val >= 1_000) return `₺${(val / 1_000).toLocaleString('tr-TR', { maximumFractionDigits: 0 })}B`
  return `₺${val}`
}

export function InteractiveTrendChart({ records, fiscalYear }) {
  const [hovered, setHovered] = useState(null)
  const data = MONTH_LABELS.map((m, idx) => {
    const label = `${m} ${fiscalYear}`
    const income = records.filter(r => r.month === label && r.kind === 'Gelir').reduce((s, r) => s + r.amount, 0)
    const expense = records.filter(r => r.month === label && r.kind === 'Gider').reduce((s, r) => s + r.amount, 0)
    return { label, short: MONTH_SHORT[idx], income, expense, net: income - expense }
  })

  const max = Math.max(1, ...data.flatMap(d => [d.income, d.expense]))
  const chartW = 720
  const chartH = 220
  const padL = 56
  const padR = 14
  const padT = 16
  const padB = 28
  const innerW = chartW - padL - padR
  const innerH = chartH - padT - padB
  const slotW = innerW / 12
  const barW = Math.min(18, slotW * 0.34)
  const ticks = [0, 0.25, 0.5, 0.75, 1]

  return (
    <div className="svg-chart-wrap" onMouseLeave={() => setHovered(null)}>
      {hovered && (
        <div className="svg-tooltip">
          <b>{hovered.label}</b>
          <span style={{ color: '#0d9488' }}>Gelir: ₺ {hovered.income.toLocaleString('tr-TR')}</span>
          <span style={{ color: '#64748b' }}>Gider: ₺ {hovered.expense.toLocaleString('tr-TR')}</span>
          <span style={{ color: hovered.net >= 0 ? '#059669' : '#dc2626', fontWeight: 700 }}>
            Net: ₺ {hovered.net.toLocaleString('tr-TR')}
          </span>
        </div>
      )}
      <svg className="svg-chart" viewBox={`0 0 ${chartW} ${chartH}`} role="img" aria-label={`${fiscalYear} aylık gelir gider grafiği`}>
        <defs>
          <linearGradient id="incomeGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#14b8a6" />
            <stop offset="100%" stopColor="#0d9488" />
          </linearGradient>
          <linearGradient id="expenseGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#64748b" />
            <stop offset="100%" stopColor="#334155" />
          </linearGradient>
        </defs>
        {ticks.map(t => {
          const y = padT + innerH * (1 - t)
          return (
            <g key={t}>
              <line x1={padL} x2={chartW - padR} y1={y} y2={y} className="svg-grid-line" />
              <text x={padL - 8} y={y + 4} textAnchor="end" className="svg-axis-text">{compactTL(Math.round(max * t))}</text>
            </g>
          )
        })}
        {data.map((d, idx) => {
          const cx = padL + slotW * idx + slotW / 2
          const incH = d.income ? Math.max(3, (d.income / max) * innerH) : 0
          const expH = d.expense ? Math.max(3, (d.expense / max) * innerH) : 0
          return (
            <g key={d.label} onMouseEnter={() => setHovered(d)}>
              <rect x={padL + slotW * idx} y={padT} width={slotW} height={innerH} fill="transparent" />
              {incH > 0 && (
                <rect className="svg-bar-income" x={cx - barW - 2} y={padT + innerH - incH} width={barW} height={incH} rx={4} />
              )}
              {expH > 0 && (
                <rect className="svg-bar-expense" x={cx + 2} y={padT + innerH - expH} width={barW} height={expH} rx={4} />
              )}
              <text x={cx} y={chartH - 8} textAnchor="middle" className="svg-axis-text">{d.short}</text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

export function CategoryDonut({ items, emptyText = 'Henüz dağılım verisi yok.' }) {
  const total = items.reduce((s, i) => s + i.total, 0)
  if (!total) return <div className="chart-empty" style={{ height: 150 }}>{emptyText}</div>

  const top = items.slice(0, 5)
  const rest = items.slice(5).reduce((s, i) => s + i.total, 0)
  const slices = rest > 0 ? [...top, { name: 'Diğer kalemler', total: rest }] : top

  const radius = 54
  const circumference = 2 * Math.PI * radius
  let cumulative = 0

  return (
    <div className="donut-layout">
      <svg className="donut-svg" viewBox="0 0 140 140" role="img" aria-label="Kategori dağılım grafiği">
        <circle cx="70" cy="70" r={radius} fill="none" stroke="var(--bg-hover)" strokeWidth="18" />
        {slices.map((s, idx) => {
          const frac = s.total / total
          const dash = frac * circumference
          const offset = -cumulative * circumference
          cumulative += frac
          return (
            <circle
              key={s.name}
              cx="70"
              cy="70"
              r={radius}
              fill="none"
              stroke={PALETTE[idx % PALETTE.length]}
              strokeWidth="18"
              strokeDasharray={`${dash} ${circumference - dash}`}
              strokeDashoffset={offset}
              transform="rotate(-90 70 70)"
            />
          )
        })}
        <text x="70" y="67" textAnchor="middle" style={{ fill: 'var(--text-muted)', fontSize: 10, fontWeight: 600 }}>TOPLAM</text>
        <text x="70" y="83" textAnchor="middle" style={{ fill: 'var(--text)', fontSize: 12, fontWeight: 800 }}>{compactTL(total)}</text>
      </svg>
      <div className="donut-legend">
        {slices.map((s, idx) => (
          <div className="donut-row" key={s.name}>
            <span className="donut-dot" style={{ background: PALETTE[idx % PALETTE.length] }} />
            <span className="donut-name" title={s.name}>{s.name}</span>
            <span className="donut-val">₺ {s.total.toLocaleString('tr-TR')}</span>
            <span className="donut-pct">%{Math.round((s.total / total) * 100)}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

export function ComplianceGauge({ score, answered, total }) {
  const radius = 44
  const circumference = 2 * Math.PI * radius
  const pct = Number.isFinite(score) ? Math.max(0, Math.min(100, score)) : 0
  const color = pct >= 85 ? '#059669' : pct >= 60 ? '#d97706' : '#dc2626'

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
      <svg width="108" height="108" viewBox="0 0 110 110" role="img" aria-label={`Uyum skoru %${pct}`}>
        <circle cx="55" cy="55" r={radius} fill="none" stroke="var(--bg-hover)" strokeWidth="10" />
        <circle
          cx="55" cy="55" r={radius} fill="none" stroke={answered ? color : 'var(--border-strong)'}
          strokeWidth="10" strokeLinecap="round"
          strokeDasharray={`${(pct / 100) * circumference} ${circumference}`}
          transform="rotate(-90 55 55)"
        />
        <text x="55" y="54" textAnchor="middle" style={{ fill: 'var(--text)', fontSize: 20, fontWeight: 800 }}>
          {answered && Number.isFinite(score) ? `%${Math.round(pct)}` : '—'}
        </text>
        <text x="55" y="70" textAnchor="middle" style={{ fill: 'var(--text-muted)', fontSize: 10, fontWeight: 600 }}>UYUM</text>
      </svg>
      <div style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.5 }}>
        <b style={{ display: 'block', color: 'var(--text)', fontSize: 14 }}>Kalite Uyum Skoru</b>
        <span>{answered} / {total} soru yanıtlandı</span>
      </div>
    </div>
  )
}
