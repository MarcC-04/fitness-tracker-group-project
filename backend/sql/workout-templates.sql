-- Apply after workouts.sql and workout-lock.sql.
begin;

create table if not exists public.workout_templates (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    name text not null check (char_length(btrim(name)) between 1 and 100),
    exercises jsonb not null
        check (jsonb_typeof(exercises) = 'array' and jsonb_array_length(exercises) > 0),
    created_at timestamptz not null default now()
);

create index if not exists workout_templates_user_created_idx
    on public.workout_templates (user_id, created_at desc, id desc);

-- Planned sets are separate from workout_sets, which records performed sets.
-- Each new session keeps its own targets even if the template is deleted.
alter table public.workout_exercises
    add column if not exists target_sets jsonb not null default '[]'::jsonb
        check (jsonb_typeof(target_sets) = 'array');

-- Keep the source name on the session even after its template is deleted.
alter table public.workouts
    add column if not exists template_name text
        check (template_name is null or char_length(btrim(template_name)) between 1 and 100);

alter table public.workout_templates enable row level security;
revoke all on table public.workout_templates
    from public, anon, authenticated, service_role;
grant select, insert, delete on table public.workout_templates to service_role;

-- Create the workout and its exercises in one transaction. Any failed insert
-- rolls the whole operation back, avoiding a partially copied workout.
create or replace function public.start_workout_from_template(p_template_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
    plan jsonb;
    source_name text;
    exercise jsonb;
    started public.workouts;
begin
    select template.exercises, template.name into plan, source_name
    from public.workout_templates as template
    where template.id = p_template_id and template.user_id = p_user_id;

    if not found then
        raise sqlstate 'PT404' using message = 'Template not found.';
    end if;

    insert into public.workouts (user_id, template_name)
    values (p_user_id, source_name)
    returning * into started;

    for exercise in select value from jsonb_array_elements(plan)
    loop
        insert into public.workout_exercises (
            workout_id, exercise_name, exercise_order, target_sets
        ) values (
            started.id,
            exercise->>'exercise_name',
            (exercise->>'exercise_order')::integer,
            exercise->'target_sets'
        );
    end loop;

    return to_jsonb(started);
end;
$$;

-- Only Express may supply p_user_id, after verifying the bearer token.
revoke execute on function public.start_workout_from_template(uuid, uuid)
    from public, anon, authenticated, service_role;
grant execute on function public.start_workout_from_template(uuid, uuid)
    to service_role;

notify pgrst, 'reload schema';
commit;
