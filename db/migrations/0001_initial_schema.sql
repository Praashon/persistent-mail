CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS service_state (
  id SMALLINT PRIMARY KEY CHECK (id = 1),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO service_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY,
  oauth_provider TEXT NOT NULL DEFAULT 'google',
  oauth_subject TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE CHECK (email = lower(email)),
  role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
  status TEXT NOT NULL CHECK (status IN ('active', 'disabled')),
  disclosure_accepted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS invite_codes (
  id UUID PRIMARY KEY,
  code_hash TEXT NOT NULL UNIQUE,
  created_by_user_id UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  redeemed_at TIMESTAMPTZ,
  redeemed_by_user_id UUID REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS invite_requests (
  id UUID PRIMARY KEY,
  contact_method TEXT NOT NULL CHECK (contact_method IN ('email', 'phone')),
  contact_value TEXT NOT NULL,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ,
  resolved_by_user_id UUID REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_invite_requests_created_at
  ON invite_requests (created_at);

CREATE TABLE IF NOT EXISTS inboxes (
  id UUID PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id),
  local_part TEXT NOT NULL UNIQUE CHECK (local_part = lower(local_part)),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deleted')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_inboxes_user_status
  ON inboxes (user_id, status);

CREATE TABLE IF NOT EXISTS messages (
  id UUID PRIMARY KEY,
  inbox_id UUID NOT NULL REFERENCES inboxes(id) ON DELETE CASCADE,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  envelope_from TEXT,
  sender TEXT,
  subject TEXT,
  headers_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  auth_summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  text_body TEXT NOT NULL DEFAULT '',
  sanitized_html TEXT NOT NULL DEFAULT '',
  body_truncated BOOLEAN NOT NULL DEFAULT FALSE,
  attachments_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  extracted_candidates_json JSONB NOT NULL DEFAULT '{"otps":[],"links":[]}'::jsonb,
  raw_size_bytes INTEGER NOT NULL CHECK (raw_size_bytes >= 0)
);

CREATE INDEX IF NOT EXISTS idx_messages_inbox_received
  ON messages (inbox_id, received_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS webhook_nonces (
  nonce TEXT PRIMARY KEY,
  request_timestamp TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_webhook_nonces_expires_at
  ON webhook_nonces (expires_at);

CREATE TABLE IF NOT EXISTS rate_limits (
  scope TEXT NOT NULL,
  identifier_hash TEXT NOT NULL,
  window_start TIMESTAMPTZ NOT NULL,
  count INTEGER NOT NULL CHECK (count >= 0),
  expires_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (scope, identifier_hash, window_start)
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_expires_at
  ON rate_limits (expires_at);

CREATE TABLE IF NOT EXISTS audit_events (
  id UUID PRIMARY KEY,
  actor_user_id UUID REFERENCES users(id),
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_events_created_at
  ON audit_events (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_events_actor_created_at
  ON audit_events (actor_user_id, created_at DESC);
