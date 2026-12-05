import assert from 'node:assert/strict';
import test from 'node:test';
import { runtimeFixture, projectId } from './runtime-fixture.mjs';
import { canViewProject, requestableProject } from '../src/project-access.js';
import { readyRun } from '../src/runtime-shared.js';

const langs = ['zh', 'en', 'ja', 'fr'];
const second = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const path = (id = projectId, lang = 'zh') => `/${lang}/projects/${id}/`;

async function fixture(t) {
  const f = await runtimeFixture();
  t.after(() => f.sqlite.close());
  f.addProject(second, 'second');
  const media = crypto.randomUUID(), icon = crypto.randomUUID(), screen = crypto.randomUUID(), gif = crypto.randomUUID(), file = crypto.randomUUID();
  for (const id of [projectId, second]) {
    const content = Object.fromEntries(langs.map(lang => [lang, {
      title: `Private project ${id}`, summary: 'Public card summary', body: 'SECRET BODY',
      showcase: { description: 'Public card description', cover_media_id: media, icon_media_id: icon, cover_caption: 'Public cover caption', cover_only: true, tags: ['Python'] },
      detail: { intro: 'SECRET INTRO', sections: [{ title: 'Implementation', text: 'SECRET TECHNIQUE', media_ids: [screen] }] },
    }]));
    f.sqlite.prepare("UPDATE projects SET translations=?,experience_keys='[\"ai_rd_lead\"]' WHERE id=?").run(JSON.stringify(content), id);
  }
  f.sqlite.prepare('INSERT INTO media VALUES(?,?,?,?,0,?)').run(media, projectId, media, 'image/png', '');
  f.sqlite.prepare('INSERT INTO media VALUES(?,?,?,?,0,?)').run(icon, projectId, icon, 'image/png', '');
  f.sqlite.prepare('INSERT INTO media VALUES(?,?,?,?,0,?)').run(screen, projectId, screen, 'image/png', '');
  f.sqlite.prepare('INSERT INTO media VALUES(?,?,?,?,0,?)').run(gif, projectId, gif, 'image/gif', '');
  f.sqlite.prepare('INSERT INTO project_files VALUES(?,?,?,?,1,?)').run(file, projectId, file, 'private.pdf', '');
  const refs = [projectId, second].map(project_id => ({ project_id, title: Object.fromEntries(langs.map(lang => [lang, 'Project'])) }));
  f.sqlite.prepare('INSERT INTO work_experiences VALUES (?,?,?)').run('ai_rd_lead', '{}', JSON.stringify(refs));
  let reads = 0;
  f.env.MEDIA = { async get() { reads++; return { body: 'private content' }; } };
  return { ...f, media, icon, screen, gif, file, reads: () => reads };
}

async function apply(f, ids = [projectId], email = 'guest@example.com') {
  const page = await f.call(`/zh/request-access/?next=${encodeURIComponent(path(ids[0]))}`, {}, null);
  const cookie = page.headers.get('Set-Cookie').split(';')[0];
  const csrf = (await page.text()).match(/name="csrf" value="([^"]+)"/)[1];
  const form = new URLSearchParams({ email, reason: 'Recruitment review', csrf, next: path(ids[0]) });
  for (const id of ids) form.append('project_id', id);
  assert.equal((await f.call('/zh/request-access/', { method: 'POST', headers: { Cookie: cookie }, body: form }, null)).status, 200);
  return f.sqlite.prepare("SELECT id FROM access_requests WHERE email=? AND status='pending'").get(email).id;
}

test('confidential cards keep their presentation while anonymous and ordinary accounts cannot read details or private assets', async t => {
  const f = await fixture(t);
  for (const who of [null, 'guest', 'other']) {
    for (const lang of langs) {
      const detail = await f.call(path(projectId, lang), {}, who);
      assert.equal(detail.status, 403);
      assert.doesNotMatch(await detail.text(), /SECRET|data-project-article|\/media\//);
      const list = await (await f.call(`/${lang}/experiences/`, {}, who)).text();
      assert.doesNotMatch(list, /SECRET/);
      for (const text of ['Public card summary', 'Public card description', 'Public cover caption']) assert.ok(list.includes(text));
      for (const id of [f.media, f.icon]) assert.ok(list.includes(`src="/media/${id}"`));
      assert.doesNotMatch(list, /data-project-detail/);
      assert.match(list, /<button class="showcase-link" type="button" disabled>/);
      assert.match(list, /data-request-access href=/);
      assert.match(list, /data-project-dialog="request"/);
      const glossary = await f.call(`${path(projectId, lang)}glossary/`, {}, who);
      assert.equal(glossary.status, who ? 403 : 401);
    }
    for (const id of [f.media, f.icon]) assert.equal((await f.call(`/media/${id}`, {}, who)).status, 200);
    for (const id of [f.screen, f.gif]) assert.equal((await f.call(`/media/${id}`, {}, who)).status, 404);
    assert.equal((await f.call(`/files/${f.file}`, {}, who)).status, who ? 404 : 303);
  }
  assert.equal(f.reads(), 6, 'Only the two public card images per visitor reach object storage');
  assert.equal((await f.call(`/api/projects/${projectId}/runtime`)).status, 403, 'A runtime grant alone cannot bypass the application');
  assert.equal((await f.post(`/api/projects/${projectId}/launch`)).status, 403);
  for (const lang of langs) assert.equal((await f.call(path(projectId, lang), {}, 'owner')).status, 200);
  assert.equal((await f.call(`/media/${f.media}`, {}, 'owner')).status, 200);
});

test('request article preserves escaped input and selected projects on validation errors without authorizing access', async t => {
  const f = await fixture(t);
  const endpoint = '/zh/request-access/';
  const page = await f.call(endpoint+'?next='+encodeURIComponent(path()), {}, null);
  const cookie = page.headers.get('Set-Cookie').split(';')[0];
  const html = await page.text();
  assert.match(html, /data-request-article/);
  assert.match(html, /<form data-request-form/);
  const csrf = html.match(/name="csrf" value="([^"]+)"/)[1];
  const response = await f.call(endpoint,{method:'POST',headers:{Cookie:cookie},body:new URLSearchParams({csrf,next:path(),email:'bad"><script>alert(1)</script>',reason:'<notes>Review</notes>',project_id:second})},null);
  assert.equal(response.status,400);
  const error = await response.text();
  assert.match(error,/role="alert"/);
  assert.match(error,/bad&quot;&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(error,/&lt;notes&gt;Review&lt;\/notes&gt;/);
  assert.ok(error.includes(`value="${second}" checked`));
  assert.ok(!error.includes(`value="${projectId}" checked`));
  assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM access_requests').get().n,0);
  assert.equal((await f.call(path())).status,403);
});

test('approval grants only selected requested projects and preserves an existing account password and session', async t => {
  const f = await fixture(t);
  const before = f.sqlite.prepare("SELECT password_hash FROM accounts WHERE id='guest'").get().password_hash;
  const request = await apply(f, [projectId, second]);
  assert.equal((await f.call(path())).status, 403, 'Applying alone does not grant access');
  assert.equal((await f.post(`/zh/admin/requests/${request}/approve/`, { project_id: projectId, selection: '1', days: '7' })).status, 403);
  const approved = await f.post(`/zh/admin/requests/${request}/approve/`, { project_id: projectId, selection: '1', days: '7' }, 'owner');
  assert.equal(approved.status, 200);
  assert.match(await approved.text(), /已有账号密码保持不变/);
  assert.equal(f.sqlite.prepare("SELECT password_hash FROM accounts WHERE id='guest'").get().password_hash, before);
  assert.ok(f.sqlite.prepare('SELECT 1 FROM sessions WHERE token_hash=?').get(f.sessions.guest.token_hash));
  assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM project_view_grants').get().n, 1);
  for (const lang of langs) {
    const response = await f.call(path(projectId, lang));
    assert.equal(response.status, 200);
    assert.match(await response.text(), /SECRET INTRO/);
    assert.equal((await f.call(`${path(projectId, lang)}glossary/`)).status, 200);
    assert.equal((await f.call(path(second, lang))).status, 403);
    assert.equal((await f.call(path(projectId, lang), {}, 'other')).status, 403);
  }
  assert.equal((await f.call(`/media/${f.media}`)).status, 200);
  assert.equal((await f.call(`/media/${f.screen}`)).status, 200);
  assert.equal((await f.call(`/media/${f.gif}`)).status, 200);
  assert.equal((await f.call(`/files/${f.file}`)).status, 200);
  assert.equal((await f.call(`/api/projects/${projectId}/runtime`)).status, 200);
  const expiry = f.sqlite.prepare('SELECT expires_at,approved_at FROM project_view_grants').get();
  assert.equal(expiry.expires_at - expiry.approved_at, 7 * 86400);
  assert.equal((await f.post(`/zh/admin/requests/${request}/revoke/`, { project_id: projectId }, 'owner')).status, 303);
  assert.equal((await f.call(path())).status, 403);
  assert.equal((await f.call(`/media/${f.media}`)).status, 200, 'The public card cover remains visible after revocation');
  assert.equal((await f.call(`/media/${f.screen}`)).status, 404);
  assert.equal((await f.call(`/api/projects/${projectId}/runtime`)).status, 403);
});

test('expired, rejected, mismatched-email and disabled-account grants cannot authorize access', async t => {
  const f = await fixture(t), request = await apply(f);
  assert.equal((await f.post(`/zh/admin/requests/${request}/approve/`, { days: '7' }, 'owner')).status, 200);
  const item = { id: projectId, status: 'published', experience_keys: ['ai_rd_lead'] };
  f.sqlite.prepare('UPDATE project_view_grants SET approved_at=1,expires_at=2').run();
  assert.equal(await canViewProject(f.DB, item, f.sessions.guest), false);
  f.sqlite.prepare('UPDATE project_view_grants SET expires_at=?').run(Math.floor(Date.now()/1000)+100);
  f.sqlite.prepare("UPDATE access_requests SET status='dismissed'").run();
  assert.equal(await canViewProject(f.DB, item, f.sessions.guest), false);
  f.sqlite.prepare("UPDATE access_requests SET status='approved',email='other@example.com'").run();
  assert.equal(await canViewProject(f.DB, item, f.sessions.guest), false);
  f.sqlite.prepare("UPDATE access_requests SET email='guest@example.com'").run();
  f.sqlite.prepare("UPDATE accounts SET enabled=0 WHERE id='guest'").run();
  assert.equal(await canViewProject(f.DB, item, f.sessions.guest), false);
});

test('revoking viewing access stops an existing demo and revokes repeat approvals for the same account and project', async t => {
  const f = await fixture(t), request = await apply(f);
  assert.equal((await f.post(`/zh/admin/requests/${request}/approve/`, {}, 'owner')).status, 200);
  const { job } = await f.ready();
  assert.ok(await readyRun(f.DB, job.id));
  const repeat = await apply(f);
  assert.equal((await f.post(`/zh/admin/requests/${repeat}/approve/`, {}, 'owner')).status, 200);
  assert.equal((await f.post(`/zh/admin/requests/${request}/revoke/`, { project_id: projectId }, 'owner')).status, 303);
  assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM project_view_grants WHERE revoked_at IS NULL').get().n, 0);
  assert.equal(await readyRun(f.DB, job.id), null, 'The gateway must reject an already-started demo');
  const poll = await (await f.agent('/api/runner/poll', { runs: [{ id: job.id, claim: job.claim }] })).json();
  assert.equal(poll.leases[0].stop, true);
  assert.equal((await f.call(path())).status, 403);
});

test('approval cannot add an unrequested project; invalid periods and transaction failures leave permissions untouched', async t => {
  const f = await fixture(t), request = await apply(f);
  for (const fields of [{ project_id: second }, { days: '0' }, { days: '31' }, { selection: '1' }]) {
    assert.equal((await f.post(`/zh/admin/requests/${request}/approve/`, fields, 'owner')).status, 400);
  }
  assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM project_view_grants').get().n, 0);
  f.sqlite.exec("CREATE TRIGGER deny_grant BEFORE INSERT ON project_view_grants BEGIN SELECT RAISE(ABORT,'grant rejected'); END");
  t.mock.method(console, 'error', () => {});
  assert.equal((await f.post(`/zh/admin/requests/${request}/approve/`, {}, 'owner')).status, 500);
  assert.equal(f.sqlite.prepare('SELECT status FROM access_requests WHERE id=?').get(request).status, 'pending');
  assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM project_view_grants').get().n, 0);
});

test('repeat pending applications merge project selections; approval creates a new independent account without runtime permission', async t => {
  const f = await fixture(t);
  const request = await apply(f, [projectId], 'applicant@example.com');
  assert.equal(await apply(f, [second], 'applicant@example.com'), request);
  assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM access_request_projects WHERE request_id=?').get(request).n, 2);
  const result = await f.post(`/zh/admin/requests/${request}/approve/`, { project_id: projectId }, 'owner');
  assert.equal(result.status, 200);
  assert.match(await result.text(), /初始密码/);
  const account = f.sqlite.prepare("SELECT * FROM accounts WHERE email='applicant@example.com'").get();
  assert.equal(account.role, 'viewer');
  assert.equal(f.sqlite.prepare('SELECT count(*) AS n FROM project_runtime_grants WHERE account_id=?').get(account.id).n, 0);
  assert.equal(await canViewProject(f.DB, { id: second, status: 'published', experience_keys: ['ai_rd_lead'] }, account), false);
});

test('known projects and future projects in either private job default to restricted without inheriting access', () => {
  for (const id of ['2bb8a5ae-b497-4c45-a279-50ee19109b70','2b8eb971-4a53-42c9-ab14-7c8cc464add3','43a4da5e-4e57-40e8-be84-4ce80ce29dd3','62e6cdbd-6489-4f96-aa81-9206a8fee920','996a48dd-8852-4f7c-bd5b-0e36b8d9ac39','1e6295f5-9be4-4a46-9a39-750ab34f74b0','2e620cce-393f-4d4f-bd53-927a56985c98','295ed9f8-e686-470a-a8f8-b74762f079ce']) assert.equal(requestableProject({ id, experience_keys: [] }), true);
  for (const key of ['ai_rd_lead','senior_software_engineer_isoftstone']) assert.equal(requestableProject({ id: crypto.randomUUID(), experience_keys: [key] }), true);
});
