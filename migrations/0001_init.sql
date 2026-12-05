CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY,
  group_name TEXT NOT NULL,
  version_number INTEGER NOT NULL,
  original_name TEXT NOT NULL,
  remark TEXT NOT NULL DEFAULT '',
  r2_key TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  size_bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_files_group_version ON files(group_name, version_number DESC);
CREATE INDEX IF NOT EXISTS idx_files_created_at ON files(created_at DESC);
