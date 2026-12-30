const test = require('node:test')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { randomUUID } = require('node:crypto')
const { io } = require('socket.io-client')

// Run against a disposable local database initialized with database/schema.sql.
test('multiplayer exige conta, restaura sala e revoga sessão', { skip: !process.env.ARENA_TEST_PORT, timeout: 20000 }, async t => {
  const base = 'http://127.0.0.1:' + Number(process.env.ARENA_TEST_PORT)
  const username = 'Jogador' + randomUUID().slice(0,8)
  const password = randomUUID()
  function post(action, name = username, secret = password, cookie = '') {
    return fetch(base+'/api/player/'+action, {method:'POST',headers:{'Content-Type':'application/json',cookie},body:JSON.stringify({username:name,password:secret})})
  }
  function socket(cookie = '') {
    const s = io(base, {forceNew:true, reconnection:false, extraHeaders:{cookie,origin:base}})
    t.after(()=>s.disconnect())
    return s
  }
  assert.equal((await fetch(base+'/api/game/rooms')).status,401)
  assert.equal((await once(socket(),'connect_error'))[0].message,'LOGIN_REQUIRED')
  assert.equal((await post('signup',username,'curta')).status,400)
  const signup = await post('signup')
  assert.equal(signup.status,204)
  assert.equal((await post('signup', username.toLowerCase())).status,409)
  assert.equal((await post('login',username,randomUUID())).status,401)
  const login = await post('login')
  assert.equal(login.status,204)
  const cookie = login.headers.get('set-cookie').split(';')[0]
  const host = socket(cookie)
  const [user] = await once(host,'registered')
  assert.equal(user.username,username)
  host.emit('createRoom',{mode:'x1'})
  const [room] = await once(host,'roomCreated')
  assert.equal(room.maxPlayers,2)
  host.disconnect()
  const reconnected = socket(cookie)
  const [restored] = await once(reconnected,'roomJoined')
  assert.equal(restored.code,room.code)
  assert.equal(restored.seat,0)
  const guestSignup = await post('signup',username+'2')
  const guest = socket(guestSignup.headers.get('set-cookie').split(';')[0])
  await once(guest,'registered')
  guest.emit('joinRoom',room.code)
  assert.equal((await once(guest,'roomJoined'))[0].seat,1)
  reconnected.emit('leaveRoom')
  await once(reconnected,'roomCancelled')
  reconnected.emit('createRoom',{mode:'duplas'})
  assert.equal((await once(reconnected,'roomCreated'))[0].maxPlayers,4)
  const disconnected = once(reconnected,'disconnect')
  assert.equal((await post('logout',username,password,cookie)).status,204)
  await disconnected
  assert.equal((await once(socket(cookie),'connect_error'))[0].message,'LOGIN_REQUIRED')
})
