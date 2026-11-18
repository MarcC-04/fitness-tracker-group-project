begin;
create table public.workouts (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    started_at timestamptz not null default now(),
    completed_at timestamptz,
    check (completed_at is null or completed_at >= started_at)
);

alter table public.workouts enable row level security;

create table public.workout_exercises(
    id uuid primary key default gen_random_uuid(),
    workout_id uuid not null
    references public.workouts(id) on delete cascade,
    exercise_name text not null
    check(exercise_name~'^[A-Z]+$'),
    exercise_order integer not null
    check(exercise_order > 0),
    unique(workout_id, exercise_order)
);
alter table public.workout_exercises enable row level security;

create table public.workout_sets(
    id uuid primary key default gen_random_uuid(),
    workout_exercise_id uuid not null
    references public.workout_exercises(id) on delete cascade,
    set_number integer not null
    check(set_number > 0),
    reps integer not null
    check (reps > 0),
    weight numeric not null
    check (weight >= 0 and weight < 'Infinity'::numeric),
    unique(workout_exercise_id, set_number)
);
alter table public.workout_sets enable row level security;

revoke all on table
public.workouts,
public.workout_exercises,
public.workout_sets
from public, anon, authenticated, service_role;

grant select, insert, update on table
public.workouts,
public.workout_exercises,
public.workout_sets
to service_role;
commit;
