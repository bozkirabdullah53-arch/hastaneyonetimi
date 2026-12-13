import assert from 'node:assert/strict'
import {remindersFor} from '../src/lib/reminders.js'
const now=Date.parse('2026-12-31T21:01:00Z')
const job={id:'a',due:'2026-12-31',overdue:true,status:'active',version:1}
const jobs=[job,job,{...job,id:'b',due:'2027-01-01',overdue:false,mine:true},
 {...job,id:'c',due:'2027-01-02',overdue:false,authored:true},
 {...job,id:'d',status:'cancelled'},{...job,id:'e',due:null},
 {...job,id:'f'},{...job,id:'f',version:2,status:'done'}]
const ids=role=>remindersFor(jobs,role,now).map(([label,items])=>[label,items.map(t=>t.id)])
assert.deepEqual(ids('owner'),[['Geciken',['a']],['Bugün bitiyor',['b']],['Yarın bitiyor',['c']]])
assert.deepEqual(ids('hospital_director'),ids('owner'))
assert.deepEqual(ids('viewer'),ids('owner').slice(1))
assert.deepEqual(ids('editor'),ids('viewer'))
assert.deepEqual(remindersFor([{...job,status:'done'}],'owner',now),[])
console.log('reminder rules OK')
