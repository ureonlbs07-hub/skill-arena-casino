-- ============================================
-- 🎲 SKILL ARENA - BANCO DE DADOS
-- ============================================

-- Usuários
CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(50) PRIMARY KEY,
  username VARCHAR(100) NOT NULL,
  pix_key VARCHAR(255),
  balance DECIMAL(10,2) DEFAULT 0.00,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Salas
CREATE TABLE IF NOT EXISTS rooms (
  code VARCHAR(10) PRIMARY KEY,
  host_id VARCHAR(50) REFERENCES users(id),
  guest_id VARCHAR(50) REFERENCES users(id),
  host_paid BOOLEAN DEFAULT FALSE,
  guest_paid BOOLEAN DEFAULT FALSE,
  betting_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  entry_fee DECIMAL(10,2) NOT NULL DEFAULT 10.00,
  game_mode VARCHAR(16) NOT NULL DEFAULT 'x1' CHECK (game_mode IN ('x1', 'duplas')),
  max_players SMALLINT NOT NULL DEFAULT 2 CHECK (max_players IN (2, 4)),
  started BOOLEAN DEFAULT FALSE,
  ended BOOLEAN DEFAULT FALSE,
  winner_id VARCHAR(50) REFERENCES users(id),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  started_at TIMESTAMP,
  ended_at TIMESTAMP
);

-- Transações
CREATE TABLE IF NOT EXISTS transactions (
  id VARCHAR(50) PRIMARY KEY,
  user_id VARCHAR(50) REFERENCES users(id),
  room_code VARCHAR(10) REFERENCES rooms(code),
  amount DECIMAL(10,2) NOT NULL,
  type VARCHAR(20) NOT NULL,
  status VARCHAR(20) DEFAULT 'pending',
  pix_code TEXT,
  pix_qr_code TEXT,
  mp_payment_id VARCHAR(50),
  player_type VARCHAR(10) CHECK (player_type IN ('host', 'guest')),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  paid_at TIMESTAMP
);

-- Migração segura para bancos criados por versões anteriores do projeto.
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS player_type VARCHAR(10);
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS betting_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS entry_fee DECIMAL(10,2) NOT NULL DEFAULT 10.00;
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS game_mode VARCHAR(16) NOT NULL DEFAULT 'x1';
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS max_players SMALLINT NOT NULL DEFAULT 2;
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS winner_team SMALLINT;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS player_seat SMALLINT;
UPDATE rooms SET betting_enabled = TRUE WHERE host_paid = TRUE OR guest_paid = TRUE;

CREATE TABLE IF NOT EXISTS room_players (
  room_code VARCHAR(10) NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
  user_id VARCHAR(50) NOT NULL REFERENCES users(id),
  seat SMALLINT NOT NULL CHECK (seat BETWEEN 0 AND 3),
  team SMALLINT NOT NULL CHECK (team BETWEEN 0 AND 1),
  paid BOOLEAN NOT NULL DEFAULT FALSE,
  joined_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (room_code, seat),
  UNIQUE (room_code, user_id)
);

INSERT INTO room_players (room_code, user_id, seat, team, paid)
SELECT code, host_id, 0, 0, COALESCE(host_paid, FALSE)
FROM rooms WHERE host_id IS NOT NULL
ON CONFLICT DO NOTHING;
INSERT INTO room_players (room_code, user_id, seat, team, paid)
SELECT code, guest_id, 1, 1, COALESCE(guest_paid, FALSE)
FROM rooms WHERE guest_id IS NOT NULL
ON CONFLICT DO NOTHING;

-- Configurações do Admin
CREATE TABLE IF NOT EXISTS settings (
  key VARCHAR(50) PRIMARY KEY,
  value TEXT,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Inserir configurações padrão
INSERT INTO settings (key, value) VALUES 
  ('monetization_enabled', 'false'),
  ('entry_fee', '10.00'),
  ('prize', '17.00'),
  ('house_fee', '15.00')
ON CONFLICT (key) DO NOTHING;

-- Atualiza o valor padrão antigo (R$ 3,00) para a comissão definida de 15%.
UPDATE settings SET value = '15.00', updated_at = CURRENT_TIMESTAMP
WHERE key = 'house_fee' AND value = '3.00';

-- Índices para performance
CREATE INDEX IF NOT EXISTS idx_transactions_user ON transactions(user_id);
CREATE INDEX IF NOT EXISTS idx_transactions_room ON transactions(room_code);
CREATE INDEX IF NOT EXISTS idx_rooms_host ON rooms(host_id);
CREATE INDEX IF NOT EXISTS idx_rooms_guest ON rooms(guest_id);
CREATE INDEX IF NOT EXISTS idx_room_players_user ON room_players(user_id);
