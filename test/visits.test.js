const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const fs = require('node:fs')
const script = fs.readFileSync(require.resolve('../public/index.html'), 'utf8').match(/<script>([^]*?countOpening[^]*?)<\/script>/)[1]

test('aberturas visíveis, com intervalo por origem e sem guardar dados de visitantes', () => {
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
