CREATE TABLE access_request_projects (
  request_id TEXT NOT NULL REFERENCES access_requests(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  PRIMARY KEY (request_id, project_id)
);

CREATE TABLE project_view_grants (
  request_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  approved_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  PRIMARY KEY (request_id, project_id),
  FOREIGN KEY (request_id, project_id) REFERENCES access_request_projects(request_id, project_id) ON DELETE CASCADE,
  CHECK (expires_at > approved_at)
);
CREATE INDEX project_view_grants_account ON project_view_grants(account_id, project_id, expires_at);
