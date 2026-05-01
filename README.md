# AI-native Slack

A Slack replacement you drive entirely from your AI assistant. Users talk to Claude (or OpenCode, Cline, Cursor, etc.); messages are sent and received via MCP. No UI to open.

The full v1 plan lives at `~/.claude/plans/ok-can-we-plan-gentle-moler.md`.

## Repo layout

- `apps/api` — Core HTTP API (Fastify on Fly.io). All business logic.
- `apps/mcp` — MCP gateway. Thin shim that forwards tool calls to the API. Deploys to `https://ai-slack.example/mcp`.
- `apps/web` — Activation page (Next.js on Vercel). The only UI in v1: device-code entry + Google/Microsoft OAuth.
- `packages/shared` — Shared TypeScript types (DTOs).

## Stack

- Node.js 22, TypeScript 5.7, pnpm workspaces
- API + MCP: Fastify 5
- Web: Next.js 15 (App Router)
- DB: Postgres (Neon in prod, Docker locally)
- Cache + pubsub: Redis (Upstash in prod, Docker locally) — backs `wait_for_messages` long-poll
- MCP transport: hand-rolled JSON-RPC over HTTP (will swap to MCP SDK when streaming is needed)
- Email: console (dev) or Resend (prod) — for invite emails
- Notification outbox: Postgres-backed worker delivers webhook-out to user-configured URLs (mention/dm)

## Local dev — first time

```bash
# 1. Install deps
pnpm install

# 2. Build the shared package once
pnpm --filter @ai-slack/shared build

# 3. Bring up Postgres + Redis
docker compose up -d

# 4. Configure env (each app)
cp apps/api/.env.example apps/api/.env
cp apps/mcp/.env.example apps/mcp/.env
cp apps/web/.env.example apps/web/.env.local

# 5. Fill in OAuth credentials in apps/api/.env
#    Google:    https://console.cloud.google.com/apis/credentials
#               redirect URI: http://localhost:3001/oauth/google/callback
#    Microsoft: https://entra.microsoft.com/  (App registrations)
#               redirect URI: http://localhost:3001/oauth/microsoft/callback
#    (Microsoft is optional — leave blank to disable that button.)

# 6. Apply the schema
pnpm --filter @ai-slack/api migrate

# 7. Run all three services
pnpm dev
```

This brings up:
- API on http://localhost:3001
- MCP gateway on http://localhost:3002
- Web on http://localhost:3000

## v1 scope — what's implemented

**Auth.** Device-code login + Google or Microsoft OAuth. The activation page captures a verified email; tokens are bearer + refresh; `requireUser` middleware on every authenticated route.

**Workspaces.** Create, list, invites with **email-match enforcement** (`invite.email == verified_login_email` on redeem), member list, role transfer, owner/admin/member roles, per-workspace `@username`.

**Channels.** Public + private channels, plus 1:1 DMs (modeled as `visibility='dm'` channels). Create, list, join (public only), leave, add/remove members, list members, archive. Channel admin and workspace admin/owner roles.

**Messages.** `send_message` with `@username` mention parsing, `send_dm` (auto-creates DM channel), paginated `list_messages` (before/after), `list_messages_since`, `list_unread` (per channel, with last-read cursor), `mark_read`, `search_messages` (Postgres full-text), **`wait_for_messages` long-poll** (Redis pubsub).

**Notifications.** Webhook-out via `set_notification_webhook(url, events)` — outbox + worker with exponential backoff. Mentions and DMs auto-enqueue notifications.

**Profile.** `set_display_name` (account-wide), `set_username` (workspace-scoped).

**MCP tool surface — 34 tools total.** All wired against the API.

## Verifying

```bash
pnpm typecheck   # all packages
pnpm build       # all packages
```

End-to-end test once the stack is running:

1. Connect an MCP client to `http://localhost:3002/mcp`.
2. Call `login` → activation URL + user code.
3. Open URL, sign in with Google. Page redirects to `/activate/success`.
4. Call `complete_login` with the device_code → returns bearer token.
5. Add bearer to your MCP client's Authorization header for this server, reconnect.
6. `whoami` → your verified email.
7. `create_workspace`, `create_channel`, `invite_member`, `redeem_invite` (from a second account), `send_message` (with `@user`), `wait_for_messages` (in a second client).

## Deferred for v2+

Threads, reactions, edits, attachments, AI agents as participants, billing (Stripe usage-based metering — `usage_events` are already being recorded), native push notification daemon, mobile apps.
