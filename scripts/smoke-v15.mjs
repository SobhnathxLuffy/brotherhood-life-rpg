/**
 * v1.5 smoke test — REAL cheat consequences.
 *
 * Fixes verified here (umang vault rate ×2, sobhnath ×1):
 *  1. Tier 0 catch = FULL -30 XP (feeds weekly/total XP) + vault toll
 *     (-30 XP × the cheater's own rate) — the vault is no longer untouched.
 *  2. Vault DEBT: tolls push the balance below zero with NO floor; spending
 *     and the watch stopwatch are hard-blocked until real XP repays it.
 *  3. Floor exploit closed: a catch that lands on the -30 day floor escalates
 *     to Tier 1 (lockdown + 0.5x XP) even when the XP steal is clipped, and
 *     repeat catches in one day STACK lockdown days (cap 3) — no "-29 free
 *     cheat", no "-1 only" steals.
 *  4. Tier 2: cheating DURING lockdown = forfeit + boss heal + toll + extended
 *     sentence.
 *
 * Run against the local production standalone server on :3000.
 * Prereq: node scripts/reset-dev-pins.mjs && node scripts/setup-v15-dev.mjs clear-today
 * Usage:  node scripts/smoke-v15.mjs
 */
import { execSync } from 'node:child_process'
const BASE = 'http://localhost:3000'
const ROOT = new URL('..', import.meta.url).pathname

let failures = 0
let n = 0
function check(name, cond, extra = '') {
  n++
  if (cond) console.log(`  PASS  ${name}${extra ? ` — ${extra}` : ''}`)
  else { console.log(`  FAIL  ${name}${extra ? ` — ${extra}` : ''}`); failures++ }
}

async function login(pid, pin) {
  const res = await fetch(`${BASE}/api/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'login', playerId: pid, pin }),
  })
  const cookie = (res.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ')
  return { res, cookie }
}
const state = async (cookie) => (await fetch(`${BASE}/api/state`, { headers: cookie ? { cookie } : {} })).json()
async function post(path, cookie, payload) {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(payload),
  })
  return { res, body: await res.json().catch(() => ({})) }
}
const istOffsetDate = (o) => new Date(Date.now() + 5.5 * 3600 * 1000 + o * 86400000).toISOString().slice(0, 10)
const run = (args) => execSync(`node scripts/setup-v15-dev.mjs ${args}`, { cwd: ROOT, stdio: 'pipe' })
const backdate = (catcher, mins) => run(`backdate ${catcher} ${mins}`)
const dumpLockdowns = (pid) => JSON.parse(run(`lockdowns ${pid}`).toString().trim().split('\n').pop())

async function main() {
  console.log('== 1. logins ==')
  const sob = await login('sobhnath', '1111')
  check('sobhnath login', sob.res.status === 200 && !!sob.cookie)
  const um = await login('umang', '2222')
  check('umang login', um.res.status === 200 && !!um.cookie)

  console.log('== 2. Tier 0: full 30 XP steal + vault toll (umang rate ×2 → 60m) ==')
  const l1 = await post('/api/quests/log', um.cookie, { studyQuestions: 15 })
  check('umang logs +15Q (+30 XP)', l1.res.status === 200 && l1.body.questXp === 30, `questXp=${l1.body.questXp}`)
  const s2a = await state(sob.cookie)
  const uNet1 = s2a.players.umang.todayLog.netXp
  const uWeekly1 = s2a.players.umang.weeklyXp
  check('umang vault credited 60m (30 XP × 2x)', s2a.players.umang.entBankMins === 60, `vault=${s2a.players.umang.entBankMins}`)
  const sn1 = await post('/api/snitch', sob.cookie, { target: 'umang', violation: 'youtube_no_timer', note: 'smoke tier0' })
  check('tier 0 verdict', sn1.res.status === 200 && sn1.body.tier === 0, `tier=${sn1.body.tier}`)
  check('FULL -30 XP stolen (no partial steal above zero)', sn1.body.loss === 30, `loss=${sn1.body.loss}`)
  check('vault toll = 60m (30 XP × umang 2x)', sn1.body.vaultToll === 60, `toll=${sn1.body.vaultToll}`)
  check('no lockdown on a plain tier 0', sn1.body.locked === 0, `locked=${sn1.body.locked}`)
  const s2b = await state(sob.cookie)
  check('umang netXp dropped the full 30', s2b.players.umang.todayLog.netXp === uNet1 - 30, `${uNet1} → ${s2b.players.umang.todayLog.netXp}`)
  check('umang weeklyXp dropped 30 (overall XP hit)', s2b.players.umang.weeklyXp === uWeekly1 - 30, `${uWeekly1} → ${s2b.players.umang.weeklyXp}`)
  check('umang vault tolled to 0 (was 60)', s2b.players.umang.entBankMins === 0, `vault=${s2b.players.umang.entBankMins}`)
  const lossRow = s2b.feed.find((e) => e.eventType === 'SNITCH_LOSS' && e.playerId === 'umang' && e.logDate === s2b.ist.date)
  check('SNITCH_LOSS audit row names the toll', !!lossRow && (lossRow.note || '').includes('vault toll -60m'), lossRow ? (lossRow.note || '').slice(0, 70) : 'MISSING')
  const gainRow = s2b.feed.find((e) => e.eventType === 'SNITCH_GAIN' && e.playerId === 'sobhnath' && e.logDate === s2b.ist.date)
  check('catcher banks +30 XP', !!gainRow && gainRow.deltaXp === 30, gainRow ? `delta=${gainRow.deltaXp}` : 'MISSING')
  check('sobhnath vault +30 reward (rate ×1)', s2b.players.sobhnath.entBankMins === 30, `vault=${s2b.players.sobhnath.entBankMins}`)

  console.log('== 3. vault DEBT: toll on a near-empty vault goes negative + spending/watch blocked ==')
  const l2 = await post('/api/quests/log', um.cookie, { studyQuestions: 7.5 })
  check('umang logs +7.5Q (day total 22.5Q → 45 XP, vault +30)', l2.res.status === 200 && l2.body.questXp === 45, `questXp=${l2.body.questXp}`)
  backdate('sobhnath', 90)
  const sn2 = await post('/api/snitch', sob.cookie, { target: 'umang', violation: 'other', note: 'smoke debt' })
  check('second tier 0 verdict', sn2.res.status === 200 && sn2.body.tier === 0, `tier=${sn2.body.tier}`)
  const s3 = await state(sob.cookie)
  check('umang vault in DEBT (-30, NOT floored at 0)', s3.players.umang.entBankMins === -30, `vault=${s3.players.umang.entBankMins}`)
  const sp1 = await post('/api/ent', um.cookie, { action: 'spend', mins: 5 })
  check('spending blocked in debt', sp1.res.status === 400 && (sp1.body.error || '').includes('DEBT'), sp1.body.error || '')
  const wt1 = await post('/api/ent', um.cookie, { action: 'start' })
  check('watch stopwatch blocked in debt', wt1.res.status === 400 && (wt1.body.error || '').includes('DEBT'), wt1.body.error || '')

  console.log('== 4. floor exploit CLOSED: cheap steals escalate instead ==')
  const l3 = await post('/api/quests/log', sob.cookie, { studyQuestions: 10 })
  check('sobhnath logs +10Q (questXp 20)', l3.res.status === 200 && l3.body.questXp === 20, `questXp=${l3.body.questXp}`)
  const s4a = await state(sob.cookie)
  const umVault4 = s4a.players.umang.entBankMins // -30 (in debt)
  check('sobhnath net 80 (20 quest + 60 catch rewards)', s4a.players.sobhnath.todayLog.netXp === 80, `net=${s4a.players.sobhnath.todayLog.netXp}`)
  check('sobhnath vault 80', s4a.players.sobhnath.entBankMins === 80, `vault=${s4a.players.sobhnath.entBankMins}`)

  // sobhnath catches: 80 → 50 → 20 → -10 (three full tier-0 steals)
  backdate('umang', 90)
  const c1 = await post('/api/snitch', um.cookie, { target: 'sobhnath', violation: 'quest_fakery', note: 'smoke c1' })
  check('catch#1 tier 0 full steal', c1.res.status === 200 && c1.body.tier === 0 && c1.body.loss === 30, `tier=${c1.body.tier} loss=${c1.body.loss}`)
  const s4b = await state(um.cookie)
  check('catcher umang vault +60 reward (debt repaid → 30)', s4b.players.umang.entBankMins === umVault4 + 60, `vault=${s4b.players.umang.entBankMins}`)
  check('sobhnath net 50', s4b.players.sobhnath.todayLog.netXp === 50, `net=${s4b.players.sobhnath.todayLog.netXp}`)
  check('sobhnath vault tolled 50', s4b.players.sobhnath.entBankMins === 50, `vault=${s4b.players.sobhnath.entBankMins}`)

  backdate('umang', 90)
  const c2 = await post('/api/snitch', um.cookie, { target: 'sobhnath', violation: 'faked_reps', note: 'smoke c2' })
  check('catch#2 tier 0 full steal', c2.res.status === 200 && c2.body.tier === 0 && c2.body.loss === 30, `tier=${c2.body.tier}`)
  const s4c = await state(um.cookie)
  check('sobhnath net 20', s4c.players.sobhnath.todayLog.netXp === 20, `net=${s4c.players.sobhnath.todayLog.netXp}`)

  backdate('umang', 90)
  const c3 = await post('/api/snitch', um.cookie, { target: 'sobhnath', violation: 'dodged_punishment', note: 'smoke c3' })
  check('catch#3 tier 0 full steal', c3.res.status === 200 && c3.body.tier === 0 && c3.body.loss === 30, `tier=${c3.body.tier}`)
  const s4d = await state(um.cookie)
  check('sobhnath net -10 (still no lockdown above zero)', s4d.players.sobhnath.todayLog.netXp === -10, `net=${s4d.players.sobhnath.todayLog.netXp}`)
  check('sobhnath vault -10 (toll made it negative)', s4d.players.sobhnath.entBankMins === -10, `vault=${s4d.players.sobhnath.entBankMins}`)

  // catch#4 (-10 → floored -30): TIER 1 — clipped steal + toll + lockdown stack
  backdate('umang', 90)
  const c4 = await post('/api/snitch', um.cookie, { target: 'sobhnath', violation: 'other', note: 'smoke c4 floor' })
  check('catch#4 escalates to TIER 1 (lands on floor)', c4.res.status === 200 && c4.body.tier === 1, `tier=${c4.body.tier}`)
  check('steal clipped to 20 by the agreed -30 floor', c4.body.loss === 20, `loss=${c4.body.loss}`)
  check('vault toll still full 30m', c4.body.vaultToll === 30, `toll=${c4.body.vaultToll}`)
  check('lockdown stack: 3 days (4th catch today)', c4.body.locked === 3, `locked=${c4.body.locked}`)
  const s4e = await state(um.cookie)
  check('sobhnath net floored at exactly -30', s4e.players.sobhnath.todayLog.netXp === -30, `net=${s4e.players.sobhnath.todayLog.netXp}`)
  check('sobhnath vault -40', s4e.players.sobhnath.entBankMins === -40, `vault=${s4e.players.sobhnath.entBankMins}`)
  const tml = s4e.players.sobhnath.tomorrowLog
  check('tomorrow LOCKDOWN armed', !!tml && tml.isLockdown === true, `isLockdown=${tml?.isLockdown}`)
  check('lockdown = 0.5x XP', !!tml && tml.xpMultiplier === 0.5, `mult=${tml?.xpMultiplier}`)

  // catch#5 (already at floor): steal 0 (agreement kept), toll 30, +1 lockdown day
  backdate('umang', 90)
  const c5 = await post('/api/snitch', um.cookie, { target: 'sobhnath', violation: 'other', note: 'smoke c5 free-cheat attempt' })
  check('catch#5 at floor still registers (tier 1)', c5.res.status === 200 && c5.body.tier === 1, `tier=${c5.body.tier}`)
  check('XP steal 0 (floor holds — agreement kept)', c5.body.loss === 0, `loss=${c5.body.loss}`)
  check('sentence extended +3 more days (stack keeps growing)', c5.body.locked === 3, `locked=${c5.body.locked}`)
  const s4f = await state(um.cookie)
  check('net stays floored -30', s4f.players.sobhnath.todayLog.netXp === -30, `net=${s4f.players.sobhnath.todayLog.netXp}`)
  check('vault debt deepens to -70', s4f.players.sobhnath.entBankMins === -70, `vault=${s4f.players.sobhnath.entBankMins}`)
  const locksSob = dumpLockdowns('sobhnath')
  check('lockdowns stacked tomorrow..+6 (3d per catch, two catches)', [1, 2, 3, 4, 5, 6].every((o) => locksSob[istOffsetDate(o)] === true), JSON.stringify(locksSob))
  check('sentence stops at the stack cap (+7 untouched)', locksSob[istOffsetDate(7)] === false, '')

  // catcher daily cap
  backdate('umang', 90)
  const c6 = await post('/api/snitch', um.cookie, { target: 'sobhnath', violation: 'other', note: 'cap attempt' })
  check('6th catch blocked by daily cap (max 5)', c6.res.status === 400 && (c6.body.error || '').includes('Max 5'), c6.body.error || '')

  console.log('== 5. Tier 2: cheat DURING lockdown → forfeit + boss heal + toll + sentence extended ==')
  const l4 = await post('/api/quests/log', sob.cookie, { studyQuestions: 100 })
  check('sobhnath grinds +100Q (questXp 140)', l4.res.status === 200 && l4.body.questXp === 140, `questXp=${l4.body.questXp}`)
  const s5a = await state(sob.cookie)
  const umVault5 = s5a.players.umang.entBankMins // 270 (5 catcher rewards repaid the -30 debt)
  check('sobhnath net 90 (boss trigger zone)', s5a.players.sobhnath.todayLog.netXp === 90, `net=${s5a.players.sobhnath.todayLog.netXp}`)
  check('logging repaid the vault debt (-70 + 120 effective = 50)', s5a.players.sobhnath.entBankMins === 50, `vault=${s5a.players.sobhnath.entBankMins}`)
  check('co-op boss took the hit (700 → 560)', s5a.week.bossCurrentHp === 560, `boss=${s5a.week.bossCurrentHp}`)
  run('force-lockdown umang')
  backdate('sobhnath', 90)
  const c7 = await post('/api/snitch', sob.cookie, { target: 'umang', violation: 'quest_fakery', note: 'smoke tier2' })
  check('tier 2 verdict (cheat during lockdown)', c7.res.status === 200 && c7.body.tier === 2, `tier=${c7.body.tier}`)
  check('sentence extended 3 days', c7.body.locked === 3, `locked=${c7.body.locked}`)
  check('vault toll 60 applied even in lockdown', c7.body.vaultToll === 60, `toll=${c7.body.vaultToll}`)
  const s5b = await state(sob.cookie)
  check('weekly PvP forfeited by umang', s5b.week.pvpForfeitedBy === 'umang', `forfeit=${s5b.week.pvpForfeitedBy}`)
  check('boss healed back to 700', s5b.week.bossCurrentHp === 700, `boss=${s5b.week.bossCurrentHp}`)
  check('umang vault tolled -60 (in-lockdown cheat still pays)', s5b.players.umang.entBankMins === umVault5 - 60, `${umVault5} → ${s5b.players.umang.entBankMins}`)
  check('umang today flagged lockdown @0.5x', s5b.players.umang.todayLog.isLockdown === true && s5b.players.umang.todayLog.xpMultiplier === 0.5, '')
  const locksUm = dumpLockdowns('umang')
  check('umang lockdown tomorrow..+3', [1, 2, 3].every((o) => locksUm[istOffsetDate(o)] === true), JSON.stringify(locksUm))

  console.log('== 6. guards + regression ==')
  const cd = await post('/api/snitch', sob.cookie, { target: 'umang', violation: 'other', note: 'cooldown test' })
  check('cooldown enforced (60m)', cd.res.status === 400 && (cd.body.error || '').includes('cooldown'), cd.body.error || '')
  const self1 = await post('/api/snitch', um.cookie, { target: 'umang', violation: 'other' })
  check('self-snitch rejected', self1.res.status === 400, self1.body.error || '')
  const anon = await post('/api/snitch', null, { target: 'umang', violation: 'other' })
  check('anonymous snitch rejected (401)', anon.res.status === 401, `status=${anon.res.status}`)
  const sp2 = await post('/api/ent', um.cookie, { action: 'spend', mins: 5 })
  check('lockdown blocks umang spending', sp2.res.status === 400 && (sp2.body.error || '').includes('LOCKDOWN'), sp2.body.error || '')
  const un1 = await post('/api/quests/undo', sob.cookie, {})
  check('undo still works alongside sanctions', un1.res.status === 200 && (un1.body.undone || '').includes('100 questions'), un1.body.undone || '')
  const s6 = await state(sob.cookie)
  check('sobhnath net back to 0 after undo (20 quest + 90 rewards - 110 losses)', s6.players.sobhnath.todayLog.netXp === 0, `net=${s6.players.sobhnath.todayLog.netXp}`)
  check('undo refunds only up to balance — never CREATES debt (0)', s6.players.sobhnath.entBankMins === 0, `vault=${s6.players.sobhnath.entBankMins}`)
  const sp3 = await post('/api/ent', sob.cookie, { action: 'spend', mins: 5 })
  check('empty vault blocks spending after undo', sp3.res.status === 400 && (sp3.body.error || '').includes('empty'), sp3.body.error || '')

  console.log(failures === 0 ? `\nALL ${n} CHECKS PASSED` : `\n${failures}/${n} CHECK(S) FAILED`)
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((e) => { console.error(e); process.exit(1) })
