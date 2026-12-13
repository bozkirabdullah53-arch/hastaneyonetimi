import assert from 'node:assert/strict'
import {performance} from 'node:perf_hooks'
import {financialReport,budgetSheet,budgetPrint} from '../src/lib/financial-report.js'
const item=(amount,category='Su',kind='Gider')=>({category,amount,kind})
const sample=[item(0.1),item(0.2),item(1,'Su','Gelir'),item(2,'Elektrik')]
const empty=financialReport(sample)
assert.equal(empty.variance,null)
assert.equal(empty.balance,-1.3)
const data=financialReport(sample,[item(0.3),item(1,'Kira')])
assert.equal(data.variance,1)
assert.equal(data.expense,2.3)
const sheet=budgetSheet(data.rows,'Kalem')
const print=budgetPrint(data.rows)
assert.deepEqual(sheet.map(r=>r['Sapma (TL)']),['Hesaplanamaz',0,-1])
assert.deepEqual(print.map(r=>r[3]),['Hesaplanamaz','₺ 0','₺ -1'])
assert.deepEqual(sheet.map(r=>r['Gerçekleşme (%)']),['Hesaplanamaz',100,0])
const records=Array.from({length:50000},(_,i)=>item(0.01,'Kalem '+i%200))
const times=[]
for(let i=0;i<11;i++){
  const t=performance.now()
  const report=financialReport(records)
  times.push(performance.now()-t)
  assert.equal(report.expense,500)
  assert.equal(report.rows.length,200)
}
console.log('Report OK, 50k rows, 200 categories, median ms',times.sort((a,b)=>a-b)[5].toFixed(2))
