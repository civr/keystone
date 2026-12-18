-- A vault app can use each person's own vault item instead of one shared
-- login: this is the item each account picked for the app. user_id null is
-- the owner, as in vault_items.
create table vault_app_items (
  app_id uuid not null references apps (id) on delete cascade,
  user_id uuid references users (id) on delete cascade,
  item_id uuid not null references vault_items (id) on delete cascade,
  unique nulls not distinct (app_id, user_id)
);
create index vault_app_items_item on vault_app_items (item_id);
