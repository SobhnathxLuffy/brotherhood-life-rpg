/**
 * Dev-only setup for the v1.5 snitch-consequences smoke test.
 * Local SQLite only — never touches production.
 *
 * Modes:
 *   clear-today                  — deterministic snitch baseline for TODAY:
 *                                  future logs (lockdown walks) deleted, today's
 *                                  SNITCH ledger rows deleted + nets recomputed,
 *                                  week reset (boss 700 / PvP fresh / HP 100),
 *                                  vaults zeroed, open watch sessions closed,
 *                                  boss hits cleared for today.
 *   backdate <catcher> <mins>    — moves <catcher>'s SNITCH_GAIN rows for today
 *                                  back <mins> minutes (bypasses the 60-min
 *                                  cooldown so the suite can snitch repeatedly).
 *   force-lockdown <player>      — sets today's log isLockdown + 0.5x (creates
 *                                  the log if missing) — used to stage a Tier-2
 *                                  "cheat during lockdown" catch.
 *   lockdowns <player>           — prints JSON {date: isLockdown} for
 *                                  today+1..today+4 (the suite asserts stacked
 *                                  lockdown days through this dump).
 *
 * Usage: node scripts/setup-v15-dev.mjs <mode> [args...]
 */
import { PrismaClient } from '@prisma/client'

const db = new PrismaClient({ datasources: { db: { url: 'file:../db/custom.db' } } })

const IST_OFFSET = 5.5 * 60 * 60 * 1000
function istDateStr(d = new Date()) {
  return new Date(d.getTime() + IST_OFFSET).toISOString().slice(0, 10)
}
function istDateOffset(offset, d = new Date()) {
  return istDateStr(new Date(d.getTime() + offset * 86400000))
}
function mondayOf(dateStr) {
  const [y, mo, d] = dateStr.split('-').map(Number)
  const dt = new Date(Date.UTC(y, mo - 1, d))
  dt.setUTCDate(dt.getUTCDate() - ((dt.getUTCDay() + 6) % 7))
  return dt.toISOString().slice(0, 10)
}
const round2 = (n) => Math.round(n * 100) / 100

async function ensureWeek(dateStr) {
  const m = mondayOf(dateStr)
  return db.week.upsert({ where: { startDate: m }, update: {}, create: { startDate: m, bossName: 'v1.5 Smoke Boss' } })
}

async function clearToday() {
  const today = istDateStr()
  const future = [0, 1, 2, 3, 4, 5, 6, 7].map((o) => istDateOffset(o, new Date(`${today}T12:00:00Z`)))
  await ensureWeek(today)

  // 1. today + future logs die completely (fresh quest counts, undo stacks,
  //    lockdown walks) along with every ledger row attached to those dates
  await db.ledger.deleteMany({ where: { logDate: { in: future } } })
  await db.dailyLog.deleteMany({ where: { logDate: { in: future } } })

  // 2. fresh week: boss untouched, PvP fresh, both at 100 HP
  const week = await ensureWeek(today)
  await db.week.update({
    where: { id: week.id },
    data: { bossCurrentHp: week.bossMaxHp, bossDefeated: false, sobhnathHp: 100, umangHp: 100, sobhnathKo: false, umangKo: false, pvpForfeitedBy: null, pvpWinner: null },
  })

  // 3. open watches closed + vaults zeroed
  await db.entSession.deleteMany({ where: { endedAt: null } })
  await db.player.updateMany({ data: { entBankMins: 0 } })
  console.log(`clear-today ok — ${today}`)
}

async function backdate(catcher, mins) {
  const today = istDateStr()
  const rows = await db.ledger.findMany({ where: { playerId: catcher, eventType: 'SNITCH_GAIN', logDate: today } })
  for (const r of rows) {
    await db.ledger.update({ where: { id: r.id }, data: { createdAt: new Date(r.createdAt.getTime() - mins * 60000) } })
  }
  console.log(`backdate ok — ${catcher}: ${rows.length} row(s) -${mins}m`)
}

async function forceLockdown(pid) {
  const today = istDateStr()
  const week = await ensureWeek(today)
  const log = await db.dailyLog.upsert({
    where: { playerId_logDate: { playerId: pid, logDate: today } },
    update: { isLockdown: true, xpMultiplier: 0.5 },
    create: { playerId: pid, logDate: today, weekId: week.id, isLockdown: true, xpMultiplier: 0.5 },
  })
  console.log(`force-lockdown ok — ${pid} log #${log.id} lockdown @ 0.5x`)
}

async function dumpLockdowns(pid) {
  const out = {}
  for (let o = 0; o <= 7; o++) {
    const d = istDateOffset(o, new Date(`${istDateStr()}T12:00:00Z`))
    const log = await db.dailyLog.findUnique({ where: { playerId_logDate: { playerId: pid, logDate: d } } })
    out[d] = !!log?.isLockdown
  }
  console.log(JSON.stringify(out))
}

const [, , mode, arg1, arg2] = process.argv
const modes = { 'clear-today': clearToday, backdate: () => backdate(arg1, Number(arg2)), 'force-lockdown': () => forceLockdown(arg1), lockdowns: () => dumpLockdowns(arg1) }
if (!modes[mode]) {
  console.error('usage: node scripts/setup-v15-dev.mjs clear-today | backdate <catcher> <mins> | force-lockdown <player> | lockdowns <player>')
  process.exit(1)
}

modes[mode]()
  .catch((e) => { console.error(e); process.exit(1) })
  .finally(() => db.$disconnect())
