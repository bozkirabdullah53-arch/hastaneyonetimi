import assert from 'node:assert/strict'
import {budgetSignals as check} from '../src/lib/budget-signals.js'
const expense = (amount,month='Ocak')=>({kind:'Gider',category:'Enerji',amount,month})
const plan = [expense(100)]
assert.deepEqual(check([],plan),[])
assert.deepEqual(check([expense(89.99)],plan),[])
assert.deepEqual(check([{...expense(120),kind:'Gelir'}],plan),[])
assert.equal(check([expense(90)],plan)[0].type,'near')
assert.equal(check([expense(99.99),expense(0.01)],plan)[0].type,'full')
assert.equal(check([expense(100.01)],plan)[0].amount,1)
assert.equal(check([expense(1)],[expense(0)])[0].type,'over')
assert.deepEqual(check([expense(110),expense(50,'Mart')],plan).map(x=>[x.type,x.amount]),[['over',1000],['missing',5000]])
assert.deepEqual(check([expense(120)],[expense(80),expense(80)]),[])
console.log('9 checks OK')
