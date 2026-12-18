# Known limitations

## Security

- **The link is the only secret.** Anyone who has it can read and change the list. Hand it out only to people you trust. There is no way to remove one member. If the link leaks or someone should no longer have access, the group creator can renew the link (group menu, "חדש את הקישור"): the old link stops working at once, the list stays, and the creator sends the new link to the members who should keep access. Renewing is creator-only, identified by display name like deleting (so anyone who types the creator's name can also renew or delete: an accepted MVP weakness). Members on the old link see "group deleted or link not valid" and lose any change they had not yet synced; the creator's own unsynced changes are warned about in the dialog and lost too. Installed Android/iPhone shells and saved bookmarks keep the old link until the member opens the new one.
- **Group deletion is weakly protected.** The creator is identified by display name, and that name is visible as "added by" on items, so a member who types it can delete the group. This follows the product spec (no accounts) and is accepted for this version. A random creator key stored on the creator's device would close it.
- **Rate limits and size caps are basic.** Deployed environments limit each client IP to 120 requests per minute and 10 new groups per hour, and delete-group attempts to 5 per 10 minutes per group. A group holds at most 500 live items and 50 custom categories. Counters live in the server's memory (single instance; they reset on deploy), and the item cap is soft: two simultaneous adds at the limit can exceed it by an item. Bodies are limited to 32 KB and quantities to 1,000,000. Many people behind one IP share the per-IP limit. The API tells the two kinds of block apart (`rate_limited` for the short per-minute limit, `rate_limited_long` for group creation and delete attempts), and the app shows a different Hebrew message for each.
- **Item names the dictionary does not know are sent to an external service.** When `OPENAI_API_KEY` is set, a new item whose name the keyword dictionary cannot place (and whose category the user did not pick) is sent, as the bare name only, to the OpenAI API to choose one of the 11 categories (`store: false`; no group name, token, user name or other item is sent). The app does not show a notice for this. It is a best-effort guess: it can be wrong (96% on the 200-item test set, see README), the category stays editable, a failure or the daily limit (`CLASSIFY_DAILY_LIMIT`, default 200 calls) leaves the item in "Other", and an item added offline shows "Other" until the server files it after sync. Answers are cached in memory per name, so repeated names cost nothing.
- **Photo scanning sends the picture to an external service.** "Scan a list from a photo" (group menu) uploads the photo to the OpenAI API to read the items (OpenAI may retain API requests for a limited time under its own policy; the request asks it not to store them with `store: false`). The app says so before every scan, shrinks the photo and re-encodes it (which removes location and camera metadata), does not store it, and adds nothing until the user reviews and confirms the suggestions. It is off unless the backend has `OPENAI_API_KEY`, each scan costs money (limits: 10 scans per hour per IP and 200 per day overall, `SCAN_DAILY_LIMIT`), and handwriting that is hard to read gives wrong or missing items, and the model can substitute a different but plausible product (a real test turned "eggs" into "yogurt"). That is why the review step is mandatory, the model is told to transcribe literally and to flag lines it is unsure of (shown highlighted and unticked), and `SCAN_MODEL` lets you use a stronger vision model. Lines whose name does not match the letters the model says it read are flagged too, and requests use temperature 0 with photos up to 2048 px. Even so the checks only catch doubts and inconsistencies inside the model's own answer, not a misreading it makes consistently (a real test still produced "minced chicken" for "dog food" before this check); always compare the review list with the paper. It needs a connection (no offline scanning). Anyone with the group link can use it, within those limits.
- **No frontend security headers or CSP** are set by the static host.
- Test tooling (`vitest`) has known advisories in development dependencies only; the production dependency audit is clean.

## Sync and offline

- Offline data is kept in localStorage (about 5 MB per browser), not IndexedDB. Very large lists may not be cached.
- The first visit to a group with no network and no cache cannot show anything.
- Clock-based "last write wins" relies on device clocks; the server clamps client timestamps to its own time, but a device with a clock far behind loses ties.
- A change that the server rejects after being made offline (item deleted by someone else, duplicate name) is dropped with a notice; it is not retried.
- Realtime events trigger a refetch rather than carrying data, so very busy groups refetch often. Polling every 20 seconds is the fallback.

## Product

- Hebrew only. The strings are centralized, but English is not implemented.
- No member list, no history or undo, no notifications, and no search.
- Display names are not unique and not authenticated.

## Native apps

- The Android and iOS projects are generated but have **not been compiled or run**: this was built on Windows without the Android SDK or Xcode.
- Opening group links in the app needs the placeholders in `frontend/public/.well-known/assetlinks.json` (signing fingerprint) and `frontend/public/apple-app-site-association` (Apple Team ID) to be filled, and the files must be served from the public domain. See [mobile.md](mobile.md).
- Native shells use `VITE_PUBLIC_URL` for shared links; it must point at the right environment.

## Environments

- Production runs the same version as Development (branch `main` equals `dev`), on its own Supabase project and its own Railway variables.
- `NODE_ENV=production` is set on both backends as a Railway variable. The backend does not read it: the app mode is chosen by `APP_ENV` (`development` or `production`), so the value is harmless.
