export function parseMoney(input) {
  let value = String(input ?? '').trim().replace(/[\s\u00a0]/g, '').replace(/^(?:₺|TRY|TL)|(?:₺|TRY|TL)$/gi, '')
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(value)) value = value.replaceAll('.', '').replace(',', '.')
  else if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(value)) value = value.replaceAll(',', '')
  else if (/^\d+(?:[.,]\d{1,2})?$/.test(value)) value = value.replace(',', '.')
  else return NaN
  const amount = Number(value)
  return Number.isFinite(amount) && amount > 0 && amount < 1e16 ? amount : NaN
}

export function parseCsv(text) {
  const input = text.replace(/^\uFEFF/, '')
  const firstLine = input.split(/\r?\n/, 1)[0]
  const counts = { ';': 0, '\t': 0, ',': 0 }
  let quoted = false
  for (let i = 0; i < firstLine.length; i++) {
    if (firstLine[i] === '"') quoted = !quoted
    else if (!quoted && firstLine[i] in counts) counts[firstLine[i]]++
  }
  const delimiter = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0]
  const rows = []
  let row = [], field = '', inQuotes = false
  for (let i = 0; i < input.length; i++) {
    const char = input[i]
    if (char === '"') {
      if (inQuotes && input[i + 1] === '"') { field += '"'; i++ }
      else if (inQuotes || !field.trim()) inQuotes = !inQuotes
      else throw new Error('CSV içinde geçersiz tırnak kullanımı.')
    } else if (!inQuotes && char === delimiter) { row.push(field.trim()); field = '' }
    else if (!inQuotes && (char === '\n' || char === '\r')) {
      if (char === '\r' && input[i + 1] === '\n') i++
      row.push(field.trim()); if (row.some(Boolean)) rows.push(row); row = []; field = ''
    } else field += char
  }
  if (inQuotes) throw new Error('CSV içinde kapatılmamış tırnak var.')
  row.push(field.trim()); if (row.some(Boolean)) rows.push(row)
  if (!rows.length) throw new Error('CSV dosyası boş.')
  return rows
}
