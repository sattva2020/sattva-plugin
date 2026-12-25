import { test, expect } from 'claude-code/testing'
import { LANGS, TABLE, pick, strings, langFromText, pickLang } from './i18n.ts'

const CYR = /[Ѐ-ӿ]/
const sample = (v: unknown) => (typeof v === 'function' ? v('2 h', '180k') : v)

test('every string has English, and English has no Cyrillic', async () => {
  for (const [k, row] of Object.entries(TABLE)) {
    expect([k, typeof sample(row.en)]).toEqual([k, 'string'])
    expect([k, CYR.test(sample(row.en))]).toEqual([k, false])
  }
})

test('a missing translation falls back to English, never to the key or an empty string', async () => {
  expect(pick({ en: 'Later' }, 'de')).toBe('Later')
  for (const lang of LANGS) for (const [k, v] of Object.entries(strings(lang))) expect([k, !!sample(v)]).toEqual([k, true])
  expect(strings('de').h).toBe('h') // de has no row of its own for the unit
  expect(strings('ru').handoff).toBe('Передать')
})

test("Claude Code's language setting maps by name or self-name, any case; anything else is English", async () => {
  expect(['Russian', 'РУССКИЙ', 'ru'].map(langFromText)).toEqual(['ru', 'ru', 'ru'])
  expect(['Deutsch', 'german'].map(langFromText)).toEqual(['de', 'de'])
  expect(['Français', 'francais'].map(langFromText)).toEqual(['fr', 'fr'])
  expect(['Español', 'espanol'].map(langFromText)).toEqual(['es', 'es'])
  expect(['japanese', '', undefined].map(langFromText)).toEqual(['en', 'en', 'en'])
})

test("the plugin option wins over the setting; auto follows it", async () => {
  expect(pickLang('de', 'russian')).toBe('de')
  expect(pickLang('auto', 'russian')).toBe('ru')
  expect(pickLang('auto', undefined)).toBe('en')
  expect(pickLang('zh', undefined)).toBe('en')
})

test('the task map words exist in every language and mapDone carries the number', async () => {
  for (const lang of LANGS) {
    const t = strings(lang)
    for (const k of ['mapTitle', 'scopeTasks', 'mapAhead', 'mapWhy', 'mapNow', 'mapPartial'] as const) expect([lang, k, !!t[k]]).toEqual([lang, k, true])
    expect(t.mapDone('12')).toContain('12')
  }
  expect(strings('ru').mapDone('3')).toBe('готово: 3')
  expect(strings('en').mapTitle).toBe('Task map · whole project')
})

test('the words of the orchestrator view exist in every language', async () => {
  for (const lang of LANGS) {
    const t = strings(lang)
    for (const k of ['working', 'tests', 'otherSession', 'mergeReady', 'mergeAsk', 'early', 'ownTitle', 'copied', 'notOpened', 'openUnknown', 'notCopied', 'apiPrices'] as const) expect([lang, k, !!TABLE[k]?.[lang]]).toEqual([lang, k, true])
    expect(t.r_human('/sattva:implement docs/sattva/x/plan.md')).toContain('implement')
    expect(t.r_human('/sattva:implement docs/sattva/x/plan.md')).not.toContain('plan.md')
  }
  expect(strings('ru').mergeText('claude/c', 'main', 'T')).toBe('Влей ветку claude/c (сессия «T») в локальный main: план проверен.')
  expect(strings('ru').mapLine('4', '2', '1')).toBe('готово 4 · начато 2 · впереди 1')
})
