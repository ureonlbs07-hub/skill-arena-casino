const crypto = require('crypto')

function generateCode() {
  return crypto.randomBytes(5).toString('hex').slice(0, 6).toUpperCase()
}

function generateDeck() {
  const deck = []
  for (let i = 0; i <= 6; i++) {
    for (let j = i; j <= 6; j++) deck.push([i, j])
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1)
    ;[deck[i], deck[j]] = [deck[j], deck[i]]
  }
  return deck
}

function formatCurrency(value) {
  return Number(value).toFixed(2).replace('.', ',')
}

function tlv(id, value) {
  const text = String(value)
  return `${id}${String(text.length).padStart(2, '0')}${text}`
}

function crc16(payload) {
  let crc = 0xffff
  for (const byte of Buffer.from(payload, 'utf8')) {
    crc ^= byte << 8
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1
    crc &= 0xffff
  }
  return crc.toString(16).toUpperCase().padStart(4, '0')
}

function buildPixPayload({ key, amount, name, city, txid }) {
  if (!key) return null
  const merchantAccount = tlv('00', 'br.gov.bcb.pix') + tlv('01', key)
  const fields = [
    tlv('00', '01'),
    tlv('26', merchantAccount),
    tlv('52', '0000'),
    tlv('53', '986'),
    tlv('54', Number(amount).toFixed(2)),
    tlv('58', 'BR'),
    tlv('59', String(name || 'SKILL ARENA').normalize('NFD').replace(/[\u0300-\u036f]/g, '').slice(0, 25)),
    tlv('60', String(city || 'SAO PAULO').normalize('NFD').replace(/[\u0300-\u036f]/g, '').slice(0, 15)),
    tlv('62', tlv('05', String(txid).slice(0, 25)))
  ].join('')
  const payload = `${fields}6304`
  return `${payload}${crc16(payload)}`
}

module.exports = { generateCode, generateDeck, formatCurrency, buildPixPayload }
