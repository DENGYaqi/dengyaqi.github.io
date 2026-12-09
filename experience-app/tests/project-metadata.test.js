import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import experiences from '../src/experiences.json' with { type: 'json' };
import { copy, languages } from '../src/i18n.js';
import { escapeHtml } from '../src/worker.js';
import { runtimeFixture, projectId } from './runtime-fixture.mjs';

test('project metadata shows plain month durations and the same job title across lists and detail formats', async t => {
  const f = await runtimeFixture();
  t.after(() => f.sqlite.close());
  const translations = Object.fromEntries(languages.map(lang => [lang, {
    title: 'Project', summary: 'Summary', body: 'Body',
    showcase: { type: 'Type', platform: 'Platform', date: 'Obsolete date', role: 'Wrong position', duration_months: 3, duration_estimated: true, contribution: 'Built <module>' },
  }]));
  const save = () => f.sqlite.prepare('UPDATE projects SET translations=? WHERE id=?').run(JSON.stringify(translations), projectId);
  const reference = JSON.stringify([{ project_id: projectId, title: { zh: 'Project' } }]);
  f.sqlite.prepare('INSERT INTO educations VALUES(?,?,?)').run('example_school', 0, JSON.stringify({ zh: { school: 'School', date: 'Old school dates' } }));
  f.sqlite.prepare('INSERT INTO education_experiences VALUES(?,?,?)').run('example_school', '{}', reference);
  for (const job of experiences) {
    f.sqlite.prepare('INSERT INTO work_experiences VALUES(?,?,?)').run(job.key, '{}', reference);
    f.sqlite.prepare('UPDATE projects SET experience_keys=?,education_keys=? WHERE id=?').run(JSON.stringify([job.key]), '["example_school"]', projectId);
    for (const lang of languages) {
      const duration = new Intl.NumberFormat(lang, { style: 'unit', unit: 'month', unitDisplay: 'long' }).format(3);
      for (const format of ['work', 'education', 'legacy', 'case-study', 'report']) {
        if (format === 'case-study' || format === 'report') translations[lang].detail = { presentation: format, intro: 'Introduction' };
        else delete translations[lang].detail;
        save();
        const path = format === 'work' ? `/${lang}/experiences/` : format === 'education' ? `/${lang}/projects/education/` : `/${lang}/projects/${projectId}/`;
        const response = await f.call(path, {}, 'owner'), html = await response.text();
        assert.equal(response.status, 200);
        assert.ok(html.includes(`<li data-project-fact="duration">`));
        assert.ok(html.includes(`<span>${escapeHtml(duration)}</span></li>`));
        assert.ok(html.includes(`<span>${escapeHtml(job.title[lang])}</span></li>`));
        assert.doesNotMatch(html, /Wrong position|Obsolete date/);
        if (!['work', 'education'].includes(format)) assert.ok(html.includes('Built &lt;module&gt;'));
      }
    }
  }
  f.sqlite.prepare("UPDATE projects SET experience_keys='[]',education_keys='[]' WHERE id=?").run(projectId);
  for (const value of [undefined, 0, -1, 1.5, '3']) {
    translations.zh.showcase.duration_months = value;
    save();
    const html = await (await f.call('/zh/projects/', {}, null)).text();
    assert.doesNotMatch(html, /data-project-fact="duration"|Obsolete date/);
    assert.match(html, /Wrong position/);
  }
  translations.en.showcase.duration_months = 1;
  translations.en.showcase.duration_estimated = false;
  save();
  const singleMonth = await (await f.call('/en/projects/', {}, null)).text();
  assert.match(singleMonth, /<span>1 month<\/span>/);
  assert.doesNotMatch(singleMonth, /About 1 month/);
});

test('actual content import preserves omitted metadata, accepts explicit corrections and rejects inconsistent month values', t => {
  const directory = mkdtempSync(join(tmpdir(), 'yaqi-metadata-test-'));
  t.after(() => {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    assert.ok(basename(directory).startsWith('yaqi-metadata-test-'));
    rmSync(directory, { recursive: true, force: true });
  });
  const cli = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));
  const importer = fileURLToPath(new URL('../scripts/import-private-content.mjs', import.meta.url));
  const input = join(directory, 'content.json');
  const run = (script, args) => spawnSync(process.execPath, [script, ...args], { cwd: directory, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  const check = result => assert.equal(result.status, 0, result.stderr + result.stdout);
  writeFileSync(join(directory, 'wrangler.jsonc'), JSON.stringify({ name: 'metadata-test', compatibility_date: '2026-09-27', d1_databases: [{ binding: 'DB', database_name: 'yaqi-projects', database_id: projectId }] }));
  const old = Object.fromEntries(languages.map(lang => [lang, { title: 'Old', summary: 'Old', body: 'Old body', showcase: { role: 'Old role', implementation: 'Vibe Coding', duration_months: 3, duration_estimated: true, contribution: 'Existing contribution', tags: ['Activity capture', 'Privacy'], stack: ['Python'] } }]));
  const quote = value => "'" + String(value).replaceAll("'", "''") + "'";
  writeFileSync(join(directory, 'seed.sql'), readFileSync(new URL('../migrations/0001_initial.sql', import.meta.url), 'utf8') + readFileSync(new URL('../migrations/0002_education.sql', import.meta.url), 'utf8') + `INSERT INTO projects(id,translations,experience_keys,education_keys,created_at,updated_at) VALUES('${projectId}',${quote(JSON.stringify(old))},'[]','[]','','');`);
  check(run(cli, ['d1', 'execute', 'yaqi-projects', '--local', '--file', join(directory, 'seed.sql'), '--json']));
  const current = () => {
    for (const path of readdirSync(join(directory, '.wrangler'), { recursive: true }).filter(path => path.endsWith('.sqlite'))) {
      const sqlite = new DatabaseSync(join(directory, '.wrangler', path), { readOnly: true });
      try {
        if (sqlite.prepare("SELECT 1 FROM sqlite_master WHERE name='projects'").get()) return JSON.parse(sqlite.prepare('SELECT translations FROM projects WHERE id=?').get(projectId).translations);
      } finally { sqlite.close(); }
    }
    assert.fail('Imported project database not found');
  };
  const translations = Object.fromEntries(languages.map(lang => [lang, { title: 'New', summary: 'New', body: 'New body' }]));
  const writeInput = () => writeFileSync(input, JSON.stringify({ projects: [{ id: projectId, status: 'published', experience_keys: [], education_keys: [], translations }] }));
  writeInput(); check(run(importer, [input, '--local']));
  for (const item of Object.values(current())) {
    assert.equal(item.body, 'New body');
    assert.deepEqual(item.showcase, { implementation: 'Vibe Coding', duration_months: 3, duration_estimated: true, contribution: 'Existing contribution', tags: ['Activity capture', 'Privacy'], stack: ['Python'] });
  }
  for (const item of Object.values(translations)) item.showcase = { duration_months: 6, duration_estimated: false, implementation: 'Manual', contribution: null, tags: ['Data export'], stack: ['Java'] };
  writeInput(); check(run(importer, [input, '--local']));
  for (const item of Object.values(current())) assert.deepEqual(item.showcase, { duration_months: 6, duration_estimated: false, implementation: 'Manual', tags: ['Data export'], stack: ['Java'] });
  for (const item of Object.values(translations)) Object.assign(item.showcase, { tags: [], stack: [] });
  writeInput(); check(run(importer, [input, '--local']));
  for (const item of Object.values(current())) {
    assert.deepEqual(item.showcase.tags, []);
    assert.deepEqual(item.showcase.stack, []);
  }
  for (const [key, value] of [['tags', 'Feature'], ['stack', ['Python', ' ']], ['tags', [42]]]) {
    translations.zh.showcase[key] = value;
    writeInput();
    const result = run(importer, [input]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /arrays of nonempty text/);
    translations.zh.showcase[key] = [];
  }
  for (const invalid of [0, 1.5, '3', 4]) {
    translations.zh.showcase.duration_months = invalid;
    writeInput();
    const result = run(importer, [input]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /matching positive integer months/);
  }
});

test('non-coding research displays translated methods in cards and all detail formats', async t => {
  const f = await runtimeFixture();
  t.after(() => f.sqlite.close());
  const paper = 'd59c29b4-cb02-4e35-aa19-48ec280b8cf8';
  f.addProject(paper, 'paper');
  const translations = Object.fromEntries(languages.map(lang => [lang, {
    title: 'Paper', summary: 'Summary', body: 'Body',
    showcase: { metadata_icons: true, tags: ['Cultural diplomacy'], stack: ['Literature <review>', 'Qualitative analysis'], implementation: 'No coding' },
  }]));
  const save = () => f.sqlite.prepare('UPDATE projects SET translations=? WHERE id=?').run(JSON.stringify(translations), paper);
  for (const lang of languages) {
    for (const format of ['card', 'legacy', 'case-study', 'report']) {
      if (['case-study', 'report'].includes(format)) translations[lang].detail = { presentation: format, intro: 'Introduction', sections: [] };
      else delete translations[lang].detail;
      save();
      const response = await f.call(format === 'card' ? `/${lang}/projects/` : `/${lang}/projects/${paper}/`, {}, 'owner');
      assert.equal(response.status, 200);
      const html = await response.text();
      const paragraph = html.match(/<p[^>]*data-research-methods[^>]*>(.*?)<\/p>/s)?.[1];
      assert.ok(paragraph, format);
      assert.ok(paragraph.includes(copy[lang].researchMethodsLabel));
      assert.ok(paragraph.includes('Literature &lt;review&gt; · Qualitative analysis'));
      assert.doesNotMatch(paragraph, /m8 9-3 3/);
    }
  }
});
