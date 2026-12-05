const privateExperienceKeys = new Set(['ai_rd_lead', 'senior_software_engineer_isoftstone']);
// Keep known projects private even if a later content import loses their job association.
const applicationProjects = new Set([
  '2bb8a5ae-b497-4c45-a279-50ee19109b70', '2b8eb971-4a53-42c9-ab14-7c8cc464add3',
  '43a4da5e-4e57-40e8-be84-4ce80ce29dd3', '62e6cdbd-6489-4f96-aa81-9206a8fee920',
  '996a48dd-8852-4f7c-bd5b-0e36b8d9ac39', '1e6295f5-9be4-4a46-9a39-750ab34f74b0',
  '2e620cce-393f-4d4f-bd53-927a56985c98', '295ed9f8-e686-470a-a8f8-b74762f079ce',
]);
const legacyConfidentialProjects = new Set([
  'd2755fa2-c2e9-4436-af47-460f29b575d8', '72bd06d1-33dc-42c4-a6dc-f2befb8bc4cd',
  'de6f9d07-4e77-4954-b941-e5ff6de00141',
]);

export function requestableProject(item) {
  return Boolean(item && (applicationProjects.has(item.id) || item.experience_keys?.some(key => privateExperienceKeys.has(key))));
}

export function confidentialProject(item) {
  return Boolean(item && (legacyConfidentialProjects.has(item.id) || requestableProject(item)));
}

export async function grantedProjectIds(db, session) {
  if (!session || session.role === 'admin') return new Set();
  const rows = await db.prepare(`SELECT DISTINCT g.project_id FROM project_view_grants g
    JOIN access_requests r ON r.id = g.request_id AND r.status = 'approved'
    JOIN access_request_projects rp ON rp.request_id = g.request_id AND rp.project_id = g.project_id
    JOIN accounts a ON a.id = g.account_id AND a.enabled = 1 AND a.email = r.email
    WHERE g.account_id = ? AND g.revoked_at IS NULL AND g.expires_at > ?`)
    .bind(session.id, Math.floor(Date.now() / 1000)).all();
  return new Set(rows.results.map(row => row.project_id));
}

export async function canViewProject(db, item, session) {
  if (!item) return false;
  if (session?.role === 'admin') return true;
  if (item.status !== 'published') return false;
  if (!confidentialProject(item)) return true;
  return requestableProject(item) && (await grantedProjectIds(db, session)).has(item.id);
}
