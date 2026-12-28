const crypto = require('crypto')

const sessions = new Set()

function createSession() {
  const token = crypto.randomBytes(32).toString('hex')
  sessions.add(token)
  return token
}

function revokeSession(token) {
  sessions.delete(token)
}

function requireAdmin(req, res, next) {
  const token = req.get('x-admin-token') || req.body?.token
  if (!token || !sessions.has(token)) return res.status(401).json({ success: false, error: 'Sessão administrativa inválida' })
  next()
}

module.exports = { createSession, revokeSession, requireAdmin }
