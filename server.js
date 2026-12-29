require('dotenv').config()

const express = require('express')
const http = require('http')
const path = require('path')
const { Server } = require('socket.io')
const db = require('./src/config/database')
const gameService = require('./src/modules/game/game.service')
const paymentService = require('./src/modules/payment/payment.service')
const adminRoutes = require('./src/modules/admin/admin.routes')
const paymentRoutes = require('./src/modules/payment/payment.routes')
const gameRoutes = require('./src/modules/game/game.routes')
const { generateDeck } = require('./src/utils/helpers')
const { canPlay, chooseOpeningTile, orientTileForSide, blockedOutcome } = require('./src/modules/game/game.rules')

const app = express()
app.use(express.json())
app.post('/api/visits', require('./src/modules/admin/visits').record)
app.use(express.static(path.join(__dirname, 'public')))
app.use('/api/payment', paymentRoutes)
app.use('/api/game', gameRoutes)
app.use('/api/admin', adminRoutes)
app.use((error, req, res, next) => {
  console.error('Request error:', error)
  res.status(error.status || 500).json({ success: false, error: error.status ? error.message : 'Erro interno do servidor' })
})

const server = http.createServer(app)
const io = new Server(server)
global.io = io

const rooms = new Map()
const users = new Map()
const socketToRoom = new Map()
const playerSockets = new Map()
const playerReconnectTokens = new Map()
const RECONNECT_GRACE_MS = Number(process.env.RECONNECT_GRACE_MS || 60_000)

function socketForPlayer(playerId) {
  const socketId = playerSockets.get(playerId)
  return socketId ? io.sockets.sockets.get(socketId) : null
}

function emitToPlayer(playerId, event, payload) {
  socketForPlayer(playerId)?.emit(event, payload)
}

async function broadcastRoomList() {
  try {
    const active = await gameService.getActiveRooms()
    io.emit('roomList', active.map(room => ({ code: room.code, players: room.player_count, maxPlayers: room.max_players, mode: room.game_mode, bettingEnabled: room.betting_enabled })))
  } catch (error) { console.error('Could not load room list:', error.message) }
}

function safeEmitError(socket, error, fallback) {
  console.error(fallback, error)
  socket.emit('error', { message: error.message || fallback })
}

async function createPaymentFor(socket, room, player) {
  const user = users.get(socket.data.playerId)
  if (!user) throw new Error('Entre novamente antes de entrar na sala.')
  if (!process.env.PIX_KEY) throw new Error('O PIX ainda não foi configurado pelo responsável pelo projeto.')
  const playerType = player.seat === 0 ? 'host' : 'guest'
  const payment = await paymentService.createTransaction({
    roomId: room.code,
    userId: socket.data.playerId,
    amount: Number(room.entryFee),
    playerType,
    playerSeat: player.seat
  })
  socket.emit('paymentRequired', { roomId: room.code, playerType, playerSeat: player.seat, maxPlayers: room.maxPlayers, mode: room.mode, ...payment })
}

function emitState(room, actorId) {
  for (const player of room.players) {
    const playerId = player.id
    if (!playerId) continue
    const socket = socketForPlayer(playerId)
    if (!socket) continue
    const publicPlayers = room.players.map(other => ({
      id: other.id,
      username: users.get(other.id)?.username || 'Jogador',
      seat: other.seat,
      team: other.team,
      count: room.hands[other.id]?.length ?? 0,
      isMe: other.id === playerId
    }))
    socket.emit('update', {
      board: room.board,
      turn: room.turn,
      deckCount: room.deck.length,
      myCount: room.hands[playerId]?.length ?? 0,
      oppCount: room.hands[room.players.find(other => other.team !== player.team)?.id]?.length ?? 0,
      players: publicPlayers,
      mySeat: player.seat,
      myTeam: player.team,
      gameMode: room.mode,
      openingTile: room.openingTile?.tile || null,
      openingPlayerId: room.openingTile?.playerId || null,
      paused: Boolean(room.paused),
      disconnectedPlayerId: room.disconnectedPlayerId || null,
      reconnectDeadline: room.reconnectDeadline || null
    })
  }
  if (actorId && socketForPlayer(actorId)) {
    emitToPlayer(actorId, 'tilePlayed', { hand: room.hands[actorId], board: room.board, deckCount: room.deck.length })
  }
}

function finishGame(room, winnerId, winnerTeam = null) {
  clearTimeout(room.reconnectTimer)
  room.paused = false
  room.disconnectedPlayerId = null
  room.reconnectDeadline = null
  room.started = false
  room.ended = true
  gameService.endGame(room.code, winnerId || null, winnerTeam).catch(error => console.error('Could not save game result:', error.message))
  emitState(room)
  io.to(room.code).emit('gameOver', {
    winnerId: winnerId || null,
    winnerName: winnerId ? (users.get(winnerId)?.username || 'Jogador') : 'Empate',
    winnerTeam,
    gameMode: room.mode,
    draw: !winnerId,
    board: room.board
  })
  for (const player of room.players) socketToRoom.delete(player.id)
  broadcastRoomList()
}

function interruptGame(room) {
  if (!room?.started || !room.paused) return
  clearTimeout(room.reconnectTimer)
  room.started = false
  room.ended = true
  room.paused = false
  room.interruptedPlayerId = room.disconnectedPlayerId
  room.disconnectedPlayerId = null
  room.reconnectDeadline = null
  gameService.endGame(room.code, null, null).catch(error => console.error('Could not save interrupted game:', error.message))
  io.to(room.code).emit('gameInterrupted', { roomId: room.code, message: 'O jogador não voltou dentro do prazo. A partida foi interrompida.' })
  for (const player of room.players) {
    if (player.id !== room.interruptedPlayerId) socketToRoom.delete(player.id)
  }
  broadcastRoomList()
}

function sendGameStart(socket, room, player) {
  socket.emit('gameStart', {
    roomId: room.code,
    hand: room.hands[player.id], isHost: player.seat === 0, seat: player.seat,
    team: player.team, gameMode: room.mode, openingTile: room.openingTile?.tile || null,
    openingPlayerId: room.openingTile?.playerId || null,
    players: room.players.map(item => ({ id: item.id, username: users.get(item.id)?.username || 'Jogador', seat: item.seat, team: item.team })),
    deckCount: room.deck.length, reconnected: true
  })
}

io.on('connection', socket => {
  socket.on('register', async payload => {
    try {
      const name = String(payload?.username || '').trim().slice(0, 32)
      if (!name) return socket.emit('error', { message: 'Digite seu nome para continuar.' })
      const playerId = String(payload?.playerId || '')
      const reconnectToken = String(payload?.reconnectToken || '')
      if (!/^[a-zA-Z0-9_-]{20,50}$/.test(playerId)) throw new Error('Não foi possível identificar esta sessão. Atualize a página e tente novamente.')
      if (!/^[a-zA-Z0-9_-]{20,50}$/.test(reconnectToken)) throw new Error('Não foi possível validar esta sessão. Atualize a página e tente novamente.')
      const knownReconnectToken = playerReconnectTokens.get(playerId)
      if (knownReconnectToken && knownReconnectToken !== reconnectToken) throw new Error('Esta sessão não corresponde ao jogador da sala.')
      const previousSocketId = playerSockets.get(playerId)
      const user = await gameService.registerUser(playerId, name)
      playerReconnectTokens.set(playerId, reconnectToken)
      socket.data.playerId = playerId
      users.set(playerId, user)
      playerSockets.set(playerId, socket.id)
      if (previousSocketId && previousSocketId !== socket.id) io.sockets.sockets.get(previousSocketId)?.disconnect(true)
      socket.emit('registered', { id: playerId, username: user.username })
      const code = socketToRoom.get(playerId)
      const room = code ? rooms.get(code) : null
      const player = room?.players.find(item => item.id === playerId)
      if (room?.ended && room.interruptedPlayerId === playerId) {
        socket.emit('gameInterrupted', { roomId: room.code, message: 'Você não voltou dentro do prazo. A partida foi interrompida.' })
        room.interruptedPlayerId = null
        socketToRoom.delete(playerId)
      }
      if (room && player && !room.ended) {
        socket.join(room.code)
        if (room.paused && room.disconnectedPlayerId === playerId) {
          clearTimeout(room.reconnectTimer)
          room.reconnectTimer = null
          room.paused = false
          room.disconnectedPlayerId = null
          room.reconnectDeadline = null
          io.to(room.code).emit('connectionRestored', { roomId: room.code, username: user.username })
        }
        if (room.started) sendGameStart(socket, room, player)
        else socket.emit('roomJoined', { code: room.code, mode: room.mode, maxPlayers: room.maxPlayers, seat: player.seat, bettingEnabled: room.bettingEnabled, entryFee: room.entryFee, reconnected: true })
        if (room.started) emitState(room)
        else io.to(room.code).emit('playersChanged', { roomId: room.code, players: room.players.map(item => ({ id: item.id, username: users.get(item.id)?.username || 'Jogador', seat: item.seat, team: item.team, paid: item.paid })), mode: room.mode, maxPlayers: room.maxPlayers })
      }
      await broadcastRoomList()
    } catch (error) { safeEmitError(socket, error, 'Não foi possível entrar.') }
  })

  socket.on('createRoom', async payload => {
    try {
      const playerId = socket.data.playerId
      if (!playerId || !users.has(playerId)) throw new Error('Faça seu cadastro antes de criar uma sala.')
      const config = await paymentService.getPaymentConfig()
      if (config.enabled && !process.env.PIX_KEY) throw new Error('O PIX não está configurado. Avise o administrador.')
      const mode = payload?.mode === 'duplas' ? 'duplas' : 'x1'
      const roomRecord = await gameService.createRoom(playerId, config.enabled, config.amount, mode)
      const room = {
        code: roomRecord.code, mode, maxPlayers: roomRecord.maxPlayers,
        host: playerId, guest: null, players: roomRecord.players.map(player => ({ id: player.user_id, seat: Number(player.seat), team: Number(player.team), paid: Boolean(player.paid) })),
        hostPaid: false, guestPaid: false, bettingEnabled: config.enabled,
        entryFee: config.amount, started: false, ended: false,
        board: [], deck: [], hands: {}, turn: playerId, consecutivePasses: 0, openingTile: null,
        paused: false, reconnectTimer: null, disconnectedPlayerId: null, reconnectDeadline: null
      }
      rooms.set(room.code, room)
      socket.join(room.code)
      socketToRoom.set(playerId, room.code)
      socket.emit('roomCreated', { code: room.code, mode: room.mode, maxPlayers: room.maxPlayers, bettingEnabled: room.bettingEnabled, entryFee: room.entryFee })
      if (room.bettingEnabled) await createPaymentFor(socket, room, room.players[0])
      await broadcastRoomList()
    } catch (error) { safeEmitError(socket, error, 'Não foi possível criar a sala.') }
  })

  socket.on('joinRoom', async rawCode => {
    try {
      const playerId = socket.data.playerId
      if (!playerId || !users.has(playerId)) throw new Error('Faça seu cadastro antes de entrar em uma sala.')
      const code = String(rawCode || '').trim().toUpperCase()
      const record = await gameService.getRoom(code)
      if (!record || record.started || record.ended) throw new Error('Sala indisponível.')
      if (record.players.length >= Number(record.max_players)) throw new Error('Esta sala já está cheia.')
      const hostSocket = socketForPlayer(record.host_id)
      if (!hostSocket) throw new Error('O anfitrião saiu da sala. Escolha outra sala.')
      const joined = await gameService.joinRoom(code, playerId)
      if (!joined) throw new Error('Outro jogador entrou primeiro. Atualize a lista de salas.')
      let room = rooms.get(code)
      if (!room) {
        room = {
          code, mode: record.game_mode, maxPlayers: Number(record.max_players), host: record.host_id,
          guest: joined.seat === 1 ? playerId : record.guest_id,
          players: record.players.map(player => ({ id: player.user_id, seat: Number(player.seat), team: Number(player.team), paid: Boolean(player.paid) })),
          hostPaid: Boolean(record.host_paid), guestPaid: Boolean(record.guest_paid),
          bettingEnabled: Boolean(record.betting_enabled), entryFee: Number(record.entry_fee),
          started: false, ended: false, board: [], deck: [], hands: {}, turn: record.host_id, consecutivePasses: 0, openingTile: null,
          paused: false, reconnectTimer: null, disconnectedPlayerId: null, reconnectDeadline: null
        }
        rooms.set(code, room)
      }
      const added = { id: playerId, seat: joined.seat, team: room.mode === 'duplas' ? joined.seat % 2 === 0 ? 0 : 1 : joined.seat, paid: false }
      room.players.push(added)
      if (joined.seat === 1) room.guest = playerId
      socket.join(code)
      for (const player of room.players) socketForPlayer(player.id)?.join(code)
      socketToRoom.set(playerId, code)
      socket.emit('roomJoined', { code, mode: room.mode, maxPlayers: room.maxPlayers, seat: joined.seat, bettingEnabled: room.bettingEnabled, entryFee: room.entryFee })
      io.to(code).emit('playersChanged', { roomId: code, players: room.players.map(player => ({ id: player.id, username: users.get(player.id)?.username || 'Jogador', seat: player.seat, team: player.team, paid: player.paid })), mode: room.mode, maxPlayers: room.maxPlayers })
      emitToPlayer(room.host, 'opponentJoined', { roomId: code, username: users.get(playerId)?.username })
      if (room.bettingEnabled) await createPaymentFor(socket, room, added)
      if (!room.bettingEnabled && room.players.length === room.maxPlayers) io.to(code).emit('readyToStart', { roomId: code })
      await broadcastRoomList()
    } catch (error) { safeEmitError(socket, error, 'Não foi possível entrar na sala.') }
  })

  socket.on('leaveRoom', async () => {
    try {
      const playerId = socket.data.playerId
      const code = playerId ? socketToRoom.get(playerId) : null
      const room = code ? rooms.get(code) : null
      const player = room?.players.find(item => item.id === playerId)
      if (!room || !player) {
        if (playerId) socketToRoom.delete(playerId)
        socket.emit('roomLeft')
        return
      }
      if (room.started && !room.ended) throw new Error('A partida já começou. Use o botão de voltar ao fim da partida.')

      if (player.seat === 0) {
        await gameService.cancelWaitingRoom(code)
        room.ended = true
        io.to(code).emit('roomCancelled', { roomId: code })
        room.players.forEach(item => {
          socketToRoom.delete(item.id)
          socketForPlayer(item.id)?.leave(code)
        })
        rooms.delete(code)
      } else {
        const removed = await gameService.leaveWaitingRoom(code, playerId)
        if (!removed) throw new Error('Não foi possível sair desta sala. Atualize e tente novamente.')
        room.players = room.players.filter(item => item.id !== playerId)
        socketToRoom.delete(playerId)
        socket.leave(code)
        io.to(code).emit('playersChanged', {
          roomId: code,
          players: room.players.map(item => ({ id: item.id, username: users.get(item.id)?.username || 'Jogador', seat: item.seat, team: item.team, paid: item.paid })),
          mode: room.mode,
          maxPlayers: room.maxPlayers
        })
        socket.emit('roomLeft')
      }
      await broadcastRoomList()
    } catch (error) { safeEmitError(socket, error, 'Não foi possível sair da sala.') }
  })

  socket.on('retryPayment', async rawCode => {
    try {
      const code = String(rawCode || '').toUpperCase()
      const room = rooms.get(code)
      const player = room?.players.find(item => item.id === socket.data.playerId)
      if (!room?.bettingEnabled || room.started || !player) throw new Error('Não é possível gerar um novo PIX para esta sala.')
      const playerType = player.seat === 0 ? 'host' : 'guest'
      const savedRoom = await gameService.getRoom(code)
      if (savedRoom?.players.find(item => Number(item.seat) === player.seat)?.paid) throw new Error('Este pagamento já foi confirmado.')
      if (!await paymentService.canRetryPayment(code, socket.data.playerId, playerType, player.seat)) throw new Error('Só é possível gerar outro PIX depois que o anterior for cancelado pelo administrador.')
      await createPaymentFor(socket, room, player)
    } catch (error) { safeEmitError(socket, error, 'Não foi possível gerar outro PIX.') }
  })

  socket.on('startGame', async codeValue => {
    try {
      const code = String(codeValue || '').toUpperCase()
      const room = rooms.get(code)
      const playerId = socket.data.playerId
      if (!room || room.host !== playerId) throw new Error('Somente o anfitrião pode iniciar a partida.')
      if (room.players.length !== room.maxPlayers) throw new Error(`Aguardando os ${room.maxPlayers} jogadores.`)
      if (room.players.some(player => !socketForPlayer(player.id))) throw new Error('Todos os jogadores precisam estar conectados para iniciar.')
      if (room.started) return
      if (room.bettingEnabled) {
        const persisted = await gameService.getRoom(code)
        if (!persisted?.players.every(player => player.paid)) throw new Error(`Aguardando a confirmação dos ${room.maxPlayers} pagamentos no painel.`)
        room.hostPaid = true
        room.guestPaid = true
        room.players.forEach(player => { player.paid = true })
      }
      room.started = true
      room.deck = generateDeck()
      room.hands = Object.fromEntries(room.players.map(player => [player.id, room.deck.splice(0, 7)]))
      room.board = []
      room.openingTile = chooseOpeningTile(room.players, room.hands)
      room.turn = room.openingTile?.playerId || room.host
      room.consecutivePasses = 0
      await gameService.startGame(code)
      for (const player of room.players) {
        emitToPlayer(player.id, 'gameStart', { roomId: room.code, hand: room.hands[player.id], isHost: player.seat === 0, seat: player.seat, team: player.team, gameMode: room.mode, openingTile: room.openingTile?.tile || null, openingPlayerId: room.openingTile?.playerId || null, players: room.players.map(item => ({ id: item.id, username: users.get(item.id)?.username || 'Jogador', seat: item.seat, team: item.team })), deckCount: room.deck.length })
      }
      emitState(room)
      await broadcastRoomList()
    } catch (error) { safeEmitError(socket, error, 'Não foi possível iniciar a partida.') }
  })

  socket.on('play', payload => {
    try {
      const code = String(payload?.code || '').toUpperCase()
      const room = rooms.get(code)
      const tile = payload?.tile
      const side = payload?.side
      const playerId = socket.data.playerId
      if (!room?.started || room.ended || room.paused || room.turn !== playerId) {
        console.error('Turno recusado', { code, started: room?.started, paused: room?.paused, turnId: room?.turn, playerId, player: room?.players.find(item => item.id === playerId) })
        throw new Error('Ainda não é sua vez.')
      }
      if (!Array.isArray(tile) || tile.length !== 2 || tile.some(value => !Number.isInteger(value) || value < 0 || value > 6)) throw new Error('Peça inválida.')
      const hand = room.hands[playerId] || []
      const index = hand.findIndex(item => (item[0] === tile[0] && item[1] === tile[1]) || (item[0] === tile[1] && item[1] === tile[0]))
      if (index < 0) throw new Error('Essa peça não está na sua mão.')
      let played = hand[index].slice()
      if (room.board.length === 0) {
        if (side !== 'center') throw new Error('Comece a partida pelo centro da mesa.')
        if (room.openingTile && (played[0] !== room.openingTile.tile[0] || played[1] !== room.openingTile.tile[1])) throw new Error('A primeira jogada deve ser a peça de abertura da partida.')
        room.board.push(played)
      } else {
        played = orientTileForSide(played, side, room.board)
        if (side === 'left') room.board.unshift(played)
        else room.board.push(played)
      }
      hand.splice(index, 1)
      room.consecutivePasses = 0
      const player = room.players.find(item => item.id === playerId)
      if (!hand.length) return finishGame(room, playerId, room.mode === 'duplas' ? player.team : null)
      const currentIndex = room.players.findIndex(item => item.id === playerId)
      room.turn = room.players[(currentIndex + 1) % room.players.length].id
      emitState(room, playerId)
    } catch (error) { safeEmitError(socket, error, 'Jogada inválida.') }
  })

  socket.on('buyTile', payload => {
    const room = rooms.get(String(payload?.code || '').toUpperCase())
    const playerId = socket.data.playerId
    if (!room?.started || room.ended || room.paused || room.turn !== playerId) return
    if (canPlay(room.hands[playerId], room.board)) return socket.emit('error', { message: 'Você tem uma peça que pode jogar.' })
    if (!room.deck.length) return socket.emit('error', { message: 'O monte acabou. Passe a vez.' })
    room.hands[playerId].push(room.deck.pop())
    socket.emit('tileBought', { hand: room.hands[playerId], deckCount: room.deck.length, board: room.board })
    emitState(room)
  })

  socket.on('passTurn', payload => {
    const room = rooms.get(String(payload?.code || '').toUpperCase())
    const playerId = socket.data.playerId
    if (!room?.started || room.ended || room.paused || room.turn !== playerId || room.deck.length || canPlay(room.hands[playerId], room.board)) return
    room.consecutivePasses++
    if (room.consecutivePasses >= room.players.length) {
      const result = blockedOutcome(room.players, room.hands)
      return finishGame(room, result.winnerId, result.winnerTeam)
    }
    const currentIndex = room.players.findIndex(item => item.id === playerId)
    room.turn = room.players[(currentIndex + 1) % room.players.length].id
    emitState(room)
  })

  socket.on('disconnect', () => {
    const playerId = socket.data.playerId
    if (!playerId || playerSockets.get(playerId) !== socket.id) return
    playerSockets.delete(playerId)
    const code = socketToRoom.get(playerId)
    const room = code ? rooms.get(code) : null
    if (room?.started && !room.ended && !room.bettingEnabled) {
      room.paused = true
      room.disconnectedPlayerId = playerId
      room.reconnectDeadline = Date.now() + RECONNECT_GRACE_MS
      clearTimeout(room.reconnectTimer)
      room.reconnectTimer = setTimeout(() => interruptGame(room), RECONNECT_GRACE_MS)
      io.to(code).emit('opponentDisconnected', { roomId: code, username: users.get(playerId)?.username || 'Um jogador', timeoutSeconds: RECONNECT_GRACE_MS / 1000 })
      emitState(room)
    } else if (code && room) {
      io.to(code).emit('opponentDisconnected', { roomId: code, username: users.get(playerId)?.username || 'Um jogador' })
    }
    broadcastRoomList()
  })
})

const port = Number(process.env.PORT || 3000)
server.listen(port, () => console.log(`Skill Arena disponível na porta ${port}`))
