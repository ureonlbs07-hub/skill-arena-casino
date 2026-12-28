function canPlay(hand, board) {
  if (!board.length) return hand.length > 0
  const left = board[0][0]
  const right = board[board.length - 1][1]
  return hand.some(tile => tile.includes(left) || tile.includes(right))
}

function chooseOpeningTile(players, hands) {
  let opening = null
  for (const player of players) {
    for (const tile of hands[player.id] || []) {
      const strength = tile[0] === tile[1] ? 100 + tile[0] : tile[0] + tile[1]
      if (!opening || strength > opening.strength) opening = { playerId: player.id, tile: tile.slice(), strength }
    }
  }
  return opening
}

function orientTileForSide(tile, side, board) {
  if (!['left', 'right'].includes(side) || !board.length) throw new Error('Escolha uma ponta da mesa.')
  const match = side === 'left' ? board[0][0] : board[board.length - 1][1]
  if (side === 'left') {
    if (tile[1] === match) return tile.slice()
    if (tile[0] === match) return [tile[1], tile[0]]
  } else {
    if (tile[0] === match) return tile.slice()
    if (tile[1] === match) return [tile[1], tile[0]]
  }
  throw new Error('A peça não encaixa nessa ponta.')
}

function blockedOutcome(players, hands) {
  const scores = [0, 0]
  for (const player of players) {
    scores[player.team] += (hands[player.id] || []).flat().reduce((sum, pip) => sum + pip, 0)
  }
  if (scores[0] === scores[1]) return { draw: true, scores, winnerId: null, winnerTeam: null }
  const winnerTeam = scores[0] < scores[1] ? 0 : 1
  const winnerId = players.find(player => player.team === winnerTeam)?.id || null
  return { draw: false, scores, winnerId, winnerTeam }
}

module.exports = { canPlay, chooseOpeningTile, orientTileForSide, blockedOutcome }
