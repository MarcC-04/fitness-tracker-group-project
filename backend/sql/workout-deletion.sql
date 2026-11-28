-- Apply after workouts.sql. Child exercises and sets already use ON DELETE CASCADE.
begin;
grant delete on table public.workouts to service_role;
commit;
