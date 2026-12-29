const db = require('../../config/database')
const fs = require('node:fs')
const path = require('node:path')
const schema = fs.readFileSync(path.join(__dirname, '../../../database/visits.sql'), 'utf8')
const today = "(now() AT TIME ZONE 'America/Sao_Paulo')::date"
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
  await ensureTable()
  await db.query(`INSERT INTO site_visits(day, source, hits) VALUES (${today}, $1, 1)
    ON CONFLICT (day, source) DO UPDATE SET hits = site_visits.hits + 1`, [source])
  res.sendStatus(204)
}

async function summary(req, res) {
  await ensureTable()
  const { rows } = await db.query(`SELECT source, sum(hits) AS total,
    coalesce(sum(hits) FILTER (WHERE day = ${today}), 0) AS today
    FROM site_visits GROUP BY source`)
  const counts = { total: 0, today: 0, pessoal: 0, business: 0, outros: 0 }
  for (const row of rows) {
    counts[row.source] = Number(row.total)
    counts.total += Number(row.total)
    counts.today += Number(row.today)
  }
  res.set('Cache-Control', 'no-store').json(counts)
}

module.exports = { record, summary }
