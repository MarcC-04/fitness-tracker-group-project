import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve, join } from 'node:path';
const engineDirectory=process.argv[2];
if (!engineDirectory) throw new Error('Usage: node backend/tests/integration/workout-template-names.mjs <PGlite install directory>');
const { PGlite } = await import(pathToFileURL(join(resolve(engineDirectory),'node_modules/@electric-sql/pglite/dist/index.js')).href);
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const root=fileURLToPath(new URL('../../../',import.meta.url));
const sql=name=>readFileSync(root+'/backend/sql/'+name,'utf8');
async function scenario(upgrade) {
  const db=new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
      create schema auth; create table auth.users(id uuid primary key);`);
    await db.exec(sql('workouts.sql'));
    await db.exec(sql('workout-lock.sql'));
    if(upgrade) {
      await db.exec(readFileSync(new URL('./fixtures/workout-templates-before-names.sql',import.meta.url),'utf8'));
      await db.exec(`insert into auth.users values ('00000000-0000-0000-0000-000000000001');
        insert into public.workouts(id,user_id) values ('00000000-0000-0000-0000-000000000099','00000000-0000-0000-0000-000000000001');`);
      await db.exec(sql('workout-template-names.sql'));
      await db.exec(sql('workout-template-names.sql'));
      assert.equal((await db.query(`select template_name from public.workouts where id='00000000-0000-0000-0000-000000000099'`)).rows[0].template_name,null);
    } else await db.exec(sql('workout-templates.sql'));
    await db.exec(`insert into auth.users values ('00000000-0000-0000-0000-000000000001') on conflict do nothing;
      insert into auth.users values ('00000000-0000-0000-0000-000000000002');`);
    const user='00000000-0000-0000-0000-000000000001';
    const other='00000000-0000-0000-0000-000000000002';
    const template='00000000-0000-0000-0000-000000000010';
    const plan=[{exercise_name:'BENCHPRESS',exercise_order:1,target_sets:[{set_number:1,reps:8,weight:40}]}];
    await db.query('insert into public.workout_templates(id,user_id,name,exercises) values ($1,$2,$3,$4)',[template,user,'Push Day',JSON.stringify(plan)]);
    await db.exec('set role service_role');
    await assert.rejects(db.query('select public.start_workout_from_template($1,$2)',[template,other]),error=>error.code==='PT404');
    const result=await db.query('select public.start_workout_from_template($1,$2) as workout',[template,user]);
    const workout=result.rows[0].workout;
    assert.equal(workout.template_name,'Push Day'); assert.equal(workout.user_id,user);
    assert.ok(Date.parse(workout.started_at));
    const exercises=(await db.query('select * from public.workout_exercises where workout_id=$1',[workout.id])).rows;
    assert.equal(exercises.length,1); assert.equal(exercises[0].target_sets[0].weight,40);
    assert.equal((await db.query('select * from public.workout_sets')).rows.length,0);
    await db.query('delete from public.workout_templates where id=$1',[template]);
    assert.equal((await db.query('select template_name from public.workouts where id=$1',[workout.id])).rows[0].template_name,'Push Day');
    await db.exec('reset role; set role anon');
    await assert.rejects(db.query('select public.start_workout_from_template($1,$2)',[template,user]),error=>error.code==='42501');
    console.log((upgrade?'Upgrade (including repeat application)':'Fresh install')+': name snapshot, date, template deletion, ownership and permissions passed.');
  } finally { await db.close(); }
}
await scenario(false); await scenario(true);
