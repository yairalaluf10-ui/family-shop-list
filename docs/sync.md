# Sync and conflicts

## Server rules

Applied in `backend/src/domain/merge.ts` and `service.ts`:

| Situation | Result |
|---|---|
| Same item edited concurrently: quantity | The larger value wins. Quantities are never summed. |
| A normal edit that lowers the quantity | Allowed. The client sends `baseQuantity` (what it saw). If the server still has that value it is an ordinary edit; only if the server value moved meanwhile is it a conflict. |
| Name, category, purchased | Last write wins, by a timestamp per field. |
| Edit versus delete | Delete wins. A deleted item is a tombstone, and any later change returns 410. |
| Add with a name that already exists (normalized) | An active item with an equal or larger quantity: a warning only, nothing changes. An active item with a smaller quantity: it is raised to the larger incoming value. A purchased item: a warning that offers to restore it. Deleted items are ignored. |
| Client timestamps | A client `ts` (set when the user acted offline) is clamped to server time, so a wrong device clock cannot win forever. |

## Client engine

`frontend/src/offline/sync.ts` (`GroupSync`) has no UI dependency.

- **View** = last server snapshot + pending changes folded on top (`foldView`). The UI always shows this view, so offline edits appear immediately.
- **Outbox**: every user change (`add`, `edit`, `purchase`, `restore`, `delete`, `addCategory`) is queued in localStorage (`shoplist.cache.<token>`) together with the last snapshot. A new item gets a client UUID and timestamp.
- **Replay**: when online, the outbox is sent in order. Because adds carry their id and timestamp, a replay that already reached the server (for example after a lost response) is idempotent.
- **No blinking**: a change the server accepted stays in the view (in memory only, not in the outbox) until the next pull has loaded the new server state, so an item never disappears and returns between the two. The "syncing" banner shows only if syncing takes longer than 1.5 s; the "offline" banner is immediate.
- **Outcomes per change**:
  - network error, 5xx or 429: the change stays queued and is retried later;
  - success: removed from the queue, then the snapshot is refetched;
  - 404 or 410 on an item, a duplicate name, or another 4xx: the change is dropped and the user sees a notice (item gone, duplicate, rejected);
  - 404 on the group: the group is marked gone and the local cache is wiped.
- If an offline add turns out to match an existing item, later queued changes for it are re-targeted to the existing item.
- **Triggers**: start, coming back online, focus or visibility, a realtime event, and a 20 second poll. Realtime events only cause a refetch.
- "Delete all purchased" is sent as one delete per item, so it works offline.

## Offline shell

`public/sw.js` caches the app shell (network-first for pages, cache-first for hashed assets, same origin only) and `manifest.webmanifest` makes it installable. The service worker is registered only in production builds. Without a cache and without a network the first visit shows a retry screen.

## Tests

- `backend/test/` covers the rules, offline replay and conflicts through the real app.
- `frontend/src/offline/sync.test.ts` runs the real frontend client against the real backend app for conflict cases.
- `frontend/e2e/offline.spec.ts` drives offline add, edit, purchase and reconnect in Chrome.
