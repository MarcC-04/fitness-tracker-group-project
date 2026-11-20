-- US4: apply once to the existing public.profiles table before deploying the API.
-- Existing rows keep their current values and receive NULL for all three new fields.
begin;

alter table public.profiles
    add column goal text
        constraint profiles_goal_check
        check (goal in ('Lose weight', 'Build muscle', 'Get fitter')),
    add column level text
        constraint profiles_level_check
        check (level in ('Beginner', 'Intermediate', 'Advanced')),
    add column age integer
        constraint profiles_age_check
        check (age between 13 and 100);

-- Refresh the Supabase Data API's column metadata after this transaction commits.
notify pgrst, 'reload schema';

commit;
