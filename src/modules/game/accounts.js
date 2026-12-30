const express = require('express')
const bcrypt = require('bcrypt')
const crypto = require('node:crypto')
const cookie = require('cookie')
const { rateLimit } = require('express-rate-limit')
const db = require('../../config/database')
const schema = require('node:fs').readFileSync(require.resolve('../../../database/players.sql'), 'utf8')
let ready
function init() {
  if (!ready) ready = db.query(schema).catch(error => { ready = null; throw error })
  return ready
}
const cookieName = 'arena_session'
const options = { httpOnly: true, secure: process.env.NODE_ENV === 'production' || !!process.env.RENDER, sameSite: 'lax', path: '/' }
const digest = token => crypto.createHash('sha256').update(token).digest('hex')
function sessionKey(req) {
  const token = cookie.parse(req.headers.cookie || '')[cookieName]
  return token && digest(token)
}
async function player(req) {
  const key = sessionKey(req)
  if (!key) return null
  await init()
  const result = await db.query(`SELECT u.id, u.username, s.expires_at FROM player_sessions s
    JOIN users u ON u.id=s.player_id WHERE s.token_hash=$1 AND s.expires_at>now()`, [key])
  return result.rows[0]
}
async function requirePlayer(req, res, next) {
  if (!await player(req)) return res.status(401).json({ error: 'Entre para jogar online.' })
  next()
}
function routes(io) {
  const router = express.Router()
  router.use((req,res,next) => {
    res.set('Cache-Control','no-store')
    if (!req.is('application/json') || !['same-origin',undefined].includes(req.get('sec-fetch-site'))) return res.sendStatus(403)
    next()
  })
  router.post('/logout', async (req,res) => {
    const key = sessionKey(req)
    if (key) {
      await init()
      await db.query('DELETE FROM player_sessions WHERE token_hash=$1',[key])
      io.in('session:' + key).disconnectSockets(true)
    }
    res.clearCookie(cookieName, options).sendStatus(204)
  })
  const limit = rateLimit({ windowMs: 15*60*1000, limit: 20, skipSuccessfulRequests: true,
    message: { error: 'Muitas tentativas. Tente novamente em 15 minutos.' } })
  router.post(['/signup','/login'], limit, async (req,res) => {
    const username = typeof req.body?.username === 'string' ? req.body.username.normalize('NFC').trim() : ''
    const password = req.body?.password
    if (!/^[\p{L}\p{N}_.-]{3,24}$/u.test(username)) return res.status(400).json({error:'Use de 3 a 24 letras, números, pontos, traços ou sublinhados, sem espaços.'})
    if (typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password)>72 || !password.trim())
      return res.status(400).json({error:'Use pelo menos 8 caracteres e no máximo 72 bytes na senha.'})
    await init()
    const handle = username.toLocaleLowerCase('pt-BR')
    const signup = req.path === '/signup'
    let id, hash
    if (signup) {
      id = crypto.randomUUID()
      hash = await bcrypt.hash(password,12)
    } else {
      const {rows:[account]} = await db.query('SELECT player_id,password_hash FROM player_accounts WHERE handle=$1',[handle])
      if (!account || !await bcrypt.compare(password,account.password_hash)) return res.status(401).json({error:'Apelido ou senha incorretos.'})
      id = account.player_id
    }
    const token = crypto.randomBytes(32).toString('hex')
    const client = await db.getClient()
    const oldKey = sessionKey(req)
    try {
      await client.query('BEGIN')
      if (signup) {
        await client.query('INSERT INTO users(id,username) VALUES($1,$2)',[id,username])
        await client.query('INSERT INTO player_accounts(player_id,handle,password_hash) VALUES($1,$2,$3)',[id,handle,hash])
      }
      await client.query('DELETE FROM player_sessions WHERE expires_at <= now() OR token_hash=$1',[oldKey])
      await client.query("INSERT INTO player_sessions VALUES($1,$2,now()+interval '7 days')",[digest(token),id])
      await client.query('COMMIT')
    } catch(error) {
      await client.query('ROLLBACK')
      if (error.code === '23505') return res.status(409).json({error:'Apelido em uso. Entre com sua senha ou escolha outro.'})
      throw error
    } finally { client.release() }
    if (oldKey) io.in('session:' + oldKey).disconnectSockets(true)
    res.cookie(cookieName,token,{...options,maxAge:604800000}).sendStatus(204)
  })
  return router
}
async function authenticate(socket,next) {
  try {
    const req = socket.request
    if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) return next(new Error('Origem inválida'))
    const user = await player(req)
    if (!user) return next(new Error('LOGIN_REQUIRED'))
    socket.data.playerId = user.id
    socket.data.user = user
    socket.join('session:' + sessionKey(req))
    const timer = setTimeout(() => socket.disconnect(true),user.expires_at - Date.now())
    socket.once('disconnect', () => clearTimeout(timer))
    next()
  } catch { next(new Error('Multiplayer indisponível. Tente novamente.')) }
}
module.exports = { routes, authenticate, requirePlayer }
