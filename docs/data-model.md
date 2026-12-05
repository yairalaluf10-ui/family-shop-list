# Data model

Schema: `supabase/migrations/20261204130711_init_schema.sql`. Three tables, all with RLS enabled and no policies.

## groups

| Column | Notes |
|---|---|
| `id` | uuid, primary key |
| `name` | group name, not empty |
| `token` | unique secret, 48 hex characters (24 random bytes). Used in the link. |
| `creator_name` | display name of the creator. Compared with the display name sent on delete (see [limitations](limitations.md)). |
| `created_at` | |

## categories

Custom, per-group categories only. The predefined categories and their keywords are code (`backend/src/domain/categories.ts`).

| Column | Notes |
|---|---|
| `id`, `group_id` | `group_id` references `groups`, cascade delete |
| `name` | unique per group, case-insensitive, trimmed (index `categories_group_name_uq`) |

## items

| Column | Notes |
|---|---|
| `id` | uuid. Clients may supply it (offline adds), which makes replays idempotent. |
| `group_id` | references `groups`, cascade delete |
| `name` | as typed |
| `name_key` | generated: trimmed, spaces collapsed, lower-cased. Basis of duplicate detection. |
| `quantity` | optional number, 0 to 1,000,000 |
| `category` | key of a predefined category (for example `dairy`), or the name of a custom one. `Other` is the fallback. |
| `added_by` | display name of the adder. Shown only for active items. |
| `purchased` | boolean |
| `deleted_at` | tombstone. Set instead of removing the row, so a late edit can be recognised and rejected. |
| `name_ts`, `category_ts`, `purchased_ts` | last-write clocks per field, used by the merge |
| `created_at`, `updated_at` | |

Indexes:

- `items_group_name_live_uq`: unique on `(group_id, name_key)` where `deleted_at is null`. At most one live item per normalized name in a group. A deleted item does not block adding the same name again.
- `items_group_idx` on `group_id`.

## Categories and classification

Predefined: produce, dairy and eggs, meat and fish, bakery, pantry, frozen, drinks, snacks and sweets, cleaning, personal care, and Other. A new item gets a category from a keyword map: multi-word phrases are matched first, the Hebrew prefix "ה" is stripped, and anything unknown becomes Other. The user can change the category, or create a custom one for the group. To extend the keywords, edit `domain/categories.ts` and re-copy it to `frontend/src/domain/` (the drift test fails otherwise).

## Deletion

- Deleting an item or "delete all purchased" sets `deleted_at`.
- Deleting the group removes the group row and, by cascade, its categories and items. The token then returns 404.
