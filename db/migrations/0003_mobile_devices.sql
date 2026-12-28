CREATE TABLE IF NOT EXISTS device_pairing_codes (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL UNIQUE CHECK (length(code_hash) = 64),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_device_pairing_codes_user_id
  ON device_pairing_codes (user_id);

CREATE INDEX IF NOT EXISTS idx_device_pairing_codes_expires_at
  ON device_pairing_codes (expires_at);

CREATE TABLE IF NOT EXISTS device_tokens (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  device_label TEXT NOT NULL CHECK (length(device_label) BETWEEN 1 AND 64),
  fcm_token TEXT CHECK (fcm_token IS NULL OR (length(fcm_token) BETWEEN 20 AND 512)),
  hide_details BOOLEAN NOT NULL DEFAULT FALSE,
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_device_tokens_user_revoked
  ON device_tokens (user_id, revoked_at);
