const db = require('../../config/database')
const { generateCode } = require('../../utils/helpers')

class GameService {
  async registerUser(id, username) {
    const result = await db.query(
      `INSERT INTO users (id, username) VALUES ($1, $2)
       ON CONFLICT (id) DO UPDATE SET username = EXCLUDED.username RETURNING id, username`,
      [id, username]
    )
    return result.rows[0]
  }

  async createRoom(hostId, bettingEnabled = false, entryFee = 10, mode = 'x1') {
    const maxPlayers = mode === 'duplas' ? 4 : 2
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = generateCode()
      try {
        const client = await db.getClient()
        try {
          await client.query('BEGIN')
          await client.query(`INSERT INTO rooms (code, host_id, betting_enabled, entry_fee, game_mode, max_players) VALUES ($1, $2, $3, $4, $5, $6)`, [code, hostId, bettingEnabled, entryFee, mode, maxPlayers])
          await client.query(`INSERT INTO room_players (room_code, user_id, seat, team) VALUES ($1, $2, 0, 0)`, [code, hostId])
          await client.query('COMMIT')
        } catch (error) {
          await client.query('ROLLBACK').catch(() => {})
          throw error
        } finally { client.release() }
        return { code, hostId, mode, maxPlayers, players: [{ user_id: hostId, seat: 0, team: 0, paid: false }] }
      } catch (error) {
        if (error.code !== '23505' || attempt === 4) throw error
      }
    }
  }

  async joinRoom(code, userId) {
    const client = await db.getClient()
    try {
      await client.query('BEGIN')
      const roomResult = await client.query(`SELECT * FROM rooms WHERE code = $1 FOR UPDATE`, [code])
      const room = roomResult.rows[0]
      if (!room || room.started || room.ended) { await client.query('ROLLBACK'); return null }
      const playersResult = await client.query(`SELECT * FROM room_players WHERE room_code = $1 ORDER BY seat`, [code])
      const players = playersResult.rows
      if (players.some(player => player.user_id === userId) || players.length >= room.max_players) {
        await client.query('ROLLBACK')
        return null
      }
      const occupied = new Set(players.map(player => Number(player.seat)))
      const seat = Array.from({ length: Number(room.max_players) }, (_, index) => index).find(index => !occupied.has(index))
      if (seat === undefined) { await client.query('ROLLBACK'); return null }
      const team = room.game_mode === 'duplas' ? seat % 2 === 0 ? 0 : 1 : seat
      await client.query(`INSERT INTO room_players (room_code, user_id, seat, team) VALUES ($1, $2, $3, $4)`, [code, userId, seat, team])
      if (seat === 1) await client.query(`UPDATE rooms SET guest_id = $1 WHERE code = $2`, [userId, code])
      const joined = await client.query(`SELECT * FROM room_players WHERE room_code = $1 ORDER BY seat`, [code])
      await client.query('COMMIT')
      return { room, seat, players: joined.rows }
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {})
      throw error
    } finally { client.release() }
  }

  async startGame(code) {
    await db.query(`UPDATE rooms SET started = TRUE, started_at = NOW() WHERE code = $1`, [code])
  }

  async cancelWaitingRoom(code) {
    await db.query(`UPDATE rooms SET ended = TRUE, ended_at = NOW() WHERE code = $1 AND started = FALSE AND ended = FALSE`, [code])
  }

  async leaveWaitingRoom(code, userId) {
    const client = await db.getClient()
    try {
      await client.query('BEGIN')
      const room = await client.query(`SELECT host_id, started, ended FROM rooms WHERE code = $1 FOR UPDATE`, [code])
      const record = room.rows[0]
      if (!record || record.started || record.ended || record.host_id === userId) {
        await client.query('ROLLBACK')
        return false
      }
      await client.query(`DELETE FROM room_players WHERE room_code = $1 AND user_id = $2`, [code, userId])
      await client.query(`UPDATE rooms SET guest_id = NULL WHERE code = $1 AND guest_id = $2`, [code, userId])
      await client.query('COMMIT')
      return true
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {})
      throw error
    } finally { client.release() }
  }

  async endGame(code, winnerId, winnerTeam = null) {
    await db.query(`UPDATE rooms SET ended = TRUE, ended_at = NOW(), winner_id = $1, winner_team = $2 WHERE code = $3`, [winnerId, winnerTeam, code])
  }

  async getRoom(code) {
    const result = await db.query(`SELECT * FROM rooms WHERE code = $1`, [code])
    if (!result.rows[0]) return null
    const players = await db.query(
      `SELECT rp.user_id, rp.seat, rp.team, rp.paid, u.username FROM room_players rp
       JOIN users u ON u.id = rp.user_id WHERE rp.room_code = $1 ORDER BY rp.seat`, [code]
    )
    return { ...result.rows[0], players: players.rows }
  }

  async getActiveRooms() {
    const result = await db.query(
      `SELECT r.*, COUNT(rp.seat)::int AS player_count FROM rooms r
       LEFT JOIN room_players rp ON rp.room_code = r.code
       WHERE r.started = FALSE AND r.ended = FALSE AND r.max_players > (
         SELECT COUNT(*) FROM room_players occupied WHERE occupied.room_code = r.code
       )
       GROUP BY r.code ORDER BY r.created_at DESC`
    )
    return result.rows
  }
}

module.exports = new GameService()
