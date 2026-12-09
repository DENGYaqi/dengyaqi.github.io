import assert from 'node:assert/strict';
import test from 'node:test';
import { runtimeFixture, projectId } from './runtime-fixture.mjs';
import { copy, languages } from '../src/i18n.js';

test('implementation metadata is shared by every list and detail format, translated, optional and escaped', async t => {
  const f = await runtimeFixture();
  t.after(() => f.sqlite.close());
  const translations = Object.fromEntries(languages.map(lang => [lang, {
    title: `Project ${lang}`, summary: 'Summary', body: 'Body',
    showcase: { type: 'Type', platform: 'Web', duration_months: 3, role: 'Contributor', stack: ['Python'], implementation: `Method <${lang}>` },
  }]));
  const save = () => f.sqlite.prepare('UPDATE projects SET translations=? WHERE id=?').run(JSON.stringify(translations), projectId);
  const workRef = JSON.stringify([{ project_id: projectId, title: { zh: 'Project' } }]);
  f.sqlite.prepare('INSERT INTO work_experiences VALUES(?,?,?)').run('freelancer_paris', '{}', workRef);
  f.sqlite.prepare('INSERT INTO educations VALUES(?,?,?)').run('example_school', 0, JSON.stringify({ zh: { school: 'School' } }));
  f.sqlite.prepare('INSERT INTO education_experiences VALUES(?,?,?)').run('example_school', '{}', workRef);
  const detailPath = lang => `/${lang}/projects/${projectId}/`;
  for (const lang of languages) {
    const expected = `<span>Method &lt;${lang}&gt;</span></p>`;
    for (const [page, work, education] of [['projects/', [], []], ['experiences/', ['freelancer_paris'], []], ['projects/education/', [], ['example_school']]]) {
      f.sqlite.prepare('UPDATE projects SET experience_keys=?,education_keys=? WHERE id=?').run(JSON.stringify(work), JSON.stringify(education), projectId);
      save();
      const result = await f.call(`/${lang}/${page}`, {}, null);
      assert.equal(result.status, 200);
      const html = await result.text();
      const expectedInline = `<span>Method &lt;${lang}&gt;</span></li>`;
      const facts = html.match(/<ul class="showcase-facts[^\"]*">([\s\S]*?)<\/ul>/)?.[1];
      assert.ok(facts?.includes(expectedInline), page);
      assert.deepEqual([...facts.matchAll(/data-project-fact="([^\"]+)"/g)].map(match => match[1]), ['type', 'platform', 'duration', 'position', 'implementation']);
      assert.match(facts, /data-project-fact="implementation"><svg[^>]+role="img"/);
      assert.doesNotMatch(html, /class="project-implementation\b/);
      assert.equal([...html.matchAll(/data-project-fact="implementation"/g)].length, 1);
      assert.ok(html.includes(`aria-label="${copy[lang].implementationLabel}"`));
      assert.ok(html.indexOf(expectedInline) < html.indexOf('class="showcase-stack"'));
    }
    for (const format of [null, 'case-study', 'report']) {
      if (format) translations[lang].detail = { presentation: format, intro: 'Introduction', sections: [] };
      else delete translations[lang].detail;
      save();
      const result = await f.call(detailPath(lang), {}, 'owner');
      assert.equal(result.status, 200);
      assert.ok((await result.text()).includes(expected), String(format));
    }
    translations[lang].showcase.implementation = '  ';
    save();
    assert.doesNotMatch(await (await f.call(detailPath(lang), {}, 'owner')).text(), /class="project-implementation\b/);
    assert.doesNotMatch(await (await f.call(`/${lang}/projects/education/`, {}, null)).text(), /data-project-fact="implementation"/);
    delete translations[lang].showcase.implementation;
    save();
    assert.doesNotMatch(await (await f.call(`/${lang}/projects/education/`, {}, null)).text(), /data-project-fact="implementation"/);
  }
});
