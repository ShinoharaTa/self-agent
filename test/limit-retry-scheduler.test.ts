// 利用枠の上限で止まったターンの予約係（docs/plan/rate-limit-retry.md §4.4〜§4.6・§5.3。#483 の PR-2b）。偽 Runner・偽 Gateway・一時 SQLite・手で進める時計
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { RunResult } from "../src/agent/runner.ts";
import { createChannelResolver } from "../src/app/access.ts";
import { createTurnControlsComponent, noRetryButton, resendTurnButton, STALE_TURN_REPLY } from "../src/app/commands/turn-controls.ts";
import { createHandler, FAILURE_REPLY } from "../src/app/handler.ts";
import type { TurnEndEvent } from "../src/app/lead.ts";
import {
  LIMIT_RETRY_CANCELLED_LINE,
  LIMIT_RETRY_DROPPED_TEXT,
  LIMIT_RETRY_GAP_MS,
  LIMIT_RETRY_MAX_ATTEMPTS,
  LIMIT_RETRY_REQUEST_MAX_CHARS,
  LIMIT_RETRY_REQUEST_SEPARATOR,
  LIMIT_RETRY_TICK_MS,
  LimitRetryScheduler,
  limitRetryGiveUpText,
  limitRetryPrompt,
  limitRetryWaitingText,
  mergeLimitRetryRequests,
} from "../src/app/limit-retry.ts";
import { KeyedSerialQueue } from "../src/app/queue.ts";
import { closeSession, renewChannel, waitSession } from "../src/app/session-ops.ts";
import { applySessionEvent } from "../src/app/session-state.ts";
import type { IncomingMessage, Interaction } from "../src/discord/gateway.ts";
import type { DatabaseSync } from "node:sqlite";
import { LimitRetryStore } from "../src/store/limit-retries.ts";
import { createStores, tempDb } from "./helpers/db.ts";
import { FakeGateway } from "./helpers/gateway.ts";
import { RecordingChannelOps } from "./helpers/recording.ts";
import { FakeResponder } from "./helpers/responder.ts";
import { FakeRunner, type FakeRunStep, turnUsage } from "./helpers/runner.ts";

const cfg = { allowedGuildIds: ["guild-1"], inboxChannelId: "inbox-1", ownerUserId: "owner-1", timeZone: "Asia/Tokyo" };
const NOW = new Date("2026-12-02T03:00:00.000Z");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const TOPIC = { channelId: "topic-1", guildId: "guild-1", title: "旅行の計画", categoryId: "active-1" };
/** 途中経過のタイマーは動かさない */
const NO_TIMERS = { after: () => () => {}, every: () => () => {} };

function ok(text: string): RunResult {
  return { ok: true, text, sessionId: "session-1", usage: turnUsage(10, 0, 0), durationMs: 1000, toolCalls: 0, contextTokens: 10 };
}

/** 利用枠の上限で止まった失敗。resetsAt を渡さなければ時刻なし */
function limited(resetsAt?: Date): RunResult {
  return {
    ok: false,
    errorMessage: "success (is_error)",
    sessionId: "session-1",
    sessionRecorded: true,
    toolCalls: 0,
    rateLimit: { type: "five_hour", ...(resetsAt === undefined ? {} : { resetsAt: resetsAt.getTime() }) },
  };
}

function message(channelId: string, content: string, id = "message-1"): IncomingMessage {
  return { id, channelId, guildId: "guild-1", authorId: "owner-1", authorIsBot: false, isWebhook: false, content, createdAt: NOW };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve));
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/** db を渡せば同じ DB で作り直す（再起動の見立て）。history を渡さなければ Web UI が無効のとき */
function setup(
  t: TestContext,
  steps: FakeRunStep[],
  options: { history?: boolean; db?: DatabaseSync; stopping?: () => boolean; ownerConnected?: (channelId: string) => boolean } = {},
) {
  const db = options.db ?? tempDb(t);
  const clock = { now: NOW };
  const now = (): Date => clock.now;
  const gateway = new FakeGateway({ allow: ["send", "sendMessage", "editMessage", "startTyping"], messageIdPrefix: "posted-" });
  const runner = new FakeRunner(steps);
  const stores = createStores(db, now);
  const { sessions, seeds, topicSessions, inboxSummaries, memories, usage, guildSettings, history } = stores;
  guildSettings.setChannel("guild-1", "inboxChannelId", "inbox-1");
  guildSettings.setChannel("guild-1", "tasksChannelId", "tasks-1");
  const resolveChannel = createChannelResolver(cfg, guildSettings, topicSessions);
  const limitRetries = new LimitRetryStore(db);
  const queue = new KeyedSerialQueue(2);
  const channelOps = new RecordingChannelOps();
  const logs: string[] = [];
  const log = (line: string): void => {
    if (!line.startsWith("トークン（")) logs.push(line);
  };
  const events: TurnEndEvent[] = [];
  const handler = createHandler({
    cfg,
    resolveChannel,
    gateway,
    runner,
    sessions,
    seeds,
    topicSessions,
    inboxSummaries,
    memories,
    channelOps,
    usage,
    queue,
    now,
    timers: NO_TIMERS,
    ...(options.history === true ? { history } : {}),
    ...(options.stopping === undefined ? {} : { stopping: options.stopping }),
    ...(options.ownerConnected === undefined ? {} : { ownerConnected: options.ownerConnected }),
    onTurnEnd: (event) => events.push(event),
    limitRetries,
    log,
  });
  /** after で積んだタイマー（start の後の 60 秒ごとの tick） */
  const pendingTicks: Array<{ fn: () => void; ms: number }> = [];
  const scheduler = new LimitRetryScheduler({
    store: limitRetries,
    handler,
    now,
    timers: {
      after: (fn, ms) => {
        const entry = { fn, ms };
        pendingTicks.push(entry);
        return () => {
          pendingTicks.splice(pendingTicks.indexOf(entry), 1);
        };
      },
    },
    log,
  });
  /** tick して、放ったターンが返信まで終わるのを待つ */
  const tick = async (): Promise<void> => {
    await scheduler.tick();
    await scheduler.idle();
  };
  const controls = createTurnControlsComponent({ resolveChannel, turns: handler, log });
  const press = async (customId: string, channelId: string) => {
    const responder = new FakeResponder();
    const interaction: Interaction = { kind: "button", customId, guildId: "guild-1", channelId, userId: "owner-1", createdAt: clock.now, messageId: "posted-1" };
    await controls.handle(interaction, responder);
    return responder.calls;
  };
  const ownerRows = (channelId: string) => history.list(channelId, { limit: 100 }).filter((row) => row.kind === "owner");
  return { db, clock, gateway, runner, handler, scheduler, tick, press, limitRetries, logs, events, ownerRows, pendingTicks, channelOps, ...stores };
}

/** 送った・投稿した本文（送れた順） */
function texts(gateway: FakeGateway): string[] {
  let sent = 0;
  let posted = 0;
  return gateway.order.map((method) => (method === "send" ? gateway.sent[sent++]!.text : gateway.posts[posted++]!.message.text));
}

// ---- 純関数 ----

test("mergeLimitRetryRequests: 新しい方から 3 件まで。1,000 字を超えたら古い方から落とし、1 件でも超えるなら先頭 1,000 字", () => {
  const sep = LIMIT_RETRY_REQUEST_SEPARATOR;
  assert.equal(mergeLimitRetryRequests("a", "b"), `a${sep}b`);
  assert.equal(mergeLimitRetryRequests(`a${sep}b${sep}c`, "d"), `b${sep}c${sep}d`);
  const long = "あ".repeat(600);
  assert.equal(mergeLimitRetryRequests(long, "い".repeat(500)), "い".repeat(500));
  assert.equal(mergeLimitRetryRequests("a", "う".repeat(LIMIT_RETRY_REQUEST_MAX_CHARS + 5)), "う".repeat(LIMIT_RETRY_REQUEST_MAX_CHARS));
});

// ---- 積む ----

test("1 時間後に解ける上限: 行が 1 つ・待つ間の文と［やり直さない］（返信先は付けるが鳴らさない）・FAILURE_REPLY は出ない。Web UI が無効でも同じ", async (t) => {
  for (const withHistory of [true, false]) {
    const env = setup(t, [limited(new Date(NOW.getTime() + HOUR))], { history: withHistory });
    await env.handler.handleMessage(message("inbox-1", "請求書をまとめて"));
    const dueAt = new Date(NOW.getTime() + HOUR + MINUTE);
    assert.deepEqual(env.limitRetries.all(), [
      {
        channelId: "inbox-1",
        guildId: "guild-1",
        stoppedAt: NOW,
        resetsAt: new Date(NOW.getTime() + HOUR),
        limitType: "five_hour",
        dueAt,
        attempts: 0,
        requestText: "請求書をまとめて",
      },
    ]);
    assert.deepEqual(env.gateway.sent, [], String(withHistory));
    assert.deepEqual(env.gateway.posts.map((post) => post.message), [
      { text: limitRetryWaitingText(dueAt, "Asia/Tokyo"), components: [{ kind: "buttons", buttons: [noRetryButton("inbox-1")] }], replyToId: "message-1" },
    ]);
    assert.equal(limitRetryWaitingText(dueAt, "Asia/Tokyo"), "利用枠の上限で止まりました。13:01 ごろ自動でやり直します。");
    assert.ok(!texts(env.gateway).includes(FAILURE_REPLY));
    if (withHistory) {
      const agent = env.history.list("inbox-1", { limit: 10 }).filter((row) => row.kind === "agent");
      assert.deepEqual(agent.map((row) => [row.text, row.outcome]), [[limitRetryWaitingText(dueAt, "Asia/Tokyo"), "failed"]]);
    }
  }
});

test("25 時間後・時刻なし・10 分より前: 行なし・理由の文・［やり直さない］なし。話題は［もう一度送る］付きの失敗（番に出る）", async (t) => {
  const cases = [
    { label: "遠い", result: limited(new Date(NOW.getTime() + 25 * HOUR)), reason: "far" as const },
    { label: "時刻なし", result: limited(), reason: "no_reset" as const },
    { label: "古い", result: limited(new Date(NOW.getTime() - 11 * MINUTE)), reason: "stale" as const },
  ];
  for (const c of cases) {
    const env = setup(t, [c.result], { history: true });
    env.topicSessions.create(TOPIC);
    await env.handler.handleMessage(message("topic-1", "調べて"));
    assert.deepEqual(env.limitRetries.all(), [], c.label);
    assert.deepEqual(env.gateway.posts.at(-1)?.message, {
      text: limitRetryGiveUpText(c.reason),
      components: [{ kind: "buttons", buttons: [resendTurnButton("topic-1")] }],
      replyToId: "message-1",
      pingReply: true,
    }, c.label);
    const agent = env.history.list("topic-1", { limit: 10 }).filter((row) => row.kind === "agent");
    assert.deepEqual(agent.map((row) => row.outcome), ["failed"], c.label);
    assert.deepEqual(env.events.map((event) => event.outcome), ["failed"], c.label);
  }
});

// ---- 放つ ----

test("due_at の前の tick は何もしない。過ぎた tick は同じ SDK セッションの resume に §4.4 の 1 通。owner の行は増えず、返信は返信先なしで鳴らさない", async (t) => {
  const env = setup(t, [limited(new Date(NOW.getTime() + HOUR)), ok("まとめました")], { history: true });
  env.topicSessions.create(TOPIC);
  await env.handler.handleMessage(message("topic-1", "請求書をまとめて"));
  assert.equal(env.ownerRows("topic-1").length, 1);
  const dueAt = env.limitRetries.get("topic-1")!.dueAt;

  env.clock.now = new Date(dueAt.getTime() - 1);
  await env.tick();
  assert.equal(env.runner.inputs.length, 1);

  env.clock.now = dueAt;
  await env.tick();
  assert.equal(env.runner.inputs.length, 2);
  const input = env.runner.inputs[1]!;
  assert.equal(input.sessionId, "session-1");
  assert.ok(input.prompt.includes(limitRetryPrompt("請求書をまとめて")));
  assert.deepEqual(input.allowedUrls, []);
  assert.equal(env.ownerRows("topic-1").length, 1);
  assert.deepEqual(env.limitRetries.all(), []);
  assert.deepEqual(env.gateway.sent.at(-1), { channelId: "topic-1", text: "まとめました", replyToId: undefined });
  // 待つ間の返事はまとめに渡さず、やり直しのターンの終わりは鳴らさない（quiet）
  assert.deepEqual(env.events.map((event) => [event.outcome, event.pinged, event.quiet]), [["done", false, true]]);
  const agent = env.history.list("topic-1", { limit: 10 }).filter((row) => row.kind === "agent");
  assert.deepEqual(agent.map((row) => row.source), ["discord", "system"]);
});

test("2 つ待ち: stopped_at の古い方だけ走る。走っている間・終わって 9 分後の tick は何もしない。10 分後に 2 件目（#inbox・#tasks も同じに放つ）", async (t) => {
  const reset = new Date(NOW.getTime() + HOUR);
  const env = setup(t, [limited(reset), limited(reset), ok("inbox できました"), ok("tasks できました")]);
  await env.handler.handleMessage(message("tasks-1", "タスクの方"));
  // tasks-1 が先に止まったが、inbox-1 の stopped_at を古くする
  await env.handler.handleMessage(message("inbox-1", "inbox の方"));
  const inboxRow = env.limitRetries.get("inbox-1")!;
  env.limitRetries.put({ ...inboxRow, stoppedAt: new Date(NOW.getTime() - MINUTE) });

  const gate = deferred();
  env.runner.gates[2] = gate.promise;
  const start = new Date(reset.getTime() + 2 * MINUTE);
  env.clock.now = start;
  await env.scheduler.tick();
  await settle();
  assert.equal(env.runner.inputs.length, 3);
  assert.ok(env.runner.inputs[2]!.prompt.includes("inbox の方"));
  // 放った時にほかの行の due_at は「今 + 10 分」まで動く
  assert.deepEqual(env.limitRetries.get("tasks-1")?.dueAt, new Date(start.getTime() + LIMIT_RETRY_GAP_MS));
  // 走っている間（10 分を過ぎても）は放たない
  env.clock.now = new Date(start.getTime() + 15 * MINUTE);
  await env.scheduler.tick();
  assert.equal(env.runner.inputs.length, 3);

  const end = new Date(start.getTime() + 20 * MINUTE);
  env.clock.now = end;
  gate.resolve();
  await env.scheduler.idle();
  assert.deepEqual(env.limitRetries.get("tasks-1")?.dueAt, new Date(end.getTime() + LIMIT_RETRY_GAP_MS));

  env.clock.now = new Date(end.getTime() + 9 * MINUTE);
  await env.tick();
  assert.equal(env.runner.inputs.length, 3);
  env.clock.now = new Date(end.getTime() + 10 * MINUTE);
  await env.tick();
  assert.equal(env.runner.inputs.length, 4);
  assert.ok(env.runner.inputs[3]!.prompt.includes("タスクの方"));
  assert.deepEqual(env.limitRetries.all(), []);
  assert.deepEqual(env.gateway.sent.map((sent) => [sent.channelId, sent.text]), [
    ["inbox-1", "inbox できました"],
    ["tasks-1", "tasks できました"],
  ]);
});

test("また上限なら回数を 1 足して積み直す（stopped_at と依頼は元のまま）。3 回目のやり直しも上限なら行なし・諦めの文。#tasks はそのチャンネルに 1 行", async (t) => {
  const steps: RunResult[] = [];
  const env = setup(t, steps);
  const resetFrom = (at: Date) => new Date(at.getTime() + HOUR);
  steps.push(limited(resetFrom(NOW)));
  await env.handler.handleMessage(message("tasks-1", "タスクを整理して"));
  for (let fired = 1; fired <= LIMIT_RETRY_MAX_ATTEMPTS; fired++) {
    const row = env.limitRetries.get("tasks-1")!;
    assert.equal(row.attempts, fired - 1);
    assert.deepEqual(row.stoppedAt, NOW);
    assert.equal(row.requestText, "タスクを整理して");
    env.clock.now = row.dueAt;
    steps.push(limited(resetFrom(row.dueAt)));
    await env.tick();
    assert.ok(env.runner.inputs.at(-1)!.prompt.includes(limitRetryPrompt("タスクを整理して")));
  }
  assert.equal(env.runner.inputs.length, 1 + LIMIT_RETRY_MAX_ATTEMPTS);
  assert.deepEqual(env.limitRetries.all(), []);
  assert.deepEqual(env.gateway.sent.at(-1), { channelId: "tasks-1", text: limitRetryGiveUpText("gave_up"), replyToId: undefined });
  assert.equal(limitRetryGiveUpText("gave_up"), `${FAILURE_REPLY}（自動ではやり直しません: 3 回やり直しても上限でした）`);
  // 次の tick は何もしない
  env.clock.now = new Date(env.clock.now.getTime() + 2 * HOUR);
  await env.tick();
  assert.equal(env.runner.inputs.length, 1 + LIMIT_RETRY_MAX_ATTEMPTS);
});

test("話題で 3 回目も上限: 諦めの文に［もう一度送る］が付き、agent の行は failed（番に出る）", async (t) => {
  const steps: RunResult[] = [limited(new Date(NOW.getTime() + HOUR))];
  const env = setup(t, steps, { history: true });
  env.topicSessions.create(TOPIC);
  await env.handler.handleMessage(message("topic-1", "調べて"));
  for (let fired = 1; fired <= LIMIT_RETRY_MAX_ATTEMPTS; fired++) {
    const row = env.limitRetries.get("topic-1")!;
    env.clock.now = row.dueAt;
    steps.push(limited(new Date(row.dueAt.getTime() + HOUR)));
    await env.tick();
  }
  assert.deepEqual(env.gateway.posts.at(-1)?.message, {
    text: limitRetryGiveUpText("gave_up"),
    components: [{ kind: "buttons", buttons: [resendTurnButton("topic-1")] }],
  });
  const agent = env.history.list("topic-1", { limit: 20 }).filter((row) => row.kind === "agent");
  assert.equal(agent.at(-1)?.outcome, "failed");
});

test("再起動の見立て: 行を残して作り直すと、最初の tick（start の直後）で 1 件だけ放つ", async (t) => {
  const first = setup(t, [limited(new Date(NOW.getTime() + HOUR)), limited(new Date(NOW.getTime() + HOUR))]);
  await first.handler.handleMessage(message("inbox-1", "inbox の方"));
  await first.handler.handleMessage(message("tasks-1", "タスクの方"));
  assert.equal(first.limitRetries.all().length, 2);

  const second = setup(t, [ok("できました")], { db: first.db });
  second.clock.now = new Date(NOW.getTime() + 2 * HOUR);
  second.scheduler.start();
  await second.scheduler.tick();
  await second.scheduler.idle();
  assert.equal(second.runner.inputs.length, 1);
  assert.ok(second.runner.inputs[0]!.prompt.includes("inbox の方"));
  assert.deepEqual(second.limitRetries.all().map((row) => row.channelId), ["tasks-1"]);
  // 次の tick は 60 秒後に積まれ、stop で片付く
  assert.deepEqual(second.pendingTicks.map((entry) => entry.ms), [LIMIT_RETRY_TICK_MS]);
  second.scheduler.stop();
  assert.equal(second.pendingTicks.length, 0);
  await second.tick();
  assert.equal(second.runner.inputs.length, 1);
});

test("12 時間の放置で待ちになった話題は取り消さず、放つ時に進行中へ戻す", async (t) => {
  const env = setup(t, [limited(new Date(NOW.getTime() + HOUR)), ok("できました")]);
  env.topicSessions.create(TOPIC);
  await env.handler.handleMessage(message("topic-1", "調べて"));
  applySessionEvent(env.topicSessions.get("topic-1")!, "idle", { topicSessions: env.topicSessions, channelOps: env.channelOps });
  assert.equal(env.topicSessions.get("topic-1")?.state, "waiting");
  assert.equal(env.limitRetries.all().length, 1);
  env.clock.now = new Date(NOW.getTime() + 2 * HOUR);
  await env.tick();
  assert.equal(env.runner.inputs.length, 2);
  assert.equal(env.topicSessions.get("topic-1")?.state, "active");
});

test("話題が完了・チャンネルが引けない行は tick で消す（放たない）。停止中は放たず行を残す", async (t) => {
  const stopping = { value: false };
  const env = setup(t, [limited(new Date(NOW.getTime() + HOUR))], { stopping: () => stopping.value });
  env.topicSessions.create(TOPIC);
  await env.handler.handleMessage(message("topic-1", "調べて"));
  const row = env.limitRetries.get("topic-1")!;
  env.limitRetries.put({ ...row, channelId: "gone-1" });
  env.clock.now = new Date(NOW.getTime() + 2 * HOUR);

  stopping.value = true;
  await env.tick();
  assert.equal(env.runner.inputs.length, 1);
  // 停止中でも引けないチャンネルの行は消す
  assert.deepEqual(env.limitRetries.all().map((r) => r.channelId), ["topic-1"]);

  stopping.value = false;
  env.topicSessions.close("topic-1", "要約");
  await env.tick();
  assert.equal(env.runner.inputs.length, 1);
  assert.deepEqual(env.limitRetries.all(), []);
});

// ---- 取り消し ----

test("取り消し: 待っている会話の発言が上限でなく終わったら行を消し、返信の先頭に 1 行（history は知らせの行）", async (t) => {
  const env = setup(t, [limited(new Date(NOW.getTime() + HOUR)), ok("やっておきました")], { history: true });
  await env.handler.handleMessage(message("inbox-1", "請求書をまとめて"));
  await env.handler.handleMessage(message("inbox-1", "やっぱり別のこと", "message-2"));
  assert.deepEqual(env.limitRetries.all(), []);
  assert.deepEqual(env.gateway.sent.at(-1), {
    channelId: "inbox-1",
    text: `${LIMIT_RETRY_CANCELLED_LINE}\nやっておきました`,
    replyToId: "message-2",
  });
  const rows = env.history.list("inbox-1", { limit: 20 }).slice(-2);
  assert.deepEqual(rows.map((row) => [row.kind, row.text]), [
    ["notice", LIMIT_RETRY_CANCELLED_LINE],
    ["agent", "やっておきました"],
  ]);
});

test("取り消し: 失敗・手順の上限で終わっても消す。そのターンも上限ならまとめる（回数は増えない・stopped_at は元のまま）", async (t) => {
  const reset = new Date(NOW.getTime() + HOUR);
  const env = setup(t, [limited(reset), limited(new Date(reset.getTime() + HOUR)), { ...limited(reset), rateLimit: undefined } as RunResult]);
  await env.handler.handleMessage(message("inbox-1", "一つ目"));
  env.limitRetries.put({ ...env.limitRetries.get("inbox-1")!, attempts: 1 });
  env.clock.now = new Date(NOW.getTime() + MINUTE);
  await env.handler.handleMessage(message("inbox-1", "二つ目", "message-2"));
  const merged = env.limitRetries.get("inbox-1")!;
  assert.equal(merged.requestText, `一つ目${LIMIT_RETRY_REQUEST_SEPARATOR}二つ目`);
  assert.equal(merged.attempts, 1);
  assert.deepEqual(merged.stoppedAt, NOW);
  assert.deepEqual(merged.dueAt, new Date(reset.getTime() + HOUR + MINUTE));

  await env.handler.handleMessage(message("inbox-1", "三つ目", "message-3"));
  assert.deepEqual(env.limitRetries.all(), []);
  assert.equal(env.gateway.sent.at(-1)?.text, `${LIMIT_RETRY_CANCELLED_LINE}\n${FAILURE_REPLY}`);
});

test("取り消し: 待っている間の発言が遠い上限なら、行を消して理由の文", async (t) => {
  const env = setup(t, [limited(new Date(NOW.getTime() + HOUR)), limited(new Date(NOW.getTime() + 30 * HOUR))]);
  await env.handler.handleMessage(message("inbox-1", "一つ目"));
  await env.handler.handleMessage(message("inbox-1", "二つ目", "message-2"));
  assert.deepEqual(env.limitRetries.all(), []);
  assert.equal(env.gateway.sent.at(-1)?.text, limitRetryGiveUpText("far"));
});

test("［やり直さない］: 行を消し、文を書き換えてボタンを外す。もう一度押すと古い", async (t) => {
  const env = setup(t, [limited(new Date(NOW.getTime() + HOUR))]);
  await env.handler.handleMessage(message("inbox-1", "請求書をまとめて"));
  const customId = noRetryButton("inbox-1").customId;
  assert.equal(customId, "turn:noretry:inbox-1");
  assert.deepEqual(await env.press(customId, "inbox-1"), [{ method: "update", message: { text: LIMIT_RETRY_DROPPED_TEXT, components: [] } }]);
  assert.deepEqual(env.limitRetries.all(), []);
  assert.deepEqual(await env.press(customId, "inbox-1"), [{ method: "reply", message: { text: STALE_TURN_REPLY, ephemeral: true } }]);
  env.clock.now = new Date(NOW.getTime() + 2 * HOUR);
  await env.tick();
  assert.equal(env.runner.inputs.length, 1);
});

test("［もう一度送る］: 待っている話題で押すと行を消して送り直す（取り消しの 1 行は付けない）。放ったやり直しの後は送り直せない", async (t) => {
  const env = setup(t, [limited(new Date(NOW.getTime() + HOUR)), ok("送り直しました"), limited(new Date(NOW.getTime() + 3 * HOUR)), ok("やり直しました")]);
  env.topicSessions.create(TOPIC);
  await env.handler.handleMessage(message("topic-1", "調べて"));
  const resent = env.handler.resendTurn("guild-1", "topic-1", NOW);
  assert.equal(resent.result, "accepted");
  assert.deepEqual(env.limitRetries.all(), []);
  if (resent.result === "accepted") await resent.done;
  assert.equal(env.runner.inputs[1]?.prompt.includes("調べて"), true);
  assert.deepEqual(env.gateway.sent.at(-1), { channelId: "topic-1", text: "送り直しました", replyToId: "message-1" });

  // 次の上限の予約を放った後は、［もう一度送る］はもう効かない
  await env.handler.handleMessage(message("topic-1", "次", "message-2"));
  env.clock.now = env.limitRetries.get("topic-1")!.dueAt;
  const gate = deferred();
  env.runner.gates[3] = gate.promise;
  await env.scheduler.tick();
  await settle();
  assert.notEqual(env.handler.resendTurn("guild-1", "topic-1", env.clock.now).result, "accepted");
  gate.resolve();
  await env.scheduler.idle();
  assert.equal(env.gateway.sent.at(-1)?.text, "やり直しました");
});

test("取り消し: /wait（既に自動の待ちでも）・/close・/renew（#inbox）で行を消す", async (t) => {
  const env = setup(t, [limited(new Date(NOW.getTime() + HOUR)), limited(new Date(NOW.getTime() + HOUR)), limited(new Date(NOW.getTime() + HOUR)), ok("要約です")]);
  env.topicSessions.create(TOPIC);
  env.topicSessions.create({ ...TOPIC, channelId: "topic-2" });
  await env.handler.handleMessage(message("topic-1", "一つ目"));
  await env.handler.handleMessage(message("topic-2", "二つ目"));
  await env.handler.handleMessage(message("inbox-1", "三つ目"));
  assert.equal(env.limitRetries.all().length, 3);
  const log = (): void => {};

  applySessionEvent(env.topicSessions.get("topic-1")!, "idle", { topicSessions: env.topicSessions, channelOps: env.channelOps });
  assert.equal(
    waitSession("guild-1", "topic-1", { topicSessions: env.topicSessions, channelOps: env.channelOps, limitRetries: env.limitRetries, log }),
    "unchanged",
  );
  assert.equal(env.limitRetries.get("topic-1"), undefined);

  const turnQueue = new KeyedSerialQueue(2);
  const closed = await closeSession("guild-1", "topic-2", {
    topicSessions: env.topicSessions,
    tasks: env.tasks,
    channelOps: env.channelOps,
    turnQueue,
    turn: {
      runner: env.runner,
      sessions: env.sessions,
      seeds: env.seeds,
      topicSessions: env.topicSessions,
      inboxSummaries: env.inboxSummaries,
      memories: env.memories,
      usage: env.usage,
      log,
    },
    projects: env.projects,
    projectsDir: "/nonexistent",
    limitRetries: env.limitRetries,
    log,
  });
  assert.equal(closed.result, "finalized");
  assert.equal(env.limitRetries.get("topic-2"), undefined);

  const renewed = await renewChannel("guild-1", "inbox-1", {
    guildSettings: env.guildSettings,
    inboxRotator: { rotateNow: async () => "rotated" },
    topicSessions: env.topicSessions,
    turnQueue,
    turn: { runner: env.runner, sessions: env.sessions, seeds: env.seeds, usage: env.usage, log },
    limitRetries: env.limitRetries,
    log,
  });
  assert.equal(renewed.result, "done");
  assert.deepEqual(env.limitRetries.all(), []);
});

test("諦めた後の［もう一度送る］: 元の依頼を owner の発言として送り直す（「（自動の送信）」も回数も持ち越さない）", async (t) => {
  const steps: RunResult[] = [limited(new Date(NOW.getTime() + HOUR))];
  const env = setup(t, steps, { history: true });
  env.topicSessions.create(TOPIC);
  await env.handler.handleMessage(message("topic-1", "調べて"));
  for (let fired = 1; fired <= LIMIT_RETRY_MAX_ATTEMPTS; fired++) {
    const row = env.limitRetries.get("topic-1")!;
    env.clock.now = row.dueAt;
    steps.push(limited(new Date(row.dueAt.getTime() + HOUR)));
    await env.tick();
  }
  assert.equal(env.ownerRows("topic-1").length, 1);
  // 送り直しもまた上限なら、新しい依頼として 0 回から積む
  steps.push(limited(new Date(env.clock.now.getTime() + HOUR)));
  const resent = env.handler.resendTurn("guild-1", "topic-1", env.clock.now);
  assert.equal(resent.result, "accepted");
  if (resent.result === "accepted") await resent.done;
  const input = env.runner.inputs.at(-1)!;
  assert.ok(input.prompt.includes("調べて"));
  assert.ok(!input.prompt.includes("（自動の送信）"));
  assert.deepEqual(env.ownerRows("topic-1").map((row) => row.text), ["調べて", "調べて"]);
  assert.deepEqual(env.limitRetries.get("topic-1")?.attempts, 0);
  assert.ok(texts(env.gateway).at(-1)!.startsWith("利用枠の上限で止まりました。"));
});

test("WebFetch の許可: 発言の URL はやり直しにも渡し（まとめる時は和集合）、右腕からの依頼は空。再起動の後は空（出どころが分からない）", async (t) => {
  const reset = new Date(NOW.getTime() + HOUR);
  const env = setup(t, [limited(reset), limited(reset), ok("見ました"), limited(reset), ok("見ました")]);
  await env.handler.handleMessage(message("inbox-1", "https://a.example/x を見て"));
  await env.handler.handleMessage(message("inbox-1", "https://b.example/y も", "message-2"));
  env.clock.now = new Date(reset.getTime() + 2 * MINUTE);
  await env.tick();
  assert.deepEqual(env.runner.inputs.at(-1)!.allowedUrls, ["https://a.example/x", "https://b.example/y"]);

  env.topicSessions.create(TOPIC);
  const sent = await env.handler.submitText({ guildId: "guild-1", channelId: "topic-1", content: "https://c.example/z を見て", at: env.clock.now, source: "web", via: "right_hand" });
  assert.equal(sent.result, "accepted");
  await settle();
  const row = env.limitRetries.get("topic-1")!;
  env.clock.now = new Date(row.dueAt.getTime() + LIMIT_RETRY_GAP_MS);
  await env.tick();
  assert.deepEqual(env.runner.inputs.at(-1)!.allowedUrls, []);

  // 再起動の見立て（メモリの無い行）
  const restarted = setup(t, [ok("見ました")], { db: env.db });
  restarted.limitRetries.put({ ...row, channelId: "inbox-1", requestText: "https://d.example/w を見て", dueAt: NOW });
  restarted.clock.now = new Date(NOW.getTime() + 3 * HOUR);
  await restarted.tick();
  assert.deepEqual(restarted.runner.inputs.at(-1)!.allowedUrls, []);
});

test("持ち主の Bot がまだ繋がっていなければ放たない（行は残す）", async (t) => {
  const connected = { value: true };
  const env = setup(t, [limited(new Date(NOW.getTime() + HOUR)), ok("できました")], { ownerConnected: () => connected.value });
  await env.handler.handleMessage(message("inbox-1", "調べて"));
  env.clock.now = new Date(NOW.getTime() + 2 * HOUR);
  connected.value = false;
  await env.tick();
  assert.equal(env.runner.inputs.length, 1);
  assert.equal(env.limitRetries.all().length, 1);
  connected.value = true;
  await env.tick();
  assert.equal(env.runner.inputs.length, 2);
});

test("WebFetch の許可: 取り消した後に止まった依頼の和集合に、取り消す前の URL は混ざらない", async (t) => {
  const reset = new Date(NOW.getTime() + HOUR);
  const env = setup(t, [limited(reset), ok("やめました"), limited(reset), limited(reset), ok("見ました")]);
  await env.handler.handleMessage(message("inbox-1", "https://old.example/a を見て"));
  // 発言が上限でなく終わって取り消し
  await env.handler.handleMessage(message("inbox-1", "やっぱりいい", "message-2"));
  assert.deepEqual(env.limitRetries.all(), []);
  await env.handler.handleMessage(message("inbox-1", "https://new.example/b を見て", "message-3"));
  await env.handler.handleMessage(message("inbox-1", "https://new.example/c も", "message-4"));
  env.clock.now = new Date(reset.getTime() + 2 * MINUTE);
  await env.tick();
  assert.deepEqual(env.runner.inputs.at(-1)!.allowedUrls, ["https://new.example/b", "https://new.example/c"]);
});
