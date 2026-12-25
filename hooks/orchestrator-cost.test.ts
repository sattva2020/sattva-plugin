// What each session of a family cost: the counter every mod writes after a turn and the sum the parent panel shows.
import { test, expect } from 'claude-code/testing'
import { bench, KID } from '../test/panel-bench.ts'
import { addCost } from './orchestrator.tsx'

const MINE = 'cost:me'
// the bench engine with a cost counter
const counting = (store: Record<string, unknown>, o: any = {}) => {
  const b: any = bench(store, o)
  b.usage = { usd: 2 as number | undefined, startedAt: 100 }
  b.$.session.usage = async () => ({ startedAt: b.usage.startedAt, context: {}, ...(b.usage.usd === undefined ? {} : { cost: { usd: b.usage.usd } }) })
  return b
}

test('addCost: the same counter adds what grew, a new or smaller one is all new', () => {
  expect(addCost(undefined, 2, 100)).toEqual({ total: 2, last: 2, startedAt: 100 })
  const prev = { total: 5, last: 2, startedAt: 100 }
  expect(addCost(prev, 3, 100)).toEqual({ total: 6, last: 3, startedAt: 100 })
  expect(addCost(prev, 2, 100)).toEqual({ total: 5, last: 2, startedAt: 100 })
  expect(addCost(prev, 1, 100)).toEqual({ total: 6, last: 1, startedAt: 100 })
  expect(addCost(prev, 9, 200)).toEqual({ total: 14, last: 9, startedAt: 200 })
  expect(addCost({ total: 'x' }, 2, 100)).toEqual({ total: 2, last: 2, startedAt: 100 })
})

test('record: after a turn, also with the panel closed; /clear then a dearer turn adds up; only numbers', async () => {
  const store: Record<string, unknown> = { 'panel:closed:me': true }
  const b = counting(store)
  await b.turn()
  expect(store[MINE]).toEqual({ total: 2, last: 2, startedAt: 100 })
  expect(b.w.runs).toBe(0)
  b.usage = { usd: 2.5, startedAt: 100 }
  await b.turn()
  b.usage = { usd: 4, startedAt: 300 }
  await b.turn()
  expect(store[MINE]).toEqual({ total: 6.5, last: 4, startedAt: 300 })
  for (const v of Object.values(store[MINE] as object)) expect(typeof v).toBe('number')
})

test('no cost, terminal, panel: false: nothing written', async () => {
  const bare: Record<string, unknown> = {}
  const b = counting(bare)
  b.usage.usd = undefined
  await b.turn()
  expect(bare[MINE]).toBeUndefined()

  const term: Record<string, unknown> = {}
  const t = counting(term)
  t.$.session.surfaces = async () => ['terminal']
  await t.turn()
  expect(term[MINE]).toBeUndefined()

  const off: Record<string, unknown> = {}
  await counting(off, { options: { panel: false } }).turn()
  expect(off[MINE]).toBeUndefined()
})

test('family sum: all descendants, the archived read once, one without a number is unknown', async () => {
  const of = (total: number) => ({ total, last: total, startedAt: 1 })
  const store: Record<string, unknown> = { 'cost:kid': of(1), 'cost:old': of(2), [MINE]: of(0.5) }
  const b = counting(store)
  b.w.list = JSON.stringify([KID, { ...KID, sessionId: 'old', isArchived: true }, { ...KID, sessionId: 'new' }])
  await b.start()
  expect(b.state.panel.familyCost).toEqual({ usd: 3.5, unknown: 1, own: 0.5 })
  store['cost:kid'] = of(10)
  store['cost:old'] = of(100)
  await b.start()
  expect(b.state.panel.familyCost).toEqual({ usd: 12.5, unknown: 1, own: 0.5 })
})

test('store fails: the turn and the panel go on', async () => {
  const b = counting({})
  b.$.store.set = async () => { throw new Error('no store') }
  b.$.store.get = async (k: string) => { if (/^cost:(me|kid)$/.test(k)) throw new Error('no store'); return undefined }
  await b.turn()
  expect(b.w.runs).toBe(1)
  expect(b.state.panel.familyCost).toBeNull()
})
