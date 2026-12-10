import { migrationRunner } from '@forge/sql';

const migrations = migrationRunner
  .enqueue('v001_asset', `CREATE TABLE IF NOT EXISTS asset (
    id VARCHAR(64) PRIMARY KEY, issue_key VARCHAR(64) NOT NULL, project_id VARCHAR(64) NOT NULL,
    title VARCHAR(255) NOT NULL, created_at VARCHAR(24) NOT NULL, demo BOOLEAN NOT NULL,
    jira_url VARCHAR(255) NOT NULL, INDEX by_project (project_id, id), INDEX demo_assets (demo, id)
  )`)
  .enqueue('v002_version', `CREATE TABLE IF NOT EXISTS version (
    asset_id VARCHAR(64) NOT NULL, id VARCHAR(255) NOT NULL, position INT NOT NULL,
    label VARCHAR(255) NOT NULL, source_kind VARCHAR(16) NOT NULL, ref VARCHAR(512) NOT NULL,
    fps DOUBLE NOT NULL, duration_ms DOUBLE NOT NULL, drop_frame BOOLEAN NOT NULL,
    PRIMARY KEY (asset_id, id), UNIQUE KEY cut_position (asset_id, position)
  )`)
  .enqueue('v003_note', `CREATE TABLE IF NOT EXISTS note (
    asset_id VARCHAR(64) NOT NULL, id VARCHAR(255) NOT NULL, version_id VARCHAR(255) NOT NULL,
    subtask_id VARCHAR(64), subtask_key VARCHAR(64), snapshot_id VARCHAR(64), parent_note_id VARCHAR(255),
    t_in_ms DOUBLE NOT NULL, t_out_ms DOUBLE NOT NULL, frame INT UNSIGNED NOT NULL,
    region_json JSON NOT NULL, shape_json JSON NOT NULL, body TEXT NOT NULL,
    priority VARCHAR(2) NOT NULL, category VARCHAR(16) NOT NULL, status VARCHAR(16) NOT NULL,
    author_account_id VARCHAR(255), created_at VARCHAR(24) NOT NULL, history_json JSON NOT NULL,
    PRIMARY KEY (asset_id, id), INDEX cut_notes (asset_id, version_id, frame),
    INDEX note_author (author_account_id, created_at)
  )`)
  .enqueue('v004_reply', `CREATE TABLE IF NOT EXISTS reply (
    asset_id VARCHAR(64) NOT NULL, note_id VARCHAR(255) NOT NULL, id VARCHAR(255) NOT NULL,
    body TEXT NOT NULL, author_account_id VARCHAR(255), created_at VARCHAR(24) NOT NULL,
    PRIMARY KEY (asset_id, note_id, id), INDEX reply_author (author_account_id, created_at)
  )`)
  .enqueue('v005_audit', `CREATE TABLE IF NOT EXISTS audit (
    id VARCHAR(64) PRIMARY KEY, asset_id VARCHAR(64) NOT NULL, note_id VARCHAR(255) NOT NULL,
    event_type VARCHAR(32) NOT NULL, detail_json JSON NOT NULL, created_at VARCHAR(24) NOT NULL
  )`)
  .enqueue('v006_operation', `CREATE TABLE IF NOT EXISTS operation_lock (
    id VARCHAR(255) PRIMARY KEY, token VARCHAR(36) NOT NULL, expires_at BIGINT NOT NULL
  )`)
  .enqueue('v007_jira_create', `CREATE TABLE IF NOT EXISTS jira_create (
    id VARCHAR(255) PRIMARY KEY, issue_id VARCHAR(64), issue_key VARCHAR(64), attempted_at BIGINT NOT NULL
  )`)
  .enqueue('v008_privacy_report', `CREATE TABLE IF NOT EXISTS privacy_report (
    account_id VARCHAR(255) PRIMARY KEY, report_after BIGINT NOT NULL
  )`)
  .enqueue('v009_graph_connection', `CREATE TABLE IF NOT EXISTS graph_connection (
    id VARCHAR(255) PRIMARY KEY, updated_at BIGINT NOT NULL
  )`)
  .enqueue('v010_demo_ready', 'ALTER TABLE asset ADD COLUMN IF NOT EXISTS demo_ready BOOLEAN NOT NULL DEFAULT FALSE')
  .enqueue('v011_cut_changes', 'ALTER TABLE version ADD COLUMN IF NOT EXISTS change_windows JSON')
  .enqueue('v012_cut_captions', 'ALTER TABLE version ADD COLUMN IF NOT EXISTS captions_vtt TEXT')
  .enqueue('v013_sign_off', `CREATE TABLE IF NOT EXISTS sign_off (
    asset_id VARCHAR(64) NOT NULL, version_id VARCHAR(255) NOT NULL, identity VARCHAR(255) NOT NULL,
    account_id VARCHAR(255), signed_at VARCHAR(24) NOT NULL, PRIMARY KEY (asset_id, version_id),
    INDEX sign_off_reviewer (account_id, signed_at)
  )`)
  .enqueue('v014_cut_sha256', 'ALTER TABLE version ADD COLUMN IF NOT EXISTS sha256 VARCHAR(64)')
  .enqueue('v015_cut_width', 'ALTER TABLE version ADD COLUMN IF NOT EXISTS width INT')
  .enqueue('v016_cut_height', 'ALTER TABLE version ADD COLUMN IF NOT EXISTS height INT')
  .enqueue('v017_role_policy', 'ALTER TABLE asset ADD COLUMN IF NOT EXISTS role_policy JSON')
  .enqueue('v018_role_signatures', `CREATE TABLE IF NOT EXISTS role_signature (
    asset_id VARCHAR(64) NOT NULL, version_id VARCHAR(255) NOT NULL, role_id VARCHAR(64) NOT NULL,
    role_name VARCHAR(80) NOT NULL, identity VARCHAR(255) NOT NULL, account_id VARCHAR(255),
    signed_at VARCHAR(24) NOT NULL, PRIMARY KEY (asset_id, version_id, role_id),
    INDEX role_signer (account_id, signed_at)
  )`)
  .enqueue('v019_note_tracking', 'ALTER TABLE note ADD COLUMN IF NOT EXISTS jira_tracking VARCHAR(16)')
  .enqueue('v020_review_owner', 'ALTER TABLE asset ADD COLUMN IF NOT EXISTS owner_account_id VARCHAR(255)')
  .enqueue('v021_role_subject', `CREATE TABLE IF NOT EXISTS role_subject (
    asset_id VARCHAR(64) NOT NULL, account_id VARCHAR(255) NOT NULL, created_at VARCHAR(24) NOT NULL,
    PRIMARY KEY (asset_id, account_id)
  )`)
  .enqueue('v022_jira_create_marker', 'ALTER TABLE jira_create ADD COLUMN IF NOT EXISTS marker VARCHAR(64)')
  .enqueue('v023_note_status_event', 'ALTER TABLE note ADD COLUMN IF NOT EXISTS jira_status_event VARCHAR(32)')
  .enqueue('v024_note_subtask_index', 'CREATE INDEX IF NOT EXISTS note_subtask ON note (subtask_id)');

export async function migrate() {
  return migrations.run();
}
