const test = require('node:test')
const assert = require('node:assert/strict')
const { canPlay, chooseOpeningTile, orientTileForSide, blockedOutcome } = require('../src/modules/game/game.rules')

test('a maior carroça abre antes de qualquer pedra sem carroça', () => {
  const players = [{ id: 'a' }, { id: 'b' }]
  const hands = { a: [[6, 5], [4, 4]], b: [[6, 6], [5, 3]] }
  assert.deepEqual(chooseOpeningTile(players, hands), { playerId: 'b', tile: [6, 6], strength: 106 })
})

test('sem carroça, abre a pedra de maior soma', () => {
  const players = [{ id: 'a' }, { id: 'b' }]
  const hands = { a: [[6, 5], [4, 2]], b: [[3, 6], [1, 0]] }
  assert.deepEqual(chooseOpeningTile(players, hands), { playerId: 'a', tile: [6, 5], strength: 11 })
})

test('a busca de abertura retorna null se não há jogadores com pedras', () => {
  assert.equal(chooseOpeningTile([], {}), null)
})

test('aceita encaixe e preserva a orientação na ponta direita', () => {
  assert.deepEqual(orientTileForSide([2, 4], 'right', [[1, 2]]), [2, 4])
  assert.deepEqual(orientTileForSide([4, 2], 'right', [[1, 2]]), [2, 4])
})

test('aceita encaixe e preserva a orientação na ponta esquerda', () => {
  assert.deepEqual(orientTileForSide([4, 1], 'left', [[1, 2]]), [4, 1])
  assert.deepEqual(orientTileForSide([1, 4], 'left', [[1, 2]]), [4, 1])
})

test('recusa uma pedra que não toca a ponta escolhida', () => {
  assert.throws(() => orientTileForSide([3, 4], 'right', [[1, 2]]), /não encaixa/)
})

test('jogada possível corresponde a uma das duas pontas abertas', () => {
  assert.equal(canPlay([[0, 1]], [[1, 2], [2, 5]]), true)
  assert.equal(canPlay([[0, 3]], [[1, 2], [2, 5]]), false)
  assert.equal(canPlay([[0, 3]], []), true)
})

test('bloqueio soma os pontos dos parceiros e escolhe a equipe menor', () => {
  const players = [
    { id: 'a', team: 0 }, { id: 'b', team: 1 },
    { id: 'c', team: 0 }, { id: 'd', team: 1 }
  ]
  const hands = { a: [[1, 2]], b: [[6, 6]], c: [[0, 2]], d: [[1, 1]] }
  assert.deepEqual(blockedOutcome(players, hands), { draw: false, scores: [5, 14], winnerId: 'a', winnerTeam: 0 })
})

test('bloqueio com soma igual termina empatado', () => {
  const players = [{ id: 'a', team: 0 }, { id: 'b', team: 1 }]
  assert.deepEqual(blockedOutcome(players, { a: [[2, 3]], b: [[1, 4]] }), { draw: true, scores: [5, 5], winnerId: null, winnerTeam: null })
})
