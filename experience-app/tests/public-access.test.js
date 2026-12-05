import assert from 'node:assert/strict';
import test from 'node:test';
import { runtimeFixture, projectId } from './runtime-fixture.mjs';

const langs = ['zh', 'en', 'ja', 'fr'];
const confidentialId = '996a48dd-8852-4f7c-bd5b-0e36b8d9ac39';

test('anonymous portfolio has four navigation links, public case studies and no privileged controls', async t => {
  const f = await runtimeFixture();
  t.after(() => f.sqlite.close());
  const translations = Object.fromEntries(langs.map(lang => [lang, { title: `Project ${lang}`, body: 'Legacy private text', detail: { intro: 'Public introduction', sections: [] } }]));
  f.sqlite.prepare('UPDATE projects SET translations=? WHERE id=?').run(JSON.stringify(translations), projectId);
  const expected = { zh: ['工作经历', '教育经历', '其他项目', '返回主页'], en: ['Experience', 'Education', 'Other projects', 'Back to home'], ja: ['職歴', '学歴', 'その他のプロジェクト', 'ホームに戻る'], fr: ['Parcours', 'Formation', 'Autres projets', 'Retour à l’accueil'] };
  for (const lang of langs) {
    for (const path of [`/${lang}/experiences/`, `/${lang}/projects/education/`, `/${lang}/projects/`, `/${lang}/projects/${projectId}/`]) {
      const result = await f.call(path, {}, null), html = await result.text();
      assert.equal(result.status, 200, path);
      const nav = html.match(/<header>.*?<nav[^>]*>(.*?)<\/nav>/s)[1];
      assert.deepEqual([...nav.matchAll(/<a[^>]*>(.*?)<\/a>/g)].map(match => match[1]), expected[lang]);
      assert.ok(nav.includes(`href="https://dengyaqi.github.io/${lang}/"`));
      assert.doesNotMatch(html, /Legacy private text|name="csrf"|\/logout\/|href="[^\"]*\/admin\/|data-local-launch=|data-local-target=/);
      assert.equal(result.headers.get('Cache-Control'), 'private, no-store');
    }
    const admin = await (await f.call(`/${lang}/projects/`, {}, 'owner')).text();
    assert.match(admin, new RegExp(`href="/${lang}/admin/accounts/"`));
    assert.match(admin, new RegExp(`action="/${lang}/logout/"`));
    for (const path of [`/${lang}/admin/accounts/`, `/${lang}/admin/requests/`, `/${lang}/admin/runtime-grants/`]) {
      assert.equal((await f.call(path, {}, null)).status, 303, path);
    }
    assert.equal((await f.call(`/${lang}/local-launch/setup/`, {}, null)).status, 401);
  }
  for (const action of ['launch', 'local-launch']) assert.equal((await f.call(`/api/projects/${projectId}/${action}`, { method: 'POST' }, null)).status, 401);
  assert.equal((await f.call('/zh/projects/', { headers: { Cookie: 'yaqi_session=invalid' } }, null)).status, 200);
  assert.equal((await f.call('/')).headers.get('Location'), '/zh/experiences/');
});

test('header settings offers sign-in anonymously and protected sign-out for both logged-in roles in all languages', async t => {
  const f = await runtimeFixture();
  t.after(() => f.sqlite.close());
  for (const lang of langs) {
    for (const who of [null,'guest','owner']) {
      const route = `/${lang}/experiences/`;
      const html = await (await f.call(route, {}, who)).text();
      const menu = html.match(/<details class="settings-menu">([\s\S]*?)<\/details>/)?.[1];
      assert.ok(menu);
      assert.match(menu, /<summary aria-label="[^"]+"[^>]*><svg/);
      if (!who) {
        assert.ok(menu.includes(`href="/${lang}/login/?next=${encodeURIComponent(route)}"`));
        assert.doesNotMatch(menu, /logout|name="csrf"/);
      } else {
        assert.ok(menu.includes(`action="/${lang}/logout/"`));
        assert.ok(menu.includes(`value="${f.sessions[who].csrf_token}"`));
        assert.doesNotMatch(menu, /href="[^\"]*\/login\//);
      }
    }
  }
  assert.equal((await f.post('/zh/logout/', {csrf:'wrong'})).status,403);
  assert.equal((await f.post('/zh/logout/')).status,303);
  const html = await (await f.call('/zh/experiences/')).text();
  assert.match(html, /class="settings-options"><a href="\/zh\/login\//);
});

test('anonymous media is limited to selected, project-owned published images; confidential details and legacy files remain private', async t => {
  const f = await runtimeFixture();
  t.after(() => f.sqlite.close());
  const cover = crypto.randomUUID(), screen = crypto.randomUUID(), retired = crypto.randomUUID(), foreign = crypto.randomUUID(), gif = crypto.randomUUID(), secret = crypto.randomUUID();
  f.addProject(confidentialId, 'confidential');
  for (const [id, owner, type] of [[cover, projectId, 'image/webp'], [screen, projectId, 'image/png'], [retired, projectId, 'image/png'], [foreign, confidentialId, 'image/png'], [secret, confidentialId, 'image/png'], [gif, projectId, 'image/gif']]) {
    f.sqlite.prepare('INSERT INTO media VALUES(?,?,?,?,0,?)').run(id, owner, id, type, '');
  }
  const set = (id, showcase, detail) => f.sqlite.prepare('UPDATE projects SET translations=? WHERE id=?').run(JSON.stringify(Object.fromEntries(langs.map(lang => [lang, { title: `Project ${lang}`, showcase, detail }]))), id);
  set(projectId, { cover_media_id: cover }, { intro: 'Public', sections: [{ title: 'Screens', media_ids: [screen, foreign, gif] }] });
  set(confidentialId, { cover_media_id: foreign }, { intro: 'Hidden confidential detail', media_ids: [secret] });
  let reads = 0;
  f.env.MEDIA = { async get() { reads++; return { body: 'image' }; } };
  for (const id of [cover, screen]) assert.equal((await f.call(`/media/${id}`, {}, null)).status, 200);
  assert.equal((await f.call(`/media/${foreign}`, {}, null)).status, 200, 'Confidential list covers remain public');
  for (const id of [retired, gif, secret, crypto.randomUUID()]) assert.equal((await f.call(`/media/${id}`, {}, null)).status, 404);
  assert.equal(reads, 3, 'Rejected images never reach object storage');
  assert.equal((await f.call(`/zh/projects/${confidentialId}/`, {}, null)).status, 403);
  assert.equal((await f.call(`/zh/projects/${confidentialId}/`, {}, 'owner')).status, 200);
  const html = await (await f.call(`/zh/projects/${projectId}/`, {}, null)).text();
  assert.ok(!html.includes(`/media/${foreign}`), 'Cross-project image is not rendered');
  const file = crypto.randomUUID();
  f.sqlite.prepare('INSERT INTO project_files (id,project_id,object_key,download_name,byte_size,created_at) VALUES (?,?,?,?,5,?)').run(file, projectId, file, 'private.pdf', '');
  assert.equal((await f.call(`/files/${file}`, {}, null)).status, 303);
  assert.equal((await f.call(`/files/${file}`, {}, 'owner')).status, 200);
  f.sqlite.prepare("UPDATE projects SET status='draft' WHERE id=?").run(projectId);
  assert.equal((await f.call(`/media/${cover}`, {}, null)).status, 404);
  assert.equal((await f.call(`/zh/projects/${projectId}/`, {}, null)).status, 404);
  assert.equal((await f.call(`/zh/projects/${projectId}/`, {}, 'owner')).status, 200);
});
