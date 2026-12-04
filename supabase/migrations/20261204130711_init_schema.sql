-- Shared shopping list schema.
-- Access model: ONLY the backend (service_role) reads/writes. RLS is enabled with no
-- policies for anon/authenticated, and table privileges are revoked from them.
-- Realtime uses Broadcast channels (not postgres_changes), so no table is exposed to clients.

create extension if not exists pgcrypto;

create table public.groups (
  id           uuid primary key default gen_random_uuid(),
  name         text not null check (length(btrim(name)) > 0),
  token        text not null unique default encode(gen_random_bytes(24), 'hex'), -- secret link token
  creator_name text not null check (length(btrim(creator_name)) > 0),            -- MVP: creator identified by display name (not secure)
  created_at   timestamptz not null default now()
);

-- Custom categories only; the predefined list lives in backend code.
create table public.categories (
  id         uuid primary key default gen_random_uuid(),
  group_id   uuid not null references public.groups(id) on delete cascade,
  name       text not null check (length(btrim(name)) > 0),
  created_at timestamptz not null default now()
);
create unique index categories_group_name_uq on public.categories (group_id, lower(btrim(name)));

create table public.items (
  id          uuid primary key default gen_random_uuid(),
  group_id    uuid not null references public.groups(id) on delete cascade,
  name        text not null check (length(btrim(name)) > 0),
  name_key    text generated always as (lower(btrim(regexp_replace(name, '\s+', ' ', 'g')))) stored,
  quantity    numeric check (quantity is null or quantity >= 0),
  category    text not null default 'Other',
  added_by    text not null,
  purchased   boolean not null default false,
  deleted_at  timestamptz,                       -- tombstone: delete wins over edits
  name_ts     timestamptz not null default now(),-- last-write-wins clocks per field
  category_ts timestamptz not null default now(),
  purchased_ts timestamptz not null default now(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
-- Duplicate rule: one live (not deleted) item per normalized name per group.
create unique index items_group_name_live_uq on public.items (group_id, name_key) where deleted_at is null;
create index items_group_idx on public.items (group_id);

alter table public.groups     enable row level security;
alter table public.categories enable row level security;
alter table public.items      enable row level security;

revoke all on public.groups, public.categories, public.items from anon, authenticated;
