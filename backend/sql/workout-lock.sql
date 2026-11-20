-- Apply after workouts.sql. This adds locking to the existing tables.
begin;

create or replace function public.require_open_workout_for_insert()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
    target_workout_id uuid;
    workout_completed_at timestamptz;
begin
    if TG_TABLE_NAME = 'workout_exercises' then
        target_workout_id := NEW.workout_id;
    else
        select exercise.workout_id into target_workout_id
        from public.workout_exercises as exercise
        where exercise.id = NEW.workout_exercise_id;
    end if;

    -- Hold this lock until the insert transaction commits or rolls back.
    -- Completing the same workout must wait for this transaction to finish.
    select workout.completed_at into workout_completed_at
    from public.workouts as workout
    where workout.id = target_workout_id
    for update;

    -- After waiting for another transaction, check the current completion state.
    if workout_completed_at is not null then
        raise sqlstate 'PT409'
            using message = 'Workout is already completed.';
    end if;

    return NEW;
end;
$$;

revoke execute on function public.require_open_workout_for_insert()
from public, anon, authenticated;
grant execute on function public.require_open_workout_for_insert()
to service_role;

create or replace trigger workout_exercises_require_open_workout
before insert on public.workout_exercises
for each row execute function public.require_open_workout_for_insert();

create or replace trigger workout_sets_require_open_workout
before insert on public.workout_sets
for each row execute function public.require_open_workout_for_insert();

commit;
