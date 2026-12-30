const db = require('../../config/database')
const fs = require('node:fs')
const path = require('node:path')
const schema = fs.readFileSync(path.join(__dirname, '../../../database/visits.sql'), 'utf8')
const today = "(now() AT TIME ZONE 'America/Sao_Paulo')::date"
const { createHash } = require('node:crypto')
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
let ready

function ensureTable() {
  if (!ready) ready = db.query(schema).catch(error => {
    ready = null
    throw error
  })
  return ready
}

async function record(req, res) {
  if (!req.is('application/json') || (req.get('sec-fetch-site') || 'same-origin') !== 'same-origin') {
    return res.sendStatus(403)
  }
  const source = req.body?.source
  if (!['business', 'pessoal', 'outros'].includes(source)) return res.sendStatus(400)
  const browser = req.body.browser
  const hash = typeof browser === 'string' && uuid.test(browser)
    ? createHash('sha256').update(browser.toLowerCase()).digest('hex') : null
  await ensureTable()
  await db.query(`WITH seen AS (
    INSERT INTO arena_browsers(browser_hash,last_day)
      SELECT $2::text, ${today} WHERE $2::text IS NOT NULL
    ON CONFLICT (browser_hash) DO UPDATE SET last_day=greatest(arena_browsers.last_day, excluded.last_day)
  ), hourly AS (
    INSERT INTO access_hours(day,hour_of_day,hits)
    VALUES (${today},extract(hour FROM now() AT TIME ZONE 'America/Sao_Paulo'),1)
    ON CONFLICT(day,hour_of_day) DO UPDATE SET hits=access_hours.hits+1
  ) INSERT INTO site_visits(day, source, hits) VALUES (${today}, $1, 1)
    ON CONFLICT (day, source) DO UPDATE SET hits = site_visits.hits + 1`, [source,hash])
  res.sendStatus(204)
}

async function solo(req,res) {
  if (!req.is('application/json') || (req.get('sec-fetch-site') || 'same-origin') !== 'same-origin') return res.sendStatus(403)
  const id = req.body?.roundId
  if (typeof id !== 'string' || !uuid.test(id)) return res.sendStatus(400)
  await ensureTable()
  await db.query(`INSERT INTO solo_starts(round_id,day) VALUES ($1,${today}) ON CONFLICT DO NOTHING`,[id])
  res.sendStatus(204)
}

async function summary(req, res) {
  await Promise.all([ensureTable(), require('../game/accounts').ensureAccounts()])
  const { rows } = await db.query(`SELECT source, sum(hits) AS total,
    coalesce(sum(hits) FILTER (WHERE day = ${today}), 0) AS today
    FROM site_visits GROUP BY source`)
  const counts = { total: 0, today: 0, pessoal: 0, business: 0, outros: 0 }
  for (const row of rows) {
    counts[row.source] = Number(row.total)
    counts.total += Number(row.total)
    counts.today += Number(row.today)
  }
  const metrics = await db.query(`
    SELECT 'visitors' AS metric, count(*) AS total, count(*) FILTER (WHERE last_day=${today}) AS today FROM arena_browsers
    UNION ALL
    SELECT CASE WHEN g.player_id IS NULL THEN 'passwordAccounts' ELSE 'googleAccounts' END,
      count(*), count(*) FILTER (
        WHERE (u.created_at AT TIME ZONE current_setting('TimeZone') AT TIME ZONE 'America/Sao_Paulo')::date=${today}
      )
    FROM player_accounts a JOIN users u ON u.id=a.player_id
    LEFT JOIN google_players g ON g.player_id=a.player_id GROUP BY 1
    UNION ALL
    SELECT 'solo', count(*), count(*) FILTER (WHERE day=${today}) FROM solo_starts
    UNION ALL
    SELECT game_mode, count(*), count(*) FILTER (
      WHERE (started_at AT TIME ZONE current_setting('TimeZone') AT TIME ZONE 'America/Sao_Paulo')::date=${today}
    ) FROM rooms WHERE started IS TRUE GROUP BY game_mode`)
  counts.googleAccounts = counts.googleAccountsToday = 0
  counts.passwordAccounts = counts.passwordAccountsToday = 0
  counts.games = counts.gamesToday = 0
  counts.x1 = counts.x1Today = counts.duplas = counts.duplasToday = 0
  for (const row of metrics.rows) {
    counts[row.metric] = Number(row.total)
    counts[row.metric+'Today'] = Number(row.today)
    if (['solo','x1','duplas'].includes(row.metric)) {
      counts.games += Number(row.total)
      counts.gamesToday += Number(row.today)
    }
  }
  counts.accounts = counts.googleAccounts + counts.passwordAccounts
  counts.accountsToday = counts.googleAccountsToday + counts.passwordAccountsToday
  const history = await db.query(`
    SELECT to_char(${today}-n,'DD/MM/YYYY') AS day,
      coalesce(sum(hits) FILTER (WHERE source='pessoal'),0)::float8 AS pessoal,
      coalesce(sum(hits) FILTER (WHERE source='business'),0)::float8 AS business,
      coalesce(sum(hits) FILTER (WHERE source='outros'),0)::float8 AS outros,
      coalesce(sum(hits),0)::float8 AS total
    FROM generate_series(0,29) AS days(n)
    LEFT JOIN site_visits v ON v.day=${today}-n
    GROUP BY n ORDER BY n`)
  counts.daily = history.rows
  counts.hourly = (await db.query(`
    SELECT hour_of_day AS hour,hits::float8 AS total FROM access_hours
    WHERE day=${today} ORDER BY hour_of_day DESC`)).rows
  res.set('Cache-Control', 'no-store').json(counts)
}

module.exports = { record, solo, summary }
