-- SQLite schema for Mike (migrated from Supabase PostgreSQL)
-- Run once on startup via initSchema(); safe to re-run (IF NOT EXISTS).

-- Users table (replaces Supabase auth.users)
CREATE TABLE IF NOT EXISTS "users" (
  "id"         TEXT PRIMARY KEY,
  "email"      TEXT NOT NULL UNIQUE,
  "password"   TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (datetime('now')),
  "updated_at" TEXT NOT NULL DEFAULT (datetime('now'))
);

-- User profiles
CREATE TABLE IF NOT EXISTS "user_profiles" (
  "id"                    TEXT PRIMARY KEY,
  "user_id"               TEXT NOT NULL UNIQUE REFERENCES "users"("id") ON DELETE CASCADE,
  "display_name"          TEXT,
  "organisation"          TEXT,
  "tier"                  TEXT NOT NULL DEFAULT 'Free',
  "message_credits_used"  INTEGER NOT NULL DEFAULT 0,
  "credits_reset_date"    TEXT NOT NULL DEFAULT (datetime('now', '+30 days')),
  "tabular_model"         TEXT NOT NULL DEFAULT '',
  "created_at"            TEXT NOT NULL DEFAULT (datetime('now')),
  "updated_at"            TEXT NOT NULL DEFAULT (datetime('now'))
);

-- User API keys (encrypted)
CREATE TABLE IF NOT EXISTS "user_api_keys" (
  "id"            TEXT PRIMARY KEY,
  "user_id"       TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "provider"      TEXT NOT NULL,
  "encrypted_key" TEXT NOT NULL,
  "iv"            TEXT NOT NULL,
  "auth_tag"      TEXT NOT NULL,
  "created_at"    TEXT NOT NULL DEFAULT (datetime('now')),
  "updated_at"    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE("user_id", "provider")
);

-- Projects
CREATE TABLE IF NOT EXISTS "projects" (
  "id"          TEXT PRIMARY KEY,
  "user_id"     TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "name"        TEXT NOT NULL,
  "cm_number"   TEXT,
  "visibility"  TEXT NOT NULL DEFAULT 'private',
  "shared_with" TEXT NOT NULL DEFAULT '[]',  -- JSON array of emails
  "created_at"  TEXT NOT NULL DEFAULT (datetime('now')),
  "updated_at"  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_projects_user_id ON "projects"("user_id");

-- Project subfolders
CREATE TABLE IF NOT EXISTS "project_subfolders" (
  "id"               TEXT PRIMARY KEY,
  "project_id"       TEXT NOT NULL REFERENCES "projects"("id") ON DELETE CASCADE,
  "user_id"          TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "name"             TEXT NOT NULL,
  "parent_folder_id" TEXT REFERENCES "project_subfolders"("id") ON DELETE CASCADE,
  "created_at"       TEXT NOT NULL DEFAULT (datetime('now')),
  "updated_at"       TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_subfolders_project_id ON "project_subfolders"("project_id");

-- Documents
CREATE TABLE IF NOT EXISTS "documents" (
  "id"                 TEXT PRIMARY KEY,
  "project_id"         TEXT REFERENCES "projects"("id") ON DELETE SET NULL,
  "user_id"            TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "filename"           TEXT NOT NULL,
  "file_type"          TEXT,
  "size_bytes"         INTEGER,
  "page_count"         INTEGER,
  "structure_tree"     TEXT,  -- JSON
  "status"             TEXT NOT NULL DEFAULT 'ready',
  "folder_id"          TEXT REFERENCES "project_subfolders"("id") ON DELETE SET NULL,
  "current_version_id" TEXT,
  "created_at"         TEXT NOT NULL DEFAULT (datetime('now')),
  "updated_at"         TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_documents_user_id ON "documents"("user_id");
CREATE INDEX IF NOT EXISTS idx_documents_project_id ON "documents"("project_id");

-- Document versions
CREATE TABLE IF NOT EXISTS "document_versions" (
  "id"               TEXT PRIMARY KEY,
  "document_id"      TEXT NOT NULL REFERENCES "documents"("id") ON DELETE CASCADE,
  "storage_path"     TEXT,
  "pdf_storage_path" TEXT,
  "source"           TEXT NOT NULL DEFAULT 'upload',
  "version_number"   INTEGER,
  "display_name"     TEXT,
  "created_at"       TEXT NOT NULL DEFAULT (datetime('now')),
  "updated_at"       TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_doc_versions_document_id ON "document_versions"("document_id");

-- Document edits
CREATE TABLE IF NOT EXISTS "document_edits" (
  "id"              TEXT PRIMARY KEY,
  "document_id"     TEXT NOT NULL REFERENCES "documents"("id") ON DELETE CASCADE,
  "chat_message_id" TEXT,
  "version_id"      TEXT REFERENCES "document_versions"("id") ON DELETE SET NULL,
  "change_id"       TEXT,
  "deleted_text"    TEXT,
  "inserted_text"   TEXT,
  "context_before"  TEXT,
  "context_after"   TEXT,
  "status"          TEXT NOT NULL DEFAULT 'pending',
  "created_at"      TEXT NOT NULL DEFAULT (datetime('now')),
  "updated_at"      TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_doc_edits_document_id ON "document_edits"("document_id");

-- Chats
CREATE TABLE IF NOT EXISTS "chats" (
  "id"         TEXT PRIMARY KEY,
  "project_id" TEXT REFERENCES "projects"("id") ON DELETE CASCADE,
  "user_id"    TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "title"      TEXT,
  "created_at" TEXT NOT NULL DEFAULT (datetime('now')),
  "updated_at" TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_chats_user_id ON "chats"("user_id");
CREATE INDEX IF NOT EXISTS idx_chats_project_id ON "chats"("project_id");

-- Chat messages
CREATE TABLE IF NOT EXISTS "chat_messages" (
  "id"          TEXT PRIMARY KEY,
  "chat_id"     TEXT NOT NULL REFERENCES "chats"("id") ON DELETE CASCADE,
  "role"        TEXT NOT NULL,
  "content"     TEXT,  -- JSON for assistant messages
  "files"       TEXT,  -- JSON array
  "annotations" TEXT,  -- JSON array
  "created_at"  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_chat_id ON "chat_messages"("chat_id");

-- Tabular reviews
CREATE TABLE IF NOT EXISTS "tabular_reviews" (
  "id"             TEXT PRIMARY KEY,
  "project_id"     TEXT REFERENCES "projects"("id") ON DELETE SET NULL,
  "user_id"        TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "title"          TEXT,
  "columns_config" TEXT NOT NULL DEFAULT '[]',  -- JSON array
  "workflow_id"    TEXT,
  "practice"       TEXT,
  "shared_with"    TEXT NOT NULL DEFAULT '[]',  -- JSON array of emails
  "created_at"     TEXT NOT NULL DEFAULT (datetime('now')),
  "updated_at"     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_tabular_reviews_user_id ON "tabular_reviews"("user_id");

-- Tabular cells
CREATE TABLE IF NOT EXISTS "tabular_cells" (
  "id"           TEXT PRIMARY KEY,
  "review_id"    TEXT NOT NULL REFERENCES "tabular_reviews"("id") ON DELETE CASCADE,
  "document_id"  TEXT NOT NULL REFERENCES "documents"("id") ON DELETE CASCADE,
  "column_index" INTEGER NOT NULL,
  "content"      TEXT,
  "citations"    TEXT,  -- JSON array
  "status"       TEXT NOT NULL DEFAULT 'pending',
  "created_at"   TEXT NOT NULL DEFAULT (datetime('now')),
  "updated_at"   TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE("review_id", "document_id", "column_index")
);

CREATE INDEX IF NOT EXISTS idx_tabular_cells_review_id ON "tabular_cells"("review_id");

-- Tabular review chats
CREATE TABLE IF NOT EXISTS "tabular_review_chats" (
  "id"         TEXT PRIMARY KEY,
  "review_id"  TEXT NOT NULL REFERENCES "tabular_reviews"("id") ON DELETE CASCADE,
  "user_id"    TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "title"      TEXT,
  "created_at" TEXT NOT NULL DEFAULT (datetime('now')),
  "updated_at" TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_tr_chats_review_id ON "tabular_review_chats"("review_id");

-- Tabular review chat messages
CREATE TABLE IF NOT EXISTS "tabular_review_chat_messages" (
  "id"          TEXT PRIMARY KEY,
  "chat_id"     TEXT NOT NULL REFERENCES "tabular_review_chats"("id") ON DELETE CASCADE,
  "role"        TEXT NOT NULL,
  "content"     TEXT,  -- JSON
  "annotations" TEXT,  -- JSON array
  "created_at"  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_tr_chat_messages_chat_id ON "tabular_review_chat_messages"("chat_id");

-- Workflows
CREATE TABLE IF NOT EXISTS "workflows" (
  "id"             TEXT PRIMARY KEY,
  "user_id"        TEXT REFERENCES "users"("id") ON DELETE CASCADE,
  "title"          TEXT NOT NULL,
  "type"           TEXT NOT NULL DEFAULT 'assistant',
  "prompt_md"      TEXT,
  "columns_config" TEXT,  -- JSON array
  "practice"       TEXT,
  "is_system"      INTEGER NOT NULL DEFAULT 0,  -- boolean
  "created_at"     TEXT NOT NULL DEFAULT (datetime('now')),
  "updated_at"     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_workflows_user_id ON "workflows"("user_id");

-- Hidden workflows (user's dismissed list)
CREATE TABLE IF NOT EXISTS "hidden_workflows" (
  "id"          TEXT PRIMARY KEY,
  "user_id"     TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "workflow_id" TEXT NOT NULL REFERENCES "workflows"("id") ON DELETE CASCADE,
  "created_at"  TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE("user_id", "workflow_id")
);

-- Workflow shares
CREATE TABLE IF NOT EXISTS "workflow_shares" (
  "id"                  TEXT PRIMARY KEY,
  "workflow_id"         TEXT NOT NULL REFERENCES "workflows"("id") ON DELETE CASCADE,
  "shared_by_user_id"   TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "shared_with_email"   TEXT NOT NULL,
  "allow_edit"          INTEGER NOT NULL DEFAULT 0,  -- boolean
  "created_at"          TEXT NOT NULL DEFAULT (datetime('now')),
  "updated_at"          TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_workflow_shares_workflow_id ON "workflow_shares"("workflow_id");

-- Download tokens (for time-limited download links)
CREATE TABLE IF NOT EXISTS "download_tokens" (
  "token"      TEXT PRIMARY KEY,
  "user_id"    TEXT NOT NULL,
  "doc_id"     TEXT NOT NULL,
  "version_id" TEXT,
  "expires_at" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (datetime('now'))
);
