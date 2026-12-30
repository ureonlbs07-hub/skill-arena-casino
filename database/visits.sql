CREATE TABLE IF NOT EXISTS site_visits (
  day date NOT NULL,
  source text NOT NULL CHECK (source IN ('pessoal','business','outros')),
  hits bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (day, source)
);
CREATE TABLE IF NOT EXISTS arena_browsers (
  browser_hash TEXT PRIMARY KEY,
  last_day DATE NOT NULL
);
CREATE TABLE IF NOT EXISTS solo_starts (
  round_id UUID PRIMARY KEY,
  day DATE NOT NULL
);
CREATE TABLE IF NOT EXISTS access_hours (
  day DATE NOT NULL,
  hour_of_day SMALLINT NOT NULL CHECK (hour_of_day BETWEEN 0 AND 23),
  hits BIGINT NOT NULL,
  PRIMARY KEY(day,hour_of_day)
);
