import assert from 'node:assert/strict'
import {dailySummary} from '../src/lib/daily.js'
const risk={kind:'risk',due:'2026-12-13',details:{probability:3,impact:5}}
const data=dailySummary([{...risk,id:'today'}, {...risk,id:'late',due:'2026-12-12',overdue:true},
 {...risk,id:'missing',details:{impact:7}}, {...risk,id:'closed',status:'done'},
 {...risk,id:'cancel',status:'cancelled'}, {...risk,id:'top',details:{impact:5,probability:5}},
 {id:'review',stage:'review'}],'2026-12-13')
assert.deepEqual(data.risks.map(t=>t.id),['top','late','today','missing'])
assert.equal(data.urgent.length,3)
assert.equal(data.due.length,3)
assert.equal(data.late.length,1)
assert.equal(data.review.length,1)
assert.equal(data.risks.at(-1).score,null)
console.log('daily OK')
