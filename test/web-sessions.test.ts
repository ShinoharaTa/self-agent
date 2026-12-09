import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, realpathSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import type { AgentRunner, RunInput, RunResult } from "../src/agent/runner.ts";
import { createSessionToolHandlers, type SessionReportArgs } from "../src/agent/tools.ts";
import { createChannelResolver } from "../src/app/access.ts";
import { CLOSE_PROMPT, closedText, confirmButtons, confirmText, SUMMARY_FAILURE_REPLY } from "../src/app/commands/close.ts";
import type { RotateNowResult } from "../src/app/inbox-rotate.ts";
import { PersonaRouter } from "../src/app/personas.ts";
import { KeyedSerialQueue } from "../src/app/queue.ts";
import {
  closeInProgress,
  closeSession,
  confirmClose,
  NO_CONVERSATION_REPLY,
  type ProjectSessionGate,
  WAITED_REPLY,
  CONTINUED_TEXT,
  welcomeText,
} from "../src/app/session-ops.ts";
import { renewedText } from "../src/app/session-renew.ts";
import { CcChannelStore } from "../src/store/cc-channels.ts";
import type { PersonaConfig } from "../src/config.ts";
import type { Gateway } from "../src/discord/gateway.ts";
import { LocalGateway } from "../src/discord/local-gateway.ts";
import { LocalIdStore } from "../src/store/local-places.ts";
import { PlaceSettingStore } from "../src/store/place-settings.ts";
import type { CloseDraft, TopicSessionStore } from "../src/store/topic-sessions.ts";
import { channelRoutes } from "../src/web/routes/channels.ts";
import { CLOSE_CONFIRM_NOTICE, sessionRoutes } from "../src/web/routes/sessions.ts";
import { createWebServer, type WebServer } from "../src/web/server.ts";
import { createStores, tempDb, tempDir } from "./helpers/db.ts";
import { FakeGateway } from "./helpers/gateway.ts";
import { RecordingChannelOps } from "./helpers/recording.ts";
import { FakeRunner, turnUsage } from "./helpers/runner.ts";

const LOGIN = "owner@example.com";
const NOW = new Date("2026-10-02T00:12:00Z");
const GUILD = "111";
const GUILD_NOT_SET_UP = "222";
const POST_HEADERS = {
  "tailscale-user-login": LOGIN,
  "sec-fetch-site": "same-origin",
  "x-self-agent": "1",
  "content-type": "application/json",
};

const MIKA: PersonaConfig = {
  id: "mika",
  name: "ミカ",
  discordTokenEnv: "SELF_AGENT_PERSONA_MIKA_DISCORD_TOKEN",
  surface: "discord",
  promptFile: "/dev/null",
  model: undefined,
  engine: "claude",
  effort: undefined,
};

const DRAFT: CloseDraft = {
  summary: "京都に 2 泊する。宿は候補を 2 つに絞った。",
  tasks: [{ title: "宿を予約する", due: "2026-10-05" }, { title: "新幹線の時刻を調べる" }, { title: "休みの申請" }],
};

type Response = { status: number; json: Record<string, unknown> };

function call(server: WebServer, method: "GET" | "POST", path: string, body?: unknown): Promise<Response> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port: server.address()!.port,
        method,
        path,
        headers: method === "POST" ? POST_HEADERS : { "tailscale-user-login": LOGIN },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => resolve({ status: res.statusCode!, json: JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    // POST の本文は JSON のオブジェクトが要る（画面は {} を送る）
    req.end(method === "GET" ? undefined : JSON.stringify(body ?? {}));
  });
}

function ok(text: string): RunResult {
  return { ok: true, text, sessionId: "session-1", usage: turnUsage(10, 2000, 300), durationMs: 4200, toolCalls: 1, contextTokens: 2310 };
}

/** session_report を呼んでから返答するターン（ツールのハンドラは run に渡された context で動く） */
function reports(args: SessionReportArgs, topicSessions: TopicSessionStore): (input: RunInput) => RunResult {
  return (input) => {
    createSessionToolHandlers(topicSessions, input.context).sessionReport(args);
    return ok("閉じる準備ができました");
  };
}

/** 背景の処理（.then の投稿まで）が済むまで待つ */
async function until(condition: () => boolean): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail("待っている状態になりませんでした");
}

/** 本物の LocalGateway に、呼び出し（メソッドの名前）を全部記録する包みを被せる */
function recordingLocalGateway(local: LocalGateway): { gateway: Gateway; calls: string[] } {
  const calls: string[] = [];
  const gateway = new Proxy(local, {
    get(target, property, receiver) {
      const value: unknown = Reflect.get(target, property, receiver);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        calls.push(String(property));
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  return { gateway, calls };
}

/**
 * /setup 済みのサーバー 111（#inbox 100・#tasks 101・mika の #<NAME> 102・進行中カテゴリ 500）と、許可しているが /setup 前の 222。
 * セッション 200（進行中）・201（完了）・202（削除済み）・203（許可していないサーバー）・204（mika の進行中）。会話のターンは steps の順
 */
async function setup(
  t: TestContext,
  steps: (topicSessions: TopicSessionStore) => Array<RunResult | Error | ((input: RunInput) => RunResult)> = () => [],
  options: { projectSessions?: ProjectSessionGate; isLocalPersona?: (personaId: string) => boolean } = {},
) {
  const db = tempDb(t);
  const stores = createStores(db, () => NOW);
  const { guildSettings, topicSessions, sessions, seeds, inboxSummaries, memories, usage, projects, tasks, history } = stores;
  const placeSettings = new PlaceSettingStore(db, () => NOW);
  guildSettings.setChannel(GUILD, "inboxChannelId", "100");
  guildSettings.setChannel(GUILD, "tasksChannelId", "101");
  guildSettings.setStateCategory(GUILD, "active", 1, "500");
  guildSettings.setPersonaInbox(GUILD, "mika", "102");
  topicSessions.create({ channelId: "200", guildId: GUILD, title: "旅行の計画", categoryId: "500" });
  sessions.set("200", "session-1");
  topicSessions.create({ channelId: "201", guildId: GUILD, title: "終わった話", categoryId: "500" });
  topicSessions.close("201", "要約");
  topicSessions.create({ channelId: "202", guildId: GUILD, title: "消した話", categoryId: "500" });
  topicSessions.markDeleted("202");
  topicSessions.create({ channelId: "203", guildId: "999", title: "よその話", categoryId: "x" });
  topicSessions.create({ channelId: "204", guildId: GUILD, title: "ミカと相談", categoryId: "500", persona: "mika" });
  sessions.set("204", "session-2");

  const gateway = new FakeGateway({
    allow: ["send", "sendMessage", "editMessage", "channelExists", "countChannelsIn"],
    record: ["createTextChannel"],
    channelIdPrefix: "900",
  });
  gateway.alive.add("500");
  const mikaGateway = new FakeGateway({ allow: ["send", "sendMessage", "editMessage"] });
  const connected = { value: true };
  // ローカルの場所への送信は記録する（Discord の偽 Gateway が空なだけでは、ローカルに吸われた送信が見えない）
  const local = recordingLocalGateway(new LocalGateway(new LocalIdStore(db)));
  const personas = new PersonaRouter({
    personas: [
      { id: "default", name: "default", engine: "claude", runner: {} as AgentRunner, gateway, connected: () => connected.value },
      { id: "mika", name: "ミカ", engine: "claude", runner: {} as AgentRunner, gateway: mikaGateway, connected: () => true },
    ],
    guildSettings,
    topicSessions,
    localGateway: local.gateway,
  });
  const cfg = { allowedGuildIds: [GUILD, GUILD_NOT_SET_UP], personas: [MIKA], publicBaseUrl: undefined, inboxChannelId: undefined };
  const resolveChannel = createChannelResolver(cfg, guildSettings, topicSessions);
  const runner = new FakeRunner(steps(topicSessions));
  const turnQueue = new KeyedSerialQueue(2);
  const channelOps = new RecordingChannelOps();
  const rotations: Array<{ guildId: string; kind: string; persona: string }> = [];
  const rotator = { result: "no_conversation" as RotateNowResult };
  const logs: string[] = [];
  const log = (line: string): number => (line.startsWith("トークン（") ? 0 : logs.push(line));
  const turn = { runner, sessions, seeds, topicSessions, inboxSummaries, memories, usage, log };
  const routes = [
    ...channelRoutes({ cfg, guildSettings, topicSessions, projects, history, personas, resolveChannel }),
    ...sessionRoutes({
      cfg,
      resolveChannel,
      gateway,
      defaultConnected: () => connected.value,
      guildSettings,
      topicSessions,
      queue: new KeyedSerialQueue(1),
      personas,
      ownerPosts: personas.ownerPosts(),
      tasks,
      channelOps,
      turnQueue,
      turn,
      projects,
      projectsDir: tempDir(t),
      inboxRotator: {
        rotateNow: async (guildId: string, kind: string, persona: string = "default") => {
          rotations.push({ guildId, kind, persona });
          return rotator.result;
        },
      },
      history,
      ...(options.projectSessions === undefined ? {} : { projectSessions: options.projectSessions }),
      placeSettings,
      ...(options.isLocalPersona === undefined ? {} : { localPlaces: { isLocalPersona: options.isLocalPersona, ids: new LocalIdStore(db) } }),
      log,
    }),
  ];
  const server = createWebServer({
    host: "127.0.0.1",
    port: 0,
    allowedLogin: LOGIN,
    staticDir: tempDir(t),
    templateSiteDir: tempDir(t),
    routes,
    stopping: () => false,
    now: () => NOW,
    log: () => undefined,
  });
  await server.start();
  t.after(() => server.close());
  /** そのチャンネルの履歴の行（種類と本文） */
  const rows = (channelId: string) => history.list(channelId, { limit: 50 }).map((row) => ({ kind: row.kind, text: row.text, persona: row.persona }));
  const openTasks = () => tasks.list({ status: "open", limit: 50 }).map((task) => ({ title: task.title, due: task.due }));
  return { db, server, gateway, mikaGateway, localCalls: local.calls, connected, runner, turnQueue, channelOps, rotations, rotator, logs, rows, openTasks, turn, placeSettings, ...stores };
}

test("POST /api/sessions: 既定の人格の Bot で進行中カテゴリにチャンネルを作り、最初の投稿をして 201 と channelId・link。log は Web から", async (t) => {
  const env = await setup(t);
  const res = await call(env.server, "POST", "/api/sessions", { guildId: GUILD, title: "  冬の旅行  " });
  assert.deepEqual(res, { status: 201, json: { channelId: "9001", link: `https://discord.com/channels/${GUILD}/9001` } });
  assert.deepEqual(env.gateway.callsOf("createTextChannel"), [
    { method: "createTextChannel", guildId: GUILD, options: { name: "冬の旅行", parentId: "500", topic: "冬の旅行" } },
  ]);
  assert.deepEqual(env.gateway.sent, [{ channelId: "9001", text: welcomeText("冬の旅行"), replyToId: undefined }]);
  const created = env.topicSessions.get("9001");
  assert.equal(created?.title, "冬の旅行");
  assert.equal(created?.state, "active");
  assert.deepEqual(env.logs, [`Web からセッションを作りました（guild=${GUILD}）`]);

  // 既定の人格（default）を明示しても同じ
  assert.equal((await call(env.server, "POST", "/api/sessions", { guildId: GUILD, title: "b", persona: "default" })).status, 201);
  assert.equal(env.topicSessions.personaOf("9002"), "default");
});

test("POST /api/sessions: 足した人格はチャンネル名 <NAME>-<題名>・その人格の Bot が最初の投稿をする", async (t) => {
  const env = await setup(t);
  const res = await call(env.server, "POST", "/api/sessions", { guildId: GUILD, title: "相談", persona: "mika" });
  assert.equal(res.status, 201);
  assert.deepEqual(env.gateway.callsOf("createTextChannel"), [
    { method: "createTextChannel", guildId: GUILD, options: { name: "ミカ-相談", parentId: "500", topic: "相談（ミカ）" } },
  ]);
  assert.deepEqual(env.gateway.sent, []);
  assert.deepEqual(env.mikaGateway.sent, [{ channelId: "9001", text: welcomeText("相談"), replyToId: undefined }]);
  assert.equal(env.topicSessions.personaOf("9001"), "mika");
  assert.deepEqual(env.logs, [`Web からセッションを作りました（guild=${GUILD}、人格 mika）`]);
});

test("POST /api/sessions（#530 の WP3）: 場所がローカルの人格はチャンネルを作らず、ローカルの番号で place local・category_id local の行を作る。最初の投稿もしない", async (t) => {
  const env = await setup(t, undefined, { isLocalPersona: (id) => id === "mika" });
  const res = await call(env.server, "POST", "/api/sessions", { guildId: GUILD, title: "相談", persona: "mika" });
  assert.equal(res.status, 201);
  const channelId = String(res.json.channelId);
  assert.match(channelId, /^1\d{20}$/);
  assert.deepEqual(env.gateway.callsOf("createTextChannel"), []);
  assert.deepEqual(env.gateway.sent, []);
  assert.deepEqual(env.mikaGateway.sent, []);
  assert.deepEqual(env.localCalls, []);
  const row = env.topicSessions.get(channelId);
  assert.equal(row?.place, "local");
  assert.equal(row?.categoryId, "local");
  assert.equal(row?.title, "相談");
  assert.equal(env.topicSessions.personaOf(channelId), "mika");
});

test("POST /api/sessions: サーバー・人格・題名の形が違えば 400、空の題名は 400 empty_title、/setup 前は 409、Bot が未接続なら 503。どれも作らない", async (t) => {
  const env = await setup(t);
  const cases: Array<[unknown, Response]> = [
    [{ title: "a" }, { status: 400, json: { error: "bad_request" } }],
    [{ guildId: "999", title: "a" }, { status: 400, json: { error: "bad_request" } }],
    [{ guildId: GUILD, title: "a", persona: "nobody" }, { status: 400, json: { error: "bad_request" } }],
    [{ guildId: GUILD, title: "a", persona: 1 }, { status: 400, json: { error: "bad_request" } }],
    [{ guildId: GUILD }, { status: 400, json: { error: "bad_request" } }],
    [{ guildId: GUILD, title: " \n " }, { status: 400, json: { error: "empty_title" } }],
    [{ guildId: GUILD, title: "あ".repeat(101) }, { status: 400, json: { error: "too_long" } }],
    [{ guildId: GUILD_NOT_SET_UP, title: "a" }, { status: 409, json: { error: "not_set_up" } }],
  ];
  for (const [body, expected] of cases) assert.deepEqual(await call(env.server, "POST", "/api/sessions", body), expected, JSON.stringify(body));
  env.connected.value = false;
  assert.deepEqual(await call(env.server, "POST", "/api/sessions", { guildId: GUILD, title: "a" }), { status: 503, json: { error: "bot_disconnected" } });
  assert.deepEqual(env.gateway.callsOf("createTextChannel"), []);
  assert.deepEqual(env.gateway.sent, []);
  // 100 字ちょうどは作る
  env.connected.value = true;
  assert.equal((await call(env.server, "POST", "/api/sessions", { guildId: GUILD, title: "あ".repeat(100) })).status, 201);
});

test("POST /api/sessions: projectDir はプロジェクトのセッション（201・project_dir と default・topic と最初の投稿）。使えない名前は 400 invalid_project、人格と同時は 400 persona_with_project、連携が無効は 409 cc_disabled、共有の link が済んでいなければ 503 not_set_up", async (t) => {
  const workspaceDir = realpathSync(tempDir(t));
  mkdirSync(join(workspaceDir, "alpha"));
  const ready = { value: true };
  const env = await setup(t, () => [], { projectSessions: { places: { workspaceDir, protectedDirs: [] }, ready: () => ready.value } });
  const res = await call(env.server, "POST", "/api/sessions", { guildId: GUILD, title: "作業", projectDir: "alpha" });
  assert.deepEqual(res, { status: 201, json: { channelId: "9001", link: `https://discord.com/channels/${GUILD}/9001` } });
  assert.deepEqual(env.gateway.callsOf("createTextChannel"), [
    { method: "createTextChannel", guildId: GUILD, options: { name: "作業", parentId: "500", topic: "作業（alpha）" } },
  ]);
  assert.deepEqual(env.gateway.sent, [{ channelId: "9001", text: welcomeText("作業", "alpha"), replyToId: undefined }]);
  assert.ok(welcomeText("作業", "alpha").includes("プロジェクト: alpha。このチャンネルの発言は Claude Code と同じ装備"));
  assert.deepEqual(env.topicSessions.projectDirOf("9001"), { projectDir: "alpha", permissionMode: "default" });
  // log にプロジェクトの名前は出さない
  assert.deepEqual(env.logs, [`Web からセッションを作りました（guild=${GUILD}、プロジェクトのセッション）`]);
  // 既定の人格を明示するのは可
  assert.equal((await call(env.server, "POST", "/api/sessions", { guildId: GUILD, title: "b", persona: "default", projectDir: "alpha" })).status, 201);
  const cases: Array<[unknown, Response]> = [
    [{ guildId: GUILD, title: "a", projectDir: 1 }, { status: 400, json: { error: "bad_request" } }],
    [{ guildId: GUILD, title: "a", projectDir: "nothing" }, { status: 400, json: { error: "invalid_project" } }],
    [{ guildId: GUILD, title: "a", projectDir: "../alpha" }, { status: 400, json: { error: "invalid_project" } }],
    [{ guildId: GUILD, title: "a", projectDir: "alpha", persona: "mika" }, { status: 400, json: { error: "persona_with_project" } }],
  ];
  for (const [body, expected] of cases) assert.deepEqual(await call(env.server, "POST", "/api/sessions", body), expected, JSON.stringify(body));
  ready.value = false;
  assert.deepEqual(await call(env.server, "POST", "/api/sessions", { guildId: GUILD, title: "a", projectDir: "alpha" }), {
    status: 503,
    json: { error: "not_set_up" },
  });
  // 共有の link が無くても軽いモードのセッションは作れる
  assert.equal((await call(env.server, "POST", "/api/sessions", { guildId: GUILD, title: "c" })).status, 201);
  assert.equal(env.topicSessions.projectDirOf("9003"), undefined);
  assert.equal(env.gateway.callsOf("createTextChannel").length, 3);

  const disabled = await setup(t);
  assert.deepEqual(await call(disabled.server, "POST", "/api/sessions", { guildId: GUILD, title: "a", projectDir: "alpha" }), {
    status: 409,
    json: { error: "cc_disabled" },
  });
  assert.deepEqual(disabled.gateway.callsOf("createTextChannel"), []);
});

test("POST /wait・/continue: 待ち ⇄ 進行中に移して 200 { state } と知らせの行。既にその状態なら 200 で何もしない。無い・よそのサーバーは 404、閉じていれば 409", async (t) => {
  const env = await setup(t);
  assert.deepEqual(await call(env.server, "POST", "/api/sessions/200/wait"), { status: 200, json: { state: "waiting" } });
  assert.deepEqual(await call(env.server, "POST", "/api/sessions/200/wait"), { status: 200, json: { state: "waiting" } });
  assert.deepEqual(await call(env.server, "POST", "/api/sessions/200/continue"), { status: 200, json: { state: "active" } });
  assert.deepEqual(await call(env.server, "POST", "/api/sessions/200/continue"), { status: 200, json: { state: "active" } });
  assert.deepEqual(env.rows("200"), [
    { kind: "notice", text: WAITED_REPLY, persona: "default" },
    { kind: "notice", text: CONTINUED_TEXT, persona: "default" },
  ]);
  assert.equal(env.channelOps.moves.length, 2);

  for (const id of ["999", "203"]) {
    assert.deepEqual(await call(env.server, "POST", `/api/sessions/${id}/wait`), { status: 404, json: { error: "not_found" } }, id);
    assert.deepEqual(await call(env.server, "POST", `/api/sessions/${id}/continue`), { status: 404, json: { error: "not_found" } }, id);
  }
  assert.deepEqual(await call(env.server, "POST", "/api/sessions/201/wait"), { status: 409, json: { error: "closed" } });
  assert.deepEqual(await call(env.server, "POST", "/api/sessions/202/wait"), { status: 409, json: { error: "closed" } });
  assert.deepEqual(await call(env.server, "POST", "/api/sessions/202/continue"), { status: 409, json: { error: "deleted" } });
  // 完了は [続ける] で進行中に戻る（Discord の待ちの知らせの [続ける] と同じ）
  assert.deepEqual(await call(env.server, "POST", "/api/sessions/201/continue"), { status: 200, json: { state: "active" } });
});

test("POST /close: 202 の後に要約のターン → 候補があれば closeDraft と確認待ちの知らせ、Discord にも同じ確認（ボタン付き）。confirm で登録して閉じ、2 回目は 409", async (t) => {
  const env = await setup(t, (topicSessions) => [reports(DRAFT, topicSessions)]);
  assert.deepEqual(await call(env.server, "POST", "/api/sessions/200/close"), { status: 202, json: { accepted: true } });
  await until(() => env.gateway.posts.length === 1);
  assert.equal(env.runner.inputs[0]?.prompt, CLOSE_PROMPT);
  assert.deepEqual(env.gateway.posts[0], {
    channelId: "200",
    messageId: "message-1",
    message: { text: confirmText(DRAFT), components: [confirmButtons("200")] },
  });
  assert.deepEqual(env.rows("200"), [{ kind: "notice", text: CLOSE_CONFIRM_NOTICE, persona: "default" }]);
  const turns = await call(env.server, "GET", "/api/channels/200/turns");
  assert.deepEqual((turns.json.channel as Record<string, unknown>).closeDraft, DRAFT);
  assert.equal(env.topicSessions.get("200")?.state, "active");

  // 選んだ候補（添字）を登録して閉じる
  assert.deepEqual(await call(env.server, "POST", "/api/sessions/200/close/confirm", { selected: [2, 0] }), {
    status: 200,
    json: { summary: DRAFT.summary, registered: 2 },
  });
  assert.deepEqual(env.openTasks(), [
    { title: "宿を予約する", due: "2026-10-05" },
    { title: "休みの申請", due: null },
  ]);
  assert.equal(env.topicSessions.get("200")?.state, "done");
  assert.deepEqual(env.rows("200").at(-1), { kind: "divider", text: closedText(DRAFT.summary, 2), persona: "default" });
  // Discord の確認のメッセージはボタン無しの結果に書き換え、別の投稿はしない
  await until(() => env.gateway.edits.length === 1);
  assert.deepEqual(env.gateway.edits, [
    { channelId: "200", messageId: "message-1", message: { text: closedText(DRAFT.summary, 2), components: [] } },
  ]);
  assert.deepEqual(env.gateway.sent, []);
  const after = await call(env.server, "GET", "/api/channels/200/turns");
  assert.equal((after.json.channel as Record<string, unknown>).closeDraft, null);
  // 先に確定した方が勝つ（Discord の確認のボタンも no_draft になる）
  assert.deepEqual(await call(env.server, "POST", "/api/sessions/200/close/confirm", { selected: "all" }), { status: 409, json: { error: "no_draft" } });
  assert.deepEqual(await call(env.server, "POST", "/api/sessions/200/close"), { status: 409, json: { error: "closed" } });
  await env.turnQueue.idle();
  assert.equal(env.gateway.edits.length, 1);
  assert.deepEqual(env.gateway.sent, []);
});

test("POST /close: Web から始めた要約を待っている間の同じチャンネルの /close は 409 closing で、要約は 1 回だけ。終われば印は外れる", async (t) => {
  const env = await setup(t, (topicSessions) => [reports(DRAFT, topicSessions), reports(DRAFT, topicSessions)]);
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  env.runner.beforeResult = () => gate;
  assert.deepEqual(await call(env.server, "POST", "/api/sessions/200/close"), { status: 202, json: { accepted: true } });
  assert.deepEqual(await call(env.server, "POST", "/api/sessions/200/close"), { status: 409, json: { error: "closing" } });
  release();
  await until(() => env.gateway.posts.length === 1);
  await env.turnQueue.idle();
  assert.equal(env.runner.inputs.length, 1);

  // 確認待ち（閉じていない）なら、もう一度 /close できる
  env.runner.beforeResult = undefined;
  assert.deepEqual(await call(env.server, "POST", "/api/sessions/200/close"), { status: 202, json: { accepted: true } });
  await until(() => env.gateway.posts.length === 2);
  assert.equal(env.runner.inputs.length, 2);
});

test("POST /close: 印は Discord の /close と共通。Discord の要約が走っている間の Web の /close は 409 closing、Web の要約が走っている間の closeSession は closing", async (t) => {
  const env = await setup(t, (topicSessions) => [reports(DRAFT, topicSessions), reports(DRAFT, topicSessions)]);
  let release: () => void = () => undefined;
  env.runner.beforeResult = () =>
    new Promise<void>((resolve) => {
      release = resolve;
    });
  const deps = { ...env, channelOps: env.channelOps, projectsDir: tempDir(t), log: () => 0 };
  // Discord の /close・[閉じる] と同じ関数で始める
  const discord = closeSession(GUILD, "200", deps);
  assert.deepEqual(await call(env.server, "POST", "/api/sessions/200/close"), { status: 409, json: { error: "closing" } });
  await until(() => env.runner.inputs.length === 1);
  release();
  assert.equal((await discord).result, "confirm");

  assert.deepEqual(await call(env.server, "POST", "/api/sessions/200/close"), { status: 202, json: { accepted: true } });
  assert.deepEqual(await closeSession(GUILD, "200", deps), { result: "closing" });
  await until(() => env.runner.inputs.length === 2);
  release();
  await until(() => env.gateway.posts.length === 1);
  await env.turnQueue.idle();
  assert.equal(env.runner.inputs.length, 2);
});

test("POST /close: 印は Web の後始末（確認の投稿）が終わるまで残り、その間の closeSession は closing。終われば外れる", async (t) => {
  const env = await setup(t, (topicSessions) => [reports(DRAFT, topicSessions)]);
  let release: () => void = () => undefined;
  let posting = false;
  const original = env.gateway.sendMessage.bind(env.gateway);
  env.gateway.sendMessage = async (channelId, message) => {
    posting = true;
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return original(channelId, message);
  };
  const deps = { ...env, channelOps: env.channelOps, projectsDir: tempDir(t), log: () => 0 };
  assert.deepEqual(await call(env.server, "POST", "/api/sessions/200/close"), { status: 202, json: { accepted: true } });
  await until(() => posting);
  assert.equal(closeInProgress("200"), true);
  assert.deepEqual(await closeSession(GUILD, "200", deps), { result: "closing" });
  release();
  await until(() => !closeInProgress("200"));
  assert.equal(env.runner.inputs.length, 1);
});

test("POST /close/confirm: Discord で先に確定していれば 409 no_draft で何も変えない。selected の形が違えば 400、セッションでなければ 404", async (t) => {
  const env = await setup(t);
  env.topicSessions.saveCloseDraft("200", DRAFT);
  for (const selected of [undefined, "some", [], [-1], [1.5], ["0"], Array.from({ length: 101 }, (_v, i) => i)]) {
    assert.deepEqual(await call(env.server, "POST", "/api/sessions/200/close/confirm", { selected }), { status: 400, json: { error: "bad_request" } }, JSON.stringify(selected));
  }
  assert.deepEqual(await call(env.server, "POST", "/api/sessions/999/close/confirm", { selected: "all" }), { status: 404, json: { error: "not_found" } });
  // Discord の [登録しない] と同じ関数で先に閉じる
  assert.equal(confirmClose(GUILD, "200", "none", { ...env, channelOps: env.channelOps, log: () => 0 }).result, "closed");
  assert.deepEqual(await call(env.server, "POST", "/api/sessions/200/close/confirm", { selected: "all" }), { status: 409, json: { error: "no_draft" } });
  assert.deepEqual(env.openTasks(), []);
  assert.deepEqual(env.gateway.sent, []);
  assert.deepEqual(env.gateway.edits, []);
});

test("POST /close: 候補が無ければそのまま閉じて区切りの行と、持ち主の Bot で Discord に結果の文。要約に失敗したら知らせの行。閉じられなければ 404 / 409", async (t) => {
  const env = await setup(t, (topicSessions) => [
    reports({ summary: "まとめ" }, topicSessions),
    { ok: false, errorMessage: "error_during_execution: boom", sessionId: "session-1", sessionRecorded: true, toolCalls: 0 },
  ]);
  assert.equal((await call(env.server, "POST", "/api/sessions/200/close")).status, 202);
  await until(() => env.topicSessions.get("200")?.state === "done");
  await env.turnQueue.idle();
  assert.deepEqual(env.rows("200"), [{ kind: "divider", text: closedText("まとめ", 0), persona: "default" }]);
  await until(() => env.gateway.sent.length === 1);
  assert.deepEqual(env.gateway.sent, [{ channelId: "200", text: closedText("まとめ", 0), replyToId: undefined }]);
  assert.deepEqual(env.gateway.posts, []);

  // 進行中に戻してもう一度（今度は要約のターンが失敗する）
  assert.equal((await call(env.server, "POST", "/api/sessions/200/continue")).status, 200);
  assert.equal((await call(env.server, "POST", "/api/sessions/200/close")).status, 202);
  await until(() => env.rows("200").some((row) => row.text === SUMMARY_FAILURE_REPLY));
  assert.equal(env.topicSessions.get("200")?.state, "active");
  assert.deepEqual(env.gateway.posts, []);
  assert.equal(env.gateway.sent.length, 1);

  for (const id of ["999", "203"]) assert.deepEqual(await call(env.server, "POST", `/api/sessions/${id}/close`), { status: 404, json: { error: "not_found" } }, id);
  assert.deepEqual(await call(env.server, "POST", "/api/sessions/201/close"), { status: 409, json: { error: "closed" } });
  assert.deepEqual(await call(env.server, "POST", "/api/sessions/202/close"), { status: 409, json: { error: "closed" } });
  assert.equal(env.runner.inputs.length, 2);
});

test("POST /renew: セッションは 202 の後に要約して区切りの行と、結果の文を持ち主の Bot で Discord に投稿する", async (t) => {
  const env = await setup(t, () => [ok("- 京都に 2 泊")]);
  assert.deepEqual(await call(env.server, "POST", "/api/channels/200/renew"), { status: 202, json: { accepted: true } });
  await until(() => env.gateway.sent.length === 1);
  assert.deepEqual(env.gateway.sent, [{ channelId: "200", text: renewedText("- 京都に 2 泊"), replyToId: undefined }]);
  // 区切りの行は返信の 1 行目と要約（session-renew.ts）
  const headline = renewedText("- 京都に 2 泊").split("\n")[0];
  assert.deepEqual(env.rows("200"), [{ kind: "divider", text: `${headline}\n- 京都に 2 泊`, persona: "default" }]);
  assert.equal(env.sessions.get("200"), undefined);
});

test("POST /renew: #inbox は rotateNow。区切りの行を書かない結果（会話が無い）は知らせの行にして、Discord にも投稿する。対象外は 404、閉じたセッションは 409", async (t) => {
  const env = await setup(t);
  assert.equal((await call(env.server, "POST", "/api/channels/100/renew")).status, 202);
  await until(() => env.gateway.sent.length === 1);
  assert.deepEqual(env.rotations, [{ guildId: GUILD, kind: "inbox", persona: "default" }]);
  assert.deepEqual(env.gateway.sent, [{ channelId: "100", text: NO_CONVERSATION_REPLY, replyToId: undefined }]);
  assert.deepEqual(env.rows("100"), [{ kind: "notice", text: NO_CONVERSATION_REPLY, persona: "default" }]);

  for (const id of ["999", "202", "203"]) {
    assert.deepEqual(await call(env.server, "POST", `/api/channels/${id}/renew`), { status: 404, json: { error: "not_found" } }, id);
  }
  assert.deepEqual(await call(env.server, "POST", "/api/channels/201/renew"), { status: 409, json: { error: "closed" } });
  assert.equal(env.rotations.length, 1);
  assert.equal(env.runner.inputs.length, 0);
});

test("POST /close（#530 の WP4）: ローカルの話題は確認の notice と確定の後の divider が履歴に在り、既定の人格・mika の Bot には何も行かない", async (t) => {
  const local = "100000000000000000001";
  const env = await setup(t, (topicSessions) => [reports(DRAFT, topicSessions)]);
  env.topicSessions.create({ channelId: local, guildId: GUILD, title: "ローカルの話題", categoryId: "local", persona: "mika", place: "local" });
  env.sessions.set(local, "session-3");

  assert.deepEqual(await call(env.server, "POST", `/api/sessions/${local}/close`), { status: 202, json: { accepted: true } });
  await until(() => env.rows(local).length === 1);
  await env.turnQueue.idle();
  assert.deepEqual(env.rows(local), [{ kind: "notice", text: CLOSE_CONFIRM_NOTICE, persona: "mika" }]);
  assert.deepEqual(await call(env.server, "POST", `/api/sessions/${local}/close/confirm`, { selected: [0] }), {
    status: 200,
    json: { summary: DRAFT.summary, registered: 1 },
  });
  assert.equal(env.topicSessions.get(local)?.state, "done");
  assert.deepEqual(env.rows(local).at(-1), { kind: "divider", text: closedText(DRAFT.summary, 1), persona: "mika" });
  await env.turnQueue.idle();
  await new Promise((resolve) => setTimeout(resolve, 20));
  for (const [label, gateway] of [["既定の人格", env.gateway], ["mika", env.mikaGateway]] as const) {
    assert.deepEqual([gateway.calls, gateway.sent, gateway.posts, gateway.edits], [[], [], [], []], label);
  }
});

test("POST /api/sessions: 題名の制御文字（改行・タブ）は空白にして連続する空白を 1 つにし、100 字はその後で数える", async (t) => {
  const env = await setup(t);
  assert.equal((await call(env.server, "POST", "/api/sessions", { guildId: GUILD, title: " 旅行\n\tの\r\n計画\u0000 " })).status, 201);
  assert.equal(env.topicSessions.get("9001")?.title, "旅行 の 計画");
  assert.deepEqual(env.gateway.sent, [{ channelId: "9001", text: welcomeText("旅行 の 計画"), replyToId: undefined }]);
  // 改行の連続は空白 1 つ（100 字ちょうど）は作る、空白 1 つにしても 101 字なら too_long
  assert.equal((await call(env.server, "POST", "/api/sessions", { guildId: GUILD, title: `${"あ".repeat(50)}\n\n\n${"い".repeat(49)}` })).status, 201);
  assert.equal(env.topicSessions.get("9002")?.title, `${"あ".repeat(50)} ${"い".repeat(49)}`);
  assert.deepEqual(await call(env.server, "POST", "/api/sessions", { guildId: GUILD, title: `${"あ".repeat(50)}\n\n${"い".repeat(50)}` }), {
    status: 400,
    json: { error: "too_long" },
  });
  assert.deepEqual(await call(env.server, "POST", "/api/sessions", { guildId: GUILD, title: "\t\u0007\n" }), { status: 400, json: { error: "empty_title" } });
});

test("GET /turns の closeDraft: Web から始めた確認待ち（最後の行がその知らせ）のときだけ。下書きだけ（Discord の /close）・その後に行が来たら null", async (t) => {
  const env = await setup(t);
  const closeDraftOf = async () => ((await call(env.server, "GET", "/api/channels/200/turns")).json.channel as Record<string, unknown>).closeDraft;
  // Discord から始めた /close の確認（下書きだけ）は Web にカードを出さない
  env.topicSessions.saveCloseDraft("200", DRAFT);
  assert.equal(await closeDraftOf(), null);
  // Web から始めた確認待ち
  env.history.add({ guildId: GUILD, channelId: "200", kind: "notice", source: "system", text: CLOSE_CONFIRM_NOTICE });
  assert.deepEqual(await closeDraftOf(), DRAFT);
  // 知らせの後に行が来たら出さない
  env.history.add({ guildId: GUILD, channelId: "200", kind: "owner", source: "discord", text: "やっぱり続ける" });
  assert.equal(await closeDraftOf(), null);
  // 確認待ちの知らせでも、下書きが無ければ出さない
  env.topicSessions.clearCloseDraft("200");
  env.history.add({ guildId: GUILD, channelId: "200", kind: "notice", source: "system", text: CLOSE_CONFIRM_NOTICE });
  assert.equal(await closeDraftOf(), null);
});

test("POST /close/confirm: 確認のメッセージの書き換えに失敗したら投稿で代える。Web から投稿した確認が無ければ（Discord の /close の下書き）投稿する", async (t) => {
  const env = await setup(t, (topicSessions) => [reports(DRAFT, topicSessions)]);
  assert.equal((await call(env.server, "POST", "/api/sessions/200/close")).status, 202);
  await until(() => env.gateway.posts.length === 1);
  env.gateway.beforeEdit = () => {
    throw new Error("Unknown Message");
  };
  assert.equal((await call(env.server, "POST", "/api/sessions/200/close/confirm", { selected: "none" })).status, 200);
  await until(() => env.gateway.sent.length === 1);
  assert.deepEqual(env.gateway.sent, [{ channelId: "200", text: closedText(DRAFT.summary, 0), replyToId: undefined }]);
  assert.deepEqual(env.gateway.edits, []);
  assert.ok(env.logs.some((line) => line.startsWith("/close の確認メッセージの更新に失敗したため投稿します")));
  // 例外の message は出さず、種類（名前）だけ
  assert.ok(env.logs.includes("/close の確認メッセージの更新に失敗したため投稿します: Error"), env.logs.join("\n"));
  for (const line of env.logs) assert.doesNotMatch(line, /Unknown Message/);
  await env.turnQueue.idle();

  // Discord で始めた /close の下書き（Web からは投稿していない）を Web で確定したら、結果の文を投稿する
  assert.equal((await call(env.server, "POST", "/api/sessions/200/continue")).status, 200);
  env.topicSessions.saveCloseDraft("200", DRAFT);
  assert.equal((await call(env.server, "POST", "/api/sessions/200/close/confirm", { selected: "all" })).status, 200);
  await until(() => env.gateway.sent.length === 2);
  assert.deepEqual(env.gateway.sent[1], { channelId: "200", text: closedText(DRAFT.summary, 3), replyToId: undefined });
  assert.deepEqual(env.gateway.edits, []);
  await env.turnQueue.idle();
});

test("POST /close/confirm: Web から始めた確認を Discord で先に確定していれば 409 で、書き換えも投稿もしない", async (t) => {
  const env = await setup(t, (topicSessions) => [reports(DRAFT, topicSessions)]);
  assert.equal((await call(env.server, "POST", "/api/sessions/200/close")).status, 202);
  await until(() => env.gateway.posts.length === 1);
  assert.equal(confirmClose(GUILD, "200", "all", { ...env, channelOps: env.channelOps, log: () => 0 }).result, "closed");
  assert.deepEqual(await call(env.server, "POST", "/api/sessions/200/close/confirm", { selected: "none" }), { status: 409, json: { error: "no_draft" } });
  await env.turnQueue.idle();
  assert.deepEqual(env.gateway.edits, []);
  assert.deepEqual(env.gateway.sent, []);
});

test("POST /close: 足した人格（mika）のセッションの確認と結果の書き換えは mika の Bot で、知らせの行の persona も mika", async (t) => {
  const env = await setup(t, (topicSessions) => [reports(DRAFT, topicSessions)]);
  assert.equal((await call(env.server, "POST", "/api/sessions/204/close")).status, 202);
  await until(() => env.mikaGateway.posts.length === 1);
  assert.deepEqual(env.mikaGateway.posts[0], {
    channelId: "204",
    messageId: "message-1",
    message: { text: confirmText(DRAFT), components: [confirmButtons("204")] },
  });
  assert.deepEqual(env.gateway.posts, []);
  assert.deepEqual(env.rows("204"), [{ kind: "notice", text: CLOSE_CONFIRM_NOTICE, persona: "mika" }]);
  assert.equal((await call(env.server, "POST", "/api/sessions/204/close/confirm", { selected: [1] })).status, 200);
  await until(() => env.mikaGateway.edits.length === 1);
  assert.deepEqual(env.mikaGateway.edits, [
    { channelId: "204", messageId: "message-1", message: { text: closedText(DRAFT.summary, 1), components: [] } },
  ]);
  assert.deepEqual(env.gateway.edits, []);
  assert.deepEqual(env.gateway.sent, []);
  assert.deepEqual(env.mikaGateway.sent, []);
  await env.turnQueue.idle();
});

test("POST /renew: 足した人格の #<NAME> は rotateNow（その人格）で、結果の文はその人格の Bot で投稿する", async (t) => {
  const env = await setup(t);
  assert.deepEqual(await call(env.server, "POST", "/api/channels/102/renew"), { status: 202, json: { accepted: true } });
  await until(() => env.mikaGateway.sent.length === 1);
  assert.deepEqual(env.rotations, [{ guildId: GUILD, kind: "inbox", persona: "mika" }]);
  assert.deepEqual(env.mikaGateway.sent, [{ channelId: "102", text: NO_CONVERSATION_REPLY, replyToId: undefined }]);
  assert.deepEqual(env.gateway.sent, []);
  assert.deepEqual(env.rows("102"), [{ kind: "notice", text: NO_CONVERSATION_REPLY, persona: "mika" }]);
});

test("POST /renew: Claude Code のチャンネル（CC14）は SDK のターンが無いので 404 で、要約も切り替えもしない", async (t) => {
  const env = await setup(t);
  new CcChannelStore(env.db, () => NOW).create({ channelId: "300", guildId: GUILD, sessionId: "11111111-1111-4111-8111-111111111111", name: "cc-a", cwd: null, origin: "web" });
  assert.deepEqual(await call(env.server, "POST", "/api/channels/300/renew"), { status: 404, json: { error: "not_found" } });
  assert.deepEqual(env.rotations, []);
  assert.equal(env.runner.inputs.length, 0);
});

test("POST /api/sessions: モデルは選ばせず場所の既定（general）が付き、最初の投稿にモデルの行。足した人格の話題には付けない", async (t) => {
  const env = await setup(t);
  env.placeSettings.set("general", { label: null, model: "sonnet" });
  const res = await call(env.server, "POST", "/api/sessions", { guildId: GUILD, title: "冬の旅行", model: "opus" });
  assert.equal(res.status, 201);
  const channelId = String(res.json.channelId);
  assert.equal(env.topicSessions.modelOf(channelId), "claude-sonnet-5-5");
  assert.equal(env.gateway.sent.at(-1)?.text, welcomeText("冬の旅行", undefined, "claude-sonnet-5-5"));
  const mika = await call(env.server, "POST", "/api/sessions", { guildId: GUILD, title: "相談", persona: "mika" });
  assert.equal(mika.status, 201);
  assert.equal(env.topicSessions.modelOf((mika.json as { channelId: string }).channelId), undefined);
});

test("POST /api/topics/ch:<id>/model（#451 の PR-5）: 202 の後に今のモデルで要約し、sessions.model を変え、区切りの行と結果の文。GET /turns の channel.model に出る", async (t) => {
  const env = await setup(t, () => [ok("- 京都に 2 泊")]);
  env.topicSessions.setModel("200", "claude-haiku-4-5");
  assert.deepEqual(await call(env.server, "POST", "/api/topics/ch:200/model", { model: "sonnet" }), { status: 202, json: { accepted: true, model: "sonnet" } });
  await until(() => env.gateway.sent.length === 1);
  assert.equal(env.runner.inputs[0]!.model, "claude-haiku-4-5");
  assert.equal(env.topicSessions.modelOf("200"), "claude-sonnet-5-5");
  assert.deepEqual(env.gateway.sent, [{ channelId: "200", text: renewedText("- 京都に 2 泊", "claude-sonnet-5-5"), replyToId: undefined }]);
  assert.equal(env.rows("200")[0]?.kind, "divider");
  const turns = await call(env.server, "GET", "/api/channels/200/turns");
  assert.deepEqual((turns.json as { channel: { model: unknown } }).channel.model, { key: "sonnet", label: "Sonnet 5.5" });
});

test("POST /api/topics/ch:<id>/model: 要約に失敗したらモデルを変えず、知らせの行と Discord への文は「要約に失敗しました。モデルは変えていません。もう一度押してください」。今と同じモデルは 409 same_model", async (t) => {
  const failed: RunResult = { ok: false, errorMessage: "error_during_execution: boom", sessionId: "session-1", sessionRecorded: true, toolCalls: 0 };
  const env = await setup(t, () => [failed]);
  env.topicSessions.setModel("200", "claude-haiku-4-5");
  assert.deepEqual(await call(env.server, "POST", "/api/topics/ch:200/model", { model: "haiku" }), { status: 409, json: { error: "same_model" } });
  assert.equal(env.runner.inputs.length, 0);
  assert.equal((await call(env.server, "POST", "/api/topics/ch:200/model", { model: "sonnet" })).status, 202);
  await until(() => env.gateway.sent.length === 1);
  const text = "要約に失敗しました。モデルは変えていません。もう一度押してください";
  assert.deepEqual(env.gateway.sent, [{ channelId: "200", text, replyToId: undefined }]);
  assert.deepEqual(env.rows("200"), [{ kind: "notice", text, persona: "default" }]);
  assert.equal(env.topicSessions.modelOf("200"), "claude-haiku-4-5");
});

test("POST /api/topics/ch:<id>/model: model が文字列でなければ 400 bad_request、一覧に無い key は 400 invalid_model、#inbox は 409 not_session、人格の話題は 409 persona、実行中は 409 busy、閉じていれば 409、無ければ 404。どれも変えない", async (t) => {
  const env = await setup(t);
  const post = (id: string, body: unknown) => call(env.server, "POST", `/api/topics/ch:${id}/model`, body);
  assert.deepEqual(await post("200", {}), { status: 400, json: { error: "bad_request" } });
  assert.deepEqual(await post("200", { model: null }), { status: 400, json: { error: "bad_request" } });
  assert.deepEqual(await post("200", { model: "claude-sonnet-5-5" }), { status: 400, json: { error: "invalid_model" } });
  assert.deepEqual(await post("100", { model: "sonnet" }), { status: 409, json: { error: "not_session" } });
  assert.deepEqual(await post("201", { model: "sonnet" }), { status: 409, json: { error: "closed" } });
  assert.deepEqual(await post("999", { model: "sonnet" }), { status: 404, json: { error: "not_found" } });
  let release = (): void => {};
  const queued = env.turnQueue.run("200", () => new Promise<void>((resolve) => (release = resolve)));
  assert.deepEqual(await post("200", { model: "sonnet" }), { status: 409, json: { error: "busy" } });
  release();
  await queued;
  (env.turn as { personas?: unknown }).personas = {
    turnPersona: (id: string) => ({ id: id === "204" ? "mika" : "default", engine: "claude", runner: env.runner }),
  };
  assert.deepEqual(await post("204", { model: "sonnet" }), { status: 409, json: { error: "persona" } });
  assert.equal(env.runner.inputs.length, 0);
  assert.deepEqual(env.rotations, []);
  assert.equal(env.topicSessions.modelOf("200"), undefined);
  assert.equal(env.topicSessions.modelOf("204"), undefined);
});
