const express = require('express')
const router = express.Router()
const gameService = require('./game.service')

router.get('/rooms', async (req, res) => {
  try {
    const rooms = await gameService.getActiveRooms()
    res.json({ success: true, rooms: rooms.map(room => ({ code: room.code, players: room.player_count, maxPlayers: room.max_players, mode: room.game_mode, bettingEnabled: room.betting_enabled, entryFee: Number(room.entry_fee) })) })
  } catch (error) { res.status(500).json({ success: false, error: 'Não foi possível listar as salas' }) }
})

router.get('/rooms/:code', async (req, res) => {
  try {
    const room = await gameService.getRoom(req.params.code)
    if (!room) return res.status(404).json({ success: false, error: 'Sala não encontrada' })
    res.json({ success: true, room: { code: room.code, players: room.players.length, maxPlayers: room.max_players, mode: room.game_mode, started: room.started, ended: room.ended, bettingEnabled: room.betting_enabled, entryFee: Number(room.entry_fee) } })
  } catch (error) { res.status(500).json({ success: false, error: 'Não foi possível consultar a sala' }) }
})

module.exports = router
