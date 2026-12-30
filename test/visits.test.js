const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const fs = require('node:fs')
const script = fs.readFileSync(require.resolve('../public/index.html'), 'utf8').match(/<script>([^]*?countOpening[^]*?)<\/script>/)[1]

test('aberturas visíveis, com intervalo por origem e com armazenamento indisponível', () => {
  const storage = new Map()
  const events = []
  let time = Date.now()
  function open(search, visibilityState = 'visible') {
    vm.runInNewContext(script, {
      document: { visibilityState, addEventListener() {}, removeEventListener() {} },
      location: { search }, URLSearchParams, Date: { now: () => time },
      sessionStorage: { getItem: k => storage.get(k), setItem: (k,v) => storage.set(k,v) },
      fetch: async (_, options) => { events.push(JSON.parse(options.body)); return { ok: true } }
    })
  }
  open('?origem=pessoal', 'hidden')
  assert.equal(events.length, 0)
  open('?origem=pessoal')
  open('?origem=pessoal')
  open('?origem=business')
  open('?origem=qualquer')
  time += 1800000
  open('?origem=pessoal')
  assert.deepEqual(events, ['pessoal','business','outros','pessoal'].map(source => ({source})))
})

test('separa visitantes, acessos e partidas sem duplicar demos ou incluir salas em espera', {skip:!process.env.ARENA_TEST_PORT}, async () => {
  const {randomUUID}=require('node:crypto')
  const base='http://127.0.0.1:'+Number(process.env.ARENA_TEST_PORT)
  const post=(path,body)=>fetch(base+'/api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
  assert.equal((await fetch(base+'/api/admin/visits')).status,401)
  const browser=randomUUID()
  for (const source of ['business','pessoal']) assert.equal((await post('visits',{browser,source})).status,204)
  assert.equal((await post('visits',{source:'outros',browser:randomUUID()})).status,204)
  const roundId=randomUUID()
  for(let i=0;i<2;i++) assert.equal((await post('solo-start',{roundId})).status,204)
  assert.equal((await post('solo-start',{roundId:'invalido'})).status,400)
  const db=require('../src/config/database')
  const visits=require('../src/modules/admin/visits')
  const summary=()=>new Promise((resolve,reject)=>visits.summary({}, {set(){return this},json:resolve}).catch(reject))
  const before=await summary()
  assert.equal(before.total,3)
  assert.equal(before.daily.length,30)
  assert.equal(before.daily[0].total,3)
  assert.equal(before.daily[0].pessoal,1)
  assert.equal(before.daily[0].business,1)
  assert.equal(before.daily[0].outros,1)
  assert.equal(before.daily[1].total,0)
  assert.equal(before.hourly.reduce((sum,r)=>sum+r.total,0),3)
  assert.equal(before.visitors,2)
  assert.equal(before.visitorsToday,2)
  assert.equal(before.soloToday,1)
  assert.equal(before.solo,1)
  await db.query(`INSERT INTO rooms(code,game_mode,started,ended,started_at) VALUES
    ('TESTX1','x1',true,true,now()), ('TESTD','duplas',true,true,now()-interval '2 days'),
    ('TESTWAIT','duplas',false,true,null)`)
  await db.query(`INSERT INTO users(id,username) VALUES ('vis-g','testeG'),('vis-p','testeP'),('vis-old','semConta');
    INSERT INTO player_accounts VALUES ('vis-g','teste#g','!'),('vis-p','testep','!');
    INSERT INTO google_players VALUES ('vis-test','vis-g')`)
  const after=await summary()
  assert.ok(after.googleAccountsToday>=1)
  assert.ok(after.passwordAccountsToday>=1)
  assert.equal(after.accounts,after.googleAccounts+after.passwordAccounts)
  assert.equal(after.accountsToday,after.googleAccountsToday+after.passwordAccountsToday)
  assert.equal(after.games,before.games+2)
  assert.equal(after.gamesToday,before.gamesToday+1)
  assert.equal(after.x1,before.x1+1)
  assert.equal(after.duplas,before.duplas+1)
})
