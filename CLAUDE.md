# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Working agreement

Always plan before executing. For any task beyond a trivial one-line change, first present a short plan (what will change, which files, how it will be verified) and get the user's approval before editing files, running mutating commands, or touching Railway/Supabase/GitHub. Build in separate phases rather than all at once, and stop for review after each phase.

Phase gate: before moving from one phase to the next, run end-to-end (e2e) tests and regression tests, in addition to the unit/API tests. Do not start the next phase until every test has passed (the full suite, not just the new tests). If anything fails, fix it and re-run the whole suite first. Report the results to the user at each gate. Phases that add user-facing behavior must add e2e coverage for it; the existing suites (`backend/test/`) are the regression baseline and must keep passing.

E2E tooling: write the e2e tests with Playwright (committed, repeatable, run headless in the phase gate), and additionally verify user-facing flows in a real browser with Claude in Chrome (the `claude-in-chrome` skill / `mcp__claude-in-chrome__*` tools) against the Development environment or a local dev server: open the group link, add/edit/purchase/restore/delete items, check Hebrew/RTL rendering, and exercise offline then reconnect plus two-window realtime sync. Both must pass at the phase gate; report what each one covered. Never put real secrets in test code or fixtures, and clean up any groups created in Development by these runs.

Security gate: at every phase transition, also run a security review of the phase's changes (the `security-review` skill) before moving on. Do not start the next phase until the review has passed; fix any findings and re-review first. Pay particular attention to the access model below (secret keys never reach the client, RLS on every table, token-based group access) and to input validation on new endpoints. Report the review result to the user at each gate.

## What this is

Shared shopping-list app for groups (no accounts; a secret link joins a group; offline + realtime; Hebrew/RTL; web + Android + iPhone). Monorepo with independent packages, no root `package.json`:

- `backend/` - Fastify + TypeScript API (the only component with real logic so far)
- `frontend/` - React + Vite + TypeScript web UI (Hebrew, RTL, mobile-first): home, group list, item sheet. Offline-first with realtime (phase 4)
- `supabase/migrations/` - Postgres schema for the Supabase projects
- `docs/` - architecture, data model, sync, limitations, mobile (keep them in step with the code; the root `README.md` has setup/run/test)

Build status is tracked in phases (domain core, backend API, web UI and offline/sync client and Capacitor shells done (native builds not yet compiled/verified); final docs pending). The full product spec and phase log live in the Obsidian vault note `Projects/Family Shop List (Railway+Supabase)/`. Anything beyond the spec must be flagged explicitly, not added silently.

## Commands

Run from `backend/` (Node >= 22 is required: supabase-js needs native WebSocket, and Railway runs Node 20 unless `engines`/`.node-version` say otherwise):

```
npm test                              # vitest run (all tests)
npx vitest run test/api.test.ts       # one file
npx vitest run -t "delete wins"       # one test by name
npm run build                         # tsc -> dist/ (also the type check; src only, tests are excluded)
npm run dev                           # tsx watch src/server.ts
```

Without `SUPABASE_URL`/`SUPABASE_SERVICE_ROLE_KEY` and with `APP_ENV` unset/`local`, the server falls back to the in-memory store. With `APP_ENV=production|development` it refuses to start without Supabase config.

`frontend/`:

```
npm run dev                  # vite dev server (needs the backend on VITE_API_URL, default http://localhost:3000)
npm run build                # tsc --noEmit + vite build (VITE_API_URL is baked in at build time)
npm test                     # vitest (pure logic in src/logic.ts)
npm run test:e2e             # Playwright; builds the backend + a frontend build and starts both itself
npx playwright test -g "duplicate handling"   # one e2e test by name
```

e2e uses the Chrome installed on the machine (`channel: "chrome"`, no browser download) against the backend's in-memory store on :3100 and a build served on 127.0.0.1:4174 (`vite preview` must bind 127.0.0.1 explicitly on Windows). Prefer role/label selectors in Hebrew; scope item text to `.item-name` because category headings often contain the same words.

## Architecture

**Backend layering** (`backend/src/`): `domain/` (pure functions, no I/O) -> `service.ts` (business rules, validation, broadcasting) -> `app.ts` (Fastify routes, error mapping) -> `server.ts` (wiring). Storage sits behind the `Repo` interface in `types.ts` with two implementations: `store/supabase.ts` (production) and `store/memory.ts` (tests; it mirrors the unique-live-name constraint and cascade delete, so keep it in step with the DB schema). Tests drive the real app through `app.inject` with `MemoryRepo`.

**Access model**: only the backend touches the database, using the Supabase secret key. RLS is enabled on every table with no policies and privileges are revoked from `anon`/`authenticated`, so never add client-side table access or expose the secret key to the frontend (only the publishable key goes there). Groups are addressed by an unguessable `token` in the URL (`/g/:token/...`); unknown/deleted token -> 404, which is how deletion "invalidates the link".

**Rules that span several files** (the spec's behavior; change them together with their tests):
- Duplicates are by normalized name only (trim, collapse spaces, case-insensitive): `domain/normalize.ts` + `domain/duplicates.ts` decide, `service.addItem` applies, and a partial unique index `items_group_name_live_uq` on `(group_id, name_key) where deleted_at is null` enforces it (the service retries once on a concurrent-add race).
- Quantity conflicts keep the larger value, never sum. A normal edit may still lower it: the client sends `baseQuantity` (what it saw); only if the server value moved meanwhile is it a conflict (`domain/merge.ts`).
- Name/category/purchased use last-write-wins via per-field timestamps (`name_ts`, `category_ts`, `purchased_ts`); client `ts` values (offline replays) are clamped to server time.
- Delete wins over edits: deletion is a tombstone (`deleted_at`), and edits to a tombstoned item return 410. "Delete all purchased" and item delete both tombstone.
- Categories: the predefined list and the keyword map are code in `domain/categories.ts` (extend keywords there; `classify.ts` matches multi-word phrases first and strips the Hebrew "ה" prefix; fallback is `other`). Custom per-group categories live in the `categories` table.
- Public item shape (`service.publicItem`) includes `addedBy` only for active items; the snapshot returns `isCreator` instead of the creator's name; there is no member list. The creator is identified by display name (an accepted MVP weakness).

**Security hardening in place** (covered by `backend/test/security.test.ts`): request logs redact the group token and query string (`redactUrl`; the default Fastify 404 log leaks the URL, so a custom not-found handler is used: do not log raw URLs/params anywhere); malformed/oversized bodies return 400/413 (32KB limit); item ids must be UUIDs before reaching the DB; quantity is capped at 1,000,000; the server refuses to start with Supabase configured but no `ALLOWED_ORIGIN`. Known accepted risks: any member can delete the group, or renew its link, by typing the creator's display name (visible as "added by"). Link renewal (beyond the original spec; flagged as an addition): `POST /g/:token/rotate-link` -> `service.rotateLink` -> `Repo.rotateGroupToken` (updates `groups.token` with a fresh 24-byte hex token; no migration), creator-only, sharing the per-token attempt limiter with delete-group; it publishes `link_changed` on the OLD channel after the swap, so members refetch and land in the existing "gone" state (404). The creator's page forgets the old token, clears its cache and navigates to the new link (menu item "חדש את הקישור").

**Abuse limits**: `@fastify/rate-limit` (in-memory, single backend instance) is registered only when `buildApp` gets `rateLimit` (server.ts passes it when `APP_ENV` is production/development; off locally and in e2e). Defaults in `app.ts` `DEFAULT_RATE_LIMITS`: 120 requests/min per IP, 10 group creations/hour per IP, 5 delete-group attempts/10 min per token. The routes are registered inside a plugin that loads after the limiter (otherwise its route hook misses them). `req.ip` is only the real client when `trustProxy` (env `TRUST_PROXY`, default 2 hops: Railway edge + internal proxy, measured on Dev by comparing `x-ratelimit-remaining` with and without a spoofed `X-Forwarded-For`; with 1 the counter flipped between buckets) matches the Railway proxy chain. Size caps (`domain/limits.ts`, copied to the frontend and drift-tested): 500 live items and 50 custom categories per group, enforced in `service.addItem`/`addCategory` (409 `item_limit`/`category_limit`) and pre-checked in the client; merges, edits, deletes and idempotent replays are never blocked by the cap. 429 bodies carry `rate_limited` (per-IP per-minute) or `rate_limited_long` (group creation per hour, delete-group attempts per 10 min), each with its own Hebrew message. The client maps 429 to a Hebrew message and keeps queued changes for retry.

**AI categorizing** (beyond the original spec; flagged as an addition): `backend/src/aiClassify.ts`. `service.autoCategory` keeps the keyword dictionary first and asks the AI only when it answers "other" and the client sent no category; the answer is reduced to one of the predefined keys (anything else, an error, a timeout or the `CLASSIFY_DAILY_LIMIT` stop gives "other"; adding an item never fails because of it). Same key and `fetch` style as the scan, `CLASSIFY_MODEL` (default `gpt-4o-mini`), in-memory cache by normalized name, only the bare name is sent (documented in `docs/limitations.md`, no UI notice). The client classifies locally with the dictionary only (offline), so an offline add shows "other" until sync. Accuracy is measured on `backend/test/classification-set.json` (200 items, human-judged categories): `npm run eval:classify` (dictionary) and `... -- --ai` (needs the key; on a machine that intercepts HTTPS use `NODE_USE_SYSTEM_CA=1`, never disable certificate checks); `test/classification-set.test.ts` guards the dictionary baseline.

**Photo scan** (beyond the original spec; flagged as an addition): `POST /g/:token/scan` (`backend/src/scan.ts`) takes one JPEG/PNG/WebP (checked against the file signature, 700 KB decoded, 1 MB body limit on this route only), asks the OpenAI Chat Completions API (plain `fetch`, JSON mode, `store: false`, key only from `OPENAI_API_KEY`, model `SCAN_MODEL`, default `gpt-4o-mini`) for `{items: [{name, quantity, unclear}]}`; the prompt demands a literal transcription ("do not guess": a first version let the small model swap handwritten words for plausible products such as eggs -> yogurt) and an `unclear` flag for lines it is not sure of; it also writes the letters it sees (`read`) before the product `name`, and `readingDiffers` (letters-only edit distance above 30%) marks a line unclear when the two disagree, because the flag alone missed a real swap (dog food -> minced chicken, not flagged). Temperature is 0 except for models that reject it (`acceptsTemperature`: o-series, gpt-5), and the client sends photos up to 2048 px, which the review screen shows highlighted and unticked until the user ticks or edits them, and returns sanitized suggestions; it never adds items. The model gets no tools and the answer is reduced to names and numbers (the photo is untrusted data). 503 `scan_unavailable` without a key; 502 `scan_failed` (the server log keeps only an HTTP status or error code, never the photo, the answer or the key); limits: 10/hour per IP (`rate_limited_long`) and `SCAN_DAILY_LIMIT` per day overall (429 `scan_budget`). Frontend: `scan.ts` (shrink to JPEG on a canvas, which drops metadata; review rows; `planAdds` applies the normal duplicate/larger-quantity/500-item rules) and `components/ScanSheet.tsx` (privacy notice, review with editable rows, add only on confirm). Confirmed items go through the normal `add` op, so offline queueing and sync are unchanged. e2e never reaches the real service (`OPENAI_API_KEY` is blanked in `playwright.config.ts`; scan replies are mocked with `page.route`).

**Frontend** (`frontend/src/`): `logic.ts` holds the pure rules (grouping active items by category (alphabetical, "Other" always last), token parsing, quantity input); `api.ts` is the only place that talks to the backend; `strings.ts` holds all Hebrew text (single language for now, English is not implemented); `storage.ts` keeps the display name and recently opened groups in localStorage. Pages: `Home` (create/join) and `Group` (`/g/:token`). After every action the page refetches the snapshot (and on focus/visibility); the group "gone" state handles deleted groups. Mobile rules applied (from the mobile-native guidance): capability-gated hover, `100dvh`, 16px+ inputs, `touch-action: manipulation`, safe-area insets, no tap highlight, `referrer: no-referrer` (the group token is in the URL). Section ids must not be derived from category names (custom names contain spaces).

**Offline/sync** (`frontend/src/offline/`): `GroupSync` (`sync.ts`) is a framework-free engine: the UI reads `view` = last server snapshot + pending changes (`ops.ts` `foldView`), and every user change goes through `enqueue` into a localStorage outbox (`cache.ts`, key `shoplist.cache.<token>`) that is replayed in order when online (network/5xx/429 keep the change; 410/404/400-class responses drop it with a notice; group 404 wipes the cache and marks the group gone). Offline adds carry a client UUID (`id`) and `ts`, so replays are idempotent and later offline edits can target the item. The duplicate/category rules are verbatim copies in `frontend/src/domain/` (Railway builds each service from its own folder) and `domain/drift.test.ts` fails if they differ from `backend/src/domain/`: change the backend file, then re-copy. `sync.test.ts` runs the real frontend API client against the real backend app (fetch is stubbed to `app.inject`) for conflict cases. `realtime.ts` subscribes with `@supabase/realtime-js` (no-op without `VITE_SUPABASE_*`) and only triggers a refetch; polling every 20 s is the fallback. `public/sw.js` + `manifest.webmanifest` give the offline app shell (registered in production builds only). "Delete all purchased" and "clear the whole list" (menu, any member, group stays) are sent as per-item deletes.

**Native shells** (`frontend/android`, `frontend/ios`, `capacitor.config.ts`, details in `docs/mobile.md`): Capacitor wraps the built web app. Native origins are `https://localhost` / `capacitor://localhost` and must be in the backend `ALLOWED_ORIGIN`; shared links use `VITE_PUBLIC_URL` (never `location.origin`). `src/native.tsx` handles incoming group links, the back button and native share. App Links / Universal Links need the placeholders in `public/.well-known/assetlinks.json` and `public/apple-app-site-association` filled with a signing fingerprint / Apple Team ID.

**Realtime**: after every mutation the service publishes `{kind, itemId}` via the `Broadcaster`; `SupabaseBroadcaster` posts to Supabase Realtime's REST broadcast on channel `group:<token>`, event `change`. Clients refetch `GET /g/:token` on events.

## Environments and deployment

Railway project `family-shop-list`: environments `production` (branch `main`) and `development` (branch `dev`), each with `backend` and `frontend` services using root directories `backend/` and `frontend/`. Each environment has its own Supabase project and its own variables (backend: `APP_ENV`, `ALLOWED_ORIGIN`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`; frontend: `VITE_APP_ENV`, `VITE_API_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`). Day-to-day work goes on `dev`; pushing deploys that environment automatically. Schema changes: add a file via `supabase migration new <name>`, apply to each project (dev, then prod) with `supabase link --project-ref <ref>` + `supabase db push`, and keep `store/memory.ts` consistent.

Gotchas learned here:
- `railway environment edit --service-config ... source.branch` silently does nothing; set per-environment `source.branch`/`rootDirectory` with the `environmentPatchCommit` GraphQL mutation (`railway api`), and read back with `railway environment config --json`. `serviceConnect` rewrites the source in all environments, so re-patch `dev` afterwards.
- A failed deploy leaves the previous deployment serving; check `railway deployment list --json` and `railway logs <deployment-id> --service <svc> --environment <env> --deployment` instead of trusting `/health` alone.
- Windows/Git Bash: pass non-ASCII JSON to `curl` from a file or use `node fetch`, or the shell mangles the bytes (the server itself handles Hebrew fine).

## Local-only tooling

`.claude/` is gitignored. It holds a `Stop` hook (`.claude/hooks/obsidian-log.mjs`, registered in `.claude/settings.local.json`) that appends a summary of each agent turn to the Obsidian note `10 - Work Log.md`; it never fails the session.
