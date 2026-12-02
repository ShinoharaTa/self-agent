import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";

/**
 * DB を開くときの busy timeout（ミリ秒）。WAL でも書き手どうしは排他なので、Bot と npm run cc-dry-run などの書き込みが
 * 重なったら、すぐに SQLITE_BUSY を投げずにこの間だけ待つ（#297）
 */
export const DB_BUSY_TIMEOUT_MS = 5000;

/**
 * 失敗したトランザクションの後始末。トランザクションが開いているときだけ ROLLBACK し、ROLLBACK 自体の失敗は握りつぶす。
 * SQLite が自動で rollback した後に ROLLBACK すると「no transaction is active」で投げ、元の例外を上書きするため（#297）
 */
export function rollbackIfOpen(db: DatabaseSync): void {
  if (!db.isTransaction) return;
  try {
    db.exec("ROLLBACK");
  } catch {
    // 元の例外を投げ直すので、ここでは何もしない
  }
}

// MIGRATIONS[i] で user_version を i から i + 1 に上げる。既存の要素は書き換えず、末尾に追加する
export const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE tasks (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    due TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    created_at TEXT NOT NULL,
    completed_at TEXT,
    source_message_id TEXT
  );
  CREATE TABLE channel_sessions (
    key TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE usage_log (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL,
    key TEXT NOT NULL,
    session_id TEXT,
    ok INTEGER NOT NULL,
    duration_ms INTEGER,
    input_tokens INTEGER,
    cache_read_input_tokens INTEGER,
    cache_creation_input_tokens INTEGER
  );
  `,
  // v2: /setup で作ったカテゴリ・チャンネルの ID。1 つ作るごとに保存するので、途中で失敗すると NULL の列が残る
  `
  CREATE TABLE guild_settings (
    guild_id TEXT PRIMARY KEY,
    home_category_id TEXT,
    inbox_channel_id TEXT,
    tasks_channel_id TEXT,
    system_channel_id TEXT,
    home_panel_message_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE state_categories (
    guild_id TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('active', 'waiting', 'done')),
    ordinal INTEGER NOT NULL CHECK (ordinal >= 1),
    category_id TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    PRIMARY KEY (guild_id, state, ordinal)
  );
  `,
  // v3: /new で作ったセッション（1 テキストチャンネル = 1 セッション）。SDK の session_id は channel_sessions のまま
  `
  CREATE TABLE sessions (
    channel_id TEXT PRIMARY KEY,
    guild_id TEXT NOT NULL,
    title TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('active', 'waiting', 'done', 'deleted')),
    category_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_activity_at TEXT NOT NULL,
    waiting_since TEXT,
    closed_at TEXT
  );
  `,
  // v4: /close の要約と確認待ちの下書き（session_report の JSON）。resume できなくなった会話などを次のターンで再開するための種（seed）
  `
  ALTER TABLE sessions ADD COLUMN summary TEXT;
  ALTER TABLE sessions ADD COLUMN close_draft TEXT;
  CREATE TABLE channel_seeds (
    channel_id TEXT PRIMARY KEY,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  `,
  // v5: 同じ SDK セッションでの resume の連続失敗回数（成功・別のセッションに替えたら 0）
  `
  ALTER TABLE channel_sessions ADD COLUMN failure_count INTEGER NOT NULL DEFAULT 0;
  `,
  // v6: そのターンで SDK が会話を要約したか（compaction。compact_boundary を受け取ったら 1）
  `
  ALTER TABLE usage_log ADD COLUMN compacted INTEGER NOT NULL DEFAULT 0;
  `,
  // v7: そのターンのツール呼び出しの回数（失敗した呼び出しを含む。SDK の PostToolUse / PostToolUseFailure で数える）
  `
  ALTER TABLE usage_log ADD COLUMN tool_calls INTEGER NOT NULL DEFAULT 0;
  `,
  // v8: セッションの作られ方（command: /new・ホームパネル、inbox: #inbox の session_open）。session_open の 1 日の上限と間隔を数える
  `
  ALTER TABLE sessions ADD COLUMN origin TEXT NOT NULL DEFAULT 'command' CHECK (origin IN ('command', 'inbox'));
  `,
  // v9: 完了から SELF_AGENT_DELETE_AFTER_DAYS 日経ったときに #system に投稿した削除の確認（投稿済みなら投稿し直さない）と、チャンネルを削除した時刻
  `
  ALTER TABLE sessions ADD COLUMN delete_prompt_message_id TEXT;
  ALTER TABLE sessions ADD COLUMN deleted_at TEXT;
  `,
  // v10: #inbox の会話を切り替えたときに残した要約（date は切り替えた日）と、サーバーごとの最後に切り替えた日（いずれも SELF_AGENT_TZ の日付、YYYY-MM-DD）。
  // usage_log にはターンの最後のステップの入力（input + cache read + cache creation。会話の大きさの目安、失敗したターンは 0）
  `
  CREATE TABLE inbox_summaries (
    id INTEGER PRIMARY KEY,
    guild_id TEXT NOT NULL,
    date TEXT NOT NULL,
    summary TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  ALTER TABLE guild_settings ADD COLUMN inbox_rotated_date TEXT;
  ALTER TABLE usage_log ADD COLUMN context_tokens INTEGER NOT NULL DEFAULT 0;
  `,
  // v11: #inbox の会話を最後に切り替えた時刻（ISO）。切り替えの後のターンだけを見るときの基準（要約のターン自身の記録より後の時刻）
  `
  ALTER TABLE guild_settings ADD COLUMN inbox_rotated_at TEXT;
  `,
  // v12: ナレッジベース（url_key は呼び出し側が正規化した URL。URL 無しのメモは NULL で、UNIQUE は NULL を重複扱いしない）と、
  // その全文検索（FTS5 trigram の外部コンテンツ。kb_entries の変更はトリガーで反映する）。オーナーについての記憶（deleted_at で論理削除）
  `
  CREATE TABLE kb_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    url TEXT,
    url_key TEXT UNIQUE,
    title TEXT NOT NULL,
    summary TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '',
    channel_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE VIRTUAL TABLE kb_fts USING fts5(
    title, summary, body, tags, url,
    content='kb_entries', content_rowid='id', tokenize='trigram'
  );
  CREATE TRIGGER kb_entries_ai AFTER INSERT ON kb_entries BEGIN
    INSERT INTO kb_fts (rowid, title, summary, body, tags, url)
      VALUES (new.id, new.title, new.summary, new.body, new.tags, new.url);
  END;
  CREATE TRIGGER kb_entries_ad AFTER DELETE ON kb_entries BEGIN
    INSERT INTO kb_fts (kb_fts, rowid, title, summary, body, tags, url)
      VALUES ('delete', old.id, old.title, old.summary, old.body, old.tags, old.url);
  END;
  CREATE TRIGGER kb_entries_au AFTER UPDATE ON kb_entries BEGIN
    INSERT INTO kb_fts (kb_fts, rowid, title, summary, body, tags, url)
      VALUES ('delete', old.id, old.title, old.summary, old.body, old.tags, old.url);
    INSERT INTO kb_fts (rowid, title, summary, body, tags, url)
      VALUES (new.id, new.title, new.summary, new.body, new.tags, new.url);
  END;
  CREATE TABLE memories (
    id INTEGER PRIMARY KEY,
    text TEXT NOT NULL,
    channel_id TEXT,
    created_at TEXT NOT NULL,
    deleted_at TEXT
  );
  `,
  // v13: 作って URL で渡すプロジェクト。deleted_at で論理削除し、削除済みの slug も UNIQUE のまま残す（同じ URL が別のものを指さないように）。
  // channel_id は削除されていないものの中で一意（削除した後は同じチャンネルで新しく作れる）
  `
  CREATE TABLE projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
  );
  CREATE UNIQUE INDEX projects_channel_id_active ON projects (channel_id) WHERE deleted_at IS NULL;
  `,
  // v14: #tasks の会話の切り替え。要約がどのチャンネルのものか（'inbox' | 'tasks'。既存の行は #inbox）と、
  // サーバーごとの #tasks を最後に切り替えた時刻（ISO。日付はこの時刻から SELF_AGENT_TZ で求める）
  `
  ALTER TABLE inbox_summaries ADD COLUMN channel_kind TEXT NOT NULL DEFAULT 'inbox';
  ALTER TABLE guild_settings ADD COLUMN tasks_rotated_at TEXT;
  `,
  // v15: /renew でセッションの会話を新しくしたときの要約と時刻（ISO）。resume 失敗の復旧で /close の要約が無ければ使う
  `
  ALTER TABLE sessions ADD COLUMN renewed_summary TEXT;
  ALTER TABLE sessions ADD COLUMN renewed_at TEXT;
  `,
  // v16: リマインドと予約した依頼。rule は繰り返しの形（1 回だけなら NULL）、next_at・snooze_at は UTC の ISO。
  // fire_seq は投稿のたびに 1 増やし、発火とボタンの compare-and-set に使う。物理削除はしない
  `
  CREATE TABLE reminders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('notify', 'prompt')),
    text TEXT NOT NULL,
    task_id INTEGER,
    rule TEXT,
    next_at TEXT,
    snooze_at TEXT,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'fired', 'done', 'cancelled')),
    fire_seq INTEGER NOT NULL DEFAULT 0,
    last_fired_at TEXT,
    last_message_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX reminders_active ON reminders (status, next_at);
  `,
  // v17: ターンの種類（ログ用のラベル。ID は入れない）、出力トークン、キャッシュ作成のうち 1 時間の分、
  // メインループのステップごとのトークン（JSON の配列）。既存の行は NULL
  `
  ALTER TABLE usage_log ADD COLUMN kind TEXT;
  ALTER TABLE usage_log ADD COLUMN output_tokens INTEGER;
  ALTER TABLE usage_log ADD COLUMN cache_creation_1h_tokens INTEGER;
  ALTER TABLE usage_log ADD COLUMN steps TEXT;
  `,
  // v18: 人格（docs/plan/personas.md）。既存の行はすべて既定の人格（'default'）・Claude のもの。
  // セッションの持ち主、SDK セッションのエンジン、usage の人格とエンジン、要約の人格、記憶とナレッジを保存した人格。
  // 入口のチャンネル（#inbox・#tasks。足した人格の #<NAME> は kind 'inbox'）と切り替えの日・時刻は persona_channels に移す
  // （guild_settings の値を既定の人格の行に写し、guild_settings の列は消す。rotated_date は #inbox だけで、#tasks の日付は rotated_at から求める）。
  // チャンネルの持ち主は 1 つなので channel_id は（NULL を除いて）一意
  `
  ALTER TABLE sessions ADD COLUMN persona TEXT NOT NULL DEFAULT 'default';
  ALTER TABLE channel_sessions ADD COLUMN engine TEXT NOT NULL DEFAULT 'claude';
  ALTER TABLE usage_log ADD COLUMN persona TEXT NOT NULL DEFAULT 'default';
  ALTER TABLE usage_log ADD COLUMN engine TEXT NOT NULL DEFAULT 'claude';
  ALTER TABLE inbox_summaries ADD COLUMN persona TEXT NOT NULL DEFAULT 'default';
  ALTER TABLE memories ADD COLUMN created_by TEXT NOT NULL DEFAULT 'default';
  ALTER TABLE kb_entries ADD COLUMN created_by TEXT NOT NULL DEFAULT 'default';
  CREATE TABLE persona_channels (
    guild_id TEXT NOT NULL,
    persona TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('inbox', 'tasks')),
    channel_id TEXT,
    rotated_date TEXT,
    rotated_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (guild_id, persona, kind)
  );
  CREATE UNIQUE INDEX persona_channels_channel_id ON persona_channels (channel_id) WHERE channel_id IS NOT NULL;
  INSERT INTO persona_channels (guild_id, persona, kind, channel_id, rotated_date, rotated_at, created_at, updated_at)
    SELECT guild_id, 'default', 'inbox', inbox_channel_id, inbox_rotated_date, inbox_rotated_at, created_at, updated_at
    FROM guild_settings
    WHERE inbox_channel_id IS NOT NULL OR inbox_rotated_date IS NOT NULL OR inbox_rotated_at IS NOT NULL;
  INSERT INTO persona_channels (guild_id, persona, kind, channel_id, rotated_date, rotated_at, created_at, updated_at)
    SELECT guild_id, 'default', 'tasks', tasks_channel_id, NULL, tasks_rotated_at, created_at, updated_at
    FROM guild_settings
    WHERE tasks_channel_id IS NOT NULL OR tasks_rotated_at IS NOT NULL;
  ALTER TABLE guild_settings DROP COLUMN inbox_channel_id;
  ALTER TABLE guild_settings DROP COLUMN tasks_channel_id;
  ALTER TABLE guild_settings DROP COLUMN inbox_rotated_date;
  ALTER TABLE guild_settings DROP COLUMN inbox_rotated_at;
  ALTER TABLE guild_settings DROP COLUMN tasks_rotated_at;
  `,
  // v19: リマインドの最後の発火のメッセージを出したチャンネル。足した人格の Bot に接続できない回は channel_id を変えずに #tasks・#inbox に出すので、
  // 前の回のボタンを外すときにここを使う。既存の行は NULL（channel_id に出した）
  `
  ALTER TABLE reminders ADD COLUMN last_message_channel_id TEXT;
  `,
  // v20: 定型チャンネル（docs/plan/routines.md）。routines はチャンネルごとの手順・要約・切り替えの日と時刻（channel_id は一意。
  // セッションのチャンネルを定型に変えたもの（origin 'converted'）も sessions とは別の表で、sessions の行は履歴として残す）。routine_records は定型チャンネルの記録（fields は JSON。物理削除せず void）。
  // attachments は受け取った添付の原本（record_id は結びつけた記録）。guild_settings にはカテゴリ「定型」の ID
  `
  CREATE TABLE routines (
    channel_id TEXT PRIMARY KEY,
    guild_id TEXT NOT NULL,
    persona TEXT NOT NULL DEFAULT 'default',
    name TEXT NOT NULL,
    purpose TEXT NOT NULL DEFAULT '',
    instructions TEXT NOT NULL DEFAULT '',
    instructions_rev INTEGER NOT NULL DEFAULT 1,
    seen_rev INTEGER NOT NULL DEFAULT 0,
    summary TEXT,
    rotated_date TEXT,
    rotated_at TEXT,
    state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'archived')),
    origin TEXT NOT NULL DEFAULT 'new' CHECK (origin IN ('new', 'converted')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    archived_at TEXT
  );
  CREATE INDEX routines_guild_state ON routines (guild_id, state);
  CREATE TABLE routine_records (
    id INTEGER PRIMARY KEY,
    channel_id TEXT NOT NULL,
    date TEXT,
    fields TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'void')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX routine_records_channel_date ON routine_records (channel_id, status, date);
  CREATE TABLE attachments (
    id INTEGER PRIMARY KEY,
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    path TEXT NOT NULL,
    content_type TEXT NOT NULL,
    size INTEGER NOT NULL,
    width INTEGER,
    height INTEGER,
    sha256 TEXT NOT NULL,
    record_id INTEGER,
    created_at TEXT NOT NULL,
    deleted_at TEXT
  );
  CREATE INDEX attachments_record_id ON attachments (record_id);
  CREATE INDEX attachments_unlinked ON attachments (created_at) WHERE record_id IS NULL;
  ALTER TABLE guild_settings ADD COLUMN routine_category_id TEXT;
  `,
  // v21: GitHub の通知（docs/plan/github-notifications.md §12）。github_threads はスレッドごとに最後に見た updated_at と初めて見た時刻、
  // github_notifications は 1 件の出来事（thread_id + updated_at で一意。白（drop）も残す）、github_handoffs は Claude Code への送り込みの待ち行列、
  // github_poll_state はポーリングの状態（1 行だけ）。guild_settings には #github の ID
  `
  CREATE TABLE github_threads (
    thread_id TEXT PRIMARY KEY,
    repo TEXT NOT NULL,
    subject_type TEXT NOT NULL,
    number INTEGER,
    last_updated_at TEXT NOT NULL,
    first_seen_at TEXT NOT NULL
  );
  CREATE TABLE github_notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    thread_id TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    reason TEXT NOT NULL,
    level TEXT NOT NULL CHECK (level IN ('red', 'yellow', 'drop')),
    label TEXT NOT NULL,
    actor_login TEXT,
    actor_known INTEGER NOT NULL,
    title TEXT,
    url TEXT,
    repo_private INTEGER NOT NULL,
    handoff_ok INTEGER NOT NULL,
    posted_at TEXT,
    message_id TEXT,
    channel_id TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (thread_id, updated_at)
  );
  CREATE TABLE github_handoffs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    notification_id INTEGER NOT NULL,
    target TEXT NOT NULL CHECK (target IN ('session', 'manager')),
    session_name TEXT,
    state TEXT NOT NULL CHECK (state IN ('queued', 'delivered', 'unconfirmed', 'failed', 'gave_up', 'cancelled')),
    last_pane_state TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE github_poll_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    last_modified TEXT,
    poll_interval_sec INTEGER,
    last_success_at TEXT,
    error_kind TEXT,
    error_since TEXT,
    rate_remaining INTEGER,
    rate_reset_at TEXT,
    baseline_done INTEGER NOT NULL DEFAULT 0
  );
  ALTER TABLE guild_settings ADD COLUMN github_channel_id TEXT;
  `,
  // v22: 作業ジョブ（docs/plan/coding-jobs.md §11）。jobs は 1 ブランチ・1 PR の作業（branch は self-agent/job-<id> をアプリが決める）、
  // job_runs はその 1 回の実行（状態・結果。続きは同じ job に run を足す）。guild_settings には #jobs の ID
  `
  CREATE TABLE jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    repo TEXT NOT NULL,
    base_branch TEXT NOT NULL,
    branch TEXT NOT NULL UNIQUE,
    origin TEXT NOT NULL CHECK (origin IN ('command', 'new_repo', 'github', 'inbox')),
    issue_number INTEGER,
    stacked_on_pr INTEGER,
    pr_number INTEGER,
    pr_url TEXT,
    pushed_sha TEXT,
    state TEXT NOT NULL CHECK (state IN ('open', 'closed')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    closed_at TEXT
  );
  CREATE TABLE job_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER NOT NULL REFERENCES jobs(id),
    kind TEXT NOT NULL CHECK (kind IN ('initial', 'followup')),
    state TEXT NOT NULL CHECK (state IN ('awaiting_confirm', 'queued', 'running', 'held', 'pushed', 'pr_opened', 'failed', 'cancelled')),
    failure TEXT,
    instruction TEXT NOT NULL,
    source_notification_id INTEGER,
    report_channel_id TEXT,
    report_message_id TEXT,
    sdk_session_id TEXT,
    outcome TEXT CHECK (outcome IN ('done', 'cannot')),
    tests TEXT CHECK (tests IN ('passed', 'failed', 'not_run')),
    pr_title TEXT,
    summary TEXT,
    staged_sha TEXT,
    commits INTEGER,
    tool_calls INTEGER,
    kept_dir TEXT,
    created_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT
  );
  ALTER TABLE guild_settings ADD COLUMN jobs_channel_id TEXT;
  `,
  // v23: ゲスト利用の簡易モード（docs/plan/guest-mode.md §4）。guest_channels はゲストのサーバーで答えるチャンネル（disabled_at が NULL なら有効。
  // 物理削除しない）、guest_turns はサーバー・ユーザーごとの 1 日（SELF_AGENT_TZ の YYYY-MM-DD）のターン数
  `
  CREATE TABLE guest_channels (
    guild_id TEXT NOT NULL,
    channel_id TEXT PRIMARY KEY,
    enabled_at TEXT NOT NULL,
    disabled_at TEXT,
    disabled_reason TEXT CHECK (disabled_reason IN ('command', 'left', 'startup')),
    session_started_at TEXT,
    session_turns INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX guest_channels_guild ON guest_channels(guild_id, disabled_at);
  CREATE TABLE guest_turns (
    guild_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    day TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (guild_id, user_id, day)
  );
  `,
  // v24: ゲストのサーバーの許可を env から DB へ（docs/plan/guest-mode.md §4。v3）。guest_guilds はゲスト Bot が参加した（ことのある）サーバーと
  // 許可の状態・定型文の記録、guest_invites は認証コード（sha256 のハッシュだけ）。どちらも物理削除しない。
  // v23 までに有効なチャンネルのあるサーバー（env の許可リストで許可されていたもの）は許可済みとして引き継ぐ
  `
  CREATE TABLE guest_guilds (
    guild_id TEXT PRIMARY KEY,
    joined_at TEXT NOT NULL,
    allowed_at TEXT,
    revoked_at TEXT,
    revoked_reason TEXT CHECK (revoked_reason IN ('revoke', 'left')),
    notice_channel_id TEXT,
    notice_message_id TEXT,
    notice_posted_at TEXT
  );
  CREATE TABLE guest_invites (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    code_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    superseded_at TEXT,
    used_at TEXT,
    used_by_user_id TEXT,
    used_channel_id TEXT
  );
  CREATE INDEX guest_invites_guild ON guest_invites(guild_id, used_at, superseded_at);
  INSERT INTO guest_guilds (guild_id, joined_at, allowed_at)
    SELECT guild_id, MIN(enabled_at), MIN(enabled_at) FROM guest_channels WHERE disabled_at IS NULL GROUP BY guild_id;
  `,
  // v25: Web UI で会話を見るためのターンの記録（docs/plan/web-ui.md §4.2）。1 行はオーナーの発言・返事・知らせ・区切りのどれか。
  // steps は手順の label の JSON 配列、text は 4,000 字で切る。Web UI が有効なときだけ書き、日数で消す
  `
  CREATE TABLE history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    at TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('owner', 'agent', 'notice', 'divider')),
    source TEXT NOT NULL CHECK (source IN ('discord', 'web', 'system')),
    persona TEXT NOT NULL DEFAULT 'default',
    text TEXT NOT NULL,
    outcome TEXT CHECK (outcome IN ('done', 'max_turns', 'aborted', 'failed')),
    steps TEXT,
    tool_calls INTEGER,
    duration_ms INTEGER,
    message_id TEXT
  );
  CREATE INDEX history_channel ON history(channel_id, id);
  CREATE INDEX history_at ON history(at);
  `,
  // v26: #system への知らせの記録（docs/plan/web-ui.md §7.1）。app/system-notice.ts が投稿の前に書き、投稿できたら message_id と posted_at を入れる。
  // 同じサーバー・同じ本文の未投稿の行はやり直しで使い回す（notices_unposted）。日数で消す（未投稿も）
  `
  CREATE TABLE notices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    guild_id TEXT NOT NULL,
    level TEXT NOT NULL CHECK (level IN ('info', 'success', 'warning', 'danger')),
    text TEXT NOT NULL,
    message_id TEXT,
    posted_at TEXT
  );
  CREATE INDEX notices_at ON notices(at);
  CREATE INDEX notices_unposted ON notices(guild_id, text) WHERE posted_at IS NULL;
  `,
  // v27: この機械の Claude Code のセッション（docs/plan/claude-code-sessions.md §9）。cc_sessions は claude agents --json で見たセッションと
  // hook の事象から決めた時刻・判断待ち（last_prompt_text は先頭 200 字）。一覧から消えたら gone_at を入れ、30 日で消す。
  // cc_state は 1 行だけの状態（multiline_ok は CC3 で使う）
  `
  CREATE TABLE cc_sessions (
    session_id TEXT PRIMARY KEY,
    cwd TEXT,
    name TEXT,
    pid INTEGER,
    permission_mode TEXT,
    first_seen_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    gone_at TEXT,
    last_prompt_at TEXT,
    last_prompt_text TEXT,
    last_event TEXT,
    last_event_at TEXT,
    waiting_kind TEXT,
    waiting_since TEXT
  );
  CREATE INDEX cc_sessions_gone ON cc_sessions(gone_at) WHERE gone_at IS NOT NULL;
  CREATE TABLE cc_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    multiline_ok INTEGER NOT NULL DEFAULT 1
  );
  INSERT INTO cc_state (id) VALUES (1);
  `,
  // v28: Claude Code のセッションへの送信（docs/plan/claude-code-sessions.md §3.2・§9）。cc_sends は 1 回の送信（本文は 4,000 字まで）と待ち行列の状態。
  // session_id は送り先（CC4 の起動の最初の指示は後で埋める）、pane_id は届けたときのペイン、last_pane_state は最後に見たペインの状態か送れなかった理由。
  // origin・state の語は後の段（tool・github・start・awaiting_confirm）の分まで入れておく。30 日で消す
  `
  CREATE TABLE cc_sends (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT,
    pane_id TEXT,
    text TEXT NOT NULL,
    origin TEXT NOT NULL CHECK (origin IN ('web', 'tool', 'github', 'start')),
    state TEXT NOT NULL CHECK (state IN ('awaiting_confirm', 'queued', 'delivering', 'delivered', 'unconfirmed', 'failed', 'gave_up', 'cancelled')),
    last_pane_state TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    delivered_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX cc_sends_session ON cc_sends(session_id, id);
  CREATE INDEX cc_sends_state ON cc_sends(state, id);
  CREATE INDEX cc_sends_created ON cc_sends(created_at);
  `,
  // v29: Claude Code のセッションの起動（docs/plan/claude-code-sessions.md §4.2・§9。CC4）。started_by は起動したもの（owner = self-agent の外。
  // web / tool / github は self-agent が起動したもの）、tmux_session は起動のときに付けた tmux のセッション名（表示用。オーナーの hook で変わりうる）、
  // tmux_session_id・start_pane_id は new-session -P で返った $N・%N、trust_pending_at は trust のダイアログの確認待ちに気づいた時刻（消えたら NULL）。
  // waiting_for は claude agents --json の waitingFor（status が waiting のときだけ。v27 で入れるはずだったもの。§2.2）。
  // cc_sends の start_dir は起動の最初の指示（origin start）の起動したディレクトリ（その cwd の claude にだけ結びつける）
  `
  ALTER TABLE cc_sessions ADD COLUMN started_by TEXT NOT NULL DEFAULT 'owner' CHECK (started_by IN ('owner', 'web', 'tool', 'github'));
  ALTER TABLE cc_sessions ADD COLUMN tmux_session TEXT;
  ALTER TABLE cc_sessions ADD COLUMN tmux_session_id TEXT;
  ALTER TABLE cc_sessions ADD COLUMN start_pane_id TEXT;
  ALTER TABLE cc_sessions ADD COLUMN trust_pending_at TEXT;
  ALTER TABLE cc_sessions ADD COLUMN waiting_for TEXT;
  ALTER TABLE cc_sends ADD COLUMN start_dir TEXT;
  `,
  // v30: Claude Code の許可の要求（docs/plan/claude-code-sessions.md §3.4・§9）。id は受け口の受信の連番で、Web（と後の段の Discord）のボタンはこれを指す。
  // request_hash は tool_name と tool_input（JSON）の sha256（表示の照合用）、summary は §3.4 の要約（tool_input の全体は持たない）。
  // 1 セッションに pending は 1 件だけ（部分一意索引）。released は self-agent が保留せず・保留をやめて空の本文を返したもの（停止・1 分 20 件の上限）。
  // state・via の語は後の段（allowed_always・discord）の分まで入れておく。30 日で消す
  `
  CREATE TABLE cc_permissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    request_hash TEXT NOT NULL,
    tool_name TEXT NOT NULL,
    summary TEXT NOT NULL,
    permission_mode TEXT,
    state TEXT NOT NULL CHECK (state IN ('pending', 'allowed', 'allowed_always', 'denied', 'answered_elsewhere', 'expired', 'released')),
    via TEXT CHECK (via IN ('web', 'discord', 'hook', 'status', 'shutdown', 'limit')),
    created_at TEXT NOT NULL,
    resolved_at TEXT
  );
  CREATE UNIQUE INDEX cc_permissions_pending ON cc_permissions(session_id) WHERE state = 'pending';
  CREATE INDEX cc_permissions_session ON cc_permissions(session_id, id);
  CREATE INDEX cc_permissions_created ON cc_permissions(created_at);
  `,
  // v31: 許可の要求の「このセッションでは常に許可」（docs/plan/claude-code-sessions.md §3.4・§9。CC5b）。always_rules は
  // 要求の permission_suggestions のうち cc/permissions.ts の線引きを通った rules の JSON（無ければ NULL = 常に許可は出せない）
  `
  ALTER TABLE cc_permissions ADD COLUMN always_rules TEXT;
  `,
  // v32: 許可の要求と判断待ちの Discord の知らせ（docs/plan/claude-code-sessions.md §5.2・§9。CC5c）。cc_permissions の message_id・
  // message_channel_id は #system に出した 1 通（書き換えてボタンを外すため）、cc_sessions の notified_at は判断待ちを最後に知らせた時刻
  // （待ちごとに 1 回。待ち始めより後なら知らせ済み）
  `
  ALTER TABLE cc_permissions ADD COLUMN message_id TEXT;
  ALTER TABLE cc_permissions ADD COLUMN message_channel_id TEXT;
  ALTER TABLE cc_sessions ADD COLUMN notified_at TEXT;
  `,
  // v33: GitHub の通知の [対応] を Claude Code のセッションへの送信に載せ替える（docs/plan/claude-code-sessions.md §6・§9。CC6）。
  // notification_id は [対応] を押した通知（github_notifications.id。origin github の行だけ）。同じスレッドの二重の押下の判定に使う。
  // github_handoffs は使わない（表は残す）
  `
  ALTER TABLE cc_sends ADD COLUMN notification_id INTEGER;
  CREATE INDEX cc_sends_notification ON cc_sends(notification_id) WHERE notification_id IS NOT NULL;
  `,
  // v34（docs/plan/claude-code-sessions.md §9。CC7）: SDK のエージェントのツール cc_send・cc_start の確認（§5.3）。cc_starts は cc_start の 1 回の
  // 起動の確認（awaiting_confirm → [起動する] で started か failed、[やめる]・10 分の放置で cancelled）と起動したもの（tmux のセッション名・ペイン・最初の指示の送信）。
  // cc_sends の channel_id・message_id は確認を投稿したチャンネルとメッセージ（Discord から頼んだ送信だけ）、cc_sessions の channel_id は最後に頼んだチャンネル
  `
  CREATE TABLE cc_starts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project TEXT NOT NULL,
    title TEXT NOT NULL,
    text TEXT,
    permission_mode TEXT,
    channel_id TEXT NOT NULL,
    message_id TEXT,
    state TEXT NOT NULL CHECK (state IN ('awaiting_confirm', 'started', 'cancelled', 'failed')),
    tmux_session TEXT,
    pane_id TEXT,
    send_id INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX cc_starts_state ON cc_starts(state, id);
  CREATE INDEX cc_starts_created ON cc_starts(created_at);
  ALTER TABLE cc_sends ADD COLUMN channel_id TEXT;
  ALTER TABLE cc_sends ADD COLUMN message_id TEXT;
  ALTER TABLE cc_sessions ADD COLUMN channel_id TEXT;
  `,
  // v35（docs/plan/claude-code-sessions.md §9。CC8）: Claude Code の返事を Discord に戻す（§5.4）。cc_sessions の follow は追いかけ中か、
  // follow_channel_id は返事を出すチャンネル（最後に Discord から頼んだもの）、follow_since は追いかけを始めた時刻、follow_last_stop_at は最後の Stop の時刻、
  // reply_count_day・reply_count はその日（SELF_AGENT_TZ の YYYY-MM-DD）に出した返事の数（1 日の上限）。cc_sends の reply_state は送信に返事が来たかの印
  // （delivered で waiting、最初の Stop で posted か unreadable、24 時間来なければ timed_out）。cc_replies は Stop ごとの 1 行で、本文は持たず
  // sha256 と長さだけ（10 秒以内の同じ本文は skipped）。30 日で消す
  `
  ALTER TABLE cc_sessions ADD COLUMN follow INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE cc_sessions ADD COLUMN follow_channel_id TEXT;
  ALTER TABLE cc_sessions ADD COLUMN follow_since TEXT;
  ALTER TABLE cc_sessions ADD COLUMN follow_last_stop_at TEXT;
  ALTER TABLE cc_sessions ADD COLUMN reply_count_day TEXT;
  ALTER TABLE cc_sessions ADD COLUMN reply_count INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE cc_sends ADD COLUMN reply_state TEXT CHECK (reply_state IN ('waiting', 'posted', 'timed_out', 'unreadable'));
  ALTER TABLE cc_sends ADD COLUMN reply_posted_at TEXT;
  CREATE INDEX cc_sends_reply ON cc_sends(session_id, id) WHERE reply_state = 'waiting';
  CREATE TABLE cc_replies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    received_at TEXT NOT NULL,
    text_hash TEXT NOT NULL,
    text_length INTEGER NOT NULL,
    send_id INTEGER,
    channel_id TEXT NOT NULL,
    message_id TEXT,
    state TEXT NOT NULL CHECK (state IN ('posted', 'failed', 'skipped')),
    created_at TEXT NOT NULL
  );
  CREATE INDEX cc_replies_session ON cc_replies(session_id, received_at);
  CREATE INDEX cc_replies_created ON cc_replies(created_at);
  `,
  // v36（docs/plan/claude-code-channels.md §4。CC10）: Claude Code のセッションに結びつけた Discord のチャンネル。1 セッションに削除されていない
  // チャンネルは 1 つ（サーバーをまたいでも。一意の部分索引）。state は open（カテゴリ「Claude Code」）・resuming（[起動して続ける] の間。CC13）・
  // ended（一覧から消えた。完了カテゴリ）・deleted。previous_session_id は付け替え（CC13）の前の id、delete_prompt_message_id は削除の確認（CC13）。
  // name・cwd は作ったときのチャンネル名（cc-<セッション名>）とセッションのディレクトリ（ローカルの DB だけ）。カテゴリは持たない（再同期は Discord の親を見る）。
  // guild_settings.cc_category_id は /setup が作るカテゴリ「Claude Code」
  `
  CREATE TABLE cc_channels (
    channel_id TEXT PRIMARY KEY,
    guild_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    previous_session_id TEXT,
    name TEXT NOT NULL,
    cwd TEXT,
    state TEXT NOT NULL CHECK (state IN ('open', 'resuming', 'ended', 'deleted')),
    origin TEXT NOT NULL CHECK (origin IN ('web', 'command', 'web_send', 'web_start', 'permission', 'tool_send', 'tool_start', 'github')),
    created_at TEXT NOT NULL,
    ended_at TEXT,
    delete_prompt_message_id TEXT,
    deleted_at TEXT,
    updated_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX cc_channels_session ON cc_channels(session_id) WHERE state <> 'deleted';
  CREATE INDEX cc_channels_guild ON cc_channels(guild_id, state);
  ALTER TABLE guild_settings ADD COLUMN cc_category_id TEXT;
  `,
  // v37（docs/plan/claude-code-channels.md §4。CC11）: cc_sends の origin に discord（Claude Code のチャンネルへのオーナーの発言）を足す。
  // SQLite は CHECK を後から変えられないので表を作り直し、全列と AUTOINCREMENT の番号を写して索引 5 つを同じ定義で作り直す（外部キーは無い）。
  // channel_id・message_id は、確認の投稿（CC7）・オーナーの発言（origin discord）・チャンネルへの写しの投稿（CC11）のチャンネルとメッセージ
  `
  CREATE TABLE cc_sends_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT,
    pane_id TEXT,
    text TEXT NOT NULL,
    origin TEXT NOT NULL CHECK (origin IN ('web', 'tool', 'github', 'start', 'discord')),
    state TEXT NOT NULL CHECK (state IN ('awaiting_confirm', 'queued', 'delivering', 'delivered', 'unconfirmed', 'failed', 'gave_up', 'cancelled')),
    last_pane_state TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    delivered_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    start_dir TEXT,
    notification_id INTEGER,
    channel_id TEXT,
    message_id TEXT,
    reply_state TEXT CHECK (reply_state IN ('waiting', 'posted', 'timed_out', 'unreadable')),
    reply_posted_at TEXT
  );
  INSERT INTO cc_sends_new (id, session_id, pane_id, text, origin, state, last_pane_state, attempts, delivered_at, created_at, updated_at,
      start_dir, notification_id, channel_id, message_id, reply_state, reply_posted_at)
    SELECT id, session_id, pane_id, text, origin, state, last_pane_state, attempts, delivered_at, created_at, updated_at,
      start_dir, notification_id, channel_id, message_id, reply_state, reply_posted_at FROM cc_sends;
  DELETE FROM sqlite_sequence WHERE name = 'cc_sends_new';
  INSERT INTO sqlite_sequence (name, seq) SELECT 'cc_sends_new', seq FROM sqlite_sequence WHERE name = 'cc_sends';
  DROP TABLE cc_sends;
  ALTER TABLE cc_sends_new RENAME TO cc_sends;
  CREATE INDEX cc_sends_session ON cc_sends(session_id, id);
  CREATE INDEX cc_sends_state ON cc_sends(state, id);
  CREATE INDEX cc_sends_created ON cc_sends(created_at);
  CREATE INDEX cc_sends_notification ON cc_sends(notification_id) WHERE notification_id IS NOT NULL;
  CREATE INDEX cc_sends_reply ON cc_sends(session_id, id) WHERE reply_state = 'waiting';
  `,
  // v38: Claude Code の質問（AskUserQuestion。docs/plan/claude-code-questions.md §2.2・§9。Q1）。question_input は AskUserQuestion の
  // tool_input の JSON そのまま（答えの updatedInput の元と表示。32 KB まで。読めない形・大きすぎれば NULL で、今までどおりの許可の要求）。
  // tool_input の全体を持たない決まりは AskUserQuestion だけ例外。answers は返した answers の JSON（答えたときだけ）。CHECK は変えない
  `
  ALTER TABLE cc_permissions ADD COLUMN question_input TEXT;
  ALTER TABLE cc_permissions ADD COLUMN answers TEXT;
  `,
  // v39: Claude Code のチャンネルの origin に question・waiting を足す（docs/plan/claude-code-questions.md §5・§9。Q4）。許可の要求（permission）・
  // 質問（question）・判断待ち（waiting）の知らせのために作ったチャンネル。v37 の cc_sends と同じく表を作り直し、全列を写して索引 2 つを同じ定義で作り直す
  `
  CREATE TABLE cc_channels_new (
    channel_id TEXT PRIMARY KEY,
    guild_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    previous_session_id TEXT,
    name TEXT NOT NULL,
    cwd TEXT,
    state TEXT NOT NULL CHECK (state IN ('open', 'resuming', 'ended', 'deleted')),
    origin TEXT NOT NULL CHECK (origin IN ('web', 'command', 'web_send', 'web_start', 'permission', 'tool_send', 'tool_start', 'github', 'question', 'waiting')),
    created_at TEXT NOT NULL,
    ended_at TEXT,
    delete_prompt_message_id TEXT,
    deleted_at TEXT,
    updated_at TEXT NOT NULL
  );
  INSERT INTO cc_channels_new (channel_id, guild_id, session_id, previous_session_id, name, cwd, state, origin, created_at, ended_at,
      delete_prompt_message_id, deleted_at, updated_at)
    SELECT channel_id, guild_id, session_id, previous_session_id, name, cwd, state, origin, created_at, ended_at,
      delete_prompt_message_id, deleted_at, updated_at FROM cc_channels;
  DROP TABLE cc_channels;
  ALTER TABLE cc_channels_new RENAME TO cc_channels;
  CREATE UNIQUE INDEX cc_channels_session ON cc_channels(session_id) WHERE state <> 'deleted';
  CREATE INDEX cc_channels_guild ON cc_channels(guild_id, state);
  `,
  // v40（docs/plan/unify.md §6.1。U1a）: プロジェクトのセッション。sessions.project_dir は SELF_AGENT_WORKSPACE_DIR の直下の名前（NULL = 軽いモード）、
  // permission_mode はそのセッションの許可のモード（default / acceptEdits / plan）。cc_permissions に origin（hook = Claude Code の hook の受け口、
  // sdk = プロジェクトのセッションの canUseTool）と via の abort（ターンの中断で保留をやめた）を足す。v37 と同じく表を作り直し、全列と
  // AUTOINCREMENT の番号を写して索引 3 つを同じ定義で作り直す（外部キーは無い）
  `
  ALTER TABLE sessions ADD COLUMN project_dir TEXT;
  ALTER TABLE sessions ADD COLUMN permission_mode TEXT NOT NULL DEFAULT 'default';
  CREATE TABLE cc_permissions_new (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    request_hash TEXT NOT NULL,
    tool_name TEXT NOT NULL,
    summary TEXT NOT NULL,
    permission_mode TEXT,
    state TEXT NOT NULL CHECK (state IN ('pending', 'allowed', 'allowed_always', 'denied', 'answered_elsewhere', 'expired', 'released')),
    via TEXT CHECK (via IN ('web', 'discord', 'hook', 'status', 'shutdown', 'limit', 'abort')),
    created_at TEXT NOT NULL,
    resolved_at TEXT,
    always_rules TEXT,
    message_id TEXT,
    message_channel_id TEXT,
    question_input TEXT,
    answers TEXT,
    origin TEXT NOT NULL DEFAULT 'hook' CHECK (origin IN ('hook', 'sdk'))
  );
  INSERT INTO cc_permissions_new (id, session_id, request_hash, tool_name, summary, permission_mode, state, via, created_at, resolved_at,
      always_rules, message_id, message_channel_id, question_input, answers)
    SELECT id, session_id, request_hash, tool_name, summary, permission_mode, state, via, created_at, resolved_at,
      always_rules, message_id, message_channel_id, question_input, answers FROM cc_permissions;
  DELETE FROM sqlite_sequence WHERE name = 'cc_permissions_new';
  INSERT INTO sqlite_sequence (name, seq) SELECT 'cc_permissions_new', seq FROM sqlite_sequence WHERE name = 'cc_permissions';
  DROP TABLE cc_permissions;
  ALTER TABLE cc_permissions_new RENAME TO cc_permissions;
  CREATE UNIQUE INDEX cc_permissions_pending ON cc_permissions(session_id) WHERE state = 'pending';
  CREATE INDEX cc_permissions_session ON cc_permissions(session_id, id);
  CREATE INDEX cc_permissions_created ON cc_permissions(created_at);
  `,
  // v41（#303）: usage_log の時刻の索引（/usage・/api/usage の日ごとの集計と prune が at で絞るため）
  `
  CREATE INDEX IF NOT EXISTS usage_log_at ON usage_log(at);
  `,
  // v42（#364。docs/plan/web-ui-v3.md §6.3）: 話題の場所の付け替えの記録（1 回 1 行）。running は 1 チャンネルに 1 行（二重の要求を止める）。
  // from_dir は前の project_dir（NULL = 場所なし）、note は引き継いだ要点の全文。proposed・cancelled と by の right_hand は M6 が使う
  `
  CREATE TABLE topic_moves (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    channel_id TEXT NOT NULL,
    from_dir TEXT,
    to_dir TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('proposed', 'running', 'done', 'cancelled', 'failed')),
    by TEXT NOT NULL CHECK (by IN ('web', 'discord', 'right_hand')),
    note TEXT,
    created_at TEXT NOT NULL,
    done_at TEXT
  );
  CREATE UNIQUE INDEX topic_moves_running ON topic_moves(channel_id) WHERE state = 'running';
  CREATE INDEX topic_moves_channel ON topic_moves(channel_id, id);
  `,
  // v43（#369。docs/plan/web-ui-v3.md §4・§6.3）: 右腕の確認（proposed）の投稿の ID と、1 チャンネルに 1 行の索引
  `
  ALTER TABLE topic_moves ADD COLUMN message_id TEXT;
  CREATE UNIQUE INDEX topic_moves_proposed ON topic_moves(channel_id) WHERE state = 'proposed';
  `,
  // v44（#378。docs/plan/web-ui-v3.md §3.3）: 既読。会話（チャンネル）ごとに、読んだ最後の history.id。
  // 大きい方だけを採る（TopicReadStore.advance）。行が無ければ 0（何も読んでいない）
  `
  CREATE TABLE topic_reads (
    channel_id TEXT PRIMARY KEY,
    last_read_id INTEGER NOT NULL CHECK (last_read_id >= 1),
    updated_at TEXT NOT NULL
  );
  `,
  // v45（docs/plan/takeover.md §3.9・§5 の H1a。#341）: 取り込み。同じ session_id で確認待ち・実行中は 1 つ（cc_takeovers_active）。
  // confirm_channel_id は確認を出した Discord のチャンネル、target_channel_id は行き先の新しいチャンネル（1 つの行だけ。cc_takeovers_target）。
  // 本文は置かない。sessions・cc_channels・cc_sessions の定義は変えない
  `
  CREATE TABLE cc_takeovers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('alive','ended')),
    project TEXT NOT NULL,
    guild_id TEXT NOT NULL,
    entry TEXT NOT NULL CHECK (entry IN ('discord','web')),
    confirm_channel_id TEXT,
    confirm_message_id TEXT,
    target_channel_id TEXT,
    state TEXT NOT NULL CHECK (state IN ('awaiting_confirm','running','done','failed','cancelled')),
    step TEXT CHECK (step IN ('check','channel','term','copy','commit')),
    failure TEXT,
    permission_mode TEXT NOT NULL CHECK (permission_mode IN ('default','acceptEdits','plan')),
    terminal_mode TEXT,
    interrupted INTEGER NOT NULL DEFAULT 0,
    note_pending INTEGER NOT NULL DEFAULT 0,
    effects_at TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, finished_at TEXT,
    CHECK ((entry = 'discord') = (confirm_channel_id IS NOT NULL)),
    CHECK (confirm_message_id IS NULL OR confirm_channel_id IS NOT NULL),
    CHECK (state <> 'done' OR target_channel_id IS NOT NULL)
  );
  CREATE UNIQUE INDEX cc_takeovers_active ON cc_takeovers(session_id) WHERE state IN ('awaiting_confirm','running');
  CREATE UNIQUE INDEX cc_takeovers_target ON cc_takeovers(target_channel_id) WHERE target_channel_id IS NOT NULL;
  `,
  // v46（docs/plan/terminal-handover.md §3.2。#428 の H5）: GitHub の［対応］で作った話題。スレッド → 話題のチャンネル（同じスレッドは新しい行が勝つ）。
  // 本文・題名・リポジトリ名は置かない。github_handoffs（v21 の古い表）とは別の表。ほかの表は変えない
  `
  CREATE TABLE github_topics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    notification_id INTEGER NOT NULL,
    thread_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX github_topics_thread ON github_topics(thread_id, id);
  `,
  // v47（docs/plan/models.md §4。#451）: 話題のモデル。sessions.model は完全な ID（NULL = 全体の既定に従う。今ある行は NULL）。
  // place_settings は場所（general か p:<名前>）ごとの担当の表示名と既定のモデル（agent/models.ts の key）。usage_log.model は実際に渡したモデルの ID
  `
  ALTER TABLE sessions ADD COLUMN model TEXT;
  CREATE TABLE place_settings (
    place TEXT PRIMARY KEY,
    label TEXT,
    model TEXT,
    updated_at TEXT NOT NULL
  );
  ALTER TABLE usage_log ADD COLUMN model TEXT;
  `,
  // v48（#507）: 話題のピン留め。会話（チャンネル）ごとに 1 行で、position の小さい順に並べる（TopicPinStore）。
  // 上限は API が見る。完了・削除で行は消さない（GET /api/topics の pins に出ないだけ）。ほかの表は変えない
  `
  CREATE TABLE topic_pins (
    channel_id TEXT PRIMARY KEY,
    position INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );
  `,
  // v49（#530。docs/plan/personas-web-antigravity.md §3.1・§3.2 の WP1）: 話題と入口の場所。place は discord（Discord のチャンネル）か
  // local（Web だけの人格の、Discord に何も作らない場所）。今ある行はすべて discord。local_ids はローカルの番号を作る連番
  // （store/local-places.ts の LocalIdStore。番号を取ったら行は消し、AUTOINCREMENT の番号だけを残す）。ほかの表は変えない
  `
  ALTER TABLE sessions ADD COLUMN place TEXT NOT NULL DEFAULT 'discord' CHECK (place IN ('discord', 'local'));
  ALTER TABLE persona_channels ADD COLUMN place TEXT NOT NULL DEFAULT 'discord' CHECK (place IN ('discord', 'local'));
  CREATE TABLE local_ids (
    id INTEGER PRIMARY KEY AUTOINCREMENT
  );
  `,
  // v50（#483。docs/plan/rate-limit-retry.md §4.3 の PR-2a）: 利用枠の上限で止まり、解けたら自動でやり直す会話の予約（store/limit-retries.ts）。
  // 1 チャンネル 1 行で、待っている行だけを置く。時刻は UTC の ISO。stopped_at は最初に止まった時刻（順番の元）、attempts は放った回数（0〜2）、
  // request_text は止まった依頼の本文の先頭 1,000 字。ほかの表は変えない
  `
  CREATE TABLE limit_retries (
    channel_id TEXT PRIMARY KEY,
    guild_id TEXT NOT NULL,
    stopped_at TEXT NOT NULL,
    resets_at TEXT NOT NULL,
    limit_type TEXT,
    due_at TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 2),
    request_text TEXT NOT NULL
  );
  CREATE INDEX limit_retries_due ON limit_retries(due_at);
  `,
];

function userVersion(db: DatabaseSync): number {
  const row = db.prepare("PRAGMA user_version").get();
  return Number(row?.user_version ?? 0);
}

function migrate(db: DatabaseSync): void {
  const current = userVersion(db);
  if (current > MIGRATIONS.length) {
    throw new Error(`DB のスキーマ (v${current}) がこのバージョンより新しいため開けません`);
  }
  for (let version = current; version < MIGRATIONS.length; version++) {
    db.exec("BEGIN");
    try {
      db.exec(MIGRATIONS[version]!);
      db.exec(`PRAGMA user_version = ${version + 1}`);
      db.exec("COMMIT");
    } catch (error) {
      rollbackIfOpen(db);
      throw error;
    }
  }
}

/** 移行する前の控えの場所（`<dataDir>/self-agent.db.v<移行前の版>.bak`） */
export function backupPath(path: string, version: number): string {
  return `${path}.v${version}.bak`;
}

/**
 * openDb で移行する（今の user_version が 1 以上で最新より古い）DB なら、先に node:sqlite の backup() で控えを取る（権限 600）。
 * 同じ版の控えが既にあれば上書きせずにそれを使う。控えを取れなければ例外（移行しない）。log にはパスを出さない。
 * backup() は非同期なので openDb（同期）の中ではなく、openDb の前に呼ぶ
 */
export async function backupBeforeMigration(path: string, log: (message: string) => void): Promise<void> {
  if (!existsSync(path)) return;
  const db = new DatabaseSync(path, { timeout: DB_BUSY_TIMEOUT_MS });
  try {
    const version = userVersion(db);
    if (version === 0 || version >= MIGRATIONS.length) return;
    const target = backupPath(path, version);
    if (existsSync(target)) {
      log(`DB を移行する前の控え（v${version}）は既にあるので、取り直しません。既にある控えを使います（古い可能性があります）`);
      return;
    }
    // 書きかけの控えを target の名前で残さないよう、一時ファイル（先に 600 で作る）に取ってから名前を変える
    const temp = `${target}.tmp`;
    rmSync(temp, { force: true });
    writeFileSync(temp, "", { mode: 0o600 });
    await backup(db, temp);
    renameSync(temp, target);
    log(`DB を移行する前に控えを取りました（v${version}）`);
  } finally {
    db.close();
  }
}

export function openDb(path: string): DatabaseSync {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path, { timeout: DB_BUSY_TIMEOUT_MS });
  db.exec("PRAGMA journal_mode=WAL");
  migrate(db);
  return db;
}
