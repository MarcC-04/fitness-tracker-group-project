-- Apply once in the Supabase SQL Editor before using /api/food-purchases.
-- Independent of foods/food_logs: records actual purchases, not consumed portions.
begin;

create table public.food_purchases (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    description text not null
        check (char_length(btrim(description)) between 1 and 200),
    amount_cents integer not null check (amount_cents >= 0),
    purchased_on date not null
        check (purchased_on between date '0001-01-01' and date '9999-12-31')
);

create index food_purchases_user_date_idx
    on public.food_purchases (user_id, purchased_on desc, id desc);

-- Match the workout tables: only the backend service role may access this table.
-- The privileged backend bypasses RLS and MUST filter by the verified user ID.
alter table public.food_purchases enable row level security;
revoke all on table public.food_purchases from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.food_purchases to service_role;

notify pgrst, 'reload schema';
commit;
