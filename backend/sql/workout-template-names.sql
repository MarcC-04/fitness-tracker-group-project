-- Apply once to existing databases after workout-templates.sql.
-- Existing sessions retain their dates; only new template sessions gain names.
begin;

alter table public.workouts
    add column if not exists template_name text
        check (template_name is null or char_length(btrim(template_name)) between 1 and 100);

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
