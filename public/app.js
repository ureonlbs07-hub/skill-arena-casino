const socket = io({ autoConnect: false, timeout: 10000 })
let room = null
let myId = null
let isHost = false
let myTurn = false
let hand = []
let deck = 14
let paymentData = null
let selectedTile = null
let gameMode = 'x1'
let myTeam = null
let currentPlayers = []
let openingTile = null
let roomPaused = false
let reconnectTimeoutSeconds = 60
let pendingGameMode = null
let soloGame = false
let soloStock = []
let soloBotHand = []
let soloTurnPlayer = null
let soloRoundToken = 0
let activeTileDrag = null
let suppressTileClickUntil = 0

const byId = id => document.getElementById(id)
const isCompactGameViewport = () => window.matchMedia('(max-width: 700px)').matches
  || window.matchMedia('(orientation: landscape) and (max-height: 500px)').matches
const showScreen = id => {
  document.querySelectorAll('.screen').forEach(screen => screen.classList.remove('active'))
  byId(id)?.classList.add('active')
  if (id === 'game-screen' && isCompactGameViewport()) {
    window.scrollTo(0, 0)
    window.requestAnimationFrame(() => window.scrollTo(0, 0))
  }
}

let signingUp = false
let onlineReady = false
let pendingCode = null
let authAttempt = 0

function setSignup(value) {
  signingUp = value
  byId('authTitle').textContent = value ? 'Criar conta' : 'Jogar online'
  byId('authSubmit').textContent = value ? 'Criar conta e jogar' : 'Entrar'
  byId('authToggle').textContent = value ? 'Já tenho conta' : 'Criar conta'
  byId('password').autocomplete = value ? 'new-password' : 'current-password'
  byId('password').value = ''
  byId('authStatus').textContent = ''
}

function resetOnline() {
  authAttempt++
  pendingCode = pendingGameMode = null
  onlineReady = false
  socket.disconnect()
  byId('password').value = ''
  byId('authSubmit').disabled = byId('authToggle').disabled = false
  try { sessionStorage.removeItem('arenaOnline') } catch {}
}

function goHome() {
  resetOnline()
  showScreen('home-screen')
}

let loggingOut = false
async function logoutPlayer() {
  if (loggingOut) return
  loggingOut = true
  try {
    const res = await fetch('/api/player/logout', {method:'POST', headers:{'Content-Type':'application/json'}, body:'{}'})
    if (!res.ok) throw new Error()
    byId('username').value = ''
    goHome()
  } catch { alert('Não foi possível sair da conta. Confira sua conexão.') }
  finally { loggingOut = false }
}

function openLogin(mode = null, code = null) {
  pendingGameMode = mode
  pendingCode = code
  setSignup(false)
  byId('authPurpose').textContent = mode === 'code' ? 'Entre para usar seu convite.' :
    mode ? 'Entre para criar uma sala de ' + (mode === 'duplas' ? 'duplas.' : 'X1.') : 'Entre para jogar X1 ou em duplas.'
  showScreen('login-screen')
  if (onlineReady && socket.connected) return enterLobby()
  byId('authStatus').textContent = 'Verificando sua sessão…'
  byId('authSubmit').disabled = byId('authToggle').disabled = true
  socket.connect()
}

function startWithMode(mode) { openLogin(mode) }

byId('playerForm').addEventListener('submit', async event => {
  event.preventDefault()
  submitLogin(signingUp ? 'signup' : 'login', {
    username: byId('username').value.trim(), password: byId('password').value
  })
})

let googleLoading = false
async function loadGoogleLogin() {
  if (googleLoading) return
  googleLoading = true
  try {
    const {clientId} = await (await fetch('/api/player/google/config')).json()
    await new Promise((resolve,reject) => {
      const script = document.createElement('script')
      script.src = 'https://accounts.google.com/gsi/client?hl=pt-BR'
      script.onload = resolve
      script.onerror = reject
      document.head.appendChild(script)
    })
    const identity = window.google.accounts.id
    identity.initialize({client_id:clientId, auto_select:false,
      callback:({credential})=>submitLogin('google',{credential})})
    byId('googleLogin').hidden = false
    identity.renderButton(byId('googleButton'),{theme:'outline',size:'large',
      shape:'pill',text:'continue_with',locale:'pt_BR',width:Math.min(340,byId('googleLogin').clientWidth || 240)})
  } catch {
    googleLoading = false
    byId('googleLogin').hidden = true
  }
}

async function submitLogin(action,body) {
  if (byId('authSubmit').disabled || !byId('login-screen').classList.contains('active')) return
  const attempt = ++authAttempt
  byId('authStatus').textContent = 'Conectando…'
  byId('authSubmit').disabled = byId('authToggle').disabled = true
  try {
    const res = await fetch('/api/player/' + action, {
      method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000)
    })
    if (attempt !== authAttempt) return
    if (!res.ok) {
      const data = await res.json()
      byId('authStatus').textContent = data.error || 'Tente novamente.'
      byId('authSubmit').disabled = byId('authToggle').disabled = false
      return
    }
    byId('password').value = ''
    socket.connect()
  } catch {
    if (attempt !== authAttempt) return
    byId('authStatus').textContent = 'Confira sua conexão e tente novamente.'
    byId('authSubmit').disabled = byId('authToggle').disabled = false
  }
}

function startSoloGame() {
  resetOnline()
  soloRoundToken++
  soloGame = true
  room = null
  myId = 'solo-human'
  isHost = false
  gameMode = 'solo'
  myTeam = 0
  selectedTile = null
  roomPaused = false
  const tiles = []
  for (let first = 0; first <= 6; first++) {
    for (let second = first; second <= 6; second++) tiles.push([first, second])
  }
  for (let index = tiles.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1))
    ;[tiles[index], tiles[other]] = [tiles[other], tiles[index]]
  }
  hand = tiles.splice(0, 7)
  soloBotHand = tiles.splice(0, 7)
  soloStock = tiles
  deck = soloStock.length
  currentBoard = []
  openingTile = chooseSoloOpening(hand, soloBotHand)
  soloTurnPlayer = openingTile.playerId
  currentPlayers = []
  byId('modeTitle').textContent = 'Solo · vs. máquina'
  byId('buyDeckButton').classList.remove('hidden')
  byId('game-screen').classList.remove('game-finished')
  byId('gameResult').classList.add('hidden')
  showScreen('game-screen')
  renderBoard([])
  setCount('deckCount', deck)
  setCount('myCount', hand.length)
  byId('placementControls').classList.add('hidden')
  byId('passBtn').classList.add('hidden')
  setSoloTurn(soloTurnPlayer)
  animateHandDeal(0, hand.length)
  if (window.crypto?.randomUUID) {
    fetch('/api/solo-start', {
      method:'POST', headers:{'Content-Type':'application/json'}, keepalive:true,
      body:JSON.stringify({roundId:window.crypto.randomUUID()})
    }).catch(()=>{}) // A demo continua funcionando offline.
  }
  if (soloTurnPlayer === 'solo-machine') window.setTimeout(() => runSoloMachineTurn(soloRoundToken), 550)
}

function chooseSoloOpening(playerHand, machineHand) {
  let opening = null
  for (const [playerId, tiles] of [['solo-human', playerHand], ['solo-machine', machineHand]]) {
    for (const tile of tiles) {
      const strength = tile[0] === tile[1] ? 100 + tile[0] : tile[0] + tile[1]
      if (!opening || strength > opening.strength) opening = { playerId, tile: tile.slice(), strength }
    }
  }
  return opening
}

function soloMoves(tiles) {
  if (!currentBoard.length) {
    const index = tiles.findIndex(tile => tile[0] === openingTile?.tile[0] && tile[1] === openingTile?.tile[1])
    return index < 0 ? [] : [{ index, side: 'center', tile: tiles[index] }]
  }
  const ends = getBoardEnds(currentBoard)
  const moves = []
  tiles.forEach((tile, index) => {
    if (tile.includes(ends.left)) moves.push({ index, side: 'left', tile })
    if (tile.includes(ends.right)) moves.push({ index, side: 'right', tile })
  })
  return moves
}

function setSoloTurn(playerId) {
  soloTurnPlayer = playerId
  myTurn = playerId === 'solo-human'
  currentPlayers = [
    { id: 'solo-human', username: 'Você', seat: 0, team: 0, count: hand.length },
    { id: 'solo-machine', username: 'Máquina', seat: 1, team: 1, count: soloBotHand.length }
  ]
  renderPlayerSeats(currentPlayers)
  setCount('myCount', hand.length)
  setCount('oppCount', soloBotHand.length)
  byId('turn').textContent = myTurn ? 'Sua vez' : 'Vez da máquina'
  byId('turn').classList.toggle('active', myTurn)
  byId('handHint').textContent = myTurn
    ? (!currentBoard.length && openingTile?.playerId === myId ? `Comece com ${openingTile.tile[0]} | ${openingTile.tile[1]}` : 'Sua vez · toque ou arraste uma peça até a mesa')
    : 'A máquina está pensando…'
  renderHand()
  if (myTurn) checkMoves(currentBoard)
  else hideMoveControls()
}

function orientSoloTile(tile, side) {
  if (side === 'center') return tile.slice()
  const match = side === 'left' ? currentBoard[0][0] : currentBoard[currentBoard.length - 1][1]
  if (side === 'left') {
    if (tile[1] === match) return tile.slice()
    if (tile[0] === match) return [tile[1], tile[0]]
  } else {
    if (tile[0] === match) return tile.slice()
    if (tile[1] === match) return [tile[1], tile[0]]
  }
  return null
}

function applySoloMove(playerId, move) {
  const tiles = playerId === 'solo-human' ? hand : soloBotHand
  const oriented = orientSoloTile(move.tile, move.side)
  if (!oriented) return
  if (move.side === 'left') currentBoard.unshift(oriented)
  else currentBoard.push(oriented)
  tiles.splice(move.index, 1)
  selectedTile = null
  renderBoard(currentBoard)
  setSoloTurn(playerId === 'solo-human' ? 'solo-machine' : 'solo-human')
  if (!tiles.length) {
    finishSoloGame(playerId)
    return
  }
  if (soloTurnPlayer === 'solo-machine') {
    const token = soloRoundToken
    window.setTimeout(() => runSoloMachineTurn(token), 520)
  }
}

function finishSoloGame(winnerId, draw = false) {
  soloTurnPlayer = null
  myTurn = false
  byId('game-screen').classList.add('game-finished')
  byId('turn').textContent = 'Partida encerrada'
  byId('turn').classList.remove('active')
  hideMoveControls()
  byId('resultTitle').textContent = draw ? 'Deu empate' : winnerId === 'solo-human' ? 'Você venceu!' : 'A máquina venceu'
  byId('resultDetail').textContent = draw ? 'As duas mãos ficaram com a mesma pontuação.' : winnerId === 'solo-human' ? 'Você baixou todas as suas pedras.' : 'A máquina baixou todas as pedras primeiro.'
  byId('gameResult').classList.remove('hidden')
}

async function runSoloMachineTurn(token) {
  if (!soloGame || token !== soloRoundToken || soloTurnPlayer !== 'solo-machine') return
  setSoloTurn('solo-machine')
  await new Promise(resolve => window.setTimeout(resolve, 420))
  if (!soloGame || token !== soloRoundToken || soloTurnPlayer !== 'solo-machine') return
  let moves = soloMoves(soloBotHand)
  while (!moves.length && soloStock.length && soloGame && token === soloRoundToken) {
    soloBotHand.push(soloStock.pop())
    deck = soloStock.length
    setCount('deckCount', deck)
    setCount('oppCount', soloBotHand.length)
    await new Promise(resolve => window.setTimeout(resolve, 330))
    moves = soloMoves(soloBotHand)
  }
  if (!soloGame || token !== soloRoundToken) return
  if (!moves.length) {
    if (soloMoves(hand).length) return setSoloTurn('solo-human')
    return finishSoloBlocked()
  }
  moves.sort((first, second) => {
    const firstValue = first.tile[0] + first.tile[1] + Math.random() * 0.2
    const secondValue = second.tile[0] + second.tile[1] + Math.random() * 0.2
    return secondValue - firstValue
  })
  applySoloMove('solo-machine', moves[0])
}

function finishSoloBlocked() {
  const humanScore = hand.flat().reduce((sum, pip) => sum + pip, 0)
  const machineScore = soloBotHand.flat().reduce((sum, pip) => sum + pip, 0)
  finishSoloGame(humanScore === machineScore ? null : humanScore < machineScore ? 'solo-human' : 'solo-machine', humanScore === machineScore)
}

socket.on('disconnect', reason => {
  onlineReady = false
  if (reason === 'io server disconnect' && !loggingOut && !soloGame) {
    goHome()
    alert('Sua sessão foi encerrada. Entre novamente para jogar online.')
  }
})

socket.on('connect_error', error => {
  if (soloGame) return
  if (socket.active && room) return
  socket.disconnect()
  showScreen('login-screen')
  byId('authSubmit').disabled = byId('authToggle').disabled = false
  loadGoogleLogin()
  byId('authStatus').textContent = error.message === 'LOGIN_REQUIRED'
    ? 'Primeira vez? Crie uma conta para jogar online.' : 'Sem conexão com a mesa. Tente novamente ou jogue solo.'
})

socket.on('registered', data => {
  if (soloGame) return
  onlineReady = true
  myId = data.id
  byId('playerName').textContent = 'Jogando como ' + data.username
  byId('authSubmit').disabled = byId('authToggle').disabled = false
  try { sessionStorage.setItem('arenaOnline','1') } catch {}
  if (data.resuming) {
    pendingGameMode = pendingCode = null
    return
  }
  room = null
  enterLobby()
})

function enterLobby() {
  const mode = pendingGameMode
  const code = pendingCode
  pendingGameMode = pendingCode = null
  showScreen('menu-screen')
  if (mode === 'code') {
    if (code) joinRoom(code)
    else byId('roomCodeInput').focus()
  } else if (mode) createRoom(mode)
}

function createRoom(mode = 'x1') {
  if (!socket.connected || !onlineReady) return openLogin(mode)
  socket.emit('createRoom', { mode })
}

function joinRoom(code) {
  if (!socket.connected || !onlineReady) return openLogin('code', code)
  socket.emit('joinRoom', code)
}

function joinByCode() {
  const code = byId('roomCodeInput').value.trim().toUpperCase()
  if (!code) return alert('Digite o código da sala.')
  joinRoom(code)
}

socket.on('roomCreated', data => {
  room = data.code
  isHost = true
  gameMode = data.mode || 'x1'
  showRoomWaiting(`Sala ${gameMode === 'duplas' ? 'de duplas' : 'X1'} criada. Compartilhe o código e aguarde os jogadores.`)
})

socket.on('roomJoined', data => {
  room = data.code
  isHost = data.seat === 0
  gameMode = data.mode || 'x1'
  showRoomWaiting(`Você entrou na sala ${gameMode === 'duplas' ? 'de duplas' : 'X1'}. Aguarde os jogadores e a liberação da partida.`)
})

socket.on('playersChanged', data => {
  if (data.roomId !== room) return
  currentPlayers = data.players || []
  const full = currentPlayers.length === data.maxPlayers
  byId('waitMessage').textContent = full
    ? 'A mesa está completa. Pronta para iniciar.'
    : `Aguardando jogadores: ${currentPlayers.length}/${data.maxPlayers}.`
})

socket.on('roomList', rooms => {
  const list = byId('rooms')
  list.replaceChildren()
  if (!rooms?.length) {
    const empty = document.createElement('li')
    empty.textContent = 'Nenhuma sala disponível'
    list.append(empty)
    return
  }
  rooms.forEach(item => {
    const li = document.createElement('li')
    const label = document.createElement('span')
    const modeLabel = item.mode === 'duplas' ? 'Duplas' : 'X1'
    label.textContent = `${item.code} · ${modeLabel} · ${item.players}/${item.maxPlayers} · ${item.bettingEnabled ? 'Entrada ativa' : 'Grátis'}`
    const button = document.createElement('button')
    button.className = 'btn-blue'
    button.style.cssText = 'width:auto;padding:5px 10px'
    button.textContent = 'Entrar'
    button.onclick = () => joinRoom(item.code)
    li.append(label, button)
    list.append(li)
  })
})

function showRoomWaiting(message) {
  showScreen('wait-screen')
  byId('waitMessage').textContent = message
  byId('roomCode').textContent = room
  byId('roomCodeLabel').classList.remove('hidden')
  byId('buttonContainer').replaceChildren()
  const leaveButton = document.createElement('button')
  leaveButton.id = 'leaveRoomButton'
  leaveButton.className = 'btn-blue'
  leaveButton.textContent = 'Sair da sala'
  leaveButton.onclick = leaveRoom
  byId('buttonContainer').append(leaveButton)
}

function leaveRoom() {
  const leavingRoom = room
  if (leavingRoom) socket.emit('leaveRoom', leavingRoom)
  room = null
  isHost = false
  paymentData = null
  pendingGameMode = null
  byId('roomCodeLabel').classList.add('hidden')
  byId('buttonContainer').replaceChildren()
  showScreen('menu-screen')
}

socket.on('opponentJoined', data => {
  if (!room) room = data.roomId
  if (isHost) byId('waitMessage').textContent = 'O outro jogador entrou. Aguardando a etapa de pagamento ou início.'
})

function renderPayment(data) {
  room = data.roomId
  paymentData = data
  byId('paymentRoomCode').textContent = room
  byId('paymentAmount').textContent = `Entrada da partida: ${Number(data.amount).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`
  byId('paymentWarning').textContent = `Após pagar, aguarde a conferência do administrador. A partida só começa quando os ${data.maxPlayers || 2} pagamentos forem confirmados.`
  byId('pixCode').textContent = data.pixCode || 'Código PIX indisponível. Avise o administrador.'
  byId('copyPixButton').disabled = !data.pixCode
  const qr = byId('pixQRCode')
  if (data.pixQrCode) {
    qr.src = data.pixQrCode
    qr.classList.remove('hidden')
  } else {
    qr.removeAttribute('src')
    qr.classList.add('hidden')
  }
  byId('paymentStatus').textContent = 'Após pagar, aguarde o administrador conferir seu PIX.'
  byId('retryPaymentButton').classList.add('hidden')
  byId('retryPaymentButton').disabled = false
  showScreen('payment-screen')
}

socket.on('paymentRequired', renderPayment)

async function copyPixCode() {
  if (!paymentData?.pixCode) return
  try {
    await navigator.clipboard.writeText(paymentData.pixCode)
    byId('paymentStatus').textContent = 'Código PIX copiado. Após pagar, aguarde a conferência do admin.'
  } catch (_) {
    byId('paymentStatus').textContent = 'Selecione e copie o código PIX acima.'
  }
}

async function copyRoomCode() {
  if (!room) return
  const feedback = byId('payment-screen').classList.contains('active') ? byId('paymentStatus') : byId('waitMessage')
  try {
    await navigator.clipboard.writeText(room)
    feedback.textContent = 'Código da sala copiado. Compartilhe com o outro jogador.'
  } catch (_) {
    feedback.textContent = `Compartilhe este código da sala: ${room}`
  }
}

socket.on('paymentStatus', data => {
  if (data.roomId !== room || !paymentData) return
  const paid = Array.isArray(data.paidSeats)
    ? data.paidSeats.includes(Number(paymentData.playerSeat))
    : paymentData.playerType === 'host' ? data.hostPaid : data.guestPaid
  byId('paymentStatus').textContent = paid
    ? `Seu pagamento foi confirmado. Aguardando os demais jogadores (${data.paidPlayers ?? 1}/${data.requiredPlayers ?? 2}).`
    : 'Aguardando o administrador conferir seu PIX.'
})

socket.on('paymentCancelled', data => {
  if (data.roomId !== room || !paymentData) return
  byId('paymentStatus').textContent = 'O pagamento foi cancelado pelo administrador. Você pode gerar um novo PIX.'
  byId('retryPaymentButton').classList.remove('hidden')
})

function retryPayment() {
  if (!room) return
  byId('retryPaymentButton').disabled = true
  socket.emit('retryPayment', room)
}

function offerStartButton(message) {
  showScreen('wait-screen')
  byId('waitMessage').textContent = message
  byId('roomCode').textContent = room || ''
  byId('roomCodeLabel').classList.toggle('hidden', !room)
  const container = byId('buttonContainer')
  container.replaceChildren()
  if (isHost) {
    const button = document.createElement('button')
    button.id = 'startBtn'
    button.className = 'btn-green'
    button.textContent = 'Iniciar partida'
    button.onclick = () => {
      button.disabled = true
      button.textContent = 'Iniciando…'
      socket.emit('startGame', room)
    }
    container.append(button)
  }
  const leaveButton = document.createElement('button')
  leaveButton.id = 'leaveRoomButton'
  leaveButton.className = 'btn-blue'
  leaveButton.textContent = 'Sair da sala'
  leaveButton.onclick = leaveRoom
  container.append(leaveButton)
}

socket.on('readyToStart', data => {
  if (data.roomId !== room) return
  offerStartButton(isHost ? 'A mesa está completa. Você pode iniciar.' : 'Sala pronta. Aguardando o anfitrião iniciar.')
})

socket.on('roomCancelled', data => {
  if (data.roomId !== room) return
  room = null
  isHost = false
  paymentData = null
  pendingGameMode = null
  byId('roomCodeLabel').classList.add('hidden')
  byId('buttonContainer').replaceChildren()
  showScreen('menu-screen')
})

socket.on('bothPaid', data => {
  if (data.roomId !== room) return
  offerStartButton(isHost ? 'Todos os pagamentos foram confirmados. Você pode iniciar.' : 'Todos os pagamentos foram confirmados. Aguardando o anfitrião iniciar.')
})

socket.on('gameStart', data => {
  if (soloGame) return
  soloGame = false
  if (data.roomId) room = data.roomId
  hand = data.hand || []
  isHost = Boolean(data.isHost)
  deck = data.deckCount ?? 14
  selectedTile = null
  gameMode = data.gameMode || 'x1'
  myTeam = data.team
  roomPaused = false
  openingTile = data.openingTile || null
  byId('modeTitle').textContent = gameMode === 'duplas' ? 'Duplas · 2×2' : 'X1'
  currentPlayers = data.players || []
  renderPlayerSeats(currentPlayers)
  byId('buyDeckButton').classList.toggle('hidden', gameMode === 'duplas')
  currentBoard = []
  showScreen('game-screen')
  byId('game-screen').classList.remove('game-finished')
  renderBoard([])
  renderHand()
  animateHandDeal(0, hand.length)
  setCount('deckCount', deck)
  setCount('myCount', hand.length)
  byId('placementControls').classList.add('hidden')
  byId('gameResult').classList.add('hidden')
})

socket.on('update', data => {
  if (data.board) renderBoard(data.board)
  if (data.deckCount !== undefined) {
    deck = data.deckCount
    setCount('deckCount', deck)
  }
  if (data.myCount !== undefined) setCount('myCount', data.myCount)
  if (data.oppCount !== undefined) setCount('oppCount', data.oppCount)
  if (data.openingTile) openingTile = data.openingTile
  if (data.players) {
    currentPlayers = data.players
    renderPlayerSeats(currentPlayers)
  }
  roomPaused = Boolean(data.paused)
  myTurn = !roomPaused && data.turn === myId
  const turnPlayer = (data.players || currentPlayers).find(player => player.id === data.turn)
  byId('turn').textContent = roomPaused
    ? `${(data.players || currentPlayers).find(player => player.id === data.disconnectedPlayerId)?.username || 'Um jogador'} desconectou · aguardando retorno (até ${reconnectTimeoutSeconds}s)`
    : myTurn ? 'Sua vez' : `Vez de ${turnPlayer?.username || 'outro jogador'}`
  byId('turn').classList.toggle('active', myTurn)
  byId('handHint').textContent = myTurn
    ? (!currentBoard.length && openingTile && data.openingPlayerId === myId ? `Comece com ${openingTile[0]} | ${openingTile[1]}` : 'Sua vez · toque ou arraste uma peça até a mesa')
    : 'Aguarde sua vez para escolher uma peça'
  if (myTurn) checkMoves(data.board || [])
  else hideMoveControls()
})

socket.on('tilePlayed', data => {
  if (data.hand) {
    hand = data.hand
    renderHand()
    setCount('myCount', hand.length)
  }
  selectedTile = null
  byId('placementControls').classList.add('hidden')
})

socket.on('tileBought', data => {
  const oldLength = hand.length
  hand = data.hand || hand
  deck = data.deckCount ?? deck
  renderHand(true)
  animateHandDeal(oldLength, hand.length)
  setCount('myCount', hand.length)
  setCount('deckCount', deck)
  checkMoves(data.board || [])
})

socket.on('error', data => {
  alert(data?.message || 'Ocorreu um erro.')
  const start = byId('startBtn')
  if (start) {
    start.disabled = false
    start.textContent = 'Iniciar partida'
  }
})

socket.on('opponentDisconnected', data => {
  if (data?.timeoutSeconds) reconnectTimeoutSeconds = Math.ceil(data.timeoutSeconds)
  if (byId('game-screen').classList.contains('active')) byId('turn').textContent = 'Um jogador desconectou. Aguardando retorno…'
})

socket.on('connectionRestored', data => {
  if (data.roomId === room) {
    reconnectTimeoutSeconds = 60
    byId('turn').textContent = `${data.username || 'Jogador'} voltou. Retomando a partida…`
  }
})

socket.on('gameInterrupted', data => {
  if (room && data.roomId !== room) return
  room = data.roomId
  hand = []
  myTurn = false
  roomPaused = false
  selectedTile = null
  byId('game-screen').classList.add('game-finished')
  byId('turn').textContent = 'Partida interrompida'
  byId('turn').classList.remove('active')
  hideMoveControls()
  showScreen('game-screen')
  byId('resultTitle').textContent = 'Partida interrompida'
  byId('resultDetail').textContent = data.message || 'Um jogador não voltou a tempo. Ninguém venceu esta partida.'
  byId('gameResult').classList.remove('hidden')
})

socket.on('gameOver', data => {
  if (data.board && !sameBoard(data.board, currentBoard)) renderBoard(data.board)
  room = null
  hand = []
  myTurn = false
  selectedTile = null
  byId('game-screen').classList.add('game-finished')
  byId('turn').textContent = 'Partida encerrada'
  byId('turn').classList.remove('active')
  hideMoveControls()
  pendingBoardAnimation.then(() => {
    const winnerIsMe = gameMode === 'duplas' ? data.winnerTeam === myTeam : data.winnerId === myId
    byId('resultTitle').textContent = data.draw ? 'Deu empate' : winnerIsMe ? (gameMode === 'duplas' ? 'Sua dupla venceu!' : 'Você venceu!') : (gameMode === 'duplas' ? 'A outra dupla venceu' : `${data.winnerName} venceu`)
    byId('resultDetail').textContent = data.draw
      ? 'O jogo travou com pontuações iguais nas mãos.'
      : winnerIsMe ? (gameMode === 'duplas' ? 'A equipe venceu esta mão.' : 'Você baixou todas as suas pedras.') : 'A partida terminou. Confira a sequência final na mesa.'
    byId('gameResult').classList.remove('hidden')
  })
})

function renderPlayerSeats(players) {
  const seats = byId('opponentSeats')
  const single = byId('opponentCard')
  if (!seats || !single) return
  if (gameMode !== 'duplas') {
    seats.classList.add('hidden')
    single.classList.remove('hidden')
    const opponent = players.find(player => player.id !== myId)
    if (opponent) {
      single.querySelector('.player-name').textContent = opponent.username
      const count = single.querySelector('#oppCount')
      if (count && opponent.count !== undefined) count.textContent = opponent.count
    }
    return
  }
  single.classList.add('hidden')
  seats.classList.remove('hidden')
  seats.replaceChildren()
  players.filter(player => player.id !== myId).forEach(player => {
    const card = document.createElement('div')
    card.className = `seat-card${player.team === myTeam ? ' teammate' : ''}`
    const name = document.createElement('strong')
    name.textContent = player.team === myTeam ? `${player.username} · sua dupla` : player.username
    const count = document.createElement('span')
    count.textContent = `${player.count ?? 7} pedras`
    card.append(name, count)
    seats.append(card)
  })
}

function returnToMenu() {
  byId('gameResult').classList.add('hidden')
  byId('game-screen').classList.remove('game-finished')
  if (soloGame) {
    soloGame = false
    soloRoundToken++
    soloStock = []
    soloBotHand = []
    showScreen('home-screen')
  } else showScreen('menu-screen')
}

let currentBoard = []
let pendingBoardAnimation = Promise.resolve()

function setCount(id, value) {
  const element = byId(id)
  const next = String(value)
  if (element.textContent === next) return
  element.textContent = next
  if (window.gsap && !prefersReducedMotion()) {
    gsap.fromTo(element, { scale: 0.82 }, { scale: 1, duration: 0.22, ease: 'back.out(2)', clearProps: 'transform' })
  }
}

function sameBoard(a, b) {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length
    && a.every((tile, index) => tile[0] === b[index]?.[0] && tile[1] === b[index]?.[1])
}

const rack = byId('hand')
const strip = byId('rackStrip')
function updateRack() {
  if (!rack.clientWidth) return
  const first = rack.firstElementChild
  const gap = parseFloat(getComputedStyle(rack).columnGap) || 0
  const needed = hand.length * ((first?.offsetWidth || 0) + gap) - gap + 18
  strip.classList.toggle('overflowing', needed > strip.clientWidth)
  byId('rackBack').disabled = rack.scrollLeft <= 1
  byId('rackNext').disabled = rack.scrollLeft + rack.clientWidth >= rack.scrollWidth - 1
}
function scrollRack(direction) {
  rack.scrollBy({left: direction * rack.clientWidth * .8, behavior: prefersReducedMotion() ? 'auto' : 'smooth'})
}
rack.addEventListener('scroll', updateRack, {passive:true})
new ResizeObserver(updateRack).observe(strip)

function renderHand(revealLast = false) {
  const root = byId('hand')
  const previous = root.scrollLeft
  root.replaceChildren()
  strip.classList.remove('overflowing')
  if (!hand.length) {
    const empty = document.createElement('p')
    empty.textContent = 'Sua mão está vazia'
    root.append(empty)
    return
  }
  hand.forEach((tile, index) => {
    const element = createDomino(tile[0], tile[1], false)
    element.classList.toggle('selected', index === selectedTile)
    element.onclick = () => {
      if (performance.now() < suppressTileClickUntil) return
      selectTile(index)
    }
    element.setAttribute('role', 'button')
    element.tabIndex = myTurn ? 0 : -1
    element.setAttribute('aria-label', `Peça ${tile[0]} e ${tile[1]}`)
    element.onkeydown = event => {
      if (myTurn && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault()
        selectTile(index)
      }
    }
    root.append(element)
  })
  updateRack()
  root.scrollLeft = previous
  if (revealLast) {
    root.scrollTo({ left: root.scrollWidth, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
  } else if (selectedTile != null) {
    const tile = root.children[selectedTile]?.getBoundingClientRect()
    const bounds = root.getBoundingClientRect()
    if (tile && tile.left < bounds.left + 8) root.scrollLeft += tile.left - bounds.left - 8
    if (tile && tile.right > bounds.right - 8) root.scrollLeft += tile.right - bounds.right + 8
  }
  updateRack()
  if (isCompactGameViewport() && byId('game-screen').classList.contains('active')) {
    window.requestAnimationFrame(() => {
      document.body.scrollTop = 0
      document.documentElement.scrollTop = 0
      window.scrollTo(0, 0)
    })
  }
}

function animateHandDeal(startIndex, endIndex) {
  if (!window.gsap || prefersReducedMotion() || endIndex <= startIndex) return
  const sourceRect = byId('buyDeckButton').getBoundingClientRect()
  const sourceX = sourceRect.left + sourceRect.width / 2
  const sourceY = sourceRect.top + sourceRect.height / 2
  for (let index = startIndex; index < endIndex; index++) {
    const target = byId('hand').children[index]
    if (!target) continue
    const rect = target.getBoundingClientRect()
    const flying = target.cloneNode(true)
    flying.classList.remove('selected')
    flying.classList.add('flying-domino')
    flying.setAttribute('aria-hidden', 'true')
    flying.style.width = `${rect.width}px`
    flying.style.height = `${rect.height}px`
    flying.style.left = `${sourceX - rect.width / 2}px`
    flying.style.top = `${sourceY - rect.height / 2}px`
    document.body.append(flying)
    target.style.visibility = 'hidden'
    gsap.fromTo(flying,
      { scale: 0.35, rotation: -18, transformOrigin: 'center center' },
      {
        x: rect.left - parseFloat(flying.style.left),
        y: rect.top - parseFloat(flying.style.top),
        scale: 1,
        rotation: 0,
        duration: 0.34,
        delay: (index - startIndex) * 0.065,
        ease: 'back.out(1.6)',
        onComplete: () => { flying.remove(); target.style.visibility = '' }
      })
  }
}

function renderBoard(board) {
  const previous = currentBoard
  const previousRects = new Map()
  byId('boardTiles').querySelectorAll('[data-board-index]').forEach(element => {
    previousRects.set(Number(element.dataset.boardIndex), { rect: element.getBoundingClientRect(), angle: Number(element.dataset.angle || 0) })
  })
  const next = board || []
  let addedIndex = -1
  let addedSide = ''
  if (next.length === previous.length + 1 && previous.length) {
    const same = (a, b) => a[0] === b[0] && a[1] === b[1]
    if (next.slice(1).every((tile, index) => same(tile, previous[index]))) {
      addedIndex = 0
      addedSide = 'left'
    } else if (previous.every((tile, index) => same(tile, next[index]))) {
      addedIndex = next.length - 1
      addedSide = 'right'
    }
  } else if (next.length === 1 && previous.length === 0) {
    addedIndex = 0
    addedSide = 'center'
  }
  currentBoard = next.map(tile => tile.slice())
  const root = byId('boardTiles')
  root.replaceChildren()
  const container = byId('boardContainer')
  container.classList.toggle('has-tiles', currentBoard.length > 0)
  byId('boardCaption').textContent = currentBoard.length
    ? `${currentBoard.length} ${currentBoard.length === 1 ? 'peça na mesa' : 'peças na mesa'} · pontas ${getBoardEnds(currentBoard).left} e ${getBoardEnds(currentBoard).right}`
    : 'Aguardando a primeira peça'
  const layout = layoutDominoChain(currentBoard.length)
  root.style.width = `${layout.width}px`
  root.style.marginInline = 'auto'
  root.style.height = `${layout.height}px`
  root.style.setProperty('--board-domino-width', `${layout.tileWidth}px`)
  root.style.setProperty('--board-domino-height', `${layout.tileHeight}px`)
  const svgNS = 'http://www.w3.org/2000/svg'
  const links = document.createElementNS(svgNS, 'svg')
  links.classList.add('snake-path')
  links.setAttribute('viewBox', `0 0 ${layout.width} ${layout.height}`)
  links.setAttribute('width', layout.width)
  links.setAttribute('height', layout.height)
  links.setAttribute('aria-hidden', 'true')
  layout.links.forEach(([x1, y1, x2, y2]) => {
    const shadow = document.createElementNS(svgNS, 'line')
    shadow.setAttribute('x1', x1); shadow.setAttribute('y1', y1)
    shadow.setAttribute('x2', x2); shadow.setAttribute('y2', y2)
    shadow.classList.add('snake-link-shadow')
    const line = document.createElementNS(svgNS, 'line')
    line.setAttribute('x1', x1); line.setAttribute('y1', y1)
    line.setAttribute('x2', x2); line.setAttribute('y2', y2)
    line.classList.add('snake-link')
    links.append(shadow, line)
  })
  root.append(links)
  currentBoard.forEach((tile, index) => {
    const element = createDomino(tile[0], tile[1], true)
    const point = layout.points[index]
    element.dataset.boardIndex = index
    element.dataset.angle = point.angle
    element.style.setProperty('--target-angle', `${point.angle}deg`)
    element.style.left = `${point.x - layout.tileWidth / 2}px`
    element.style.top = `${point.y - layout.tileHeight / 2}px`
    element.style.transform = `rotate(${point.angle}deg)`
    if (index === addedIndex) {
      element.classList.add('placed-tile', `placed-${addedSide}`)
      element.setAttribute('aria-label', `Peça ${tile[0]} e ${tile[1]} colocada ${addedSide === 'center' ? 'no centro' : 'à ' + (addedSide === 'left' ? 'esquerda' : 'direita')}`)
    } else element.setAttribute('aria-label', `Peça ${tile[0]} e ${tile[1]} na mesa`)
    root.append(element)
  })
  if (addedIndex < 0) {
    return
  }
  const newTile = root.querySelector('.placed-tile')
  pendingBoardAnimation = new Promise(resolve => requestAnimationFrame(() => {
    animateBoardRelayout(previousRects, addedSide)
    const animation = newTile ? animatePlacedTile(newTile) : null
    if (animation) animation.then(resolve)
    else resolve()
  }))
}

function animateBoardRelayout(previousRects, addedSide) {
  if (!window.gsap || prefersReducedMotion() || !previousRects.size) return
  byId('boardTiles').querySelectorAll('[data-board-index]').forEach(element => {
    if (element.classList.contains('placed-tile')) return
    const oldIndex = Number(element.dataset.boardIndex) - (addedSide === 'left' ? 1 : 0)
    const old = previousRects.get(oldIndex)
    if (!old) return
    const oldRect = old.rect
    const rect = element.getBoundingClientRect()
    const x = oldRect.left - rect.left
    const y = oldRect.top - rect.top
    const angle = Number(element.dataset.angle || 0)
    if (Math.abs(x) < 1 && Math.abs(y) < 1 && old.angle === angle) return
    gsap.fromTo(element, { x, y, rotation: old.angle }, {
      x: 0, y: 0, rotation: angle, duration: 0.28, ease: 'power2.out',
      onComplete: () => { element.style.transform = `rotate(${angle}deg)`; gsap.set(element, { clearProps: 'x,y,rotation' }) }
    })
  })
}

function layoutDominoChain(count) {
  const root = byId('boardTiles')
  const width = Math.max(260, Math.min(680, root.parentElement.clientWidth - 24))
  const tileWidth = width < 340 ? 44 : width < 420 ? 48 : width < 560 ? 52 : width < 720 ? 68 : 78
  const tileHeight = Math.round(tileWidth * 0.52)
  // Keep the stones visually connected like a real domino chain; the tiny
  // gold/red joins still show the route without making the snake look loose.
  const tileGap = width < 420 ? 1 : 2
  const stride = tileWidth + tileGap
  const points = []
  if (!count) return { points, links: [], tileWidth, tileHeight, width, height: 0 }
  // Lay the actual chain in a compact snake. Each vertical stone joins two
  // horizontal runs at their open ends. Tiny gold joins keep every turn legible.
  const edge = 8
  const turnMargin = tileHeight + tileGap
  const xStart = edge + tileWidth / 2 + turnMargin
  const xEnd = width - edge - tileWidth / 2 - turnMargin
  const columns = Math.max(2, Math.floor((xEnd - xStart) / stride) + 1)
  const openingCount = Math.min(count, columns)
  const openingWidth = Math.max(0, openingCount - 1) * stride
  const firstX = count <= columns ? (width - openingWidth) / 2 : xStart
  const yStart = tileWidth / 2 + 4
  let index = 0
  let row = 0
  let direction = 1
  let rowY = yStart
  let nextRowX = xStart
  while (index < count) {
    const rowCount = Math.min(columns, count - index)
    const rowStartX = row === 0 && count <= columns
      ? firstX
      : nextRowX
    let lastX = rowStartX
    for (let column = 0; column < rowCount; column++) {
      const x = rowStartX + direction * column * stride
      points.push({ x, y: rowY, angle: direction > 0 ? 0 : 180 })
      lastX = x
      index++
    }
    if (index < count) {
      const turnX = lastX + direction * (tileWidth / 2 + tileHeight / 2 + tileGap)
      const turnY = rowY + tileWidth / 2
      points.push({
        x: turnX,
        y: turnY,
        angle: 90
      })
      index++
      nextRowX = turnX - direction * tileWidth / 2
      rowY += tileWidth + tileHeight / 2 + tileGap
    }
    row++
    direction *= -1
  }
  const links = []
  for (let i = 0; i < points.length - 1; i++) {
    const current = points[i]
    const next = points[i + 1]
    if (current.angle !== 90 && next.angle !== 90) {
      const dx = Math.sign(next.x - current.x)
      links.push([current.x + dx * tileWidth / 2, current.y, next.x - dx * tileWidth / 2, next.y])
    } else if (next.angle === 90) {
      const dx = Math.sign(next.x - current.x)
      links.push([current.x + dx * tileWidth / 2, current.y, next.x, next.y - tileWidth / 2])
    } else {
      const towardTurn = Math.sign(current.x - next.x)
      links.push([current.x, current.y + tileWidth / 2, next.x + towardTurn * tileWidth / 2, next.y])
    }
  }
  const usedMaxY = Math.max(...points.map(point => point.y))
  return { points, links, tileWidth, tileHeight, width, height: Math.max(180, usedMaxY + tileWidth / 2 + 12) }
}

function prefersReducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function animatePlacedTile(target) {
  const targetRect = target.getBoundingClientRect()
  const source = selectedTile !== null ? byId('hand').children[selectedTile] : byId('opponentCard')
  const sourceRect = source?.getBoundingClientRect()
  if (!window.gsap || prefersReducedMotion() || !sourceRect) return

  const flying = target.cloneNode(true)
  flying.classList.remove('placed-tile', 'placed-left', 'placed-right', 'chain-reversed')
  flying.classList.add('flying-domino')
  flying.removeAttribute('aria-label')
  flying.style.width = `${targetRect.width}px`
  flying.style.height = `${targetRect.height}px`
  flying.style.left = `${sourceRect.left + sourceRect.width / 2 - targetRect.width / 2}px`
  flying.style.top = `${sourceRect.top + sourceRect.height / 2 - targetRect.height / 2}px`
  document.body.append(flying)
  target.style.visibility = 'hidden'

  return new Promise(resolve => {
    const timeline = gsap.timeline({ onComplete: () => {
      flying.remove()
      target.style.visibility = ''
      target.classList.remove('placed-tile', 'placed-left', 'placed-right')
      target.style.animation = 'tile-flash .18s steps(2,end)'
      window.setTimeout(() => { target.style.animation = '' }, 190)
      resolve()
    } })
    timeline.fromTo(flying,
      { scale: 0.62, rotation: selectedTile !== null ? -14 : 14, transformOrigin: 'center center' },
      {
        x: targetRect.left - parseFloat(flying.style.left),
        y: targetRect.top - parseFloat(flying.style.top),
        scale: 1,
        rotation: Number(target.dataset.angle || 0),
        duration: 0.36,
        ease: 'power2.out'
      })
    timeline.to(flying, { scale: 1.035, duration: 0.07, ease: 'power1.out' })
    timeline.to(flying, { scale: 1, duration: 0.1, ease: 'power2.out' })
  })
}

function createDomino(v1, v2, horizontal) {
  const element = document.createElement('div')
  element.className = `domino${horizontal ? ' mesa' : ''}`
  element.dataset.v1 = v1
  element.dataset.v2 = v2
  const pips = '<div class="pip p1"></div><div class="pip p2"></div><div class="pip p3"></div><div class="pip p4"></div><div class="pip p5"></div><div class="pip p6"></div><div class="pip p7"></div><div class="pip p8"></div><div class="pip p9"></div>'
  element.innerHTML = `<div class="domino-face top v${v1}">${pips}</div><div class="domino-face bottom v${v2}">${pips}</div>`
  return element
}

function selectTile(index) {
  if (!myTurn) return
  const tile = hand[index]
  const requiredOpeningTile = soloGame ? openingTile?.tile : openingTile
  if (!currentBoard.length && requiredOpeningTile && (tile?.[0] !== requiredOpeningTile[0] || tile?.[1] !== requiredOpeningTile[1])) {
    selectedTile = null
    renderHand()
    byId('handHint').textContent = `Comece com ${requiredOpeningTile[0]} | ${requiredOpeningTile[1]}`
    byId('placementControls').classList.add('hidden')
    return
  }
  if (currentBoard.length && tile) {
    const ends = getBoardEnds(currentBoard)
    const canLeft = tile.includes(ends.left)
    const canRight = tile.includes(ends.right)
    if (!canLeft && !canRight) {
      selectedTile = null
      renderHand()
      byId('handHint').textContent = `Não encaixa. Toque numa pedra com ${ends.left} ou ${ends.right}.`
      byId('placementControls').classList.add('hidden')
      return
    }
  }
  selectedTile = index
  renderHand()
  updatePlacementButtons()
}

function checkMoves(board) {
  currentBoard = board || currentBoard
  const requiredOpeningTile = soloGame ? openingTile?.tile : openingTile
  const hasMove = !currentBoard.length
    ? (requiredOpeningTile ? hand.some(tile => tile[0] === requiredOpeningTile[0] && tile[1] === requiredOpeningTile[1]) : hand.length > 0)
    : hand.some(tile => {
      const ends = getBoardEnds(currentBoard)
      return tile.includes(ends.left) || tile.includes(ends.right)
    })
  const actions = byId('action-buttons')
  const deckButton = byId('buyDeckButton')
  if (!myTurn) return hideMoveControls()
  if (hasMove) {
    actions.classList.add('hidden')
    deckButton.disabled = true
    updatePlacementButtons()
  } else {
    byId('placementControls').classList.add('hidden')
    deckButton.disabled = deck <= 0
    if (deck > 0) actions.classList.add('hidden')
    else {
      actions.classList.remove('hidden')
      byId('passBtn').classList.remove('hidden')
    }
  }
}

function updatePlacementButtons() {
  const controls = byId('placementControls')
  const tile = hand[selectedTile]
  const ends = getBoardEnds(currentBoard)
  const canLeft = Boolean(tile) && (!currentBoard.length || tile.includes(ends.left))
  const canRight = Boolean(tile) && currentBoard.length > 0 && tile.includes(ends.right)
  byId('placeCenter').classList.toggle('hidden', !tile || currentBoard.length > 0)
  byId('placeLeft').classList.toggle('hidden', !canLeft || !currentBoard.length)
  byId('placeRight').classList.toggle('hidden', !canRight)
  byId('selectedTileLabel').textContent = tile ? `Peça selecionada: ${tile[0]} | ${tile[1]}` : 'Toque numa peça e escolha onde jogar'
  controls.classList.toggle('hidden', !myTurn || !tile)
}

function playSelected(side) {
  const tile = hand[selectedTile]
  if (!tile || !myTurn) return
  if (soloGame) return applySoloMove('solo-human', { index: selectedTile, side, tile })
  socket.emit('play', { code: room, tile, side })
}

function finishTileDrag(event) {
  const drag = activeTileDrag
  if (!drag || (event.pointerId !== undefined && event.pointerId !== drag.pointerId)) return
  activeTileDrag = null
  drag.element.classList.remove('dragging')
  drag.ghost?.remove()
  byId('boardStage')?.classList.remove('drop-target')
  if (!drag.moved || event.type === 'pointercancel') return
  suppressTileClickUntil = performance.now() + 450

  const tile = hand[drag.index]
  const stage = byId('boardStage')
  if (!tile || !stage) return
  const rect = stage.getBoundingClientRect()
  const droppedOnBoard = event.clientX >= rect.left && event.clientX <= rect.right
    && event.clientY >= rect.top && event.clientY <= rect.bottom
  if (!droppedOnBoard) {
    selectedTile = null
    renderHand()
    byId('placementControls').classList.add('hidden')
    byId('handHint').textContent = 'Solte a pedra sobre a mesa para jogar.'
    return
  }

  const requiredOpeningTile = soloGame ? openingTile?.tile : openingTile
  if (!currentBoard.length && requiredOpeningTile
    && (tile[0] !== requiredOpeningTile[0] || tile[1] !== requiredOpeningTile[1])) {
    selectTile(drag.index)
    return
  }

  let side = 'center'
  if (currentBoard.length) {
    const ends = getBoardEnds(currentBoard)
    const canLeft = tile.includes(ends.left)
    const canRight = tile.includes(ends.right)
    if (!canLeft && !canRight) {
      selectedTile = null
      renderHand()
      byId('placementControls').classList.add('hidden')
      byId('handHint').textContent = `Não encaixa. Toque numa pedra com ${ends.left} ou ${ends.right}.`
      return
    }
    const wantsLeft = event.clientX < rect.left + rect.width / 2
    side = wantsLeft && canLeft ? 'left' : canRight ? 'right' : 'left'
  }
  selectedTile = drag.index
  playSelected(side)
}

document.addEventListener('pointerdown', event => {
  const element = event.target.closest?.('#hand .domino')
  if (!element || !myTurn || event.button !== 0) return
  const index = [...byId('hand').children].indexOf(element)
  if (index < 0) return
  activeTileDrag = {
    pointerId: event.pointerId,
    element,
    index,
    startX: event.clientX,
    startY: event.clientY,
    moved: false,
    ghost: null
  }
})

document.addEventListener('pointermove', event => {
  const drag = activeTileDrag
  if (!drag || event.pointerId !== drag.pointerId) return
  if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 9) return
  if (!drag.moved && event.pointerType !== 'mouse' && strip.classList.contains('overflowing')
      && Math.abs(event.clientX - drag.startX) > Math.abs(event.clientY - drag.startY)) {
    activeTileDrag = null
    suppressTileClickUntil = performance.now() + 350
    return
  }
  if (!drag.moved) {
    drag.moved = true
    drag.element.classList.add('dragging')
    drag.ghost = drag.element.cloneNode(true)
    drag.ghost.classList.remove('selected', 'dragging')
    drag.ghost.classList.add('drag-ghost')
    drag.ghost.setAttribute('aria-hidden', 'true')
    document.body.append(drag.ghost)
  }
  event.preventDefault()
  drag.ghost.style.left = `${event.clientX}px`
  drag.ghost.style.top = `${event.clientY}px`
  const stage = byId('boardStage')
  const rect = stage?.getBoundingClientRect()
  const overBoard = rect && event.clientX >= rect.left && event.clientX <= rect.right
    && event.clientY >= rect.top && event.clientY <= rect.bottom
  stage?.classList.toggle('drop-target', Boolean(overBoard))
})

document.addEventListener('pointerup', finishTileDrag)
document.addEventListener('pointercancel', finishTileDrag)

function getBoardEnds(board) {
  if (!board?.length) return { left: null, right: null }
  return { left: Number(board[0][0]), right: Number(board[board.length - 1][1]) }
}

function hideMoveControls() {
  byId('action-buttons').classList.add('hidden')
  byId('placementControls').classList.add('hidden')
  byId('buyDeckButton').disabled = true
}

function buyTile() {
  if (!myTurn) return
  if (window.gsap && !prefersReducedMotion()) gsap.fromTo(byId('buyDeckButton'), { x: 0 }, { x: 3, yoyo: true, repeat: 5, duration: 0.045, clearProps: 'x' })
  if (soloGame) {
    if (!soloStock.length || soloMoves(hand).length) return
    hand.push(soloStock.pop())
    deck = soloStock.length
    byId('handHint').textContent = 'Sua vez · toque numa peça que encaixe'
    renderHand(true)
    setCount('myCount', hand.length)
    setCount('deckCount', deck)
    checkMoves(currentBoard)
    return
  }
  if (!room) return
  socket.emit('buyTile', { code: room })
}
function passTurn() {
  if (!myTurn) return
  if (soloGame) {
    if (soloStock.length || soloMoves(hand).length) return
    const token = soloRoundToken
    setSoloTurn('solo-machine')
    window.setTimeout(() => runSoloMachineTurn(token), 420)
    return
  }
  if (room) socket.emit('passTurn', { code: room })
}

try {
  if (sessionStorage.getItem('arenaOnline')) openLogin()
} catch {}

let boardResizeTimer
window.addEventListener('resize', () => {
  window.clearTimeout(boardResizeTimer)
  boardResizeTimer = window.setTimeout(() => {
    if (currentBoard.length) renderBoard(currentBoard)
  }, 120)
})
