import experiences from './experiences.json' with { type: 'json' };
import { copy, languages } from './i18n.js';
import style from './style.js';
import { academicProjects, academicCopy, educationSources } from './academic-projects.js';
import glossaryClient from './glossary-client.js';
import demosClient from './demos-client.js';
import showcaseClient from './showcase-client.js';
import projectDetailsClient from './project-details-client.js';
import imagesClient from './images-client.js';
import launchClient from './launch-client.js';
import { handleLaunch, launchPanel } from './launch.js';
import { launchCopy } from './launch-copy.js';
import { handleLocalLaunch, localEnabled, localLaunchPanel, localCatalog } from './local-launch.js';
import localLaunchClient from './local-launch-client.js';
import { localCopy } from './local-launch-copy.js';
import { clearLoginAttempts, createSession, expiredCookie, formToken, hashPassword, newPassword, normalizeEmail, rateLimited, revokeSession, safeNext, sessionFromRequest, validCsrf, validFormToken, verifyPassword } from './auth.js';
import { canViewProject, confidentialProject, grantedProjectIds, requestableProject } from './project-access.js';

const MAX_ANONYMOUS_FORM_BYTES = 16 * 1024;
const ID = '[0-9a-f-]{36}';
const publicOrigin = 'https://dengyaqi.github.io';
const headers = {
  'Cache-Control': 'private, no-store',
  'Content-Security-Policy': `default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self'; form-action 'self' ${publicOrigin}; base-uri 'none'; frame-ancestors 'none'`,
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'X-Robots-Tag': 'noindex, nofollow',
};

export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const url = value => escapeHtml(value);
const tr = (project, lang) => project.translations?.[lang] ?? {};
const titleOf = (project, lang) => tr(project, lang).title || copy[lang].noTitle;
const isUuid = value => new RegExp(`^${ID}$`).test(value);
export const isAdmin = account => account?.role === 'admin';

function response(body, status = 200, contentType = 'text/html; charset=utf-8', cookie) {
  return new Response(body, { status, headers: { ...headers, 'Content-Type': contentType, ...(cookie ? { 'Set-Cookie': cookie } : {}) } });
}
function redirect(path, cookie) {
  return new Response(null, { status: 303, headers: { ...headers, Location: path, ...(cookie ? { 'Set-Cookie': cookie } : {}) } });
}
function message(lang, text, status = 400, token = '') {
  return response(page(lang, text, `<div class="notice error">${escapeHtml(text)}</div><p><a href="/${lang}/projects/">${copy[lang].allProjects}</a></p>`, false, `/${lang}/projects/`, token), status);
}
const languageLabels = {
  zh: ['中文', '中文'], en: ['EN', 'English'], ja: ['日本語', '日本語'], fr: ['FR', 'Français'],
};
function languageMenu(lang, hrefFor) {
  const options = languages.map(code => `<a href="${url(hrefFor(code))}" lang="${code}"${code === lang ? ' class="active" aria-current="page"' : ''}>${languageLabels[code][1]}</a>`).join('');
  return `<details class="language-menu"><summary aria-label="${copy[lang].switchLanguage}">${languageLabels[lang][0]}</summary><div class="language-options">${options}</div></details>`;
}
function settingsMenu(lang, token, path) {
  const c = copy[lang];
  const label = { zh: '设置', en: 'Settings', ja: '設定', fr: 'Paramètres' }[lang];
  const action = token ? `<form method="post" action="/${lang}/logout/">${hiddenCsrf(token)}<button type="submit">${c.logout}</button></form>` : `<a href="/${lang}/login/?next=${encodeURIComponent(safeNext(path, lang))}">${c.auth.submit}</a>`;
  return `<details class="settings-menu"><summary aria-label="${label}" title="${label}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M9.5 3 9 5.2 7.5 6 5.4 5.4 3 9.6l1.6 1.6v1.6L3 14.4l2.4 4.2L7.5 18l1.5.8.5 2.2h5l.5-2.2 1.5-.8 2.1.6 2.4-4.2-1.6-1.6v-1.6L21 9.6l-2.4-4.2-2.1.6-1.5-.8-.5-2.2Z"/><circle cx="12" cy="12" r="3"/></svg></summary><div class="settings-options">${action}</div></details>`;
}
const imageFitLabels = { zh: '适应窗口', en: 'Fit to window', ja: '画面に合わせる', fr: 'Adapter à la fenêtre' };
const detailCopy = {
  zh: { loading: '正在打开项目详情…', error: '详情暂时无法加载，请重试或重新登录。', fallback: '打开项目页面', close: '关闭项目详情', screenshots: '界面与流程', image: '点击查看完整截图', demo: '查看操作演示', scope: '展示说明' },
  en: { loading: 'Opening project details…', error: 'Details could not load. Try again or sign in again.', fallback: 'Open project page', close: 'Close project details', screenshots: 'Screens and workflow', image: 'View full screenshot', demo: 'View demonstration', scope: 'About this demonstration' },
  ja: { loading: '詳細を読み込み中…', error: '詳細を読み込めません。再試行または再ログインしてください。', fallback: 'プロジェクトページを開く', close: '詳細を閉じる', screenshots: '画面と操作の流れ', image: '画像を拡大', demo: '操作デモを見る', scope: '展示について' },
  fr: { loading: 'Ouverture du projet…', error: 'Impossible de charger les détails. Réessayez ou reconnectez-vous.', fallback: 'Ouvrir la page du projet', close: 'Fermer les détails', screenshots: 'Écrans et parcours', image: 'Agrandir la capture', demo: 'Voir la démonstration', scope: 'À propos de la démonstration' },
};
const requestDialogCopy = {
  zh: { loading: '正在打开申请…', error: '申请暂时无法处理，请重试。', fallback: '打开申请页面' },
  en: { loading: 'Opening request…', error: 'Could not process the request. Please try again.', fallback: 'Open request page' },
  ja: { loading: '申請を読み込み中…', error: '申請を処理できません。再試行してください。', fallback: '申請ページを開く' },
  fr: { loading: 'Ouverture de la demande…', error: 'Impossible de traiter la demande. Réessayez.', fallback: 'Ouvrir la page de demande' },
};
function projectDialogs(lang, kinds) {
  const c = copy[lang], d = detailCopy[lang];
  return kinds.length ? kinds.map(kind => {
    const labels = kind === 'request' ? requestDialogCopy[lang] : d;
    const title = kind === 'setup' ? localCopy[lang].setup : kind === 'request' ? requestsCopy[lang].title : c.projects;
    return `<dialog class="project-dialog${kind === 'project' ? '' : ` ${kind}-dialog`}" data-project-dialog="${kind}" data-loading="${labels.loading}" data-error="${labels.error}" aria-label="${title}"><button type="button" class="project-close" data-project-close autofocus aria-label="${kind === 'project' ? d.close : c.demoClose}"><span aria-hidden="true">×</span></button><p class="project-load" role="status" aria-live="polite"></p><a class="project-load" data-project-fallback hidden>${kind === 'setup' ? localCopy[lang].setup : labels.fallback}</a><div data-project-content></div></dialog>`;
  }).join('') + '<script src="/project-details.js" defer></script>' : '';
}
function page(lang, title, body, admin = false, path = `/${lang}/projects/`, token = '') {
  const c = copy[lang];
  const hasDetails = body.includes('data-project-detail') || body.includes('data-local-setup');
  const hasRequest = body.includes('data-request-access');
  const hasImages = hasDetails || body.includes('data-image-group=') || body.includes('data-demo=');
  const detailDialog = projectDialogs(lang, [...(hasDetails ? ['project','setup'] : []), ...(hasRequest ? ['request'] : [])]) + (hasDetails && !body.includes('src="/local-launch.js"') ? '<script src="/local-launch.js" defer></script>' : '');
  const imageError = { zh: '图片加载失败，请刷新或重新登录后重试。', en: 'Image unavailable. Refresh or sign in again.', ja: '画像を読み込めません。再読み込みまたは再ログインしてください。', fr: 'Image indisponible. Actualisez ou reconnectez-vous.' }[lang];
  const viewer = hasImages ? `<dialog class="image-viewer" data-image-dialog aria-label="${c.demoZoom}"><button type="button" class="image-close" data-image-close autofocus aria-label="${c.demoClose}"><span aria-hidden="true">×</span></button><p data-image-error role="status" hidden>${imageError}</p><div class="image-viewport" data-image-viewport tabindex="0"><img alt="" draggable="false"></div></dialog><script src="/images.js" defer></script>` : '';
  const langs = languageMenu(lang, code => path.replace(/^\/(zh|en|ja|fr)\//, `/${code}/`));
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${escapeHtml(title)} · ${c.site}</title><link rel="stylesheet" href="/style.css"></head><body><header><strong>${c.site}<span class="dot">.</span></strong><nav aria-label="${c.projects}"><a href="/${lang}/experiences/">${c.experiences}</a><a href="/${lang}/projects/education/">${c.education}</a><a href="/${lang}/projects/">${c.otherProjects}</a>${admin ? `<a href="/${lang}/admin/accounts/">${c.auth.accounts}</a><a href="/${lang}/admin/requests/">${requestsCopy[lang].adminTitle}</a><a href="/${lang}/admin/runtime-grants/">${launchCopy[lang].grants}</a>` : ''}<a href="${publicOrigin}/${lang}/">${c.back}</a></nav><div class="header-actions"><div class="language" aria-label="${c.switchLanguage}">${langs}</div>${settingsMenu(lang, token, path)}</div></header><main>${body}</main>${detailDialog}${viewer}<footer>${c.site} · ${c.projects}</footer></body></html>`;
}

const requestsCopy = {
  zh: { link: '申请查看', title: '申请查看项目', intro: '留下邮箱和申请理由。审核后，我会自行通过邮件发送账号和密码。', reason: '申请理由', send: '提交申请', received: '申请已收到。审核后会通过邮件联系你。', backLogin: '返回登录', invalid: '请填写有效邮箱及 1–1000 字的申请理由。', adminTitle: '查看申请', pending: '待处理', approved: '已批准', dismissed: '未通过', approve: '批准并生成密码', dismiss: '标记不通过', empty: '暂无申请。', source: '申请来源', when: '申请时间' },
  en: { link: 'Request access', title: 'Request project access', intro: 'Leave your email and reason. If approved, I will email your account and password myself.', reason: 'Reason for requesting access', send: 'Send request', received: 'Request received. I will contact you by email after review.', backLogin: 'Back to sign in', invalid: 'Enter a valid email and a reason of 1–1000 characters.', adminTitle: 'Access requests', pending: 'Pending', approved: 'Approved', dismissed: 'Declined', approve: 'Approve and generate password', dismiss: 'Decline', empty: 'No requests yet.', source: 'Requested page', when: 'Requested at' },
  ja: { link: '閲覧を申請', title: 'プロジェクトの閲覧申請', intro: 'メールアドレスと申請理由を入力してください。承認後、アカウントとパスワードをメールでお送りします。', reason: '申請理由', send: '申請する', received: '申請を受け付けました。審査後にメールでご連絡します。', backLogin: 'ログインに戻る', invalid: '有効なメールアドレスと1～1000文字の理由を入力してください。', adminTitle: '閲覧申請', pending: '審査中', approved: '承認済み', dismissed: '却下', approve: '承認してパスワードを発行', dismiss: '却下する', empty: '申請はありません。', source: '申請元', when: '申請日時' },
  fr: { link: 'Demander l’accès', title: 'Demander l’accès aux projets', intro: 'Indiquez votre e-mail et votre motif. Après validation, je vous enverrai moi-même vos identifiants.', reason: 'Motif de la demande', send: 'Envoyer la demande', received: 'Demande reçue. Je vous contacterai par e-mail après examen.', backLogin: 'Retour à la connexion', invalid: 'Saisissez un e-mail valide et un motif de 1 à 1000 caractères.', adminTitle: 'Demandes d’accès', pending: 'En attente', approved: 'Approuvée', dismissed: 'Refusée', approve: 'Approuver et créer un mot de passe', dismiss: 'Refuser', empty: 'Aucune demande.', source: 'Page demandée', when: 'Date de demande' },
};
const accessCopy = {
  zh: { confidential: '保密项目', summary: '企业项目，仅向申请获批者开放详情。', denied: '此项目需申请并获批后查看，登录普通账号不会获得访问权限。', projects: '申请查看的项目', days: '有效天数（1–30 天）', approve: '批准所选项目', revoke: '撤销查看权限', expires: '授权到期时间', revoked: '已撤销', expired: '已到期', active: '有效', existing: '已有账号密码保持不变，请使用原账号登录。', instruction: '请将账号、获准项目、到期时间和登录入口发送到申请邮箱。', choose: '请选择至少一个项目。', login: '使用获批账号登录' },
  en: { confidential: 'Confidential project', summary: 'Enterprise project. Details require an approved application.', denied: 'Apply and obtain approval for this project. Signing in alone does not grant access.', projects: 'Requested projects', days: 'Valid days (1–30)', approve: 'Approve selected projects', revoke: 'Revoke viewing access', expires: 'Access expires', revoked: 'Revoked', expired: 'Expired', active: 'Active', existing: 'Your existing password is unchanged. Sign in with your current account.', instruction: 'Email the account, approved projects, expiry and sign-in link to the applicant.', choose: 'Select at least one project.', login: 'Sign in with an approved account' },
  ja: { confidential: '機密プロジェクト', summary: '企業プロジェクト。承認された申請者のみ詳細を閲覧できます。', denied: 'このプロジェクトの申請と承認が必要です。ログインだけでは閲覧できません。', projects: '閲覧を申請するプロジェクト', days: '有効日数（1〜30日）', approve: '選択したプロジェクトを承認', revoke: '閲覧権限を取り消す', expires: '有効期限', revoked: '取消済み', expired: '期限切れ', active: '有効', existing: '既存のパスワードは変更されません。現在のアカウントでログインしてください。', instruction: '申請メール宛にアカウント、承認項目、有効期限とログイン先を送ってください。', choose: 'プロジェクトを選択してください。', login: '承認されたアカウントでログイン' },
  fr: { confidential: 'Projet confidentiel', summary: 'Projet d’entreprise. Détails réservés aux demandes approuvées.', denied: 'Une demande approuvée est nécessaire pour ce projet. La connexion seule ne donne pas accès.', projects: 'Projets demandés', days: 'Durée en jours (1–30)', approve: 'Approuver les projets sélectionnés', revoke: 'Révoquer l’accès', expires: 'Expiration de l’accès', revoked: 'Révoqué', expired: 'Expiré', active: 'Actif', existing: 'Le mot de passe existant reste inchangé. Utilisez votre compte actuel.', instruction: 'Envoyez au demandeur son compte, les projets autorisés, l’expiration et le lien de connexion.', choose: 'Sélectionnez au moins un projet.', login: 'Connexion avec un compte approuvé' },
};

function confidentialNotice(item, lang) {
  if (!confidentialProject(item)) return '';
  const labels = {
    zh: ['保密项目，无源码；仅描述项目背景与在职职责。', '保密项目，无公开源码；仅描述项目背景与在职职责。'],
    en: ['Confidential project; no source code available. Only project context and responsibilities during employment are described.', 'Confidential project; source code is not public. Only project context and responsibilities during employment are described.'],
    ja: ['機密プロジェクト。ソースコードなし。業務背景と在職中の担当業務のみを紹介。', '機密プロジェクト。ソースコード非公開。業務背景と在職中の担当業務のみを紹介。'],
    fr: ['Projet confidentiel, code source indisponible ; seuls le contexte et les responsabilités exercées sont présentés.', 'Projet confidentiel, code source non public ; seuls le contexte et les responsabilités exercées sont présentés.'],
  }[lang];
  return `<p class="project-confidential-note">${escapeHtml(requestableProject(item) ? labels[1] : labels[0])}</p>`;
}

function accessRequired(lang, path, admin = false, token = '') {
  const a = accessCopy[lang], next = encodeURIComponent(path);
  return response(page(lang, a.confidential, `<h1>${a.confidential}</h1><p>${a.denied}</p><div class="actions"><a class="showcase-link" data-request-access href="/${lang}/request-access/?next=${next}">${requestsCopy[lang].link}</a><a href="/${lang}/login/?next=${next}">${a.login}</a></div>`, admin, path, token), 403);
}

function loginPage(lang, next, csrf, error = '') {
  const c = copy[lang], a = c.auth;
  const languagesNav = languageMenu(lang, code => `/${code}/login/?next=${encodeURIComponent(next.replace(/^\/(zh|en|ja|fr)\//, `/${code}/`))}`);
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${a.title} · ${c.site}</title><link rel="stylesheet" href="/style.css"></head><body class="login-page"><header><strong>${c.site}<span class="dot">.</span></strong><div class="header-actions"><div class="language">${languagesNav}</div>${settingsMenu(lang, '', next)}</div></header><main><div class="login-panel"><p class="eyebrow">${c.projects}</p><h1>${a.title}</h1><p class="muted login-intro">${a.intro}</p>${error ? `<div class="notice error" role="alert">${escapeHtml(error)}</div>` : ''}<form method="post" action="/${lang}/login/"><input type="hidden" name="next" value="${url(next)}">${hiddenCsrf(csrf)}<div class="field"><label for="email">${a.email}</label><input id="email" name="email" type="email" autocomplete="username" maxlength="254" required></div><div class="field"><label for="password">${a.password}</label><input id="password" name="password" type="password" autocomplete="current-password" required></div><button type="submit">${a.submit}</button></form><p><a class="button login-request" data-request-access href="/${lang}/request-access/?next=${encodeURIComponent(next)}">${requestsCopy[lang].link}</a></p><p><a href="${publicOrigin}/${lang}/">← ${c.back}</a></p></div></main>${projectDialogs(lang, ['request'])}</body></html>`;
}

function requestPage(lang, next, csrf, error = '', done = false, choices = [], token = '', values = null) {
  const c = copy[lang], a = requestsCopy[lang];
  const options = choices.map(item => {
    const selected = values ? values.projects.includes(item.id) : next.includes(item.id) || item.experience_keys.some(key => next.includes(`/work/${key}/`) || next.includes(`/experiences/${key}/`));
    return `<label class="project-choice"><input type="checkbox" name="project_id" value="${url(item.id)}"${selected ? ' checked' : ''}>${escapeHtml(titleOf(item, lang))}</label>`;
  }).join('');
  const languagesNav = languageMenu(lang, code => `/${code}/request-access/?next=${encodeURIComponent(next.replace(/^\/(zh|en|ja|fr)\//, `/${code}/`))}`);
  const form = `<form data-request-form method="post" action="/${lang}/request-access/"><input type="hidden" name="next" value="${url(next)}">${hiddenCsrf(csrf)}<div class="field"><label for="request-email">${c.auth.email}</label><input id="request-email" name="email" type="email" autocomplete="email" maxlength="254" value="${escapeHtml(values?.email || '')}" required></div>${options ? `<fieldset><legend>${accessCopy[lang].projects}</legend>${options}</fieldset>` : ''}<div class="field"><label for="request-reason">${a.reason}</label><textarea id="request-reason" name="reason" maxlength="1000" required>${escapeHtml(values?.reason || '')}</textarea></div><button type="submit">${a.send}</button></form>`;
  const article = `<div class="login-panel" data-request-article data-title="${a.title}"><p class="eyebrow">${c.projects}</p><h1>${a.title}</h1><p class="muted">${a.intro}</p>${error ? `<div class="notice error" role="alert">${escapeHtml(error)}</div>` : ''}${done ? `<div class="notice" role="status">${a.received}</div>` : form}<p><a href="/${lang}/login/?next=${encodeURIComponent(next)}">← ${a.backLogin}</a></p><p><a href="${publicOrigin}/${lang}/">← ${c.back}</a></p></div>`;
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${a.title} · ${c.site}</title><link rel="stylesheet" href="/style.css"></head><body class="login-page"><header><strong>${c.site}<span class="dot">.</span></strong><div class="header-actions"><div class="language">${languagesNav}</div>${settingsMenu(lang, token, next)}</div></header><main>${article}</main></body></html>`;
}
function projectFromRow(row) {
  return { ...row, translations: JSON.parse(row.translations), experience_keys: JSON.parse(row.experience_keys), education_keys: JSON.parse(row.education_keys ?? '[]') };
}
async function educations(db) {
  const rows = await db.prepare('SELECT * FROM educations ORDER BY sort_order, key').all();
  return rows.results.map(row => ({ ...row, translations: JSON.parse(row.translations) }));
}
async function projects(db) {
  const rows = await db.prepare("SELECT * FROM projects WHERE status = 'published' ORDER BY sort_order, created_at DESC").all();
  return rows.results.map(projectFromRow);
}
async function workEntries(db) {
  const rows = await db.prepare('SELECT * FROM work_experiences').all();
  return new Map(rows.results.map(row => [row.key, { description: JSON.parse(row.description), projects: JSON.parse(row.projects) }]));
}
async function educationEntries(db) {
  const rows = await db.prepare('SELECT * FROM education_experiences').all();
  return new Map(rows.results.map(row => [row.key, { details: JSON.parse(row.details), projects: JSON.parse(row.projects) }]));
}
async function project(db, id) {
  if (!isUuid(id)) return null;
  const row = await db.prepare('SELECT * FROM projects WHERE id = ?').bind(id).first();
  return row && projectFromRow(row);
}
async function images(db, projectId) {
  const rows = await db.prepare('SELECT * FROM media WHERE project_id = ? ORDER BY sort_order, created_at').bind(projectId).all();
  return rows.results;
}
async function projectFiles(db, projectId) {
  const rows = await db.prepare('SELECT id, download_name FROM project_files WHERE project_id = ? ORDER BY created_at, id').bind(projectId).all();
  return rows.results;
}
// Only images referenced by the current presentation are public; old uploads stay private.
function publicImage(item, image) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(image.content_type)) return false;
  return languages.some(lang => {
    const t = tr(item, lang), s = t.showcase || {}, d = t.detail;
    const ids = [s.cover_media_id, s.icon_media_id];
    if (confidentialProject(item)) ids.push(...(s.cover_only ? [] : s.slides || []).map(slide => slide.media_id));
    else if (d) ids.push(...(s.slides || []).map(slide => slide.media_id), ...(d.media_ids || []), ...[...(d.lead_sections || []), ...(d.sections || [])].flatMap(section => section.media_ids || []));
    return ids.includes(image.id);
  });
}
function experience(key) { return experiences.find(item => item.key === key); }
function experienceName(item, lang) { return item.title[lang] || item.title.zh; }
function educationName(item, lang) { return educationSources[item.key]?.name || item.translations[lang]?.school || item.translations.zh?.school || item.key; }
function cards(items, media, lang, publicView = false, access = {}) {
  const c = copy[lang];
  if (!items.length) return `<p class="muted">${c.empty}</p>`;
  return `<div class="work-showcases other-projects">${items.map(item => projectShowcase(item, media, {}, lang, {}, publicView, access)).join('')}</div>`;
}

async function showcaseMedia(db, ids) {
  return ids.length ? (await db.prepare(`SELECT id, project_id, content_type FROM media WHERE project_id IN (${ids.map(() => '?').join(',')}) AND content_type IN ('image/png','image/jpeg','image/webp') ORDER BY sort_order, created_at, id`).bind(...ids).all()).results : [];
}
function prettyBody(text, headings = true) {
  return String(text || '').split(/\n\s*\n/).filter(Boolean).map(part => {
    const heading = part.match(/^## ([^\n]+)\n/);
    return `${heading && headings ? `<h2>${escapeHtml(heading[1])}</h2>` : ''}<p>${escapeHtml(heading ? part.slice(heading[0].length) : part)}</p>`;
  }).join('');
}

function implementationMeta(showcase, lang, inline = false) {
  const method = showcase?.implementation;
  const tag = inline ? 'li' : 'p';
  const attributes = inline ? 'data-project-fact="implementation"' : 'class="project-implementation showcase-stack-icons"';
  return typeof method === 'string' && method.trim() ? `<${tag} ${attributes}>${showcaseMetaIcon(5, copy[lang].implementationLabel)}<span>${escapeHtml(method)}</span></${tag}>` : '';
}

function projectFacts(project, lang, withIcons) {
  const s = project ? tr(project, lang).showcase || {} : {};
  const work = (project?.experience_keys || []).map(experience).find(Boolean);
  const duration = Number.isSafeInteger(s.duration_months) && s.duration_months > 0 ? new Intl.NumberFormat(lang, { style: 'unit', unit: 'month', unitDisplay: 'long' }).format(s.duration_months) : '';
  return [['type', s.type], ['platform', s.platform], ['duration', duration], ['position', work ? experienceName(work, lang) : s.role]].map(([key, value], index) => value ? `<li data-project-fact="${key}">${withIcons ? showcaseMetaIcon(index) : ''}<span>${escapeHtml(value)}</span></li>` : '').join('');
}

function projectStack(project, lang, className, withIcons = false) {
  const stack = project ? tr(project, lang).showcase?.stack : null;
  if (!Array.isArray(stack) || !stack.length) return '';
  const research = academicProjects[project.id]?.researchOnly;
  const text = (research ? escapeHtml(copy[lang].researchMethodsLabel) : '') + stack.map(escapeHtml).join(' · ');
  return `<p class="${className}${withIcons ? ' showcase-stack-icons' : ''}"${research ? ' data-research-methods' : ''}>${withIcons ? `${showcaseMetaIcon(research ? 6 : 4)}<span>${text}</span>` : text}</p>`;
}

function caseStudy(item, photos, lang, launch) {
  const t = tr(item, lang), info = t.detail, d = detailCopy[lang], s = t.showcase || {};
  const report = info.presentation === 'report';
  const byId = new Map(photos.map(photo => [photo.id, photo]));
  const raster = id => ['image/png', 'image/jpeg', 'image/webp'].includes(byId.get(id)?.content_type);
  const hero = raster(s.cover_media_id) ? `<img class="project-hero-image" src="/media/${url(s.cover_media_id)}" alt="">` : '';
  const icon = raster(s.icon_media_id) ? `<img src="/media/${url(s.icon_media_id)}" width="72" height="72" alt="">` : '';
  const facts = projectFacts(item, lang, true);
  const used = new Set();
  const figure = id => {
    if (!raster(id) || used.has(id) || id === s.cover_media_id || id === s.icon_media_id) return '';
    used.add(id);
    const caption = info.captions?.[id] || (t.modules || []).find(module => module.poster_id === id)?.caption || d.screenshots;
    return `<figure class="project-screen"><a href="/media/${url(id)}" data-image-group="detail-${url(item.id)}" aria-haspopup="dialog" aria-label="${escapeHtml(caption)} · ${d.image}"><img src="/media/${url(id)}" alt="${escapeHtml(caption)}" loading="lazy" decoding="async"></a>${report ? '' : `<figcaption>${escapeHtml(caption)}</figcaption>`}</figure>`;
  };
  const chapter = section => `<section class="project-chapter">${report ? '' : `<h2>${escapeHtml(section.title)}</h2>`}${prettyBody(section.text, !report)}${(section.media_ids || []).map(figure).join('')}</section>`;
  const lead = (info.lead_sections || []).map(chapter).join('');
  const openingScreen = report ? '' : figure((info.sections || []).flatMap(section => section.media_ids || []).find(raster));
  const sections = (info.sections || []).map(chapter).join('');
  const remaining = (info.media_ids || []).map(figure).join('');
  const explanation = info.scope ? '<div class="project-launch-note">' + prettyBody(String(info.scope).replace(/^## [^\n]+\n/gm, '')) + '</div>' : '';
  const launchArea = confidentialProject(item) && !requestableProject(item) ? explanation : explanation ? launch.replace('</p>', () => '</p>' + explanation) : launch;
  return `<article class="project-detail${report ? ' project-report' : ''}" data-project-article data-title="${escapeHtml(t.title)}"><div class="project-hero">${hero}<div class="project-identity">${icon}<h1>${escapeHtml(t.title)}</h1></div></div><div class="project-story"><ul class="project-facts">${facts}</ul>${implementationMeta(s, lang)}${confidentialNotice(item, lang)}${lead}${!report || academicProjects[item.id]?.researchOnly ? projectStack(item, lang, 'project-tech') : ''}${(!report || info.intro) ? `<p class="project-intro">${escapeHtml(info.intro)}</p>` : ''}${openingScreen}${sections}${remaining ? `<section class="project-chapter">${report ? '' : `<h2>${d.screenshots}</h2>`}${remaining}</section>` : ''}${launchArea}</div></article>`;
}

function externalLink(href, label, className = '') {
  if (!href) return escapeHtml(label);
  return `<a${className ? ` class="${className}"` : ''} href="${url(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`;
}

function academicDetails(id, lang) {
  const info = academicProjects[id];
  if (!info) return '';
  const c = academicCopy[lang];
  const fields = [
    [c.author, info.authors.map(author => externalLink(author.url, author.name)).join(' · ')],
    [c.year, escapeHtml(info.year)],
    [c.type, escapeHtml(info.type[lang])],
    [c.institution, externalLink(educationSources[info.school]?.url, info.institution)],
  ];
  const papers = (info.papers || []).map(paper => `<p class="academic-title" lang="${url(paper.lang)}">${externalLink(paper.url, paper.title)}</p>`).join('');
  const supervisors = (info.supervisors || []).map(person => `<div class="academic-supervisor"><h3>${c.supervisor} · ${externalLink(person.url, person.name)}</h3>${person.bio?.[lang] ? `<p>${escapeHtml(person.bio[lang])}</p>` : ''}</div>`).join('');
  return `<section class="academic-details" aria-labelledby="academic-heading"><h2 id="academic-heading">${c.heading}</h2>${papers ? `<p class="academic-label">${c.originalTitle}</p>${papers}` : ''}<dl class="academic-facts">${fields.filter(([, value]) => value).map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>${supervisors}${info.supervision ? `<p class="academic-links">${externalLink(info.supervision, c.supervision)}</p>` : ''}</section>`;
}

async function otherProjectsPage(db, lang, publicView = false, access = {}) {
  const c = copy[lang];
  const items = (await projects(db)).filter(item => !item.experience_keys.length && !item.education_keys.length);
  const media = await showcaseMedia(db, items.map(item => item.id));
  return `<div class="work-hero"><span class="work-label">OTHER PROJECTS</span><h1>${c.otherProjects}</h1></div><section aria-label="${c.otherProjects}">${cards(items, media, lang, publicView, access)}</section>`;
}

async function workTimeline(db, lang, publicView = false, access = {}) {
  const c = copy[lang];
  const details = await workEntries(db);
  const published = new Map((await projects(db)).map(item => [item.id, item]));
  const featured = [...new Set(experiences.flatMap(item => (details.get(item.key)?.projects || []).filter(ref => published.get(ref.project_id)?.experience_keys.includes(item.key)).map(ref => ref.project_id)))];
  const media = await showcaseMedia(db, featured);
  const cards = experiences.map(item => {
    const content = details.get(item.key);
    const description = content?.description?.[lang] || item.summary[lang] || item.summary.zh;
    const date = typeof item.date === 'object' ? item.date[lang] || item.date.zh : item.date;
    const tags = (item.tags || []).map(tag => `<span class="work-tag">${escapeHtml(tag)}</span>`).join('');
    const showcases = (content?.projects || []).map(ref => {
      const linked = published.get(ref.project_id);
      return projectShowcase(linked?.experience_keys.includes(item.key) ? linked : null, media, item, lang, ref, publicView, access);
    }).join('');
    return `<article id="work-${url(item.key)}" class="work-timeline-item"><div class="work-timeline-card"><div class="work-heading"><div><h2>${escapeHtml(experienceName(item, lang))}</h2><p class="work-company">${escapeHtml(item.company[lang] || item.company.zh)}</p></div><span class="work-date">${escapeHtml(date)}</span></div><p class="work-description">${escapeHtml(description)}</p><div class="work-tags">${tags}</div></div>${showcases ? `<section class="work-showcases" aria-label="${c.relatedProjects}">${showcases}</section>` : ''}</article>`;
  }).join('');
  return `<div class="work-hero"><span class="work-label">EXPERIENCE</span><h1>${c.experiences}</h1></div><section class="work-timeline" aria-label="${c.experiences}">${cards}</section>${cards.includes('data-carousel') ? '<script src="/showcase.js" defer></script>' : ''}`;
}

function showcaseSlides(project, media, lang) {
  const slides = tr(project, lang).showcase?.slides;
  return (Array.isArray(slides) ? slides : []).filter(slide => media.some(photo => photo.id === slide.media_id && photo.project_id === project.id && ['image/png', 'image/jpeg', 'image/webp'].includes(photo.content_type)));
}

function showcaseCarousel(slides, lang, title, projectId) {
  if (!slides.length) return '';
  const label = { zh: '项目截图', en: 'Project screenshots', ja: 'プロジェクト画像', fr: 'Captures du projet' }[lang];
  const pause = { zh: '切换图片并暂停轮播', en: 'Select image and pause slideshow', ja: '画像を選択して自動再生を停止', fr: 'Choisir une image et arrêter le diaporama' }[lang];
  return `<section class="showcase-carousel" data-carousel aria-label="${escapeHtml(title)} · ${label}"><div class="carousel-window"><div class="carousel-track" data-track>${slides.map((slide, index) => `<figure data-slide${index ? ' hidden aria-hidden="true" inert' : ''}><a href="/media/${url(slide.media_id)}" data-image-group="${url(projectId)}" aria-haspopup="dialog" draggable="false"><img src="/media/${url(slide.media_id)}" alt="${escapeHtml(slide.caption || title)}" loading="lazy" decoding="async" draggable="false"></a></figure>`).join('')}</div></div><div class="carousel-dots" data-controls hidden>${slides.map((_, index) => `<button type="button" data-dot aria-label="${label} ${index + 1} · ${pause}" aria-current="${index === 0}"></button>`).join('')}</div></section>`;
}

function showcaseMetaIcon(index, label = '') {
  const paths = [
    '<path d="m12 3 9 5v8l-9 5-9-5V8l9-5Z"/><path d="m3 8 9 5 9-5M12 13v8M7.5 5.5l9 5"/>',
    '<rect x="3" y="3" width="18" height="13" rx="2"/><path d="M8 21h8M12 16v5"/>',
    '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18M8 15h.01M12 15h.01M16 15h.01"/>',
    '<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',
    '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="m8 9-3 3 3 3m8-6 3 3-3 3m-3-8-2 10"/>',
    '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76Z"/>',
    '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M8 13h8M8 17h6"/>',
  ];
  return `<svg class="showcase-meta-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" ${label ? `role="img" aria-label="${escapeHtml(label)}"` : 'aria-hidden="true"'} focusable="false">${label ? `<title>${escapeHtml(label)}</title>` : ''}${paths[index]}</svg>`;
}

function projectShowcase(project, media, experience, lang, ref = {}, publicView = false, access = {}) {
  const t = project ? tr(project, lang) : {}, c = copy[lang];
  const confidential = confidentialProject(project);
  const locked = confidential && !access.admin && !(requestableProject(project) && access.granted?.has(project.id));
  const presentation = t.showcase || {};
  const photos = media.filter(photo => photo.project_id === project?.id && (!(publicView || locked) || publicImage(project, photo)));
  const icon = photos.find(photo => photo.id === presentation.icon_media_id);
  const preferred = presentation.cover_media_id || (Array.isArray(t.modules) ? t.modules.find(module => module.poster_id)?.poster_id : null);
  const cover = photos.find(photo => photo.id === preferred) || photos.find(photo => photo !== icon);
  const title = t.title || ref.title?.[lang] || ref.title?.zh || c.noTitle;
  const source = experience.source || (experience.key ? `work-${experience.key}` : '');
  const href = project && !locked && (!publicView || t.detail) ? `/${lang}/projects/${url(project.id)}/${source ? `?from=${url(source)}` : ''}` : '';
  const detailAttribute = t.detail ? ' data-project-detail' : '';
  const tags = (Array.isArray(presentation.tags) ? presentation.tags : []).map(tag => `<span>${escapeHtml(tag)}</span>`).join('');
  const withIcons = presentation.metadata_icons === true;
  const facts = projectFacts(project, lang, withIcons) + implementationMeta(presentation, lang, true);
  const stack = projectStack(project, lang, 'showcase-stack', withIcons);
  const body = presentation.description || (publicView || locked ? t.detail?.intro : String(t.body || '').split(/\n\s*\n/)[0]);
  const summary = presentation.summary ?? (t.summary || c.pending);
  const slides = project && !presentation.cover_only ? showcaseSlides(project, photos, lang) : [];
  return `<article class="project-showcase">
    ${slides.length ? `<div class="showcase-cover">${showcaseCarousel(slides, lang, title, project.id)}</div>` : `<${cover || href ? `a href="${cover ? `/media/${url(cover.id)}` : href}"${cover ? ` data-image-group="${url(project.id)}" aria-haspopup="dialog"` : ''} aria-label="${escapeHtml(title)}"` : 'div'} class="showcase-cover${cover ? (presentation.cover_fit === 'cover' ? ' showcase-cover-fill' : '') : ' showcase-intro'}">
      ${cover ? `<img src="/media/${url(cover.id)}" alt="${escapeHtml(title)}" loading="lazy" decoding="async">` : `${presentation.type ? `<span class="showcase-intro-type">${escapeHtml(presentation.type)}</span>` : ''}<span class="showcase-cover-title">${escapeHtml(title)}</span>${tags ? `<span class="showcase-tags">${tags}</span>` : ''}`}
      ${presentation.cover_caption ? `<span class="showcase-cover-caption">${escapeHtml(presentation.cover_caption)}</span>` : ''}
    </${cover || href ? 'a' : 'div'}>`}
    <div class="showcase-content">
      <div class="showcase-heading">
        ${icon ? `<img class="showcase-icon" src="/media/${url(icon.id)}" alt="" width="64" height="64" loading="lazy">` : `<span class="showcase-icon showcase-icon-fallback" aria-hidden="true">${escapeHtml(Array.from(title)[0]?.toUpperCase() || 'P')}</span>`}
        <div class="showcase-title">
          <h3>${href ? `<a href="${href}"${detailAttribute}>${escapeHtml(title)}</a>` : escapeHtml(title)}</h3>
          <div class="showcase-tags">${tags}</div>
        </div>
      </div>
      <div class="showcase-body">
        <ul class="showcase-facts${withIcons ? ' showcase-facts-icons' : ''}">${facts}</ul>
        ${stack}
        ${summary ? `<p class="showcase-summary">${escapeHtml(summary)}</p>` : ''}
        ${body ? `<p class="showcase-description">${escapeHtml(body)}</p>` : ''}
        ${confidentialNotice(project, lang)}
        ${locked ? `<div class="actions"><button class="showcase-link" type="button" disabled>${accessCopy[lang].confidential}</button>${requestableProject(project) ? `<a class="showcase-link request-project" data-request-access href="/${lang}/request-access/?next=${encodeURIComponent(`/${lang}/projects/${project.id}/`)}">${requestsCopy[lang].link}</a>` : ''}</div>` : href ? `<a class="showcase-link" href="${href}"${detailAttribute}>${escapeHtml(presentation.link_label || c.open)} <span aria-hidden="true">→</span></a>` : ''}
      </div>
    </div>
  </article>`;
}

async function educationTimeline(db, lang, publicView = false, access = {}) {
  const c = copy[lang];
  const schools = await educations(db);
  const details = await educationEntries(db);
  const published = new Map((await projects(db)).map(item => [item.id, item]));
  const featured = [...new Set(schools.flatMap(item => (details.get(item.key)?.projects || []).filter(ref => published.get(ref.project_id)?.education_keys.includes(item.key)).map(ref => ref.project_id)))];
  const media = await showcaseMedia(db, featured);
  const cards = schools.map(item => {
    const content = details.get(item.key);
    const fields = content?.details?.[lang] || content?.details?.zh;
    const date = item.translations[lang]?.date || item.translations.zh?.date || '';
    const projectList = (content?.projects || []).map(project => {
      const linked = published.get(project.project_id);
      return projectShowcase(linked?.education_keys.includes(item.key) ? linked : null, media, { date, source: `education-${item.key}` }, lang, project, publicView, access);
    }).join('');
    const facts = fields ? `<p class="education-facts"><span>${c.degreeLabel}${escapeHtml(fields.degree)}</span><span>${c.studyModeLabel}${escapeHtml(fields.study_mode)}</span><span>${c.majorLabel}${externalLink(educationSources[item.key]?.program, fields.major, 'education-source')}</span></p>` : '';
    return `<article id="school-${url(item.key)}" class="work-timeline-item"><div class="work-timeline-card"><div class="work-heading"><h2>${externalLink(educationSources[item.key]?.url, educationName(item, lang), 'education-source')}</h2><span class="work-date">${escapeHtml(date)}</span></div>${facts}</div>${projectList ? `<section class="work-showcases" aria-label="${c.relatedProjects}">${projectList}</section>` : ''}</article>`;
  }).join('');
  return `<div class="work-hero"><span class="work-label">EDUCATION</span><h1>${c.education}</h1></div><section class="work-timeline" aria-label="${c.education}">${cards || `<p class="muted">${c.educationEmpty}</p>`}</section>`;
}

function hiddenCsrf(token) { return `<input type="hidden" name="csrf" value="${url(token)}">`; }
function adminForm(action, token, label, variant = '') { return `<form method="post" action="${url(action)}">${hiddenCsrf(token)}<button${variant ? ` class="${variant}"` : ''} type="submit">${escapeHtml(label)}</button></form>`; }
async function anonymousForm(request) {
  const type = request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase();
  if (type !== 'application/x-www-form-urlencoded') throw new Error('content_type');
  const reader = request.body?.getReader();
  if (!reader) throw new Error('body_missing');
  const chunks = [];
  let bytes = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > MAX_ANONYMOUS_FORM_BYTES) { await reader.cancel(); throw new Error('body_too_large'); }
    chunks.push(value);
  }
  const buffer = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) { buffer.set(chunk, offset); offset += chunk.byteLength; }
  return new URLSearchParams(new TextDecoder('utf-8', { fatal: true }).decode(buffer));
}
async function requestLimited(db, request, email) {
  const now = Math.floor(Date.now() / 1000), threshold = now - 3600;
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  for (const [key, limit] of [[`request-ip:${ip}`, 10], [`request-email:${email}`, 3]]) {
    await db.prepare('INSERT INTO login_attempts (key, hits, window_start) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET hits = CASE WHEN window_start < ? THEN 1 ELSE hits + 1 END, window_start = CASE WHEN window_start < ? THEN excluded.window_start ELSE window_start END').bind(key, now, threshold, threshold).run();
    if ((await db.prepare('SELECT hits FROM login_attempts WHERE key = ?').bind(key).first()).hits > limit) return true;
  }
  return false;
}
async function requestsPage(db, lang, token, password = '', issued = null) {
  const a = requestsCopy[lang], c = copy[lang];
  const v = accessCopy[lang];
  const rows = await db.prepare('SELECT * FROM access_requests ORDER BY CASE status WHEN \'pending\' THEN 0 ELSE 1 END, created_at DESC LIMIT 100').all();
  const requested = (await db.prepare('SELECT rp.request_id, p.* FROM access_request_projects rp JOIN projects p ON p.id = rp.project_id').all()).results.map(row => ({ ...projectFromRow(row), request_id: row.request_id }));
  const grants = (await db.prepare('SELECT * FROM project_view_grants').all()).results;
  const notice = issued ? `<div class="notice" role="status"><strong>${escapeHtml(issued.email)}</strong>${password ? `<p>${c.auth.initialPassword}</p><p><code>${escapeHtml(password)}</code></p>` : `<p>${v.existing}</p>`}<p>${escapeHtml(issued.projects.map(item => titleOf(item, lang)).join(' · '))}</p><p>${v.expires}: ${escapeHtml(new Date(issued.expires * 1000).toLocaleString(lang))}</p><p>${v.instruction}</p><a href="/${lang}/login/">${c.auth.title}</a></div>` : '';
  const list = rows.results.map(item => {
    const choices = requested.filter(project => project.request_id === item.id);
    const fields = choices.filter(project => project.status === 'published' && requestableProject(project)).map(project => `<label class="project-choice"><input type="checkbox" name="project_id" value="${url(project.id)}" checked>${escapeHtml(titleOf(project, lang))}</label>`).join('');
    const approvals = choices.map(project => {
      const grant = grants.find(grant => grant.request_id === item.id && grant.project_id === project.id);
      if (!grant) return '';
      const active = !grant.revoked_at && grant.expires_at > Math.floor(Date.now() / 1000);
      return `<li>${escapeHtml(titleOf(project, lang))} · ${grant.revoked_at ? v.revoked : active ? v.active : v.expired} · ${v.expires}: ${escapeHtml(new Date(grant.expires_at * 1000).toLocaleString(lang))}${active ? `<form method="post" action="/${lang}/admin/requests/${item.id}/revoke/">${hiddenCsrf(token)}<input type="hidden" name="project_id" value="${url(project.id)}"><button class="secondary">${v.revoke}</button></form>` : ''}</li>`;
    }).join('');
    const approve = `<form method="post" action="/${lang}/admin/requests/${item.id}/approve/">${hiddenCsrf(token)}<input type="hidden" name="selection" value="1">${fields ? `<fieldset><legend>${v.projects}</legend>${fields}</fieldset>` : ''}<label>${v.days}<input type="number" name="days" min="1" max="30" value="7" required></label><button>${v.approve}</button></form>`;
    return `<div class="admin-item"><div><strong>${escapeHtml(item.email)}</strong> <span class="tag">${a[item.status]}</span><p>${escapeHtml(item.reason)}</p><p class="muted">${a.when}: ${escapeHtml(new Date(item.created_at * 1000).toLocaleString(lang))} · ${a.source}: <a href="${url(safeNext(item.target_path, lang))}">${escapeHtml(item.target_path)}</a></p>${approvals ? `<ul>${approvals}</ul>` : ''}</div>${item.status === 'pending' ? `<div class="actions">${approve}${adminForm(`/${lang}/admin/requests/${item.id}/dismiss/`, token, a.dismiss, 'secondary')}</div>` : ''}</div>`;
  }).join('');
  return page(lang, a.adminTitle, `<h1>${a.adminTitle}</h1>${notice}<div class="panel">${list || `<p class="muted">${a.empty}</p>`}</div>`, true, `/${lang}/admin/requests/`, token);
}
async function accountsPage(db, lang, token, issuedPassword = '') {
  const c = copy[lang], a = c.auth;
  const rows = await db.prepare("SELECT id, email, enabled FROM accounts WHERE role = 'viewer' ORDER BY created_at DESC").all();
  const notice = issuedPassword ? `<div class="notice" role="status"><strong>${a.initialPassword}</strong><p><code>${escapeHtml(issuedPassword)}</code></p><p>${a.copyNow}</p></div>` : '';
  const list = rows.results.map(account => `<div class="admin-item"><div><strong>${escapeHtml(account.email)}</strong> <span class="tag">${account.enabled ? a.enabled : a.disabled}</span></div><div class="actions">${adminForm(`/${lang}/admin/accounts/${account.id}/reset/`, token, a.reset, 'secondary')}${adminForm(`/${lang}/admin/accounts/${account.id}/${account.enabled ? 'disable' : 'enable'}/`, token, account.enabled ? a.disable : a.enable, account.enabled ? 'danger' : 'secondary')}</div></div>`).join('');
  return page(lang, a.accounts, `<h1>${a.accounts}</h1>${notice}<form method="post" action="/${lang}/admin/accounts/" class="panel"><div class="field"><label for="email">${a.email}</label><input id="email" name="email" type="email" maxlength="254" required></div>${hiddenCsrf(token)}<button type="submit">${a.create}</button></form><div class="panel">${list || `<p class="muted">${a.noAccounts}</p>`}</div>`, true, `/${lang}/admin/accounts/`, token);
}
async function handlePost(env, lang, path, form, token) {
  const c = copy[lang], base = `/${lang}/admin/`;
  const revoke = path.match(new RegExp(`^/${lang}/admin/requests/(${ID})/revoke/$`));
  if (revoke) {
    const projectId = form.get('project_id');
    if (!isUuid(projectId)) return message(lang, c.invalid);
    await env.DB.prepare('UPDATE project_view_grants SET revoked_at = ? WHERE account_id = (SELECT account_id FROM project_view_grants WHERE request_id = ? AND project_id = ?) AND project_id = ? AND revoked_at IS NULL').bind(Math.floor(Date.now() / 1000), revoke[1], projectId, projectId).run();
    return redirect(`${base}requests/`);
  }
  const requestAction = path.match(new RegExp(`^/${lang}/admin/requests/(${ID})/(approve|dismiss)/$`));
  if (requestAction) {
    const item = await env.DB.prepare("SELECT * FROM access_requests WHERE id = ? AND status = 'pending'").bind(requestAction[1]).first();
    if (!item) return message(lang, c.notFound, 404);
    const now = Math.floor(Date.now() / 1000);
    if (requestAction[2] === 'dismiss') {
      await env.DB.prepare("UPDATE access_requests SET status = 'dismissed', handled_at = ? WHERE id = ? AND status = 'pending'").bind(now, item.id).run();
      return redirect(`${base}requests/`);
    }
    const requested = (await env.DB.prepare('SELECT p.* FROM access_request_projects rp JOIN projects p ON p.id = rp.project_id WHERE rp.request_id = ?').bind(item.id).all()).results.map(projectFromRow);
    const selectedIds = [...new Set(form.getAll('project_id'))];
    if (!form.has('selection') && !selectedIds.length) selectedIds.push(...requested.map(project => project.id));
    const selected = selectedIds.map(id => requested.find(project => project.id === id));
    const days = Number(form.get('days') ?? 7);
    if ((requested.length && !selected.length) || selected.some(project => !project || project.status !== 'published' || !requestableProject(project)) || !Number.isInteger(days) || days < 1 || days > 30) return message(lang, c.invalid);
    const existing = await env.DB.prepare('SELECT id, role FROM accounts WHERE email = ?').bind(item.email).first();
    if (existing?.role === 'admin') return message(lang, c.invalid, 409);
    const accountId = existing?.id || crypto.randomUUID(), password = existing ? '' : newPassword();
    const statements = [];
    if (existing) statements.push(env.DB.prepare('UPDATE accounts SET enabled = 1 WHERE id = ?').bind(accountId));
    else {
      const { salt, hash } = await hashPassword(password);
      statements.push(env.DB.prepare('INSERT INTO accounts (id, email, role, password_salt, password_hash, enabled, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)').bind(accountId, item.email, 'viewer', salt, hash, now));
    }
    statements.push(env.DB.prepare("UPDATE access_requests SET status = 'approved', handled_at = ? WHERE id = ? AND status = 'pending'").bind(now, item.id));
    const expires = now + days * 86400;
    for (const project of selected) statements.push(env.DB.prepare('INSERT INTO project_view_grants (request_id, project_id, account_id, approved_at, expires_at) VALUES (?, ?, ?, ?, ?)').bind(item.id, project.id, accountId, now, expires));
    await env.DB.batch(statements);
    return response(await requestsPage(env.DB, lang, token, password, { email: item.email, projects: selected, expires }));
  }
  if (path === `${base}accounts/`) {
    const email = normalizeEmail(form.get('email'));
    if (!email) return message(lang, c.invalid);
    const existing = await env.DB.prepare('SELECT id FROM accounts WHERE email = ?').bind(email).first();
    if (existing) return message(lang, c.auth.accountExists);
    const password = newPassword(), { salt, hash } = await hashPassword(password);
    await env.DB.prepare('INSERT INTO accounts (id, email, role, password_salt, password_hash, enabled, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)').bind(crypto.randomUUID(), email, 'viewer', salt, hash, Math.floor(Date.now() / 1000)).run();
    return response(await accountsPage(env.DB, lang, token, password));
  }
  const accountAction = path.match(new RegExp(`^/${lang}/admin/accounts/(${ID})/(reset|disable|enable)/$`));
  if (accountAction) {
    const account = await env.DB.prepare("SELECT id FROM accounts WHERE id = ? AND role = 'viewer'").bind(accountAction[1]).first();
    if (!account) return message(lang, c.notFound, 404);
    if (accountAction[2] === 'reset') {
      const password = newPassword(), { salt, hash } = await hashPassword(password);
      await env.DB.batch([
        env.DB.prepare('UPDATE accounts SET password_salt = ?, password_hash = ? WHERE id = ?').bind(salt, hash, account.id),
        env.DB.prepare('DELETE FROM sessions WHERE account_id = ?').bind(account.id),
      ]);
      return response(await accountsPage(env.DB, lang, token, password));
    }
    await env.DB.prepare('UPDATE accounts SET enabled = ? WHERE id = ?').bind(accountAction[2] === 'enable' ? 1 : 0, account.id).run();
    if (accountAction[2] === 'disable') await env.DB.prepare('DELETE FROM sessions WHERE account_id = ?').bind(account.id).run();
    return redirect(`${base}accounts/`);
  }
  return message(lang, c.notFound, 404);
}

async function handleGet(env, lang, path, admin, token, source, session) {
  const c = copy[lang];
  const workFocus = path.match(new RegExp(`^/${lang}/projects/work/([a-z0-9_]+)/$`));
  const schoolFocus = path.match(new RegExp(`^/${lang}/projects/education/([a-z0-9_]+)/$`));
  const expMatch = path.match(new RegExp(`^/${lang}/experiences/([a-z0-9_]+)/$`));
  const workKey = workFocus?.[1] || expMatch?.[1];
  if (workKey) return experience(workKey) ? redirect(`/${lang}/experiences/#work-${workKey}`) : message(lang, c.notFound, 404);
  const access = { admin, granted: await grantedProjectIds(env.DB, session) };
  if (path === `/${lang}/experiences/`) return response(page(lang, c.experiences, await workTimeline(env.DB, lang, !session, access), admin, path, token));
  if (schoolFocus) {
    const school = await env.DB.prepare('SELECT key FROM educations WHERE key = ?').bind(schoolFocus[1]).first();
    return school ? redirect(`/${lang}/projects/education/#school-${schoolFocus[1]}`) : message(lang, c.notFound, 404);
  }
  if (path === `/${lang}/projects/education/`) return response(page(lang, c.education, await educationTimeline(env.DB, lang, !session, access), admin, path, token));
  if (path === `/${lang}/projects/`) {
    return response(page(lang, c.otherProjects, await otherProjectsPage(env.DB, lang, !session, access), admin, path, token));
  }
  const detail = path.match(new RegExp(`^/${lang}/projects/(${ID})/$`));
  if (detail) {
    const item = await project(env.DB, detail[1]);
    if (!item || (item.status !== 'published' && !admin)) return message(lang, c.notFound, 404);
    if (!await canViewProject(env.DB, item, session)) return requestableProject(item) ? accessRequired(lang, path, admin, token) : message(lang, c.notFound, 404);
    if (!session && !tr(item, lang).detail) return message(lang, c.notFound, 404);
    const photos = await images(env.DB, item.id), files = await projectFiles(env.DB, item.id), t = tr(item, lang);
    const schools = await educations(env.DB);
    const workLinks = item.experience_keys.map(key => experience(key)).filter(Boolean).map(exp => ({ key: exp.key, href: `/${lang}/projects/work/${url(exp.key)}/`, label: experienceName(exp, lang) }));
    const educationLinks = item.education_keys.map(key => schools.find(school => school.key === key)).filter(Boolean).map(school => ({ key: school.key, href: `/${lang}/projects/education/${url(school.key)}/`, label: educationName(school, lang) }));
    const linked = workLinks.map(link => `<a class="tag" href="${link.href}">${escapeHtml(link.label)}</a>`).join('') + educationLinks.map(link => educationSources[link.key]?.url ? externalLink(educationSources[link.key].url, link.label, 'tag education-source') : `<a class="tag" href="${link.href}">${escapeHtml(link.label)}</a>`).join('');
    const photosById = new Map(photos.map(photo => [photo.id, photo]));
    const modules = (Array.isArray(t.modules) ? t.modules : []).filter(module => photosById.get(module.media_id)?.content_type === 'image/gif');
    const local = session && (localEnabled(env, session) || (env.LOCAL_LAUNCH_ENABLED === 'true' && Boolean(localCatalog(env)[item.id]?.targets)));
    const launch = !session ? '' : local ? localLaunchPanel(item.id, session, lang, env) : await launchPanel(env, item.id, session, lang);
    if (t.detail) {
      const backHref = item.experience_keys.length ? `/${lang}/experiences/#work-${encodeURIComponent(source?.startsWith('work-') && item.experience_keys.includes(source.slice(5)) ? source.slice(5) : item.experience_keys[0])}` : item.education_keys.length ? `/${lang}/projects/education/#school-${encodeURIComponent(item.education_keys[0])}` : `/${lang}/projects/`;
      const back = `<nav class="detail-back"><a href="${url(backHref)}">← ${item.experience_keys.length ? c.backToWork : item.education_keys.length ? c.backToEducation : c.otherProjects}</a></nav>`;
      return response(page(lang, t.title || c.noTitle, `${caseStudy(item, photos, lang, launch)}${back}${local ? '<script src="/local-launch.js" defer></script>' : ''}`, admin, path, token));
    }
    const moduleIds = new Set(modules.map(module => module.media_id));
    const demonstrations = modules.map((module, index) => {
      const poster = photosById.get(module.poster_id);
      if (!poster || !['image/png', 'image/jpeg', 'image/webp'].includes(poster.content_type)) return `<section class="project-module"><h2>${escapeHtml(module.title)}</h2><a href="/media/${url(module.media_id)}" data-image-group="${url(item.id)}" aria-haspopup="dialog"><img src="/media/${url(module.media_id)}" alt="${escapeHtml(module.title)}" loading="lazy"></a></section>`;
      moduleIds.add(poster.id);
      const gifUrl = `/media/${url(module.media_id)}`, posterUrl = `/media/${url(poster.id)}`, title = escapeHtml(module.title);
      const play = `<button type="button" class="demo-play" aria-pressed="false">${c.demoPlay}</button>`;
      const error = `<p class="demo-error notice error" role="status" hidden>${c.demoError}</p>`;
      return `<section class="project-module" data-demo="${gifUrl}" data-poster="${posterUrl}" data-play="${c.demoPlay}" data-stop="${c.demoStop}"><h2 id="demo-title-${index}">${title}</h2>${module.caption ? `<p class="demo-caption">${escapeHtml(module.caption)}</p>` : ''}<a class="demo-thumbnail" href="${gifUrl}" aria-haspopup="dialog"><img class="demo-preview" src="${posterUrl}" alt="${title}" loading="lazy"></a><div class="actions" data-demo-controls hidden>${play}<button type="button" class="demo-zoom secondary" aria-haspopup="dialog">${c.demoZoom}</button></div>${error}<dialog aria-labelledby="demo-title-${index}" data-original="${c.demoSize}" data-fit="${imageFitLabels[lang]}"><div class="actions">${play}<button type="button" class="demo-size secondary" aria-pressed="false">${c.demoSize}</button><button type="button" class="demo-close secondary">${c.demoClose}</button></div>${error}<div class="demo-viewport" tabindex="0"><img alt="${title}"></div></dialog></section>`;
    }).join('');
    const slides = showcaseSlides(item, photos, lang);
    const carousel = showcaseCarousel(slides, lang, t.title || c.noTitle, item.id);
    const otherPhotos = photos.filter(photo => !moduleIds.has(photo.id) && photo.id !== t.showcase?.icon_media_id && !(t.showcase?.cover_only && photo.id === t.showcase.cover_media_id) && !slides.some(slide => slide.media_id === photo.id));
    const gallery = otherPhotos.length ? `<h2>${c.photos}</h2><div class="gallery">${otherPhotos.map(photo => `<a href="/media/${url(photo.id)}" data-image-group="${url(item.id)}" aria-haspopup="dialog"><img src="/media/${url(photo.id)}" alt="${escapeHtml(t.title)}" loading="lazy"></a>`).join('')}</div>` : '';
    const downloads = files.length && !academicProjects[item.id]?.hideDownloads ? `<section><h2>${c.downloads}</h2><ul>${files.map(file => `<li><a href="/files/${url(file.id)}">${escapeHtml(file.download_name)}</a></li>`).join('')}</ul></section>` : '';
    const selectedWork = source?.startsWith('work-') && workLinks.find(link => link.key === source.slice(5));
    const selectedEducation = source?.startsWith('education-') && educationLinks.find(link => link.key === source.slice(10));
    const destination = selectedWork || selectedEducation || workLinks[0] || educationLinks[0];
    const backHref = destination?.href || `/${lang}/projects/`;
    const backLabel = selectedEducation || (!selectedWork && !workLinks.length && educationLinks.length) ? c.backToEducation : destination ? c.backToWork : c.otherProjects;
    const backLink = `<a href="${backHref}">← ${backLabel}</a>`;
    const back = `<nav class="detail-back" aria-label="${c.projects}">${backLink}</nav>`;
    const topBack = `<nav class="detail-back detail-back-top" aria-label="${c.projects}">${backLink}${item.status === 'draft' ? `<span class="tag">${c.draft}</span>` : ''}</nav>`;
    const currentPath = selectedWork || selectedEducation ? `${path}?from=${source}` : path;
    return response(page(lang, t.title || c.noTitle, `${topBack}<h1>${escapeHtml(t.title || c.noTitle)}</h1><ul class="project-facts">${projectFacts(item, lang, true)}</ul>${implementationMeta(t.showcase, lang)}${confidentialNotice(item, lang)}${academicProjects[item.id]?.researchOnly ? projectStack(item, lang, 'project-tech') : ''}<p class="lead">${escapeHtml(t.summary)}</p><div>${linked}</div>${carousel}${academicDetails(item.id, lang)}<section class="prose" data-glossary-url="/${lang}/projects/${url(item.id)}/glossary/">${prettyBody(t.body)}</section>${demonstrations}${local ? '<script src="/local-launch.js" defer></script>' : ''}${gallery}${downloads}${launch}${back}<script src="/glossary.js" defer></script>${carousel ? '<script src="/showcase.js" defer></script>' : ''}${modules.some(module => module.poster_id) ? '<script src="/demos.js" defer></script>' : ''}`, admin, currentPath, token));
  }
  if (path === `/${lang}/admin/requests/` || path === `/${lang}/admin/accounts/`) {
    if (!admin) return message(lang, c.adminOnly, 403);
    if (path === `/${lang}/admin/requests/`) return response(await requestsPage(env.DB, lang, token));
    return response(await accountsPage(env.DB, lang, token));
  }
  return message(lang, c.notFound, 404);
}

export default {
  async fetch(request, env, ctx) {
    try {
      const requestUrl = new URL(request.url), path = requestUrl.pathname;
      if (request.method === 'GET' && path === '/style.css') return response(style, 200, 'text/css; charset=utf-8');
      if (request.method === 'GET' && path === '/glossary.js') return response(glossaryClient, 200, 'text/javascript; charset=utf-8');
      if (request.method === 'GET' && path === '/demos.js') return response(demosClient, 200, 'text/javascript; charset=utf-8');
      if (request.method === 'GET' && path === '/showcase.js') return response(showcaseClient, 200, 'text/javascript; charset=utf-8');
      if (request.method === 'GET' && path === '/project-details.js') return response(projectDetailsClient, 200, 'text/javascript; charset=utf-8');
      if (request.method === 'GET' && path === '/images.js') return response(imagesClient, 200, 'text/javascript; charset=utf-8');
      if (request.method === 'GET' && path === '/launch.js') return response(launchClient, 200, 'text/javascript; charset=utf-8');
      if (request.method === 'GET' && path === '/local-launch.js') return response(localLaunchClient, 200, 'text/javascript; charset=utf-8');
      if (request.method === 'GET' && path === '/robots.txt') return response('User-agent: *\nDisallow: /\n', 200, 'text/plain; charset=utf-8');
      if (request.method === 'GET' && path === '/') return redirect('/zh/experiences/');
      const match = path.match(/^\/(zh|en|ja|fr)\//);
      const lang = match?.[1] || 'zh';
      const glossaryMatch = match && path.match(new RegExp(`^/${lang}/projects/(${ID})/glossary/$`));
      if (match && (path === `/${lang}/admin/` || path.startsWith(`/${lang}/admin/projects/`) || path.startsWith(`/${lang}/admin/images/`))) {
        return response('Not found', 404, 'text/plain; charset=utf-8');
      }
      const session = await sessionFromRequest(request, env.DB);
      const runtimeProject = path.match(new RegExp(`^/api/projects/(${ID})/(runtime|launch)$`));
      if (session && runtimeProject && !await canViewProject(env.DB, await project(env.DB, runtimeProject[1]), session)) return response('{"error":"forbidden"}', 403, 'application/json; charset=utf-8');
      const localResult = await handleLocalLaunch(request, env, session, { page, response, anonymousForm });
      if (localResult) return localResult;
      const launchResult = await handleLaunch(request, env, session, { page, response, redirect, message, anonymousForm });
      if (launchResult) return launchResult;
      if (path === `/${lang}/login/`) {
        const next = safeNext(request.method === 'GET' ? requestUrl.searchParams.get('next') : null, lang);
        if (request.method === 'GET') {
          if (session) return redirect(next);
          const csrf = formToken(request);
          return response(loginPage(lang, next, csrf.token), 200, 'text/html; charset=utf-8', csrf.cookie);
        }
        if (request.method !== 'POST') return response('Method not allowed', 405, 'text/plain; charset=utf-8');
        const csrf = formToken(request);
        let form;
        try { form = await anonymousForm(request); } catch (error) {
          console.warn('login form rejected:', error.message);
          return response(loginPage(lang, next, csrf.token, copy[lang].csrf), 400, 'text/html; charset=utf-8', csrf.cookie);
        }
        const target = safeNext(form.get('next'), lang);
        if (!validFormToken(request, form.get('csrf'))) {
          console.warn('login form rejected: csrf');
          return response(loginPage(lang, target, csrf.token, copy[lang].csrf), 403, 'text/html; charset=utf-8', csrf.cookie);
        }
        const email = normalizeEmail(form.get('email'));
        const password = String(form.get('password') || '');
        if (!email || !password || password.length > 1024) return response(loginPage(lang, target, csrf.token, copy[lang].auth.failed), 401);
        if (await rateLimited(env.DB, request, email)) return response(loginPage(lang, target, csrf.token, copy[lang].auth.limited), 429);
        const account = await env.DB.prepare('SELECT * FROM accounts WHERE email = ? AND enabled = 1').bind(email).first();
        if (!await verifyPassword(password, account)) return response(loginPage(lang, target, csrf.token, copy[lang].auth.failed), 401);
        await clearLoginAttempts(env.DB, email);
        const { cookie } = await createSession(env.DB, account, request);
        return redirect(target, cookie);
      }
      if (path === `/${lang}/request-access/`) {
        const next = safeNext(request.method === 'GET' ? requestUrl.searchParams.get('next') : null, lang);
        const csrf = formToken(request);
        const choices = (await projects(env.DB)).filter(requestableProject);
        let values = null;
        const render = (target, error = '', done = false) => requestPage(lang, target, csrf.token, error, done, choices, session?.csrf_token, values);
        if (request.method === 'GET') return response(render(next), 200, 'text/html; charset=utf-8', csrf.cookie);
        if (request.method !== 'POST') return response('Method not allowed', 405, 'text/plain; charset=utf-8');
        let form;
        try { form = await anonymousForm(request); } catch (error) {
          console.warn('access request form rejected:', error.message);
          return response(render(next, copy[lang].csrf), 400, 'text/html; charset=utf-8', csrf.cookie);
        }
        const target = safeNext(form.get('next'), lang);
        values = { email: String(form.get('email') || ''), reason: String(form.get('reason') || ''), projects: form.getAll('project_id') };
        if (!validFormToken(request, form.get('csrf'))) {
          console.warn('access request form rejected: csrf');
          return response(render(target, copy[lang].csrf), 403, 'text/html; charset=utf-8', csrf.cookie);
        }
        const email = normalizeEmail(form.get('email'));
        const reason = String(form.get('reason') || '').trim();
        if (!email || !reason || [...reason].length > 1000) return response(render(target, requestsCopy[lang].invalid), 400);
        const selected = [...new Set(form.getAll('project_id'))];
        if (!selected.length) selected.push(...choices.filter(item => target.includes(item.id) || item.experience_keys.some(key => target.includes(`/work/${key}/`) || target.includes(`/experiences/${key}/`))).map(item => item.id));
        if ((choices.length && !selected.length) || selected.some(id => !choices.some(item => item.id === id))) return response(render(target, accessCopy[lang].choose), 400);
        if (!await requestLimited(env.DB, request, email)) {
          const statements = [env.DB.prepare("INSERT OR IGNORE INTO access_requests (id, email, reason, target_path, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)").bind(crypto.randomUUID(), email, reason, target, Math.floor(Date.now() / 1000))];
          for (const id of selected) statements.push(env.DB.prepare("INSERT OR IGNORE INTO access_request_projects (request_id, project_id) SELECT id, ? FROM access_requests WHERE email = ? AND status = 'pending'").bind(id, email));
          await env.DB.batch(statements);
        }
        return response(render(target, '', true), 200, 'text/html; charset=utf-8', csrf.cookie);
      }
      if (path === `/${lang}/logout/` && request.method === 'POST') {
        if (!session) return redirect(`${publicOrigin}/${lang}/about/`, expiredCookie(request));
        let form;
        try { form = await anonymousForm(request); } catch { return response('Bad request', 400, 'text/plain; charset=utf-8'); }
        if (!validCsrf(session, form.get('csrf'))) return message(lang, copy[lang].csrf, 403, session.csrf_token);
        await revokeSession(env.DB, session);
        if (form.has('next')) return redirect(`/${lang}/login/?next=${encodeURIComponent(safeNext(form.get('next'), lang))}`, expiredCookie(request));
        return redirect(`${publicOrigin}/${lang}/about/`, expiredCookie(request));
      }
      if (!session) {
        if (glossaryMatch) return response('{"error":"unauthorized"}', 401, 'application/json; charset=utf-8');
        const publicPage = match && new RegExp(`^/${lang}/(?:experiences/(?:[a-z0-9_]+/)?|projects/(?:education/(?:[a-z0-9_]+/)?|work/[a-z0-9_]+/|${ID}/)?)$`).test(path);
        const publicMedia = path.startsWith('/media/');
        if (request.method !== 'GET' || (!publicPage && !publicMedia)) {
          const next = safeNext(path + requestUrl.search, lang);
          return redirect(`/${lang}/login/?next=${encodeURIComponent(next)}`);
        }
      }
      const admin = isAdmin(session);
      if (request.method === 'GET' && glossaryMatch) {
        const item = await project(env.DB, glossaryMatch[1]);
        if (!item || (item.status !== 'published' && !admin)) return response('{"error":"not_found"}', 404, 'application/json; charset=utf-8');
        if (!await canViewProject(env.DB, item, session)) return response('{"error":"forbidden"}', 403, 'application/json; charset=utf-8');
        const rows = await env.DB.prepare('SELECT p.status, g.key, g.translations FROM projects p LEFT JOIN project_glossary_terms pg ON pg.project_id = p.id LEFT JOIN glossary_terms g ON g.key = pg.term_key WHERE p.id = ? ORDER BY g.key').bind(glossaryMatch[1]).all();
        if (!rows.results.length || (rows.results[0].status !== 'published' && !admin)) return response('{"error":"not_found"}', 404, 'application/json; charset=utf-8');
        const terms = rows.results.filter(row => row.key).map(row => {
          const translated = JSON.parse(row.translations)[lang];
          return { key: row.key, text: translated.text, definition: translated.definition };
        });
        return response(JSON.stringify({ terms }), 200, 'application/json; charset=utf-8');
      }
      if (request.method === 'GET' && path.startsWith('/media/')) {
        const id = path.slice('/media/'.length);
        if (!isUuid(id)) return response('Not found', 404, 'text/plain; charset=utf-8');
        const image = await env.DB.prepare('SELECT m.*, p.status FROM media m JOIN projects p ON p.id = m.project_id WHERE m.id = ?').bind(id).first();
        if (!image || (image.status !== 'published' && !admin)) return response('Not found', 404, 'text/plain; charset=utf-8');
        const item = await project(env.DB, image.project_id);
        if (!publicImage(item, image) && (!session || !await canViewProject(env.DB, item, session))) return response('Not found', 404, 'text/plain; charset=utf-8');
        const object = await env.MEDIA.get(image.object_key);
        return object ? response(object.body, 200, image.content_type) : response('Not found', 404, 'text/plain; charset=utf-8');
      }
      if (request.method === 'GET' && path.startsWith('/files/')) {
        const id = path.slice('/files/'.length);
        if (!isUuid(id)) return response('Not found', 404, 'text/plain; charset=utf-8');
        const file = await env.DB.prepare('SELECT f.*, p.status FROM project_files f JOIN projects p ON p.id = f.project_id WHERE f.id = ?').bind(id).first();
        if (!file || (file.status !== 'published' && !admin)) return response('Not found', 404, 'text/plain; charset=utf-8');
        if (!await canViewProject(env.DB, await project(env.DB, file.project_id), session)) return response('Not found', 404, 'text/plain; charset=utf-8');
        const object = await env.MEDIA.get(file.object_key);
        if (!object) return response('Not found', 404, 'text/plain; charset=utf-8');
        const name = file.download_name.replace(/[^A-Za-z0-9._-]/g, '_');
        return new Response(object.body, { status: 200, headers: { ...headers, 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${name}"`, 'Content-Length': String(file.byte_size) } });
      }
      if (!match) return response('Not found', 404, 'text/plain; charset=utf-8');
      if (request.method === 'GET') return await handleGet(env, lang, path, admin, session?.csrf_token, requestUrl.searchParams.get('from'), session);
      if (request.method === 'POST') {
        const accountAction = new RegExp(`^/${lang}/admin/accounts/${ID}/(reset|disable|enable)/$`);
        const requestAction = new RegExp(`^/${lang}/admin/requests/${ID}/(approve|dismiss|revoke)/$`);
        if (path !== `/${lang}/admin/accounts/` && !accountAction.test(path) && !requestAction.test(path)) return message(lang, copy[lang].notFound, 404);
        if (!admin) return message(lang, copy[lang].adminOnly, 403);
        let form;
        try { form = await anonymousForm(request); } catch { return message(lang, copy[lang].invalid, 400); }
        if (!validCsrf(session, form.get('csrf'))) return message(lang, copy[lang].csrf, 403);
        return await handlePost(env, lang, path, form, session.csrf_token);
      }
      return response('Method not allowed', 405, 'text/plain; charset=utf-8');
    } catch (error) {
      console.error(error);
      return response('Server error', 500, 'text/plain; charset=utf-8');
    }
  },
};
