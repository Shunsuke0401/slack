-- AI-native Slack v1 schema. Postgres 16+.
-- Reflects the data model in the v1 plan. Migrations TBD; this is the
-- canonical reference until we set up a migration tool.

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

-- ----------------------------------------------------------------------
-- Users + auth
-- ----------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS users (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email             CITEXT NOT NULL UNIQUE,
    oauth_provider    TEXT NOT NULL CHECK (oauth_provider IN ('google', 'microsoft')),
    display_name      TEXT NOT NULL DEFAULT '',
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS oauth_devices (
    device_code       TEXT PRIMARY KEY,
    user_code         TEXT NOT NULL UNIQUE,
    user_id           UUID REFERENCES users(id) ON DELETE CASCADE,
    status            TEXT NOT NULL CHECK (status IN ('pending', 'authorized', 'denied', 'expired'))
                       DEFAULT 'pending',
    expires_at        TIMESTAMPTZ NOT NULL,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX ON oauth_devices (user_code);
CREATE INDEX ON oauth_devices (expires_at);

CREATE TABLE IF NOT EXISTS sessions (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash        TEXT NOT NULL UNIQUE,
    refresh_hash      TEXT NOT NULL UNIQUE,
    last_used_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    revoked_at        TIMESTAMPTZ,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX ON sessions (user_id);

-- ----------------------------------------------------------------------
-- Workspaces
-- ----------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS workspaces (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug              CITEXT NOT NULL UNIQUE,
    name              TEXT NOT NULL,
    owner_user_id     UUID NOT NULL REFERENCES users(id),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS workspace_members (
    workspace_id      UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role              TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
    username          CITEXT NOT NULL,
    joined_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (workspace_id, user_id),
    UNIQUE (workspace_id, username)
);
CREATE INDEX ON workspace_members (user_id);

CREATE TABLE IF NOT EXISTS workspace_invites (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id      UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    email             CITEXT NOT NULL,
    role              TEXT NOT NULL DEFAULT 'member',
    code_hash         TEXT NOT NULL UNIQUE,
    expires_at        TIMESTAMPTZ NOT NULL,
    created_by_user_id UUID NOT NULL REFERENCES users(id),
    redeemed_by_user_id UUID REFERENCES users(id),
    redeemed_at       TIMESTAMPTZ,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX ON workspace_invites (workspace_id, email);

-- ----------------------------------------------------------------------
-- Channels & messages
-- ----------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS channels (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id      UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    name              CITEXT NOT NULL,
    visibility        TEXT NOT NULL CHECK (visibility IN ('public', 'private', 'dm')),
    created_by        UUID NOT NULL REFERENCES users(id),
    archived_at       TIMESTAMPTZ,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (workspace_id, name)
);

CREATE TABLE IF NOT EXISTS channel_members (
    channel_id        UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role              TEXT NOT NULL CHECK (role IN ('channel_admin', 'member')),
    joined_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_read_message_id UUID,
    PRIMARY KEY (channel_id, user_id)
);
CREATE INDEX ON channel_members (user_id);

CREATE TABLE IF NOT EXISTS messages (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    channel_id        UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    author_user_id    UUID NOT NULL REFERENCES users(id),
    text              TEXT NOT NULL,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    edited_at         TIMESTAMPTZ,    -- reserved; not exposed via v1 API
    deleted_at        TIMESTAMPTZ     -- reserved; not exposed via v1 API
);
CREATE INDEX ON messages (channel_id, created_at DESC);
CREATE INDEX ON messages USING gin (to_tsvector('english', text));

CREATE TABLE IF NOT EXISTS mentions (
    message_id          UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    mentioned_user_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (message_id, mentioned_user_id)
);
CREATE INDEX ON mentions (mentioned_user_id, message_id);

-- ----------------------------------------------------------------------
-- Notifications (webhook-out)
-- ----------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS webhook_subscriptions (
    user_id           UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    url               TEXT NOT NULL,
    events            TEXT[] NOT NULL DEFAULT ARRAY['mention', 'dm'],
    active            BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notification_outbox (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    payload           JSONB NOT NULL,
    deliver_after     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    attempts          INT NOT NULL DEFAULT 0,
    delivered_at      TIMESTAMPTZ,
    last_error        TEXT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX ON notification_outbox (deliver_after) WHERE delivered_at IS NULL;

-- ----------------------------------------------------------------------
-- Usage events (for future Stripe metering)
-- ----------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS usage_events (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    workspace_id      UUID REFERENCES workspaces(id) ON DELETE SET NULL,
    kind              TEXT NOT NULL,
    metadata          JSONB,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX ON usage_events (user_id, created_at DESC);
CREATE INDEX ON usage_events (workspace_id, created_at DESC);
