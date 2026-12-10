import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import experiences from '../src/experiences.json' with {type:'json'};
import {runtimeFixture} from './runtime-fixture.mjs';
import {escapeHtml} from '../src/worker.js';

test('work summary migration changes only six descriptions and renders the same three lines with or without D1 overrides',async t=>{
  const f=await runtimeFixture();
  t.after(()=>f.sqlite.close());
  for(const item of experiences){
    f.sqlite.prepare('INSERT INTO work_experiences VALUES (?,?,?)').run(item.key,'{}',JSON.stringify([{title:{zh:item.key},project_id:null}]));
  }
  f.sqlite.prepare('INSERT INTO work_experiences VALUES (?,?,?)').run('unrelated','{"zh":"preserved"}','[]');
  const before=f.sqlite.prepare('SELECT key,projects FROM work_experiences ORDER BY key').all();
  const projects=f.sqlite.prepare('SELECT * FROM projects').all();
  f.sqlite.exec(readFileSync(new URL('../migrations/0011_work_responsibilities.sql',import.meta.url),'utf8'));
  assert.deepEqual(f.sqlite.prepare('SELECT key,projects FROM work_experiences ORDER BY key').all(),before);
  assert.deepEqual(f.sqlite.prepare('SELECT * FROM projects').all(),projects);
  assert.equal(f.sqlite.prepare('SELECT description FROM work_experiences WHERE key=?').get('unrelated').description,'{"zh":"preserved"}');
  for(const item of experiences)assert.deepEqual(JSON.parse(f.sqlite.prepare('SELECT description FROM work_experiences WHERE key=?').get(item.key).description),item.summary);
  for(const useDatabase of [true,false]){
    if(!useDatabase)f.sqlite.exec('DELETE FROM work_experiences');
    for(const lang of ['zh','en','ja','fr']){
      const html=await(await f.call(`/${lang}/experiences/`,{},null)).text();
      const descriptions=[...html.matchAll(/<p class="work-description">([\s\S]*?)<\/p>/g)].map(match=>match[1]);
      assert.deepEqual(descriptions,experiences.map(item=>escapeHtml(item.summary[lang])));
      assert.ok(descriptions.every(text=>text.split('\n').length===3));
    }
  }
});
