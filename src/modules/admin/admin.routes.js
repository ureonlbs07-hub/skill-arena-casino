const express = require('express')
const router = express.Router()
const crypto = require('crypto')
const paymentService = require('../payment/payment.service')
const adminService = require('./admin.service')
const db = require('../../config/database')
const { createSession, revokeSession, requireAdmin } = require('../../utils/adminAuth')

router.post('/login', (req, res) => {
  const expected = process.env.ADMIN_PASSWORD
  if (!expected) return res.status(503).json({ success: false, error: 'Configure ADMIN_PASSWORD no arquivo .env' })
  const supplied = typeof req.body?.password === 'string' ? Buffer.from(req.body.password) : Buffer.alloc(0)
  const configured = Buffer.from(expected)
  if (supplied.length !== configured.length || !crypto.timingSafeEqual(supplied, configured)) {
    return res.status(401).json({ success: false, error: 'Senha incorreta' })
  }
  res.json({ success: true, token: createSession() })
})

router.post('/logout', requireAdmin, (req, res) => {
  revokeSession(req.get('x-admin-token') || req.body.token)
  res.json({ success: true })
})

router.get('/visits', requireAdmin, require('./visits').summary)

router.get('/data', requireAdmin, async (req, res, next) => {
  try {
    const [houseBalance, transactions, settings, rooms] = await Promise.all([
      paymentService.getHouseBalance(),
      paymentService.getAllTransactions(),
      adminService.getAllSettings(),
      db.query(`SELECT * FROM rooms WHERE ended = FALSE ORDER BY created_at DESC`)
    ])
    res.json({ houseBalance, rooms: rooms.rows, transactions, settings })
  } catch (error) { next(error) }
})

router.get('/payments/pending', requireAdmin, async (req, res, next) => {
  try { res.json({ transactions: await paymentService.getPendingPayments() }) } catch (error) { next(error) }
})

router.get('/settings', requireAdmin, async (req, res, next) => {
  try {
    const settings = await adminService.getAllSettings()
    res.json({ settings, monetizationEnabled: settings.monetization_enabled === 'true' })
  } catch (error) { next(error) }
})

router.post('/settings', requireAdmin, async (req, res, next) => {
  try {
    if (typeof req.body?.monetizationEnabled !== 'boolean') return res.status(400).json({ success: false, error: 'monetizationEnabled deve ser booleano' })
    if (req.body.monetizationEnabled && !process.env.PIX_KEY) return res.status(400).json({ success: false, error: 'Configure PIX_KEY no arquivo .env antes de ativar as apostas.' })
    await adminService.updateSetting('monetization_enabled', req.body.monetizationEnabled ? 'true' : 'false')
    res.json({ success: true })
  } catch (error) { next(error) }
})

router.post('/confirm-payment', requireAdmin, async (req, res, next) => {
  try {
    if (!req.body?.transactionId) return res.status(400).json({ success: false, error: 'transactionId obrigatório' })
    const room = await paymentService.confirmPayment(req.body.transactionId)
    const progress = await db.query(`SELECT COUNT(*) FILTER (WHERE paid)::int AS paid_count, COUNT(*)::int AS player_count FROM room_players WHERE room_code = $1`, [room.code])
    const requiredPlayers = Number(room.max_players || 2)
    const paidPlayers = Number(progress.rows[0]?.paid_count || 0)
    const allPaid = paidPlayers === requiredPlayers && Number(progress.rows[0]?.player_count || 0) === requiredPlayers
    res.json({ success: true, hostPaid: room.host_paid, guestPaid: room.guest_paid, paidPlayers, requiredPlayers, allPaid, bothPaid: allPaid })
  } catch (error) { next(error) }
})

router.post('/cancel-payment', requireAdmin, async (req, res, next) => {
  try {
    if (!req.body?.transactionId) return res.status(400).json({ success: false, error: 'transactionId obrigatório' })
    const payment = await paymentService.cancelPayment(req.body.transactionId)
    if (global.io && payment.user_id) global.io.to(payment.user_id).emit('paymentCancelled', { roomId: payment.roomId })
    res.json({ success: true })
  } catch (error) { next(error) }
})

module.exports = router
