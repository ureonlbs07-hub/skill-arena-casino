const crypto = require('crypto')
const QRCode = require('qrcode')
const db = require('../../config/database')
const { buildPixPayload } = require('../../utils/helpers')

class PaymentService {
  async getPaymentConfig() {
    const result = await db.query(`SELECT key, value FROM settings WHERE key IN ('entry_fee','monetization_enabled')`)
    const values = Object.fromEntries(result.rows.map(row => [row.key, row.value]))
    const amount = Number(values.entry_fee || 10)
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('Configure um valor de entrada válido em settings.entry_fee.')
    return { enabled: values.monetization_enabled === 'true', amount }
  }

  async createTransaction({ roomId, userId, amount, playerType, playerSeat = null }) {
    const transactionId = crypto.randomUUID()
    const result = await db.query(
      `INSERT INTO transactions (id, user_id, room_code, amount, type, status, player_type, player_seat)
       VALUES ($1, $2, $3, $4, 'entry', 'pending', $5, $6) RETURNING id, amount`,
      [transactionId, userId, roomId, amount, playerType, playerSeat]
    )
    const pixCode = buildPixPayload({
      key: process.env.PIX_KEY,
      amount,
      name: process.env.PIX_RECIPIENT || 'SKILL ARENA',
      city: process.env.PIX_CITY || 'SAO PAULO',
      txid: transactionId.replace(/-/g, '').slice(0, 25)
    })
    const pixQrCode = pixCode ? await QRCode.toDataURL(pixCode, { margin: 1, width: 240 }) : null
    await db.query(`UPDATE transactions SET pix_code = $1, pix_qr_code = $2 WHERE id = $3`, [pixCode, pixQrCode, transactionId])
    return { transactionId: result.rows[0].id, amount: Number(result.rows[0].amount), pixCode, pixQrCode, pixKey: process.env.PIX_KEY || null }
  }

  async confirmPayment(transactionId) {
    const client = await db.getClient()
    try {
      await client.query('BEGIN')
      const tx = await client.query(
        `UPDATE transactions SET status = 'completed', paid_at = COALESCE(paid_at, CURRENT_TIMESTAMP)
         WHERE id = $1 AND status = 'pending' AND type = 'entry'
         RETURNING room_code, player_type, player_seat`, [transactionId]
      )
      if (!tx.rows.length) {
        const existing = await client.query(`SELECT status, room_code FROM transactions WHERE id = $1`, [transactionId])
        if (!existing.rows.length) throw Object.assign(new Error('Pagamento não encontrado'), { status: 404 })
        if (existing.rows[0].status === 'completed') {
          const room = await client.query(`SELECT * FROM rooms WHERE code = $1`, [existing.rows[0].room_code])
          await client.query('COMMIT')
          return room.rows[0]
        }
        throw Object.assign(new Error('Este pagamento não está pendente'), { status: 409 })
      }
      const { room_code, player_type } = tx.rows[0]
      if (!['host', 'guest'].includes(player_type)) throw Object.assign(new Error('Este pagamento antigo não identifica o jogador. Revise a sala manualmente antes de confirmar.'), { status: 409 })
      const playerSeat = tx.rows[0].player_seat == null ? (player_type === 'host' ? 0 : 1) : Number(tx.rows[0].player_seat)
      await client.query(`UPDATE room_players SET paid = TRUE WHERE room_code = $1 AND seat = $2`, [room_code, playerSeat])
      if (playerSeat === 0) await client.query(`UPDATE rooms SET host_paid = TRUE WHERE code = $1`, [room_code])
      if (playerSeat === 1) await client.query(`UPDATE rooms SET guest_paid = TRUE WHERE code = $1`, [room_code])
      const room = await client.query(`SELECT * FROM rooms WHERE code = $1`, [room_code])
      if (!room.rows.length) throw Object.assign(new Error('Sala não encontrada'), { status: 404 })
      const paymentProgress = await client.query(`SELECT ARRAY_AGG(seat ORDER BY seat) FILTER (WHERE paid) AS paid_seats, COUNT(*) FILTER (WHERE paid)::int AS paid_count, COUNT(*)::int AS player_count FROM room_players WHERE room_code = $1`, [room_code])
      await client.query('COMMIT')

      const state = room.rows[0]
      if (global.io) {
        const progress = paymentProgress.rows[0]
        const allPaid = progress.player_count === Number(state.max_players || 2) && progress.paid_count === Number(state.max_players || 2)
        global.io.to(room_code).emit('paymentStatus', {
          roomId: room_code, hostPaid: state.host_paid, guestPaid: state.guest_paid,
          paidSeats: progress.paid_seats || [], paidPlayers: progress.paid_count,
          requiredPlayers: Number(state.max_players || 2), allPaid
        })
        if (allPaid) global.io.to(room_code).emit('bothPaid', { roomId: room_code })
      }
      return state
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {})
      throw error
    } finally { client.release() }
  }

  async cancelPayment(transactionId) {
    const result = await db.query(`UPDATE transactions SET status = 'cancelled' WHERE id = $1 AND status = 'pending' RETURNING room_code, player_type, user_id`, [transactionId])
    if (!result.rows.length) throw Object.assign(new Error('Pagamento pendente não encontrado'), { status: 404 })
    return { ...result.rows[0], roomId: result.rows[0].room_code }
  }

  async getHouseBalance() {
    const result = await db.query(`SELECT COALESCE(SUM(amount), 0) AS total FROM transactions WHERE type = 'house_fee' AND status = 'completed'`)
    return Number(result.rows[0].total) || 0
  }

  async getAllTransactions() {
    const result = await db.query(`SELECT t.*, u.username FROM transactions t LEFT JOIN users u ON u.id = t.user_id WHERE t.type = 'entry' ORDER BY t.created_at DESC LIMIT 100`)
    return result.rows
  }

  async getPendingPayments() {
    const result = await db.query(`SELECT t.*, u.username FROM transactions t LEFT JOIN users u ON u.id = t.user_id WHERE t.status = 'pending' AND t.type = 'entry' ORDER BY t.created_at ASC`)
    return result.rows
  }

  async getTransactionStatus(transactionId) {
    const result = await db.query(`SELECT id, status, room_code, player_type FROM transactions WHERE id = $1`, [transactionId])
    if (!result.rows.length) return { paid: false, status: 'not_found' }
    const transaction = result.rows[0]
    return { paid: transaction.status === 'completed', status: transaction.status, transaction }
  }

  async canRetryPayment(roomId, userId, playerType, playerSeat = null) {
    const result = await db.query(
      `SELECT status FROM transactions WHERE room_code = $1 AND user_id = $2 AND ($3::smallint IS NULL OR player_seat = $3) AND player_type = $4 AND type = 'entry' ORDER BY created_at DESC LIMIT 1`,
      [roomId, userId, playerSeat, playerType]
    )
    return result.rows[0]?.status === 'cancelled'
  }
}

module.exports = new PaymentService()
