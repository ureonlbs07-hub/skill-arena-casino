const test = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { randomUUID } = require('node:crypto')

test('Google valida o público, rejeita falhas e mantém a mesma conta entre acessos', {skip: !process.env.ARENA_TEST_PORT}, async t => {
  const app = require('express')()
  const { OAuth2Client } = require('google-auth-library')
  const accounts = require('../src/modules/game/accounts')
  app.use(require('express').json(),accounts.routes({}))
  const server = app.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const url = 'http://127.0.0.1:'+server.address().port
  const {clientId} = await (await fetch(url+'/google/config')).json()
  const subject = randomUUID()
  const post = credential => fetch(url+'/google',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({credential})})
  t.mock.method(OAuth2Client.prototype,'verifyIdToken',async ({audience,idToken})=>{
    if (audience!==clientId || idToken!=='valid') throw Error()
    return {getPayload:()=>({sub:subject})}
  })
  assert.equal((await post('bad')).status,401)
  assert.equal((await post('')).status,400)
  const responses = await Promise.all([post('valid'),post('valid')])
  for (const res of responses) {
    assert.equal(res.status,204,await res.text())
    assert.match(res.headers.get('set-cookie'),/HttpOnly/)
  }
  const db = require('../src/config/database')
  const {rows} = await db.query('SELECT u.username FROM google_players g JOIN users u ON u.id=g.player_id WHERE subject=$1',[subject])
  assert.equal(rows.length,1)
  assert.match(rows[0].username,/^Jogador#/)
})
