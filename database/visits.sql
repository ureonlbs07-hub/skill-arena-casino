CREATE TABLE IF NOT EXISTS site_visits (
  day date NOT NULL,
  source text NOT NULL CHECK (source IN ('pessoal','business','outros')),
  hits bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (day, source)
);
