// 配線だけ: config → store → runner → gateway → handler
import { mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DiskQuota, pruneWorkDir } from "./agent/disk.ts";
import { pruneProjectTrash } from "./agent/project-files.ts";
import {
  defaultSandboxHost,
  ensureCwdDir,
  ensureGuestConfigDir,
  sandboxPlacesOf,
  projectDirNameFor,
} from "./agent/query-options.ts";
import { checkSandbox, missingSandboxBinaries, shellPath } from "./agent/sandbox-check.ts";
import { WEB_TEMPLATE_DIR } from "./agent/scaffold.ts";
import type { AgentRunner, RunContext } from "./agent/runner.ts";
import { SdkAgentRunner } from "./agent/sdk-runner.ts";
import {
  createPermissionBridge,
  createPermissionPoster,
  denyAllPermissions,
  questionPlacesByOrigin,
  resolvedMessageByOrigin,
} from "./agent/permission-bridge.ts";
import { createProjectProfile } from "./agent/project-profile.ts";
import { checkSharedLinks } from "./agent/unify-setup-check.ts";
import { checkSessionProject, createTopicChannel, placeAssigneeOf, type ProjectSessionGate, resolveTopicModel, startTopic } from "./app/session-ops.ts";
import { personaSystemPrompts, TAKEOVER_NOTE } from "./agent/system-prompt.ts";
import { createTaskMcpServer } from "./agent/tools.ts";
import { createChannelResolver, logUnconfiguredGuilds } from "./app/access.ts";
import { prepareImages, pruneAttachments } from "./app/attachments.ts";
import { ChannelOpsQueue } from "./app/channel-ops.ts";
import { createHandler } from "./app/handler.ts";
import { InboxRotator } from "./app/inbox-rotate.ts";
import { createLead, leadCounts } from "./app/lead.ts";
import { checkPersonaPlaces, ensureLocalEntries } from "./app/local-entries.ts";
import type { CcPermissionButtons } from "./app/commands/cc.ts";
import { createConfirmKbDelete } from "./app/commands/kb-delete.ts";
import { CcConfirmExpirer, type CcConfirmRuntime } from "./app/commands/cc-confirm.ts";
import type { CcTakeGetter } from "./app/commands/cc-take.ts";
import { ccRcUrl } from "./cc/labels.ts";
import { createCcTools } from "./app/cc-tools.ts";
import type { CcToolDeps } from "./agent/tools.ts";
import { createNotifyMemoryChange } from "./app/commands/memory-undo.ts";
import { GithubHandoff } from "./app/github-handoff.ts";
import { GithubTopicHandoff } from "./app/github-topics.ts";
import { createCommands, createComponents, createInteractionHandler, registerCommands } from "./app/interactions.ts";
import { createMoveProposalButtons } from "./app/commands/move-proposal.ts";
import { createTopicProposals, TopicProposalExpirer } from "./app/topic-proposals.ts";
import { createTurnQueue, KeyedSerialQueue } from "./app/queue.ts";
import { ReminderScheduler } from "./app/reminders.ts";
import { createRightHand } from "./app/right-hand.ts";
import { Scheduler, TICK_INTERVAL_MS } from "./app/scheduler.ts";
import { PersonaStatus, startPersonaGateways } from "./app/persona-status.ts";
import {
  discordPersonas,
  type LocalPersonaPlaces,
  PersonaRouter,
  type PersonaRuntime,
  personaBot,
  webPersonaPredicate,
} from "./app/personas.ts";
import { createPlaceRefs } from "./app/place-refs.ts";
import { installCrashHandlers, readCrashMark, removeCrashMark, restartNotice, type CrashMark } from "./app/crash.ts";
import { createShutdown } from "./app/shutdown.ts";
import { LimitNotice, LimitRetryScheduler } from "./app/limit-retry.ts";
import { LimitRetryStore } from "./store/limit-retries.ts";
import { ShellState, shellRefresher } from "./app/shell-state.ts";
import { createSystemNotifier } from "./app/system-notice.ts";
import { formatDate, startOfLocalDay } from "./app/time.ts";
import { buildTopics } from "./app/topics.ts";
import { type MoveDeps, recoverMoves } from "./app/topic-move.ts";
import { MODE_PLAN_APPROVED_TEXT, type SessionModeDeps, setSessionMode } from "./app/session-mode.ts";
import type { TurnDeps } from "./app/turn.ts";
import { AgentsClient, resolveClaudePath, resolveTmuxPath } from "./cc/agents.ts";
import { ClaudeDirs } from "./cc/claude-dirs.ts";
import { CcChannels, ccEndedHandler, ccPermissionAnsweredHandler, routeCcChannelMessages } from "./cc/channels.ts";
import { CcChannelPosts } from "./cc/channel-posts.ts";
import { CcQuestionFlow } from "./cc/question-flow.ts";
import { CcWaitBudget } from "./cc/notice-text.ts";
import { createCcHookServer, type CcHookServer } from "./cc/hook-server.ts";
import { CcPaneResolver, procForeground, procParentPid } from "./cc/panes.ts";
import { CcPermissionHold } from "./cc/permission-hold.ts";
import { CcRegistry } from "./cc/registry.ts";
import { CcReplier } from "./cc/replies.ts";
import { CcSender } from "./cc/sender.ts";
import { ccPlacesOf, CcStarter, ensureGeneralDir, procMemAvailable, projectDir as verifiedProjectDir } from "./cc/starter.ts";
import { CcTakeover, CcTakeoverExpirer, readProcBtime, readProcStat } from "./cc/takeover.ts";
import { DEFAULT_PERSONA_ID, loadConfig, missingForStart } from "./config.ts";
import { createDevLogSink, devLogDir, pruneDevLogs } from "./devlog/log.ts";
import { DiscordGateway } from "./discord/discord-gateway.ts";
import { LocalGateway } from "./discord/local-gateway.ts";
import { GhClient, resolveCommandPath, resolveGhPath } from "./github/gh.ts";
import { createGithubPoller } from "./github/poller.ts";
import { GUEST_TURNS_KEEP_DAYS } from "./guest/constants.ts";
import { createGuestLayer } from "./guest/index.ts";
import { createGuestRunner } from "./guest/query-options.ts";
import { GitClient } from "./jobs/git.ts";
import { JobGithubApi } from "./jobs/github-api.ts";
import { JobOrchestrator, jobPaths, removeVerifiedChild } from "./jobs/orchestrator.ts";
import { createStaticServer, type StaticServer } from "./serve/static-server.ts";
import { AttachmentStore } from "./store/attachments.ts";
import { ChannelSeedStore } from "./store/channel-seeds.ts";
import { GithubStore } from "./store/github.ts";
import { GithubTopicStore } from "./store/github-topics.ts";
import { GuestStore } from "./store/guest.ts";
import { GuestGuildStore } from "./store/guest-guilds.ts";
import { GuestInviteStore } from "./store/guest-invites.ts";
import { acquireDataLock, type DataLock } from "./store/data-lock.ts";
import { CC_CHANNEL_KEEP_DAYS, CcChannelStore } from "./store/cc-channels.ts";
import { CC_PERMISSION_KEEP_DAYS, type CcPermissionRow, CcPermissionStore } from "./store/cc-permissions.ts";
import { CC_REPLY_KEEP_DAYS, CcReplyStore } from "./store/cc-replies.ts";
import { CC_SEND_KEEP_DAYS, CcSendStore } from "./store/cc-sends.ts";
import { CC_SESSION_KEEP_DAYS, CcSessionStore } from "./store/cc-sessions.ts";
import { CC_START_KEEP_DAYS, CcStartStore } from "./store/cc-starts.ts";
import { CcTakeoverStore } from "./store/cc-takeovers.ts";
import { backupBeforeMigration, openDb } from "./store/db.ts";
import { GuildSettingsStore } from "./store/guild-settings.ts";
import { HistoryStore } from "./store/history.ts";
import { InboxSummaryStore } from "./store/inbox-summaries.ts";
import { LocalIdStore } from "./store/local-places.ts";
import { JobStore } from "./store/jobs.ts";
import { KnowledgeStore } from "./store/knowledge.ts";
import { MemoryStore } from "./store/memories.ts";
import { NOTICE_KEEP_DAYS, NoticeStore } from "./store/notices.ts";
import { PlaceSettingStore } from "./store/place-settings.ts";
import { ProjectStore } from "./store/projects.ts";
import { ReminderStore } from "./store/reminders.ts";
import { RoutineRecordStore } from "./store/routine-records.ts";
import { RoutineStore } from "./store/routines.ts";
import { SdkSessionStore } from "./store/sdk-sessions.ts";
import { TaskStore } from "./store/tasks.ts";
import { TopicMoveStore } from "./store/topic-moves.ts";
import { TopicPinStore } from "./store/topic-pins.ts";
import { TopicReadStore } from "./store/topic-reads.ts";
import { TopicSessionStore } from "./store/topic-sessions.ts";
import { USAGE_KEEP_DAYS, UsageStore } from "./store/usage.ts";
import { probePaneState } from "./tmux/pane-state.ts";
import { createTmux, type Tmux } from "./tmux/tmux.ts";
import { ccChannelDescriber, ccRoutes, ccStatus, type CcStatus } from "./web/routes/cc.ts";
import { ccTakeoverRoutes } from "./web/routes/cc-takeover.ts";
import { channelRoutes, webChannelLookup, webChannelNamer } from "./web/routes/channels.ts";
import { createTopicCollector, topicRoutes } from "./web/routes/topics.ts";
import { devlogRoutes } from "./web/routes/devlog.ts";
import { githubRoutes } from "./web/routes/github.ts";
import { knowledgeRoutes } from "./web/routes/knowledge.ts";
import { memoryRoutes } from "./web/routes/memories.ts";
import { noticeRoutes } from "./web/routes/notices.ts";
import { modelRoutes } from "./web/routes/models.ts";
import { placeSettingRoutes } from "./web/routes/place-settings.ts";
import { projectRoutes } from "./web/routes/projects.ts";
import { reminderRoutes } from "./web/routes/reminders.ts";
import { sessionRoutes } from "./web/routes/sessions.ts";
import { statusRoutes } from "./web/routes/status.ts";
import { taskRoutes } from "./web/routes/tasks.ts";
import { turnRoutes } from "./web/routes/turns.ts";
import { usageRoutes } from "./web/routes/usage.ts";
import { createWebServer, type WebServer } from "./web/server.ts";
import { readPackageVersion } from "./web/version.ts";

const config = loadConfig();

const missing = missingForStart(config);
if (missing.length > 0) {
  console.error(`起動に必要な環境変数が設定されていません: ${missing.join(", ")}`);
  process.exit(1);
}

// Claude Code のセッション（SELF_AGENT_CC=1 のときだけ）: claude と tmux の絶対パスを 1 回解決する（子に渡すのと同じ固定の PATH（claude は ~/.local/bin が先）、
// 無ければ PATH）。無ければ起動しない
const ccClaudePath = config.cc ? resolveClaudePath() : undefined;
const ccTmuxPath = config.cc ? resolveTmuxPath() : undefined;
if (config.cc && (ccClaudePath === undefined || ccTmuxPath === undefined)) {
  console.error("SELF_AGENT_CC=1 には claude と tmux が要ります（~/.local/bin・/usr/local/bin・/usr/bin と PATH を確かめてください）");
  process.exit(1);
}

// 人格ごとのシステムプロンプト。足した人格の文のファイルは起動時に 1 回読み、読めない・空なら変数名を出して起動しない
// （既定の人格は今の SYSTEM_PROMPT。SELF_AGENT_SHELL=1 なら Bash の行を足したもの）
let systemPrompts: Map<string, string>;
try {
  systemPrompts = personaSystemPrompts(config.personas, undefined, config.shell);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

// 二重起動の防止: 同じ DB を 2 プロセスが使うと同じ発言に 2 回答えるので、<dataDir>/lock を取れなければ起動しない。終了するときに外す
let dataLock: DataLock;
try {
  dataLock = acquireDataLock(config.dataDir);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
process.on("exit", () => dataLock.release());

// 予期しない例外（uncaughtException・unhandledRejection）は 1 行出して <dataDir>/crashed に印を書き、片付けを数秒だけ待って exit 1（起き直すのは systemd。#547）。
// 片付けは gateway と DB ができてから入れる。前回が落ちての終了なら、印を読み、起動の後に #system に知らせてから消す（途中で止まった起動では残る）
let crashCleanup: (() => Promise<void>) | undefined;
installCrashHandlers({
  dataDir: config.dataDir,
  cleanup: () => crashCleanup,
  log: (message) => console.error(message),
  exit: (code) => process.exit(code),
  now: () => new Date(),
});
let crashMark: CrashMark | undefined;
try {
  crashMark = readCrashMark(config.dataDir);
} catch (error) {
  console.error(`前回の終了の印を読めませんでした: ${error instanceof Error ? error.message : String(error)}`);
}

mkdirSync(config.workDir, { recursive: true });
// CLI の cwd（<workDir>/cwd。空の専用ディレクトリ）。symlink・ファイルなら起動しない（#139）
try {
  ensureCwdDir(config.workDir);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
// 会話の記録の場所を今までの名前に固定できない（パスが長すぎる）と、既存のセッションを resume できないことがある
if (projectDirNameFor(config.workDir) === undefined) {
  console.error("会話の記録の場所を固定できません（SELF_AGENT_WORKDIR のパスが長すぎます）。既存のセッションは resume できないことがあります");
}
mkdirSync(config.claudeConfigDir, { recursive: true });
// ゲストの子プロセスの設定ディレクトリ（<claudeConfigDir>-guest。オーナーの設定ディレクトリを見せない）。symlink・ファイルなら起動しない
if (config.guest) {
  try {
    ensureGuestConfigDir(config.claudeConfigDir);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

const now = (): Date => new Date();
const log = (message: string): void => console.error(message);
// 移行するなら、先に移行前の DB の控えを <dataDir>/self-agent.db.v<版>.bak に取る
const dbPath = join(config.dataDir, "self-agent.db");
await backupBeforeMigration(dbPath, log);
const db = openDb(dbPath);
const tasks = new TaskStore(db, now);
const sessions = new SdkSessionStore(db, now);
const usage = new UsageStore(db, now);
const guildSettings = new GuildSettingsStore(db, now);
const topicSessions = new TopicSessionStore(db, now);
// ローカルの番号（docs/plan/personas-web-antigravity.md §3.1）。振り分けのローカルの Gateway と、話題・入口を作る所が同じ 1 つを使う
const localIds = new LocalIdStore(db);
// 場所がローカルの人格（Web だけ。docs/plan/personas-web-antigravity.md §3.1）。述語は設定の SELF_AGENT_PERSONA_<ID>_SURFACE=web の人格で真。
// 起動のときの検査と入口作り・/new・ホームパネル・POST /api/topics・右腕の session_open・POST /api/sessions・/setup が同じ 1 つを見る
const localPlaces: LocalPersonaPlaces = { isLocalPersona: webPersonaPredicate(config.personas), ids: localIds };
// 人格の場所は id に付き、後から変えられない。述語と今在る入口・話題の場所が食い違えば起動しない（両向き）。
// 揃っていれば、/setup 済みのサーバーに Web だけの人格の入口（ローカルの番号）を作る。どちらも Discord・Web の待ち受けより前
const localEntriesDeps = { cfg: config, guildSettings, topicSessions, localPlaces, log };
const placeErrors = checkPersonaPlaces(localEntriesDeps);
if (placeErrors.length > 0) {
  for (const error of placeErrors) console.error(error);
  process.exit(1);
}
ensureLocalEntries(localEntriesDeps);
// 場所ごとの既定のモデル（docs/plan/models.md §3・§4。書く口は PR-4）
const placeSettings = new PlaceSettingStore(db, now);
const seeds = new ChannelSeedStore(db, now);
const inboxSummaries = new InboxSummaryStore(db, now);
const knowledge = new KnowledgeStore(db, now);
const memories = new MemoryStore(db, now);
const projects = new ProjectStore(db, now);
const reminders = new ReminderStore(db, now);
// 定型チャンネル（docs/plan/routines.md）。使うのは R3 以降（R2 の画像の受け取りは下の attachments だけを使う）
const routines = new RoutineStore(db, now);
const routineRecords = new RoutineRecordStore(db, now);
// オーナーの発言の画像の原本（<dataDir>/attachments/ に置く）
const attachments = new AttachmentStore(db, now);
// Web UI で会話を見るためのターンの記録（docs/plan/web-ui.md §4.2）。書くのは Web UI が有効なときだけで、古いものは有効・無効を問わず tick で消す
const historyStore = new HistoryStore(db, now);
const history = config.web ? { history: historyStore } : {};
// 利用枠の上限で止まったターンの自動のやり直しの予約（#483。docs/plan/rate-limit-retry.md）。handler が積み、予約係が放ち、/wait・/close・/renew・付け替えが取り消す
const limitRetries = new LimitRetryStore(db);
// #system への知らせの記録（docs/plan/web-ui.md §7.1）。書くのは Web UI が有効なときだけで、古いものは有効・無効を問わず tick で消す
const noticeStore = new NoticeStore(db, now);
const notices = config.web ? noticeStore : undefined;
// 話題の場所の付け替えの記録（#364。app/topic-move.ts）。途中で止まった（running のまま残った）付け替えは、ターンを受け付け始める前に失敗にする
const topicMoves = new TopicMoveStore(db, now);
recoverMoves({ moves: topicMoves, topicSessions, ...history, log });
// 既読（#378。docs/plan/web-ui-v3.md §3.3）。書くのは Web の POST /api/topics/ch:<id>/read だけ
const topicReads = new TopicReadStore(db, now);
// 話題のピン留め（#507）。書くのは Web の POST /api/topics/ch:<id>/pin だけ
const topicPins = new TopicPinStore(db, now);
// この機械の Claude Code のセッション（docs/plan/claude-code-sessions.md §9）。書くのは SELF_AGENT_CC=1 のときだけで、古い行は有効・無効を問わず tick で消す
const ccSessions = new CcSessionStore(db, now);
const ccSends = new CcSendStore(db, now);
const ccPermissionStore = new CcPermissionStore(db, now);
// GitHub の通知のスレッド・出来事・ポーリングの状態（SELF_AGENT_GITHUB=1 のときだけ書く。古い行は tick で消す）
const githubStore = new GithubStore(db, now);
// GitHub の［対応］で作った話題（docs/plan/terminal-handover.md の H5。スレッド → 話題のチャンネル）
const githubTopicStore = new GithubTopicStore(db);
// cc_start の起動の確認（CC7）
const ccStarts = new CcStartStore(db, now);
// Claude Code の返事を Discord に戻した記録（CC8。本文は持たない）
const ccReplies = new CcReplyStore(db, now);
// Claude Code のセッションの Discord のチャンネル（CC10。docs/plan/claude-code-channels.md）。作る・終わった・戻ったは下の CcChannels
const ccChannelStore = new CcChannelStore(db, now);
// 端末の Claude Code の会話の取り込み（docs/plan/takeover.md）。行を作る・進めるのは下の CcTakeover
const ccTakeovers = new CcTakeoverStore(db, now);
// 再起動の前の [起動して続ける]（resuming）は起動を追えないので、終わったままに戻す（CC13）
{
  const reset = ccChannelStore.resetResuming();
  if (reset > 0) log(`Claude Code: 起動中のまま残ったチャンネル ${reset} 件を終わったままに戻しました`);
}
// SELF_AGENT_CC=1 で連携が動くときだけ下で作る（/cc・cc:pick・再同期・Web は呼ぶときに読む）
let ccChannels: CcChannels | undefined;
/** 許可の要求に答えた後（Web・Discord）: そのセッションのチャンネルを作る（guildId を省けば最初の /setup 済みのサーバー。待たない・投げない） */
const ccPermissionAnswered = ccPermissionAnsweredHandler({ permissions: ccPermissionStore, channels: () => ccChannels, log });
// ゲストのチャンネルと 1 日のターン数（SELF_AGENT_GUEST_* が揃ったときだけ使う）
const guestStore = new GuestStore(db, now);
// ゲストのサーバーと許可の状態（guest_guilds）
const guestGuilds = new GuestGuildStore(db);
// ゲストのサーバーの認証コード（guest_invites）。使ったときにサーバーを許可し、チャンネルを有効にする
const guestInvites = new GuestInviteStore(db, { guilds: guestGuilds, channels: guestStore });

// 作ったプロジェクトの場所。権限ルール（<realpath(workDir)>/projects）と同じ実際の場所にする
const realWorkDir = realpathSync(config.workDir);
const projectsDir = join(realWorkDir, "projects");
// 書き込みの前の容量の判定（workDir の空きと、プロジェクトごとに 60 秒キャッシュした大きさ）
const diskQuota = new DiskQuota({ workDir: realWorkDir, projectsDir, now });

// 人格ごとの Bot（docs/plan/personas.md）。既定の人格は DISCORD_TOKEN で、管理の操作（カテゴリ・チャンネル・ピン留め・#system・再同期・コマンドの登録）もこの Bot が行う。
// 足した人格は SELF_AGENT_PERSONA_<ID>_DISCORD_TOKEN（値は start で読む）で、自分のチャンネルの返事・途中経過・ボタンだけを投稿する。
// Web だけの人格（surface が web）には Bot を作らない（Client・接続の知らせ・終わるときに止める一覧のどれにも入らない）
const gateway = new DiscordGateway(config.allowedGuildIds);
// #system への知らせ（シェルの状態・人格の Bot の接続・GitHub の取得の失敗・削除の確認・ゲスト）は既定の人格の Bot で、notices に記録してから投稿する
const notify = createSystemNotifier({ guildSettings, gateway, notices, log });
const personaGateways = discordPersonas(config.personas).map((persona) => ({
  persona,
  gateway: new DiscordGateway(config.allowedGuildIds, { persona: persona.id, tokenEnv: persona.discordTokenEnv }),
}));
const resolveChannel = createChannelResolver(config, guildSettings, topicSessions);
// /setup・/new・session_open 専用のキュー（ターンの同時実行枠とは分ける）
const layoutQueue = new KeyedSerialQueue(1);
// project_open: 配信が無効（設定が無い・待ち受けに失敗した）なら not_configured（staticServer は下で作る）。
// project_files: このチャンネルのプロジェクトのファイルを .trash に移す・移す・作り直す・戻す
const projectTools = {
  projects,
  projectsDir,
  publicBaseUrl: config.publicBaseUrl,
  serving: () => staticServer?.listening() ?? false,
  // shellState は下で作る（project_open のときに読む）。使えるなら注意に Bash の使い方を入れる
  shellEnabled: () => shellState.enabled(),
  log,
  now,
};
// 場所（place）の引き方と、Discord に出す文の中での場所の書き方（docs/plan/personas-web-antigravity.md §3.2・§3.3 の 1）。
// ローカルの話題・入口は `「題名」（Web）`・`「人格の表示名」（Web）`、Discord の場所は今と同じ `<#ID>`。まとめ・/reminders・/projects・記憶の知らせ・kb_delete・cc_send／cc_start・リマインド（発火と reminder_set）が同じ 1 つを見る
const placeRefs = createPlaceRefs({
  guildSettings,
  topicSessions,
  personaName: (personaId) => config.personas.find((persona) => persona.id === personaId)?.name,
});
// リマインドのツール（reminder_set・reminder_list・reminder_cancel）と task_list の remind。ローカルの場所の notify は、作った結果に #tasks に出る旨を足す
const reminderTools = { reminders, log, now, places: placeRefs };
// dev モードなら run ごとの会話を <dataDir>/devlog/<日付>.jsonl に残す（dev モードでなければ受け口を作らない）
const devLogSink = createDevLogSink(config);
if (devLogSink !== undefined) log(`dev モード: 会話を記録します（${config.devLogDays} 日で消します）`);
// ツールのハンドラには run ごとのチャンネル（context）を渡す。ツール定義は毎回同じ（全人格で共通）。
// ファイル操作は run ごとの hook で <workDir>/projects の中（書き込みはそのチャンネルのプロジェクトの中で、容量の上限まで）に絞る。
// SELF_AGENT_SHELL=1 なら Bash もツールに入れ、run ごとの hook でセッションのチャンネルのプロジェクトがあるときだけ通す（sandbox は自己診断が通っていて
// bwrap・socat がある run だけに付ける。shellAvailable は run の前に呼ぶ）。rightHand・kbMemory・shellState・ccTools は下で作る（run のときに読む）。
// Claude Code のツール（cc_list・cc_send・cc_start）と右腕のツール（session_open・topic_list・topic_move）は無効でも定義し、
// ccTools・rightHand が無ければ not_available を返す
const createMcpServer = (context?: RunContext) =>
  createTaskMcpServer(
    tasks,
    topicSessions,
    (args, context) => rightHand?.open(args, context) ?? Promise.resolve({ result: "not_available" }),
    kbMemory,
    projectTools,
    reminderTools,
    context,
    ccTools,
    rightHand === undefined ? undefined : { list: rightHand.list, move: rightHand.move },
  );
const runnerFiles = { projects, projectsDir, disk: diskQuota };
const runnerDevLog = devLogSink === undefined ? undefined : { sink: devLogSink, now };
const runnerConfig = { ...config, shellAvailable: () => shellState.enabledForRun() };
const runner = new SdkAgentRunner(runnerConfig, createMcpServer, runnerFiles, log, undefined, runnerDevLog);
// プロジェクトのセッション（docs/plan/unify.md §4.1。sessions.project_dir のあるセッションの発言・[続ける] のターン）の runner。cwd は
// SELF_AGENT_WORKSPACE_DIR の直下のプロジェクトで、Claude Code の preset・設定・既定のツールに自前のツールを足す。許可は canUseTool → 許可のカード
// （permission-bridge.ts。Claude Code の連携の保留と Web・Discord のボタンを使うので SELF_AGENT_CC=1 のときだけ作る。橋は下の CC の配線で作る）
let projectPermissionBridge: ReturnType<typeof createPermissionBridge> | undefined;
const projectRunner: AgentRunner | undefined = config.cc
  ? new SdkAgentRunner(
      runnerConfig,
      undefined,
      undefined,
      log,
      undefined,
      runnerDevLog,
      createProjectProfile({
        cfg: config,
        createMcpServer,
        // 橋がまだ無ければ（連携が動いていない）すべて拒否する
        canUseTool: (context, sessionId, run) => projectPermissionBridge?.(context, sessionId, run) ?? denyAllPermissions,
        log,
      }),
    )
  : undefined;
// プロジェクトのセッションの共有の link（docs/plan/unify.md §5.3・§6.1 の 8）。CLAUDE_CONFIG_DIR の skills・agents が ~/.claude への symlink かを起動時に 1 回確かめ、
// 済んでいなければ log 1 行で、/new project:・POST /api/sessions の projectDir を断る（既にあるプロジェクトのセッションのターンは動かす）
const unifyReady = config.cc ? checkSharedLinks(config.claudeConfigDir, homedir()).ok : false;
if (config.cc && !unifyReady) log("プロジェクトのセッションの設定が済んでいません（npm run unify-setup -- --print）");
// 場所を決めない話題の作業場（General。docs/plan/web-ui-v3.md §5）。連携が有効で共有の link が済んでいるときだけ、無ければ作る（名前・パスは log に出さない。起動は止めない）
if (config.cc && unifyReady) {
  const general = ensureGeneralDir(ccPlacesOf(config, homedir()));
  if (general === "created") log("General のディレクトリを作りました");
  else if (general === "unavailable") log("General のディレクトリを使えません（場所を決めない話題は軽いセッションで始めます）");
}
// /new の project と POST /api/sessions の projectDir の検証（SELF_AGENT_CC=1 のときだけ。プロジェクトの runner と同じ条件）
const projectSessions: ProjectSessionGate | undefined =
  projectRunner === undefined ? undefined : { places: ccPlacesOf(config, homedir()), ready: () => unifyReady };
// 足した人格の runner: システムプロンプトはその人格のもの、model・effort はその人格の設定（無ければ既定の人格と同じ）。
// codex のエンジンはまだ無いので、codex の人格も既定の人格の Claude の model・effort で動かす（usage のエンジンは claude）
if (config.personas.some((persona) => persona.engine === "codex")) {
  log("codex のエンジンはまだ無いため、codex の人格も Claude で動かします");
}
// 場所がローカルのチャンネルの Gateway（Discord に何も送らない）。振り分けと、Web だけの人格の runtime が同じ 1 つを使う
const localGateway = new LocalGateway(localIds);
const personaRuntimes: PersonaRuntime[] = [
  { id: DEFAULT_PERSONA_ID, name: DEFAULT_PERSONA_ID, engine: "claude", runner, gateway, connected: () => gateway.connected() },
  ...config.personas.map((persona): PersonaRuntime => {
    const modelAndEffort =
      persona.engine === "claude"
        ? { model: persona.model ?? config.model, effort: persona.effort ?? config.effort }
        : { model: config.model, effort: config.effort };
    // personaSystemPrompts は設定したすべての人格の分を作る。無ければ既定の人格のプロンプトに黙って戻さずに止める
    const systemPrompt = systemPrompts.get(persona.id);
    if (systemPrompt === undefined) throw new Error(`人格 ${persona.id} のシステムプロンプトがありません`);
    const personaRunner = new SdkAgentRunner(
      { ...runnerConfig, ...modelAndEffort, systemPrompt, persona: persona.id },
      createMcpServer,
      runnerFiles,
      log,
      undefined,
      runnerDevLog,
    );
    return {
      id: persona.id,
      name: persona.name,
      engine: "claude",
      runner: personaRunner,
      // Web だけの人格はローカルの Gateway・接続はいつも真。Discord の人格はその Bot
      ...personaBot(persona, personaGateways.find((bot) => bot.persona.id === persona.id)?.gateway, localGateway),
    };
  }),
];
// チャンネルの持ち主の人格（persona_channels・sessions.persona）への振り分け。返事などは持ち主の Bot（ownerPosts）、管理の操作は既定の人格の Bot（gateway）。
// 場所がローカルのチャンネルはローカルの Gateway（Discord に何も送らない）
const personas = new PersonaRouter({
  personas: personaRuntimes,
  guildSettings,
  topicSessions,
  localGateway,
});
const ownerPosts = personas.ownerPosts();
// ナレッジベースと記憶のツール: kb_delete の確認と記憶の変更の知らせは run のチャンネルに、その持ち主の Bot で投稿する。
// ローカルの場所（placeRefs）では、kb_delete は確認を出さずに断り、記憶の知らせは送らずに履歴に書く
const kbMemory = {
  knowledge,
  memories,
  confirmKbDelete: createConfirmKbDelete({ gateway: ownerPosts, places: placeRefs }),
  notifyMemoryChange: createNotifyMemoryChange({
    gateway: ownerPosts,
    places: placeRefs,
    ...history,
    personaOf: (channelId) => personas.ownerOf(channelId),
    log,
  }),
  timeZone: config.timeZone,
};
// 発言と /close・/renew のターンのキュー（key は channelId）。SELF_AGENT_SHELL=1 ならセッションのジョブは同時に 1 つだけ
const turnQueue = createTurnQueue(config);
// ターンはチャンネルの持ち主の人格の runner で動かす（personas）
// プロジェクトのセッションの発言・[続ける]・/close・/renew のターンは projectRunner（予約した依頼は軽いモード。無ければ「SELF_AGENT_CC=1 が要ります」）
// 取り込み（docs/plan/takeover.md。SELF_AGENT_CC=1 で連携が動くときだけ下で作る）
let ccTakeover: CcTakeover | undefined;
let ccTakeoverExpirer: CcTakeoverExpirer | undefined;
// /cc take の入口が使うもの（ccTakeover と同じく下で作る）
let ccTakeEntry: ReturnType<CcTakeGetter>;
// 取り込んだ会話の最初のターンの前置きと、resume できずに捨てたときの知らせ（ccTakeover は下で作る）
const turnTakeover: TurnDeps["takeover"] = config.cc
  ? {
      noteFor: (key, sessionId, current) => ccTakeover?.noteFor(key, sessionId, current),
      noteDone: (key) => ccTakeover?.noteDone(key),
      resumeDropped: (key, sessionId) => ccTakeover?.resumeDropped(key, sessionId),
    }
  : undefined;
const turn = {
  runner,
  ...(projectRunner === undefined ? {} : { projectRunner }),
  personas,
  sessions,
  seeds,
  topicSessions,
  inboxSummaries,
  memories,
  usage,
  log,
  ...(turnTakeover === undefined ? {} : { takeover: turnTakeover }),
};
const channelOps = new ChannelOpsQueue({
  gateway,
  guildSettings,
  topicSessions,
  gapMs: config.channelOpGapMs,
  log,
});
// セッションのチャンネルのターンには途中経過と [中断] を付け、手順の上限で止まったら [続ける] を付ける。
// 発言はチャンネルの持ち主の Bot が受け取った分だけを受け付け、返信・途中経過・入力中表示もその Bot で行う。
// 発言の画像はキューの中で取り、そのターンに渡して原本を <dataDir>/attachments/ に置く。
// Web からの発言は持ち主の Bot が接続しているときだけ受け付け、その Bot で「（Web から）」を投稿してから同じ経路で 1 ターン入れる
// 統括のまとめ（SELF_AGENT_LEAD_NOTIFY=0 なら作らない）: 話題のターンの終わりを 60 秒の窓で束ね、既定の人格の #inbox に 1 通出す
const lead = config.leadNotify
  ? createLead({
      settings: () => ({ ring: config.leadRing, scope: config.leadScope }),
      ownerUserId: config.ownerUserId,
      inboxOf: (guildId) => guildSettings.get(guildId)?.inboxChannelId ?? null,
      post: (channelId, message) => ownerPosts.sendMessage(channelId, message),
      // 残りの数は Web の一覧と同じ集め方（topicCollect は下で作る。Web が無効なら無い）
      counts: () => (topicCollect === undefined ? null : leadCounts(buildTopics(topicCollect(now().getTime(), null)))),
      // Discord に投げる文だけ、ローカルの話題を題名で書く（履歴の行は <#ID> のまま）
      refOf: placeRefs.refOf,
      ...history,
      log,
    })
  : undefined;
// 利用枠の上限で止まって予約した時、既定の人格の #inbox に鳴らさない 1 通を出す（10 分以内に止まった物は同じ 1 通を書き換える。#483 の PR-3a）
const limitNotice = new LimitNotice({
  store: limitRetries,
  inboxOf: (guildId) => guildSettings.get(guildId)?.inboxChannelId ?? null,
  post: (channelId, message) => ownerPosts.sendMessage(channelId, message),
  edit: (channelId, messageId, message) => ownerPosts.editMessage(channelId, messageId, message),
  now,
  timeZone: config.timeZone,
  log,
});
const handler = createHandler({
  cfg: config,
  resolveChannel,
  ...turn,
  gateway: ownerPosts,
  channelOps,
  queue: turnQueue,
  now,
  prepareImages: (source, images) => prepareImages({ dataDir: config.dataDir, attachments, log }, source, images),
  ...history,
  ownerConnected: (channelId) => personas.ownerConnected(channelId),
  // lifecycle は下で作る（Web からの発言のときに読む）
  stopping: () => lifecycle.stopping(),
  onTurnEnd: (event) => lead?.onTurnEnd(event),
  limitRetries,
  onLimitWait: (guildId) => limitNotice.onStopped(guildId),
});
// 予約係: 起動の直後と 60 秒ごとに、due_at を過ぎた利用枠待ちの行を古い順に 1 件ずつ（間 10 分）同じ会話の続きへ放つ
const limitRetryScheduler = new LimitRetryScheduler({ store: limitRetries, handler, now, log });
// #inbox・#tasks の切り替え: 要約のターンは発言と同じキュー（turnQueue、key はそのチャンネルの channelId）で行う。
// 定期処理と、#inbox・#tasks での /renew で使う
const inboxRotator = new InboxRotator({
  cfg: config,
  guildSettings,
  inboxSummaries,
  turnQueue,
  turn,
  gateway: ownerPosts,
  ...history,
  now,
  log,
});
// 作業ジョブ（docs/plan/coding-jobs.md。SELF_AGENT_JOBS=1 のときだけ）: /job・#jobs のボタンで頼み、turnQueue の key `job`（セッションのジョブ）で
// 準備 → run → 取り込み → 検査 → push → draft PR まで進め、#jobs に既定の人格の Bot で報告する。git・gh は起動時に PATH から 1 回解決する。
// PR-J4 で入れる: ジョブ用の runner（§3 の Options の SdkAgentRunner）。それまで SELF_AGENT_JOBS=1 は設定エラーなので、ここは通らない
const jobRunner: AgentRunner | undefined = undefined;
const createJobs = (runner: AgentRunner | undefined): JobOrchestrator => {
  if (runner === undefined) throw new Error("作業ジョブの runner がまだありません（PR-J4）");
  const jobGhPath = resolveGhPath();
  const gitPath = resolveCommandPath("git");
  if (jobGhPath === undefined || gitPath === undefined) {
    console.error("SELF_AGENT_JOBS=1 には gh と git が要ります（PATH を確かめてください）");
    process.exit(1);
  }
  return new JobOrchestrator({
    cfg: config,
    workDir: realWorkDir,
    dataDir: realpathSync(config.dataDir),
    jobs: new JobStore(db, now),
    guildSettings,
    usage,
    queue: turnQueue,
    runner,
    // 隔離の場所（<workDir>/jobs/quarantine-<run_id>.git）は <workDir>/jobs の直下と確かめてから消す
    git: new GitClient({
      gitPath,
      ghPath: jobGhPath,
      log,
      removeTree: (path) => removeVerifiedChild(jobPaths(realWorkDir, config.dataDir).root, path),
    }),
    github: new JobGithubApi({ ghPath: jobGhPath }),
    gateway,
    // shellState は下で作る（run の準備のときに読む）
    shellEnabled: () => shellState.enabled(),
    now,
    log,
  });
};
const jobs = config.jobs ? createJobs(jobRunner) : undefined;
// ゲスト利用の簡易モード（docs/plan/guest-mode.md。SELF_AGENT_GUEST_* が揃ったときだけ）。ゲスト Bot はここで作り、既定の人格の Bot のコマンド登録の後に
// 待たずに start する（下）。停止では、受け付けた /guest の処理とゲストのターン（返事まで）を待ってからゲスト Bot も止める。
// ターンは API キーで動くゲスト専用の runner（ツールなし・dev ログなし）と専用のキューで行う。
// 参加・有効化・無効化・外されたときの知らせは既定の人格の Bot で #system に出す。/guests（admin）は既定の人格の Bot のコマンドに足す
const guest = config.guest
  ? createGuestLayer({
      cfg: config,
      guest: guestStore,
      guilds: guestGuilds,
      invites: guestInvites,
      sessions,
      runner: createGuestRunner({ cfg: config, log }),
      usage,
      notify,
      now,
      log,
    })
  : undefined;
// 話題の場所の付け替え（/move と POST /api/topics/ch:<id>/place。/renew と同じキュー・turn。実行中のターンは呼ばれたときに引く）
const moveDeps: MoveDeps = {
  topicSessions,
  moves: topicMoves,
  turnQueue,
  turn,
  runningTurns: () => handler.runningTurns(),
  ...history,
  setChannelTopic: (channelId, topic) => gateway.setChannelTopic(channelId, topic),
  ...(projectSessions === undefined ? {} : { projectSessions }),
  limitRetries,
  log,
};
// プロジェクトのセッションの許可のモード（/mode と POST /api/topics/ch:<id>/mode と計画の許可。SELF_AGENT_CC=1 のときだけ。実行中のターンは呼ばれたときに引く）
const sessionMode: SessionModeDeps | undefined =
  projectRunner === undefined
    ? undefined
    : {
        topicSessions,
        runningTurns: () => handler.runningTurns(),
        turnQueue,
        moves: topicMoves,
        history: config.web ? historyStore : undefined,
        log,
      };
// 右腕の場所を変える確認（move: のボタンと Web の「あなたの番」。期限の判定は topicMoves と同じ時計）
const topicProposals = createTopicProposals({ move: moveDeps, moves: topicMoves, ownerPosts, now, log });
// コマンドは既定の人格のアプリだけが登録して受ける。/close・/renew のターンはチャンネルの持ち主の人格で動かし、結果は持ち主の Bot が投稿する
const commands = createCommands({
  cfg: config,
  gateway,
  personas,
  guildSettings,
  topicSessions,
  queue: layoutQueue,
  channelOps,
  tasks,
  usage,
  attachments,
  projects,
  projectsDir,
  turnQueue,
  turn,
  inboxRotator,
  reminders,
  // /reminders・/projects の行の場所の書き方
  refOf: placeRefs.refOf,
  // /job（SELF_AGENT_JOBS=1 のときだけ登録する）
  ...(jobs === undefined ? {} : { jobs }),
  // /guests（ゲストが有効のときだけ登録する。メインサーバーでオーナーが認証コードの発行・許可の取り消し・一覧を行う）
  ...(guest === undefined ? {} : { guests: guest.admin }),
  // /close の確定と /renew の区切りの行（Web UI が有効なときだけ）
  ...history,
  // /cc（SELF_AGENT_CC=1 のときだけ登録する。チャンネルの操作と取り込みは下で作る）
  ...(config.cc ? { ccChannels: () => ccChannels, ccTakeover: () => ccTakeEntry } : {}),
  // /new の project（SELF_AGENT_CC=1 のときだけ）
  ...(projectSessions === undefined ? {} : { projectSessions }),
  // /new とホームパネルの場所の既定のモデル
  placeSettings,
  // /move（結果は /renew と同じく持ち主の人格の形で出す）
  move: { ...moveDeps, personas, ownerPosts },
  // /mode（SELF_AGENT_CC=1 のときだけ登録する）
  ...(sessionMode === undefined ? {} : { mode: sessionMode }),
  localPlaces,
  // /wait・/close・/renew で利用枠待ちの自動のやり直しを取り消す
  limitRetries,
  // /renew model: は実行中のターンが在れば断る
  runningTurns: () => handler.runningTurns(),
  log,
});
// GitHub の通知の [対応]（下の Claude Code の配線の後で作る。ボタンは押されたときに読む）
let githubHandoff: GithubHandoff | undefined;
// GitHub の通知の [対応] で PR・Issue ごとの話題を作る口（下で作る。配線しているのはこちら。古い githubHandoff は [やめる] だけに使う）
let githubTopics: GithubTopicHandoff | undefined;
const handleInteraction = createInteractionHandler({
  cfg: config,
  commands,
  // ホームパネルの [新しいセッション] は /new と同じキュー（layoutQueue）で作る。[中断]・[続ける] は発言の handler に渡す
  components: createComponents({
    cfg: config,
    resolveChannel,
    turns: handler,
    gateway,
    personas,
    guildSettings,
    topicSessions,
    sessions,
    seeds,
    queue: layoutQueue,
    tasks,
    knowledge,
    memories,
    projects,
    projectsDir,
    channelOps,
    turnQueue,
    turn,
    reminders,
    // /reminders の詳細の行の場所の書き方
    refOf: placeRefs.refOf,
    // cc_send・cc_start の確認のボタン（cc:）。送信・起動は SELF_AGENT_CC=1 のときだけ下で作る（押したときに読む）。書き換えは確認を投稿した持ち主の Bot
    ccSends,
    ccStarts,
    ccSessions,
    // 返事の投稿の [追いかけをやめる]（cc:unfollow。DB だけで動く）
    ccFollow: { replies: ccReplies, sessions: ccSessions },
    ccRuntime: () => ccRuntime,
    ccPosts: ownerPosts,
    // /cc open のセレクト（cc:pick）と終わったチャンネルの [起動して続ける]（cc:resume）
    ccChannels: () => ccChannels,
    // 取り込みのセレクト（cc:takepick）と確認の [取り込む][やめる]（cc:take）
    ccTakeover: () => ccTakeEntry,
    // Claude Code のチャンネルの削除の確認の [削除する][残す]（cc:del。DB だけで動く）
    ccDelete: { deleteAfterDays: config.deleteAfterDays, store: ccChannelStore, gateway, channelOps },
    // #jobs のボタンとモーダル（SELF_AGENT_JOBS=1 のときだけ）
    ...(jobs === undefined ? {} : { jobs }),
    // #system の許可の要求のボタン（SELF_AGENT_CC=1 で SELF_AGENT_CC_NOTIFY が 1 のときだけ。下で作る）
    ccPermissionButtons: () => ccPermissionButtons,
    // #github の [対応]（SELF_AGENT_GITHUB と SELF_AGENT_CC のときだけ。送り込みは下で作る）
    ...(config.github && config.cc ? { githubTopics: () => githubTopics, githubHandoff: () => githubHandoff } : {}),
    // /close の確定の区切りの行（Web UI が有効なときだけ）
    ...history,
    localPlaces,
    // [閉じる]・待ちのボタンで利用枠待ちの自動のやり直しを取り消す
    limitRetries,
    log,
  }).concat(
    // 右腕の場所を変える確認の [変える][このまま]（move:。DB だけで動くので SELF_AGENT_CC が無効でも登録する）
    createMoveProposalButtons({ proposals: topicProposals, log }),
  ),
  log,
});
// シェル（Bash）を使えるか（docs/plan/shell.md §4）。SELF_AGENT_SHELL=1 のときだけ起動時と tick ごとに自己診断し、結果が変わったら log に、通る・通らないが変わったら #system に出す。
// 各 run の前には bwrap・socat の有無だけを確かめ直す（無ければその run に sandbox を付けず、通らないに変える）。
// 秘密の場所と読める場所は Options.sandbox と同じ関数（sandboxPlacesOf）から作る
const shellState = new ShellState({
  cfg: config,
  check: () =>
    checkSandbox({
      pathEnv: shellPath(process.execPath),
      ...sandboxPlacesOf(config, defaultSandboxHost()),
    }),
  missingBinaries: () => missingSandboxBinaries(shellPath(process.execPath)),
  notify,
  log,
});
// 足した人格の Bot のうち、起動時のログインが終わった（成功・失敗・時間切れ）もの。終わる前は接続の知らせを出さない
const loginSettled = new Set<string>();
// 足した人格の Bot の接続（docs/plan/personas.md §2.2）。起動直後と tick ごとに確かめ、接続できない・戻ったが変わったら #system に知らせる
const personaStatus =
  personaGateways.length === 0
    ? undefined
    : new PersonaStatus({
        cfg: config,
        personas: personaGateways.map(({ persona, gateway: personaGateway }) => ({
          id: persona.id,
          name: persona.name,
          connected: () => personaGateway.connected(),
          loginSettled: () => loginSettled.has(persona.id),
        })),
        notify,
        log,
      });
// 定期処理: SELF_AGENT_SHELL=1 ならシェルの自己診断をやり直し、セッションの状態と Discord の親カテゴリのずれを直し、発言の無い進行中のセッションを待ちに移し、
// 完了から日数の経ったセッションの削除を #system で確認し、古い dev ログ（dev モードでなくても）とプロジェクトの古い .trash、workDir の古い .tmp と大きくなった .cache、
// 記録に結びついていない古い添付を消し、#inbox・#tasks の会話を切り替える
const scheduler = new Scheduler({
  cfg: config,
  topicSessions,
  guildSettings,
  sessions,
  seeds,
  channelOps,
  gateway,
  // 削除の確認（#system）
  notify,
  // 待ちに移した知らせはチャンネルの持ち主の Bot で出す
  personas,
  inboxRotator,
  pruneDevLogs: () => pruneDevLogs(devLogDir(config.dataDir), now(), config.timeZone, config.devLogDays),
  pruneProjectTrash: () => pruneProjectTrash(projectsDir, now()),
  refreshShell: shellRefresher(config, shellState),
  ...(personaStatus === undefined ? {} : { refreshPersonas: () => personaStatus.refresh() }),
  pruneWorkDir: () => pruneWorkDir(realWorkDir),
  pruneAttachments: () => pruneAttachments(config.dataDir, attachments),
  // SELF_AGENT_WEB_HISTORY_DAYS 日より前のターンの記録を消す（Web UI が無効でも消す）
  pruneHistory: () => {
    const deleted = historyStore.prune(new Date(now().getTime() - config.webHistoryDays * 24 * 60 * 60 * 1000));
    if (deleted > 0) log(`古いターンの記録 ${deleted} 件を消しました`);
  },
  // NOTICE_KEEP_DAYS 日より前の #system への知らせの記録を消す（Web UI が無効でも消す）
  pruneNotices: () => {
    const deleted = noticeStore.prune(new Date(now().getTime() - NOTICE_KEEP_DAYS * 24 * 60 * 60 * 1000));
    if (deleted > 0) log(`古い知らせの記録 ${deleted} 件を消しました`);
  },
  // USAGE_KEEP_DAYS 日より前のターンのトークンの記録（usage_log）を消す
  pruneUsage: () => {
    const deleted = usage.prune(new Date(now().getTime() - USAGE_KEEP_DAYS * 24 * 60 * 60 * 1000));
    if (deleted > 0) log(`古いトークンの記録 ${deleted} 件を消しました`);
  },
  // 一覧から消えて CC_SESSION_KEEP_DAYS 日経った Claude Code のセッションの行と、CC_SEND_KEEP_DAYS 日より前の終わった送信の行、
  // CC_PERMISSION_KEEP_DAYS 日より前の終わった許可の要求の行を消す（SELF_AGENT_CC が無効でも消す）
  pruneCcSessions: () => {
    const deleted = ccSessions.prune(new Date(now().getTime() - CC_SESSION_KEEP_DAYS * 24 * 60 * 60 * 1000));
    if (deleted > 0) log(`古い Claude Code のセッションの記録 ${deleted} 件を消しました`);
    const deletedSends = ccSends.prune(new Date(now().getTime() - CC_SEND_KEEP_DAYS * 24 * 60 * 60 * 1000));
    if (deletedSends > 0) log(`古い Claude Code への送信の記録 ${deletedSends} 件を消しました`);
    const deletedPermissions = ccPermissionStore.prune(new Date(now().getTime() - CC_PERMISSION_KEEP_DAYS * 24 * 60 * 60 * 1000));
    if (deletedPermissions > 0) log(`古い Claude Code の許可の要求の記録 ${deletedPermissions} 件を消しました`);
    const deletedStarts = ccStarts.prune(new Date(now().getTime() - CC_START_KEEP_DAYS * 24 * 60 * 60 * 1000));
    if (deletedStarts > 0) log(`古い Claude Code の起動の確認の記録 ${deletedStarts} 件を消しました`);
    const deletedReplies = ccReplies.prune(new Date(now().getTime() - CC_REPLY_KEEP_DAYS * 24 * 60 * 60 * 1000));
    if (deletedReplies > 0) log(`古い Claude Code の返事の記録 ${deletedReplies} 件を消しました`);
    const deletedChannels = ccChannelStore.prune(new Date(now().getTime() - CC_CHANNEL_KEEP_DAYS * 24 * 60 * 60 * 1000));
    if (deletedChannels > 0) log(`削除済みの Claude Code のチャンネルの記録 ${deletedChannels} 件を消しました`);
  },
  // 待ちに移した知らせの行（Web UI が有効なときだけ）
  ...history,
  // Claude Code のチャンネルの再同期（SELF_AGENT_CC=1 のときだけ。連携が動いていなければ何もしない）
  ...(config.cc
    ? {
        ccChannels: { reconcile: (guildId, parents, listedAt, limit) => ccChannels?.reconcile(guildId, parents, listedAt, limit) ?? 0 },
        // 終わってから SELF_AGENT_DELETE_AFTER_DAYS 日経った Claude Code のチャンネルの削除の確認（CC13）
        ccDeletes: ccChannelStore,
      }
    : {}),
  // ゲストの 1 日のターン数のうち、GUEST_TURNS_KEEP_DAYS 日より前の日の行を消す（ゲストのときだけ。Discord のゲストのサーバーには触らない）
  ...(config.guest
    ? {
        pruneGuestTurns: () =>
          guestStore.pruneTurns(formatDate(startOfLocalDay(now(), config.timeZone, GUEST_TURNS_KEEP_DAYS), config.timeZone)),
      }
    : {}),
  // .trash・.tmp・.cache の削除は発言と同じキューにセッションのジョブとして入れる（セッションのジョブが実行中ならその tick では消さない）
  turnQueue,
  now,
  log,
});

// リマインドの発火: 分の境目にそろえた 1 分ごとの tick で、時刻の来たリマインドをオーナーをメンションして投稿する。
// 予約した依頼（prompt）のターンは発言と同じキュー（turnQueue、key は #inbox・#tasks の channelId）で行う。投稿はそのチャンネルの持ち主の Bot で行う
const reminderScheduler = new ReminderScheduler({
  cfg: config,
  reminders,
  tasks,
  guildSettings,
  topicSessions,
  gateway: { ...ownerPosts, channelExists: (channelId) => gateway.channelExists(channelId) },
  // 足した人格の Bot が接続していない・投稿に失敗したら、既定の人格の Bot で #tasks・#inbox に出す
  personas,
  // 頼んだ場所がローカル（Web だけ）の知らせは、頼んだ場所に出さず #tasks・#inbox に注記つきで出し、頼んだ場所の履歴に 1 行書く
  places: placeRefs,
  resolveChannel,
  turnQueue,
  turn,
  // 予約した依頼の依頼と返事の行（Web UI が有効なときだけ）
  ...history,
  now,
  log,
});

// Claude Code のセッション（docs/plan/claude-code-sessions.md。SELF_AGENT_CC=1 のときだけ）: claude agents --json を周期で読んで cc_sessions に書き、
// hook の受け口（127.0.0.1:SELF_AGENT_CC_HOOK_PORT。Web UI とは別のサーバー）で事象を受ける。Web から送る本文は cc_sends に積み、
// 入力待ちのときだけ tmux で貼る（cc/sender.ts。待ち行列は 30 秒ごと）。Web から新しいセッションを SELF_AGENT_WORKSPACE_DIR の直下に起動する（cc/starter.ts）。
// 許可の要求は応答を保留し、Web と Discord の [許可]・[このセッションでは常に許可]・[拒否] で返す（cc/permission-hold.ts）。
// 許可の要求・質問・判断待ちと端末・RC からの指示の写しは、そのセッションの Claude Code のチャンネルに出す（cc/channel-posts.ts。#system には出さない）。
// チャンネルが無ければ、SELF_AGENT_CC_NOTIFY が 1 のとき許可の要求・質問・判断待ちのために作る（docs/plan/claude-code-questions.md §5。Q4）
let ccRegistry: CcRegistry | undefined;
let ccChannelPosts: CcChannelPosts | undefined;
let ccPermissionButtons: CcPermissionButtons | undefined;
// プロジェクトのセッションの許可の要求の 1 通（origin sdk の行。そのセッションのチャンネルに持ち主の Bot で出す）
let projectPermissionPoster: ReturnType<typeof createPermissionPoster> | undefined;
// 再起動の前に保留していて expired にした許可の要求（出した 1 通を「時間切れ」に書き換える）
let ccRecoveredPermissions: CcPermissionRow[] = [];
let ccSender: CcSender | undefined;
let ccStarter: CcStarter | undefined;
let ccPermissions: CcPermissionHold | undefined;
let ccHookServer: CcHookServer | undefined;
// 返事を Discord に戻す（CC8。Discord から頼んだ送信が届いたセッションの Stop を、頼んだチャンネルに出す）
let ccReplier: CcReplier | undefined;
// 画面の写し（Web）と、セッション → ペインの引き当て（pid の祖先と pane_pid。§3.1）
let ccTmux: Tmux | undefined;
let ccPanes: CcPaneResolver | undefined;
// /api/status の cc（hook の受け口が待ち受けているか・tmux のサーバー・複数行）
let ccStatusOf: (() => CcStatus) | undefined;
// SDK のツール cc_list・cc_send・cc_start（CC7）と、その確認のボタンが使う送信・起動。確認の失効（10 分）は下の ccConfirmExpirer
let ccTools: CcToolDeps | undefined;
// 右腕（#inbox・#<NAME>）のツール session_open・topic_list・topic_move の処理（M6）。Web の枝の後で 1 回だけ作る（中の数が 1 日の上限の歯止め）
let rightHand: ReturnType<typeof createRightHand> | undefined;
let ccRuntime: CcConfirmRuntime | undefined;
const ccHookToken = process.env.SELF_AGENT_CC_HOOK_TOKEN;
if (
  config.cc &&
  ccClaudePath !== undefined &&
  ccTmuxPath !== undefined &&
  config.ccHookPort !== undefined &&
  ccHookToken !== undefined &&
  ccHookToken !== ""
) {
  // 保留してよいのは一覧にあるセッションの要求だけ（registry は下で作る）
  let knownSessions: CcRegistry | undefined;
  const permissionHold = new CcPermissionHold({
    cfg: config,
    store: ccPermissionStore,
    known: (sessionId) => knownSessions?.knows(sessionId) ?? false,
    now,
    log,
  });
  ccPermissions = permissionHold;
  // プロジェクトのセッションの canUseTool（origin sdk の行）。registry に訊かずに同じ保留・同じボタンで答える
  const projectPoster = createPermissionPoster({
    gateway: ownerPosts,
    permissions: ccPermissionStore,
    topicSessions,
    cfg: config,
    home: homedir(),
    holdSec: config.ccPermissionHoldSec,
    questionHoldSec: config.ccQuestionHoldSec,
    ...history,
    log,
  });
  projectPermissionPoster = projectPoster;
  projectPermissionBridge = createPermissionBridge({
    permissions: ccPermissionStore,
    hold: permissionHold,
    poster: projectPoster,
    holdSec: config.ccPermissionHoldSec,
    questionHoldSec: config.ccQuestionHoldSec,
    workspaceDir: config.workspaceDir,
    home: homedir(),
    // 計画（ExitPlanMode）を許可したら許可のモードを default に戻し、そのチャンネルに 1 行出す（失敗は log だけ）
    ...(sessionMode === undefined
      ? {}
      : {
          planApproved: (context: RunContext) => {
            const outcome = setSessionMode({ guildId: context.guildId, channelId: context.channelId, mode: "default", by: "plan" }, sessionMode);
            if (outcome.result !== "changed") return;
            ownerPosts.send(context.channelId, MODE_PLAN_APPROVED_TEXT).catch((error: unknown) => {
              log(`計画の許可の後のモードの知らせを投稿できませんでした（${error instanceof Error ? error.name : typeof error}）`);
            });
          },
        }),
    log,
  });
  const registry = new CcRegistry({
    cfg: config,
    agents: new AgentsClient({ claudePath: ccClaudePath }),
    dirs: new ClaudeDirs(),
    store: ccSessions,
    now,
    // 送信の待ち行列が空でない・起動したセッションをまだ一覧で見つけていない間は、見ていなくても設定の周期で一覧を読む（返事は hook で届くので待たない）
    busy: () => ccSends.countActive() > 0 || ccStarter?.busy() === true,
    // 許可の要求を保留している間は 5 秒ごとに読み、status で「他で答えられた」を見る
    permissions: permissionHold,
    // 一覧から消えたセッション: チャンネルがあれば、終わったことをそこに 1 行出して完了カテゴリへ移す。
    // 返事を追いかけていれば、追いかけのチャンネルに「終わりました」を出して止める（cc/channels.ts の ccEndedHandler。#system には出さない）
    ended: ccEndedHandler({ channels: () => ccChannels, replier: () => ccReplier }),
    // 同じ session_id が一覧に戻ったら、終わったチャンネルを開き直してカテゴリ「Claude Code」へ戻す
    revived: (session) => {
      ccChannels?.revived(session);
    },
    // 採った hook の事象（Stop）を返事の追いかけと送信に渡す（Stop で作業中に積んだ送信を周期を待たずに試す）
    // 端末・RC から打った指示（UserPromptSubmit）は、チャンネルがあればそこに写す（CC12）
    onEvent: (event) => {
      ccSender?.onEvent(event);
      ccReplier?.onEvent(event);
      ccChannelPosts?.onEvent(event);
    },
    log,
  });
  knownSessions = registry;
  ccRegistry = registry;
  // 許可の要求・質問・判断待ちはそのセッションのチャンネルに出し、無ければ作る（SELF_AGENT_CC_NOTIFY=0 なら作らない）
  const channelPosts = new CcChannelPosts({
    cfg: config,
    channels: ccChannelStore,
    // ccChannels は下で作る
    ensureChannel: () => ccChannels,
    gateway,
    permissions: ccPermissionStore,
    sessions: ccSessions,
    sends: ccSends,
    registry,
    // 判断待ちの知らせの 1 時間の上限
    waitBudget: new CcWaitBudget(),
    home: homedir(),
    // Web UI が有効なら、許可の要求・判断待ち・端末の指示の写しを会話に書く（CC14）
    ...history,
    now,
    log,
  });
  ccChannelPosts = channelPosts;
  permissionHold.listen(channelPosts);
  // 質問の今の問と次の 1 通。プロジェクトのセッションの質問（origin sdk）はそのセッションの題名・プロジェクトで（端末の文なし）
  const questionPlaces = questionPlacesByOrigin({ permissions: ccPermissionStore, sdk: projectPoster, hook: channelPosts });
  // 許可の要求のボタン（チャンネルの 1 通。再起動の前に #system に出したものも）。SELF_AGENT_CC_NOTIFY によらず作る
  ccPermissionButtons = {
    answer: (id, decision) => permissionHold.answer(id, decision, "discord"),
    // プロジェクトのセッションの要求（origin sdk）はそのセッションの題名・プロジェクトで書き換える
    resolvedMessage: resolvedMessageByOrigin({
      permissions: ccPermissionStore,
      sdk: (id) => projectPoster.resolvedMessage(id),
      hook: (id) => channelPosts.resolvedMessage(id),
    }),
    // 答えた（関わった）ら、押したサーバーにそのセッションのチャンネルを作る（CC11）
    answered: (id, guildId) => ccPermissionAnswered(id, guildId ?? undefined),
    // 質問（AskUserQuestion）の選択肢のボタン・セレクト・モーダル（Q2）。途中の答えはプロセスの中
    questions: {
      flow: new CcQuestionFlow(),
      pendingQuestion: questionPlaces.pendingQuestion,
      answerQuestion: (id, requestHash, picks) => permissionHold.answerQuestion(id, requestHash, picks, "discord"),
      stepMessage: questionPlaces.stepMessage,
    },
  };
  // 受け付けを始める前に、再起動で pending のまま残った許可の要求を expired にする（出した 1 通は Discord につないだ後に書き換える）
  ccRecoveredPermissions = permissionHold.recover();
  const hookServer = createCcHookServer({
    host: "127.0.0.1",
    port: config.ccHookPort,
    token: ccHookToken,
    receiver: registry,
    permissions: permissionHold,
    // 常に許可のファイルのルールは、要求の cwd が属する workspace の直下のプロジェクトの中だけ
    ruleContext: { workspaceDir: config.workspaceDir, home: homedir() },
    now,
    log,
  });
  ccHookServer = hookServer;
  const tmux = createTmux({ tmuxPath: ccTmuxPath });
  ccTmux = tmux;
  const panes = new CcPaneResolver({ tmux, parentOf: procParentPid() });
  ccPanes = panes;
  // claude の pid がペインの端末と同じ端末の前面の組に居るか（包みの bash で起動したペインの見分け。#502）
  const frontOf = procForeground();
  ccSender = new CcSender({
    cfg: config,
    registry,
    // 取り込みの途中のセッションには積まない・届けない
    holds: (sessionId) => ccTakeover?.holds(sessionId) === true,
    panes,
    frontOf,
    tmux,
    sends: ccSends,
    sessions: ccSessions,
    notify,
    // Discord から頼んだ送信が届いたら返事の追いかけを始め、貼っている途中に来た Stop を扱う
    onFinished: (row) => ccReplier?.onSendFinished(row),
    // 積んだ直後にチャンネルを作って写し、届け待ち・終わりの印を付ける（CC11。ccChannels は下で作る）
    channels: {
      announce: async (row, guildId) => ccChannels?.announce(row, guildId),
      settled: (row) => ccChannels?.settled(row),
      dialog: (row) => ccChannels?.dialog(row),
    },
    now,
    log,
  });
  // 返事はそのチャンネルの持ち主の Bot で出し、Web UI が有効なら会話に notice（Claude Code のチャンネルは agent）を書く
  // （チャンネルのサーバーは Web で開けるチャンネルと同じ引き方。Claude Code のチャンネルも引く）
  const channelOf = webChannelLookup({ cfg: config, resolveChannel, guildSettings, topicSessions, ccChannels: ccChannelStore });
  ccReplier = new CcReplier({
    cfg: config,
    sessions: ccSessions,
    sends: ccSends,
    replies: ccReplies,
    posts: ownerPosts,
    rcUrl: (sessionId) => {
      const bridge = registry.snapshot().sessions.find((session) => session.sessionId === sessionId)?.bridgeSessionId;
      return bridge === undefined ? undefined : ccRcUrl(bridge);
    },
    // 開いている Claude Code のチャンネルがあれば、返事は常にそこへ（CC11）
    channelFor: (sessionId) => ccChannelStore.openFor(sessionId)?.channelId,
    // 削除されていない cc のチャンネル（そこからの送信では追いかけを立てない）
    isCcChannel: (channelId) => {
      const row = ccChannelStore.get(channelId);
      return row !== undefined && row.state !== "deleted";
    },
    ...history,
    guildOf: (channelId) => channelOf(channelId)?.guildId,
    personaOf: (channelId) => personas.ownerOf(channelId),
    now,
    log,
  });
  // 受け付けを始める前に、再起動で delivering のまま残った送信を unconfirmed に、待ちの上限を過ぎたものを gave_up にする
  ccSender.recover();
  ccStarter = new CcStarter({
    cfg: config,
    // 直下のディレクトリのうち、self-agent の場所と Claude Code の設定の場所に重なるものは起動しない
    places: ccPlacesOf(config, homedir()),
    claudePath: ccClaudePath,
    registry,
    panes,
    tmux,
    sends: ccSends,
    sessions: ccSessions,
    sender: ccSender,
    // 起動したセッションを一覧で見つけたら、そのチャンネルを作って最初の指示を写す（CC11）
    onBound: (bound) => ccChannels?.started(bound),
    memAvailable: procMemAvailable(),
    now,
    log,
  });
  ccStatusOf = () =>
    ccStatus({
      panes,
      hookListening: () => hookServer.address() !== undefined,
      store: ccSessions,
      permissions: ccPermissionStore,
      unifyReady: () => unifyReady,
    });
  // 確認は頼んだチャンネルに、その持ち主の Bot で投稿する（ローカルの場所では cc_send・cc_start を断る）
  ccTools = createCcTools({
    cfg: config,
    registry,
    panes,
    sender: ccSender,
    starter: ccStarter,
    sends: ccSends,
    starts: ccStarts,
    gateway: ownerPosts,
    places: placeRefs,
    log,
  });
  ccRuntime = { sender: ccSender, starter: ccStarter, registry, panes };
  // セッションの Discord のチャンネル（CC10）。作るのは手動の口（Web・/cc open）だけで、発言はまだ届けない（CC11）。投稿は既定の人格の Bot
  ccChannels = new CcChannels({
    cfg: config,
    store: ccChannelStore,
    sends: ccSends,
    sender: () => ccSender,
    // 終わったチャンネルの [起動して続ける]（CC13）
    starter: () => ccStarter,
    sessions: ccSessions,
    // Discord から頼んだ送信・起動は、頼んだチャンネルのサーバーに作る
    guildOf: (channelId) => channelOf(channelId)?.guildId,
    guildSettings,
    registry,
    panes,
    gateway,
    queue: layoutQueue,
    channelOps,
    home: homedir(),
    // Web UI が有効なら、発言・写し・届かなかった・終わった・戻ったを会話に書く（CC14）
    ...history,
    now,
    log,
  });
  // 取り込みの待ち（チャンネル作成の期限・SIGTERM の前の間・終了の見届け）。reject しない。作成が先に返ると期限のタイマーだけ残るので、unref して終了を引き止めない
  const takeoverSleep = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      setTimeout(resolve, ms).unref();
    });
  const takeover = new CcTakeover({
    db,
    cfg: config,
    home: homedir(),
    claudeConfigDir: config.claudeConfigDir,
    registry,
    panes,
    probePane: (paneId, pid, panePid) => probePaneState({ tmux, paneId, now: () => now().getTime(), front: () => frontOf(pid, panePid) }),
    dirs: new ClaudeDirs(),
    takeovers: ccTakeovers,
    ccChannels: ccChannelStore,
    ccSessions,
    ccSends,
    ccPermissions: ccPermissionStore,
    topicSessions,
    placeModel: (project) => resolveTopicModel({ persona: false, projectDir: project, generalDir: config.generalDir, placeSettings })?.model,
    placeAssignee: (project) => placeAssigneeOf({ persona: false, projectDir: project, generalDir: config.generalDir, placeSettings }),
    sdkSessions: sessions,
    ready: () => projectSessions?.ready() === true,
    checkSessionProject: (name) =>
      projectSessions === undefined ? { ok: false, reason: "not_set_up" } : checkSessionProject(name, projectSessions),
    verifiedProjectDir: (name) => verifiedProjectDir(name, ccPlacesOf(config, homedir())),
    // /new と同じ作り方（既定の人格の Bot。sessions の行は本体が commit で作る）
    createChannel: (guildId, title, projectDir) => createTopicChannel(guildId, title, { gateway, guildSettings, log }, undefined, projectDir),
    queue: layoutQueue,
    channelOps,
    gateway,
    ...history,
    kill: (pid) => {
      process.kill(pid, "SIGTERM");
    },
    readProc: readProcStat,
    readBtime: readProcBtime,
    sleep: takeoverSleep,
    now,
    ownPid: process.pid,
    note: TAKEOVER_NOTE,
    log,
  });
  ccTakeover = takeover;
  ccTakeEntry = {
    takeover,
    takeovers: ccTakeovers,
    gateway,
    ready: () => projectSessions?.ready() === true,
    counts: () => {
      const views = registry.snapshot().sessions;
      return {
        running: views.filter((view) => view.state === "running").length,
        waiting: views.filter((view) => view.state === "needs_input").length,
      };
    },
    rcUrl: (sessionId) => {
      const bridge = registry.snapshot().sessions.find((view) => view.sessionId === sessionId)?.bridgeSessionId;
      return bridge === undefined ? undefined : ccRcUrl(bridge);
    },
    timeZone: config.timeZone,
  };
  // 確認の失効（10 分）を 1 分ごとに確かめる
  ccTakeoverExpirer = new CcTakeoverExpirer({ takeover, log });
  // 起動時の前段（DB だけ）: 再起動の前に running だった行を failed（restart）にする。一覧の最初の読み取りと操作の受け付けより前
  try {
    takeover.recoverRunning();
  } catch (error) {
    log(`Claude Code: 取り込みの起動時の片付け（前段）に失敗しました（${error instanceof Error ? error.name : typeof error}）`);
  }
}
// cc_send・cc_start の確認の失効（10 分）。SELF_AGENT_CC が無効でも動かし、再起動の前に出した確認が残っていれば取り消して注記する
const ccConfirmExpirer = new CcConfirmExpirer({
  cfg: config,
  ccSends,
  ccStarts,
  ccSessions,
  ccPosts: ownerPosts,
  ccEnabled: () => ccRuntime !== undefined,
  now,
  log,
});
// 右腕の場所を変える確認の失効（10 分）。SELF_AGENT_CC が無効でも動かす（確認の行が無ければ何もしない。再起動の前に出した確認も期限が来れば書き換える）
const topicProposalExpirer = new TopicProposalExpirer({ proposals: topicProposals, log });

// GitHub の通知の [対応]（docs/plan/github-notifications.md §5・§6、docs/plan/claude-code-sessions.md §6。SELF_AGENT_GITHUB と SELF_AGENT_CC の両方のときだけ）:
// そのリポジトリの Claude Code のセッションに固定のテンプレートを cc_sends（origin github）で積み、無ければそのディレクトリで起動して積む。
// 地図（~/workspace の remote）を読む git は起動時に PATH から 1 回解決する。無い・ワークスペースが workDir・dataDir と重なるなら [対応] を付けない（§7.2）
// 配線する [対応] の宛先は、同じ条件の下で作る githubTopics（その PR・Issue の話題。docs/plan/terminal-handover.md の H5）。githubHandoff は [やめる] だけに使う
if (config.github && ccRegistry !== undefined && ccPanes !== undefined && ccTmux !== undefined && ccSender !== undefined && ccStarter !== undefined) {
  const handoffGitPath = resolveCommandPath("git");
  const workspaceReal = (() => {
    try {
      return realpathSync(config.workspaceDir);
    } catch {
      return undefined;
    }
  })();
  const overlaps = (a: string, b: string): boolean => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
  const dataReal = (() => {
    try {
      return realpathSync(config.dataDir);
    } catch {
      return config.dataDir;
    }
  })();
  if (handoffGitPath === undefined) log("git が見つからないため、#github に [対応] を付けません");
  else if (workspaceReal !== undefined && (overlaps(workspaceReal, realWorkDir) || overlaps(workspaceReal, dataReal))) {
    log("SELF_AGENT_WORKSPACE_DIR が workDir・dataDir と重なるため、#github に [対応] を付けません");
  } else {
    githubHandoff = new GithubHandoff({
      workspaceDir: config.workspaceDir,
      gitPath: handoffGitPath,
      store: githubStore,
      sends: ccSends,
      registry: ccRegistry,
      panes: ccPanes,
      tmux: ccTmux,
      sender: ccSender,
      starter: ccStarter,
      now,
      log,
    });
    // [対応] の宛先（docs/plan/terminal-handover.md の H5）: その PR・Issue の話題（プロジェクトのセッション）を作る。
    // プロジェクトのセッションの設定（unify-setup）が済んでいなくても作る（ボタンは付き、押すと「設定が済んでいません」の文を返す。projectSessions は
    // SELF_AGENT_CC=1 なら在るので、この if は型のため）。topicStart は下で定義するので、押したときに読むクロージャで渡す
    if (projectSessions !== undefined) {
      githubTopics = new GithubTopicHandoff({
        workspaceDir: config.workspaceDir,
        gitPath: handoffGitPath,
        store: githubStore,
        topics: githubTopicStore,
        topicSessions,
        channelExists: (id) => gateway.channelExists(id),
        setUpGuild: () => config.allowedGuildIds.find((id) => guildSettings.get(id) !== undefined),
        start: (input) => startTopic(input, topicStart),
        runningTurns: () => handler.runningTurns(),
        now,
        log,
      });
    }
  }
}

// GitHub の通知（docs/plan/github-notifications.md。SELF_AGENT_GITHUB=1 のときだけ）: 自前のタイマーで gh api の通知を取り、#github に投稿する。
// gh は起動時に PATH から 1 回解決する（無ければ取得せず、#system に 1 回知らせる）。投稿は既定の人格の Bot
const ghPath = config.github ? resolveGhPath() : undefined;
const githubPoller = createGithubPoller({
  cfg: config,
  // [対応] を付ける（SELF_AGENT_CC も有効で、話題を作る口を準備できたときだけ。地図はワークスペースの直下のリポジトリだけ）
  ...(githubTopics === undefined ? {} : { handoff: githubTopics }),
  gh: ghPath === undefined ? undefined : new GhClient({ ghPath }),
  store: githubStore,
  guildSettings,
  gateway,
  notify,
  now,
  log,
});

// 作ったプロジェクトの配信: ポートと公開 URL の両方があるときだけ、127.0.0.1 で待ち受ける（tailnet には tailscale serve で出す）
let staticServer: StaticServer | undefined;
if (config.servePort !== undefined && config.publicBaseUrl !== undefined) {
  mkdirSync(projectsDir, { recursive: true });
  staticServer = createStaticServer({
    host: "127.0.0.1",
    port: config.servePort,
    projectsDir,
    projects,
    allowedLogin: config.serveAllowedLogin,
    timeZone: config.timeZone,
    log,
  });
}

// Web UI（docs/plan/web-ui.md）: ポートとログインの両方があるときだけ、127.0.0.1 で待ち受ける（tailnet には tailscale serve で出す）。
// lifecycle（停止中か）は下で作る（要求のときに読む）
const startedAt = now();
let webServer: WebServer | undefined;
// 話題を始める口（POST /api/topics と右腕の session_open で同じ実体。seed は右腕だけが渡す）
const topicStart = {
  gateway,
  personas,
  guildSettings,
  topicSessions,
  queue: layoutQueue,
  history: config.web ? historyStore : undefined,
  submitText: (input: Parameters<typeof handler.submitText>[0]) => handler.submitText(input),
  defaultConnected: () => gateway.connected(),
  seeds,
  ...(projectSessions === undefined ? {} : { projectSessions }),
  placeSettings,
  localPlaces,
  log,
};
// GET /api/topics の元（右腕の topic_list と共有する。Web が無効なら undefined）
let topicCollect: ReturnType<typeof createTopicCollector> | undefined;
if (config.web && config.webPort !== undefined && config.webAllowedLogin !== undefined) {
  // リマインドとプロジェクトの一覧のチャンネルの表示名（同じものを渡す）
  const webChannelName = webChannelNamer({
    cfg: config,
    guildSettings,
    topicSessions,
    resolveChannel,
    ...(ccChannels === undefined ? {} : { ccChannels: ccChannelStore }),
  });
  // Claude Code のチャンネル（CC14。SELF_AGENT_CC で連携が動くときだけ）: 会話の一覧・/turns に kind cc で出し、送信はそのセッションに積む
  const webCc =
    ccChannels === undefined || ccRegistry === undefined
      ? undefined
      : {
          store: ccChannelStore,
          describe: ccChannelDescriber({
            registry: ccRegistry,
            workspaceDir: config.workspaceDir,
            home: homedir(),
            sends: ccSends,
            permissions: { store: ccPermissionStore, holdSec: config.ccPermissionHoldSec, questionHoldSec: config.ccQuestionHoldSec },
            sessions: ccSessions,
            now,
          }),
        };
  // /messages・/api/cc/channels/<id>/close・既読の POST /api/topics/ch:<id>/read で同じ引き方（Claude Code のチャンネルも通す）
  const webChannelOf = webChannelLookup({
    cfg: config,
    resolveChannel,
    guildSettings,
    topicSessions,
    ...(ccChannels === undefined ? {} : { ccChannels: ccChannelStore }),
  });
  // 話題の一覧の配線。collect は右腕の topic_list と同じ関数（proposals も入れた deps から 1 度だけ作る）
  const webTopicDeps: Parameters<typeof topicRoutes>[0] = {
      cfg: config,
      guildSettings,
      topicSessions,
      history: historyStore,
      personas,
      handler,
      places: ccPlacesOf(config, homedir()),
      home: homedir(),
      // 群の判定（projectOf）は実際の場所で比べる（読めなければ設定のまま）
      workspaceRoot: (() => {
        try {
          return realpathSync(config.workspaceDir);
        } catch {
          return config.workspaceDir;
        }
      })(),
      ...(projectPermissionBridge === undefined
        ? {}
        : {
            projectPermissions: {
              store: ccPermissionStore,
              sessions,
              holdSec: config.ccPermissionHoldSec,
              questionHoldSec: config.ccQuestionHoldSec,
            },
          }),
      ...(ccRegistry === undefined
        ? {}
        : {
            cc: {
              registry: ccRegistry,
              channels: ccChannelStore,
              permissions: ccPermissionStore,
              sends: ccSends,
              starts: ccStarts,
              holdSec: config.ccPermissionHoldSec,
              questionHoldSec: config.ccQuestionHoldSec,
            },
          }),
      // POST /api/topics（M4。sessionRoutes に渡している物と同じ実体）
      start: topicStart,
      // POST /api/topics/ch:<id>/place（M5。/move と同じ実体。結果は持ち主の Bot でチャンネルに投稿する）
      move: { ...moveDeps, ownerPosts },
      // POST /api/topics/ch:<id>/mode（/mode と同じ実体。変えた文は持ち主の Bot でチャンネルに投稿する）
      ...(sessionMode === undefined
        ? {}
        : {
            mode: {
              deps: sessionMode,
              post: async (channelId: string, text: string) => {
                await ownerPosts.send(channelId, text);
              },
            },
          }),
      // 右腕の場所を変える確認を「あなたの番」に付ける（M6e）。POST /api/topics/moves/<id>/accept・/keep（M6g）も同じ実体
      proposals: topicProposals,
      // 既読（M7）。GET /api/topics の reads と POST /api/topics/ch:<id>/read（会話の判定は /messages と同じ webChannelOf）
      reads: { store: topicReads, lookup: webChannelOf },
      // ピン留め（#507）。GET /api/topics の pins・pinMax・handPins と POST /api/topics/ch:<id>/pin（会話の判定は reads と同じ webChannelOf）
      pins: { store: topicPins, lookup: webChannelOf },
      // 利用枠待ちの話題を あなたの番 から外し、limited（until = due_at）を付ける（#483 の PR-3a）
      limitRetries,
      // 場所の担当の表示名を話題の行の assignee に（#451 の PR-4）
      placeSettings,
      now,
  };
  const webTopicCollect = createTopicCollector(webTopicDeps);
  topicCollect = webTopicCollect;
  webServer = createWebServer({
    host: "127.0.0.1",
    port: config.webPort,
    allowedLogin: config.webAllowedLogin,
    ...(process.env.SELF_AGENT_WEB_TOKEN === undefined || process.env.SELF_AGENT_WEB_TOKEN === ""
      ? {}
      : { token: process.env.SELF_AGENT_WEB_TOKEN }),
    staticDir: fileURLToPath(new URL("./web/static/", import.meta.url)),
    templateSiteDir: join(WEB_TEMPLATE_DIR, "site"),
    routes: [
      ...statusRoutes({
        cfg: config,
        version: readPackageVersion,
        startedAt,
        stopping: () => lifecycle.stopping(),
        personas,
        ...(guest === undefined ? {} : { guestConnected: () => guest.connected() }),
        shellState: {
          configured: config.shell,
          enabled: () => shellState.enabled(),
          failedItems: () => shellState.failedItems(),
        },
        queue: turnQueue,
        running: () => handler.runningTurns().length,
        serving: () => staticServer?.listening() ?? false,
        ...(githubPoller === undefined ? {} : { githubStatus: () => githubPoller.status() }),
        guildSettings,
        env: process.env,
        ...(ccStatusOf === undefined ? {} : { cc: ccStatusOf }),
      }),
      ...usageRoutes({ cfg: config, usage, attachments, now }),
      ...channelRoutes({
        cfg: config,
        guildSettings,
        topicSessions,
        projects,
        history: historyStore,
        personas,
        resolveChannel,
        ...(webCc === undefined ? {} : { cc: webCc }),
        // 右腕の場所を変える確認を会話のタブのカードに出す（M6g。topicRoutes の proposals と同じ実体）
        proposals: topicProposals,
        // 既読（M7）を一覧の reads に出す（topicRoutes の reads と同じ実体）
        reads: topicReads,
        // プロジェクトのセッションの許可の要求（origin sdk）を会話のタブのカードに出す
        ...(projectPermissionBridge === undefined
          ? {}
          : {
              projectPermissions: {
                store: ccPermissionStore,
                sessions,
                now,
                holdSec: config.ccPermissionHoldSec,
                questionHoldSec: config.ccQuestionHoldSec,
              },
            }),
      }),
      // 話題の一覧（セッション・プロジェクトのセッション・Claude Code のセッションを 1 つの形に。docs/plan/web-ui-v3.md §11 の M1）
      ...topicRoutes({ ...webTopicDeps, collect: webTopicCollect }),
      ...devlogRoutes({ cfg: config, now }),
      ...turnRoutes({
        cfg: config,
        guildSettings,
        topicSessions,
        resolveChannel,
        handler,
        ...(ccChannels === undefined ? {} : { cc: { store: ccChannelStore, channels: ccChannels, ...(ccRegistry === undefined ? {} : { registry: ccRegistry }) } }),
        now,
        log,
      }),
      ...taskRoutes({ tasks, reminders, log }),
      ...reminderRoutes({
        cfg: config,
        reminders,
        channelName: webChannelName,
        log,
      }),
      ...memoryRoutes({ memories, log }),
      ...noticeRoutes({ notices: noticeStore, guildSettings, now }),
      // GitHub の通知（SELF_AGENT_GITHUB が無効なら 404）とナレッジは読むだけ
      ...githubRoutes({
        cfg: config,
        store: githubStore,
        status: githubPoller === undefined ? undefined : () => githubPoller.status(),
        // [対応]（話題を作る。SELF_AGENT_CC も有効なときだけ）
        ...(githubTopics === undefined ? {} : { handoff: githubTopics }),
      }),
      ...knowledgeRoutes({ knowledge }),
      // この機械の Claude Code のセッションの一覧と画面の写し（SELF_AGENT_CC が無効なら 404）
      // 送信（/send・/cancel）は SELF_AGENT_CC が有効なときだけ
      ...ccRoutes({
        registry: ccRegistry,
        panes: ccPanes,
        tmux: ccTmux,
        workspaceDir: config.workspaceDir,
        home: homedir(),
        ...(ccSender === undefined ? {} : { sender: ccSender, sends: ccSends }),
        // 起動（/api/cc/projects・POST /api/cc/sessions）
        ...(ccStarter === undefined ? {} : { starter: ccStarter }),
        // 許可の要求（/api/cc/permissions と一覧の permission）
        ...(ccPermissions === undefined
          ? {}
          : {
              permissions: {
                hold: ccPermissions,
                // Web で答えた（関わった）ら、最初の /setup 済みのサーバーにチャンネルを作る（CC11）
                answered: (id: number) => ccPermissionAnswered(id, undefined),
                store: ccPermissionStore,
                holdSec: config.ccPermissionHoldSec,
                questionHoldSec: config.ccQuestionHoldSec,
              },
            }),
        // 返事の追いかけ（一覧の follow・/unfollow）
        ...(ccRegistry === undefined ? {} : { follows: ccSessions, log }),
        // セッションの Discord のチャンネル（一覧の channel・/channel）
        ...(ccChannels === undefined ? {} : { channels: { store: ccChannels, allowedGuildIds: config.allowedGuildIds, lookup: webChannelOf } }),
        now,
      }),
      // 取り込み（札の判定・確認・進める・やめる。取り込みの本体が無ければ（Claude Code の連携が動いていなければ）404）
      ...ccTakeoverRoutes({ takeover: () => ccTakeover, takeovers: ccTakeovers, cfg: config, guildSettings }),
      // 作ったプロジェクトのファイルを読むだけ（配信が無効でも出す）
      ...projectRoutes({
        cfg: config,
        projects,
        projectsDir,
        channelName: webChannelName,
        // 新しいセッションのプロジェクトの選択肢（SELF_AGENT_CC によらない）
        workspace: ccPlacesOf(config, homedir()),
      }),
      // 話題を始めるときに選べるモデルの一覧と場所の既定（読むだけ。#451 の PR-3）
      ...modelRoutes({ cfg: config, placeSettings }),
      // 場所の担当の表示名と既定のモデルを読み書きする（Web の設定の「場所」。#451 の PR-4）
      ...placeSettingRoutes({
        placeSettings,
        generalDir: config.generalDir,
        projectExists: (name) => verifiedProjectDir(name, ccPlacesOf(config, homedir())) !== undefined,
      }),
      // セッションの操作は Discord のコマンドと同じ session-ops.ts を通す。チャンネルを作るのは既定の人格の Bot（/new と同じキュー）、
      // /close の確認と /renew の結果は持ち主の Bot で Discord にも投稿する
      ...sessionRoutes({
        cfg: config,
        resolveChannel,
        gateway,
        defaultConnected: () => gateway.connected(),
        guildSettings,
        topicSessions,
        queue: layoutQueue,
        personas,
        ownerPosts,
        tasks,
        channelOps,
        turnQueue,
        turn,
        projects,
        projectsDir,
        inboxRotator,
        // Web の /wait・/close・/renew でも利用枠待ちの自動のやり直しを取り消す
        limitRetries,
        // ［モデルを変える］は実行中のターンが在れば断る
        runningTurns: () => handler.runningTurns(),
        history: historyStore,
        ...(projectSessions === undefined ? {} : { projectSessions }),
        placeSettings,
        localPlaces,
        log,
      }),
    ],
    stopping: () => lifecycle.stopping(),
    now,
    log,
  });
} else if (config.webPort !== undefined || config.webAllowedLogin !== undefined) {
  log("Web UI は無効です（SELF_AGENT_WEB_PORT と SELF_AGENT_WEB_ALLOWED_LOGIN の両方が要ります）");
}
// 右腕のツールの処理（M6）。Web・SELF_AGENT_CC が無効でも作る（一覧は disabled、General は軽いセッションになる）
rightHand = createRightHand({
  cfg: config,
  resolveChannel,
  personas,
  topicSessions,
  start: topicStart,
  ...(topicCollect === undefined ? {} : { collect: topicCollect }),
  proposals: topicProposals,
  now,
  log,
});

// 全人格の Bot とゲスト Bot を止める（1 つが失敗しても残りは止める）
const stopGateways = async (): Promise<void> => {
  const results = await Promise.allSettled([
    ...[gateway, ...personaGateways.map((bot) => bot.gateway)].map((bot) => bot.stop()),
    ...(guest === undefined ? [] : [guest.stop()]),
  ]);
  const failed = results.find((result) => result.status === "rejected");
  if (failed !== undefined) throw failed.reason;
};

// 停止: シグナルで新しい受付と定期処理（リマインドの発火・GitHub の通知のポーリングを含む）を止め、進行中の処理（返信まで）と実行中のチャンネルの移動を最大 shutdownGraceSec 秒待ってから gateway・静的サーバー・Web UI・DB を閉じる
const lifecycle = createShutdown(
  {
    cfg: config,
    gateway: { stop: stopGateways },
    queues: [turnQueue, layoutQueue, { idle: async () => guest?.idle() }, { idle: async () => ccChannels?.idle() }],
    scheduler,
    reminderScheduler,
    ...(githubPoller === undefined ? {} : { githubPoller }),
    // 実行中のジョブは待たずに中断し（failed / interrupted）、始めていないものは次の起動で入れ直す
    ...(jobs === undefined ? {} : { jobs }),
    channelOps,
    staticServer,
    webServer,
    ...(ccRegistry === undefined ? {} : { ccRegistry }),
    ...(ccSender === undefined ? {} : { ccSender }),
    ...(ccStarter === undefined ? {} : { ccStarter }),
    // 保留中の許可の要求には空の本文を返す（端末・RC のダイアログは残る）
    ...(ccPermissions === undefined ? {} : { ccPermissions }),
    // Claude Code のチャンネルへの許可の要求・判断待ち・写し（停止の後は新しく出さず、保留をやめた 1 通の書き換えは待つ）
    ...(ccChannelPosts === undefined ? {} : { ccChannelPosts }),
    ...(ccHookServer === undefined ? {} : { ccHookServer }),
    ccConfirmExpirer,
    ...(ccTakeoverExpirer === undefined ? {} : { ccTakeoverExpirer }),
    // 取り込みの途中の 1 件（チャンネルの作成 → SIGTERM → 写し → commit）は猶予の中で終わるのを待つ
    ...(ccTakeover === undefined ? {} : { ccTakeover }),
    topicProposalExpirer,
    ...(ccReplier === undefined ? {} : { ccReplier }),
    // 統括のまとめ。窓の中の分は出さずに捨てる（再起動の後は一覧に状態が残る）
    ...(lead === undefined ? {} : { lead }),
    limitRetryScheduler,
    closeDb: () => db.close(),
    log,
  },
  // Claude Code のチャンネル（削除されていない cc_channels の行）への発言は、ターンにせずそのセッションに届ける（CC11。連携が動いていなければ黙って捨てる）
  { handleMessage: routeCcChannelMessages(ccChannelStore, () => ccChannels, handler.handleMessage), handleInteraction },
);
const onSignal = (): void => {
  if (lifecycle.stopping()) {
    log("停止中にもう一度シグナルを受けたため、待たずに終了します");
    process.exit(1);
  }
  void lifecycle.shutdown().then(() => process.exit(0));
};
process.on("SIGINT", onSignal);
process.on("SIGTERM", onSignal);
// 予期しない例外での片付けは、進行中の処理を待たずに Bot を切断して DB を閉じるだけ（上限は数秒）
crashCleanup = async () => {
  try {
    await stopGateways();
  } finally {
    db.close();
  }
};

// 起動に失敗しても（ポートの衝突など）Bot は動かし続ける。staticServer.listening() は false のまま
if (staticServer !== undefined) {
  try {
    await staticServer.start();
    log(`ページの配信を始めました（127.0.0.1:${config.servePort}）`);
  } catch (error) {
    log(`ページの配信を始められませんでした: ${error instanceof Error ? error.message : String(error)}`);
  }
}
// Web UI も同じく、起動に失敗しても Bot は動かし続ける
if (webServer !== undefined) {
  try {
    await webServer.start();
    log(`Web UI を始めました（127.0.0.1:${config.webPort}）`);
  } catch (error) {
    log(`Web UI を始められませんでした: ${error instanceof Error ? error.message : String(error)}`);
  }
}
// Claude Code の hook の受け口も同じく、起動に失敗しても Bot は動かし続ける（hooks は connection refused で普段どおり進む）。
// 一覧に無いセッションの許可の要求は保留しないので、受け口を始める前に一覧を 1 回読んでおく（読めなくても始める。周期の読み取りは後の start から）
if (ccHookServer !== undefined) {
  await ccRegistry?.tick();
  try {
    await ccHookServer.start();
    log(`Claude Code の hook の受け口を始めました（127.0.0.1:${config.ccHookPort}）`);
  } catch (error) {
    log(`Claude Code の hook の受け口を始められませんでした: ${error instanceof Error ? error.message : String(error)}`);
  }
}
// 発言を受け付ける前に 1 回診断する（#system への知らせは gateway の起動後、最初の tick で行う）
if (config.shell) await shellState.check();
// 作業ジョブ: 発言・操作を受け付ける前に、再起動で止まった running を failed / interrupted にし（作業場所は kept に）、queued をキューに入れ直す
// （知らせは gateway の起動の後。それまで run は始めない）
await jobs?.recoverState();
await gateway.start(lifecycle.handlers);
await registerCommands({ cfg: config, gateway, commands, log });
// 前回が落ちての終了なら、許可サーバーの #system に 1 回ずつ知らせ、出し終えてから印を消す
// （#system が無い・失敗は log に出すだけで、やり直さない。待たずに起動を続ける）
if (crashMark !== undefined) {
  const text = restartNotice(crashMark, config.timeZone);
  void Promise.all(
    config.allowedGuildIds.map((guildId) =>
      notify(guildId, { text }, { level: "warning" }).catch((error: unknown) => {
        log(`#system に起き直しの知らせを出せませんでした（guild=${guildId}）: ${error instanceof Error ? error.message : String(error)}`);
      }),
    ),
  ).then(() => {
    try {
      removeCrashMark(config.dataDir);
    } catch (error) {
      log(`前回の終了の印を消せませんでした: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
}
// 足した人格の Bot（同じハンドラ。発言は持ち主の Bot の分だけ、操作はどの Bot で受けても処理する）。ログインは待たずに並べて行い、
// できなくても既定の人格は動かし続ける（定期処理・リマインドは先に始める）
void startPersonaGateways(
  personaGateways.map((bot) => ({ id: bot.persona.id, gateway: bot.gateway })),
  lifecycle.handlers,
  log,
  { onSettled: (id) => loginSettled.add(id) },
);
// ゲスト Bot（ゲストのサーバーの /guest と、有効なチャンネルでのメンション・返信に答える）。ログインは待たず、できなくても既定の人格は動かし続ける
void guest?.start(lifecycle.stopping);
logUnconfiguredGuilds({ cfg: config, guildSettings, log });
// 作業ジョブ: 再起動で止まった run の #jobs への知らせを出してから、入れ直した queued を始める
await jobs?.announceRecovered();
// 取り込みの起動時の後段（Discord が要る）: 前段が失敗にした行の確認の文の書き換え・残った行き先のチャンネルの削除・後始末の残り
if (ccTakeover !== undefined) {
  try {
    await ccTakeover.recoverEffects();
  } catch (error) {
    log(`Claude Code: 取り込みの起動時の片付け（後段）に失敗しました（${error instanceof Error ? error.name : typeof error}）`);
  }
}
// 起動直後に 1 回（止まっていた間に過ぎた分を拾う）、以後は一定間隔で（リマインドは分の境目ごと）。停止を始めていれば何もしない
scheduler.start(TICK_INTERVAL_MS);
reminderScheduler.start();
githubPoller?.start();
ccRegistry?.start();
ccSender?.start();
ccStarter?.start();
// 再起動の前に保留していた要求の 1 通を「時間切れ」に書き換える
ccChannelPosts?.rewriteRecovered(ccRecoveredPermissions);
projectPermissionPoster?.rewriteRecovered(ccRecoveredPermissions);
ccChannelPosts?.start();
ccConfirmExpirer.start();
ccTakeoverExpirer?.start();
topicProposalExpirer.start();
ccReplier?.start();
limitRetryScheduler.start();
console.log(`self-agent: 起動しました（model=${config.model}）`);
