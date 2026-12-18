# Family shared shopping list

A shopping list shared by a family or any group. No accounts: a secret link joins a group, and a display name is stored on the device. The UI is Hebrew and right-to-left. It runs on the web, as an installable PWA, and in Android and iPhone shells (Capacitor). It works offline and syncs in realtime.

| Folder | What it is |
|---|---|
| `backend/` | Fastify + TypeScript API. All business rules and the only code that touches the database. |
| `frontend/` | React + Vite + TypeScript web app, offline engine, PWA files, Capacitor shells (`android/`, `ios/`). |
| `supabase/migrations/` | Postgres schema. |
| `docs/` | Architecture, data model, sync, limitations, mobile builds. |

**Live app:** https://frontend-production-32266fdc.up.railway.app

## Features

- Create a group, share its link, join with a display name.
- Items with a name, an optional quantity and a category (automatic from the name, editable, per-group custom categories, fallback "Other").
- Duplicates: the same normalized name is merged or flagged, never added twice.
- Mark purchased, restore, delete, delete all purchased, and clear the whole list (any member; the group and link stay). Active items show who added them.
- Items grouped by category and sorted alphabetically, with a "Purchased" section.
- Realtime updates across devices; offline viewing and editing with automatic sync.
- The group creator can delete the group, which invalidates the link, or renew the link (the old one stops working, the list stays).

## Setup

Requirements: Node.js 22 or newer, npm, Google Chrome (for e2e tests).

```
cd backend  && npm install
cd frontend && npm install
```

## Run locally

Without Supabase variables the backend uses an in-memory store, so no database is needed.

```
cd backend  && npm run dev      # API on http://localhost:3000
cd frontend && npm run dev      # web app (uses VITE_API_URL, default http://localhost:3000)
```

Open the printed frontend URL, create a group, and open the group link in a second window to see realtime sync.

Environment variables:

| Service | Variable | Purpose |
|---|---|---|
| backend | `APP_ENV` | `local` (default), `development`, `production`. The last two require Supabase. |
| backend | `TRUST_PROXY` | Reverse-proxy hops in front of the server (default 2 on Railway), so rate limits see the real client IP. |
| backend | `OPENAI_API_KEY` | Optional. Enables "scan a photographed list" (a server-side secret; without it the scan endpoint answers 503 and the rest of the app is unaffected). |
| backend | `CLASSIFY_MODEL`, `CLASSIFY_DAILY_LIMIT` | Optional. The AI that files item names the keyword dictionary does not know (uses `OPENAI_API_KEY`; model default `gpt-4o-mini`, calls per day across everyone default 200; past the limit items simply stay in "Other"). |
| backend | `SCAN_MODEL` | Optional. Vision model used for scanning (default `gpt-4o-mini`; a stronger model such as `gpt-4o` reads handwriting better and costs more per scan). |
| backend | `SCAN_DAILY_LIMIT` | Optional. Scans allowed per day across all users (default 200), a cost circuit breaker. |
| backend | `ALLOWED_ORIGIN` | Comma-separated allowed web origins (required with Supabase). |
| backend | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Database and realtime broadcast. Server only, never in the frontend. |
| frontend | `VITE_API_URL` | Backend URL, baked in at build time. |
| frontend | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | Realtime subscription (publishable key only). |
| frontend | `VITE_PUBLIC_URL` | Public web address used in shared links (needed in the native shells). |

## Test

```
cd backend  && npm test         # API, rules, conflicts, security (in-memory store)
cd frontend && npm test         # logic, offline engine against the real backend app, domain drift check
cd frontend && npm run test:e2e # Playwright: builds backend and frontend, starts both, drives Chrome
```

Run one test: `npx vitest run -t "delete wins"` or `npx playwright test -g "duplicate handling"`.

## Category classification accuracy

The automatic category comes from a keyword dictionary (`backend/src/domain/categories.ts`). It is measured on a set of 200 Hebrew grocery items with an expected category each (`backend/test/classification-set.json`; the expected categories are a human judgment, not generated from the code).

Run it: `cd backend && npm run eval:classify`.

| Classifier | Correct | Wrong |
|---|---|---|
| Keyword dictionary only | 93 of 200 (46.5%) | 107: 103 fell back to "Other", 4 landed in a wrong category |
| Dictionary, then the AI for names it leaves as "Other" (what the app does when `OPENAI_API_KEY` is set) | **192 of 200 (96.0%)** | 8, all in a wrong category (4 are dictionary mistakes the AI never sees, 4 are AI mistakes) |

How to read this:
- The set is deliberately hard. About half of it is everyday products the dictionary does not list (for example tahini, ketchup, broccoli, wet wipes), so the number is a measure of dictionary coverage, not of typical use. The dictionary was not tuned to this set.
- Almost all misses are "Other", which is the safe fallback described in the spec: the item is added and the user can change the category.
- Some misses are plain gaps, such as plural forms (the dictionary has "תפוז" but not "תפוזים").
- The four wrong-category cases are ambiguous words: "מלח למדיח" (dishwasher salt) matches "מלח" (salt), and "תה קר" (iced tea) matches "תה" (tea).
- `test/classification-set.test.ts` fails if the score drops below 93, so later changes cannot silently make it worse.
- The AI step (`backend/src/aiClassify.ts`) runs only when the dictionary answers "Other" and the user did not pick a category. It can only choose one of the 11 existing categories; any failure, timeout or daily-limit stop keeps "Other" and the item is still added. It made 114 calls on this set, never turned a correct dictionary answer into a wrong one, and cannot fix the dictionary's own wrong answers (for example "מלח למדיח" is read as salt).
- Measured with `gpt-4o-mini` on 2026-12-10. Reproduce with `cd backend && OPENAI_API_KEY=... npm run eval:classify -- --ai` (about 114 calls, a few cents).
- Names the AI files are sent to OpenAI: see [docs/limitations.md](docs/limitations.md).

## Deploy

Railway project `family-shop-list` with two environments, each with a `backend` and a `frontend` service and its own Supabase project:

- `development` follows branch `dev`.
- `production` follows branch `main`.

Pushing a branch deploys that environment. Apply schema changes to each Supabase project with `supabase db push`. Details and gotchas are in `CLAUDE.md`.

## Android and iPhone

See [docs/mobile.md](docs/mobile.md). The native projects are generated but have not been compiled or run on a device yet.

## Documentation

- [Architecture](docs/architecture.md)
- [Data model](docs/data-model.md)
- [Sync and conflicts](docs/sync.md)
- [Mobile builds](docs/mobile.md)
- [Known limitations](docs/limitations.md)
