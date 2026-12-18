# Architecture

```
 Browser / PWA / Capacitor shell            Railway                    Supabase
┌──────────────────────────────┐   HTTPS   ┌────────────┐   secret   ┌──────────────┐
│ React UI                     │──────────▶│  backend   │───────────▶│ Postgres     │
│  └ GroupSync (offline engine)│           │ (Fastify)  │            │ (RLS on, no  │
│     localStorage cache+outbox│◀──────────│            │            │  policies)   │
│                              │   JSON    └─────┬──────┘            └──────────────┘
│  realtime-js (publishable key)│◀── broadcast ───┘ REST broadcast ─▶ Realtime channel
└──────────────────────────────┘                                      group:<token>
```

## Components

**Backend** (`backend/src/`) has four layers, each depending only on the one before it:

1. `domain/` holds pure functions with no I/O: name normalization, duplicate decisions, the category list and keyword classifier, and the per-field conflict merge.
2. `service.ts` holds the business rules, validation and broadcasting.
3. `app.ts` holds the Fastify routes and error mapping.
4. `server.ts` wires a repository and a broadcaster.

Storage is behind the `Repo` interface with two implementations: `store/supabase.ts` (real) and `store/memory.ts` (tests and local runs; it mirrors the database constraints). Tests drive the real app through `app.inject`.

**Frontend** (`frontend/src/`):

- `logic.ts` holds pure display rules (grouping, sorting, token parsing).
- `api.ts` is the only code that talks to the backend.
- `offline/` is the framework-free sync engine (see [sync.md](sync.md)).
- `pages/` has `Home` (create or join) and `Group` (the list).
- `strings.ts` holds all Hebrew text.
- `domain/` holds verbatim copies of the backend rules for offline use, guarded by a drift test.

## Access model

- Only the backend talks to the database, using the Supabase secret key. RLS is enabled on every table with no policies, and privileges are revoked from `anon` and `authenticated`, so the publishable key cannot read any table.
- A group is addressed by an unguessable 48-hex token in the URL (`/g/:token/...`). Knowing the link is the only credential. An unknown or deleted token returns 404, which is how deleting a group invalidates the link. The creator can also replace the token (`POST /g/:token/rotate-link`, same creator check and attempt limit as deleting): the group, items and categories stay, the old token answers 404 immediately, and a `link_changed` event is published on the old realtime channel so open pages refetch and notice.
- Request logs redact the token and query string. Pages send `referrer: no-referrer` so the token does not leak to other sites.
- The server only accepts requests from origins in `ALLOWED_ORIGIN` (web origin plus `https://localhost` and `capacitor://localhost` for the native shells). It refuses to start with Supabase configured and no allowed origin.

## Realtime

After every change the service publishes `{kind, itemId}` to the Supabase Realtime channel `group:<token>` through the REST broadcast endpoint. Clients subscribe with the publishable key; an event only triggers a refetch of the group snapshot, so the broadcast carries no item data. A 20 second poll plus refetch on focus, visibility and reconnect cover missed events.

## Environments

Two Railway environments, each with its own Supabase project and variables. Railway builds each service from its own folder, which is why the domain rules are copied into the frontend instead of shared.

## Native shells

Capacitor wraps the built web app (`frontend/android`, `frontend/ios`). App Links and Universal Links open group links in the app. See [mobile.md](mobile.md).
