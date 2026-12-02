// 利用枠待ちの #inbox への 1 通（docs/plan/rate-limit-retry.md §4.6・§5.4。#483 の PR-3a）。偽 Runner・偽 Gateway・一時 SQLite・手で進める時計
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { RunResult } from "../src/agent/runner.ts";
import { createChannelResolver } from "../src/app/access.ts";
import { createHandler } from "../src/app/handler.ts";
import { LIMIT_NOTICE_MERGE_MS, LimitNotice, LimitRetryScheduler, limitNoticeText } from "../src/app/limit-retry.ts";
import { KeyedSerialQueue } from "../src/app/queue.ts";
import type { IncomingMessage } from "../src/discord/gateway.ts";
import { LimitRetryStore } from "../src/store/limit-retries.ts";
import { createStores, tempDb } from "./helpers/db.ts";
import { FakeGateway } from "./helpers/gateway.ts";
import { RecordingChannelOps } from "./helpers/recording.ts";
import { FakeRunner, turnUsage } from "./helpers/runner.ts";

const cfg = { allowedGuildIds: ["guild-1"], inboxChannelId: "inbox-1", ownerUserId: "owner-1", timeZone: "Asia/Tokyo" };
const NOW = new Date("2026-12-02T03:00:00.000Z");
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NO_TIMERS = { after: () => () => {}, every: () => () => {} };

function ok(text: string): RunResult {
  return { ok: true, text, sessionId: "session-1", usage: turnUsage(10, 0, 0), durationMs: 1000, toolCalls: 0, contextTokens: 10 };
}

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

function message(channelId: string, content: string, id: string): IncomingMessage {
  return { id, channelId, guildId: "guild-1", authorId: "owner-1", authorIsBot: false, isWebhook: false, content, createdAt: NOW };
}

function setup(t: TestContext, steps: RunResult[]) {
  const db = tempDb(t);
  const clock = { now: NOW };
  const now = (): Date => clock.now;
  const gateway = new FakeGateway({ allow: ["send", "sendMessage", "editMessage", "startTyping"], messageIdPrefix: "posted-" });
  const stores = createStores(db, now);
  const { sessions, seeds, topicSessions, inboxSummaries, memories, usage, guildSettings, history } = stores;
  guildSettings.setChannel("guild-1", "inboxChannelId", "inbox-1");
  guildSettings.setChannel("guild-1", "tasksChannelId", "tasks-1");
  topicSessions.create({ channelId: "topic-1", guildId: "guild-1", title: "旅行", categoryId: "c" });
  topicSessions.create({ channelId: "topic-2", guildId: "guild-1", title: "家計簿", categoryId: "c" });
  const resolveChannel = createChannelResolver(cfg, guildSettings, topicSessions);
  const limitRetries = new LimitRetryStore(db);
  const logs: string[] = [];
  const log = (line: string): void => {
    logs.push(line);
  };
  const notice = new LimitNotice({
    store: limitRetries,
    inboxOf: (guildId) => guildSettings.get(guildId)?.inboxChannelId ?? null,
    post: (channelId, msg) => gateway.sendMessage(channelId, msg),
    edit: (channelId, messageId, msg) => gateway.editMessage(channelId, messageId, msg),
    now,
    timeZone: cfg.timeZone,
    log,
  });
  const handler = createHandler({
    cfg,
    resolveChannel,
    gateway,
    runner: new FakeRunner(steps),
    sessions,
    seeds,
    topicSessions,
    inboxSummaries,
    memories,
    channelOps: new RecordingChannelOps(),
    usage,
    queue: new KeyedSerialQueue(2),
    now,
    timers: NO_TIMERS,
    history,
    limitRetries,
    onLimitWait: (guildId) => notice.onStopped(guildId),
    log,
  });
  const scheduler = new LimitRetryScheduler({ store: limitRetries, handler, now, timers: { after: () => () => {} }, log });
  /** 発言を 1 つ入れて、#inbox の 1 通まで待つ */
  const say = async (channelId: string, content: string, id: string): Promise<void> => {
    await handler.handleMessage(message(channelId, content, id));
    await notice.idle();
  };
  /** #inbox への投稿（返事を除く、利用枠待ちの 1 通だけ） */
  const inboxNotices = () => gateway.posts.filter((post) => post.channelId === "inbox-1" && post.message.text.startsWith("利用枠待ち "));
  return { clock, gateway, handler, notice, scheduler, limitRetries, history, logs, say, inboxNotices };
}

test("limitNoticeText: 「利用枠待ち n 件・HH:MM ごろ再開」（HH:MM は due_at の壁時計）", () => {
  assert.equal(limitNoticeText(2, new Date(NOW.getTime() + HOUR + MINUTE), "Asia/Tokyo"), "利用枠待ち 2 件・13:01 ごろ再開");
});

test("上限で止まると #inbox に鳴らさない 1 通。10 分以内に止まった物は同じ 1 通を書き換えてまとめる（件数と最も早い due_at）", async (t) => {
  const env = setup(t, [limited(new Date(NOW.getTime() + 2 * HOUR)), limited(new Date(NOW.getTime() + HOUR)), limited(new Date(NOW.getTime() + 3 * HOUR))]);
  await env.say("topic-1", "旅行の宿を探して", "m-1");
  const first = env.inboxNotices();
  assert.equal(first.length, 1);
  // 鳴らさない（メンションも返信先も付けない）
  assert.deepEqual(first[0]!.message, { text: "利用枠待ち 1 件・14:01 ごろ再開" });
  const messageId = first[0]!.messageId;

  // ちょうど 10 分後に止まった物はまとめる（HH:MM は最も早い due_at）
  env.clock.now = new Date(NOW.getTime() + LIMIT_NOTICE_MERGE_MS);
  await env.say("topic-2", "家計簿をつけて", "m-2");
  assert.equal(env.inboxNotices().length, 1);
  assert.deepEqual(env.gateway.edits, [{ channelId: "inbox-1", messageId, message: { text: "利用枠待ち 2 件・13:01 ごろ再開" } }]);

  // 1 通を出してから 10 分を 1 ms でも過ぎたら新しい 1 通
  env.clock.now = new Date(NOW.getTime() + LIMIT_NOTICE_MERGE_MS + 1);
  await env.say("tasks-1", "タスクを整理して", "m-3");
  const notices = env.inboxNotices();
  assert.equal(notices.length, 2);
  assert.deepEqual(notices[1]!.message, { text: "利用枠待ち 3 件・13:01 ごろ再開" });
  assert.equal(env.gateway.edits.length, 1);
  assert.ok(env.gateway.sent.every((sent) => sent.mentionUserId === undefined));
});

test("自動にしない上限（遠い・時刻なし）・ただの失敗では #inbox に出さない", async (t) => {
  const env = setup(t, [limited(new Date(NOW.getTime() + 30 * HOUR)), limited(), { ...limited(), rateLimit: undefined } as RunResult]);
  await env.say("topic-1", "一つ目", "m-1");
  await env.say("topic-2", "二つ目", "m-2");
  await env.say("tasks-1", "三つ目", "m-3");
  assert.deepEqual(env.inboxNotices(), []);
  assert.deepEqual(env.gateway.edits, []);
});

test("取り消しでは #inbox の 1 通をそのままにし（書き換えない）、再開で通っても出さない", async (t) => {
  const env = setup(t, [limited(new Date(NOW.getTime() + HOUR)), limited(new Date(NOW.getTime() + HOUR)), ok("やりました"), ok("続きをやりました")]);
  await env.say("topic-1", "旅行の宿を探して", "m-1");
  await env.say("topic-2", "家計簿をつけて", "m-2");
  assert.equal(env.inboxNotices().length, 1);
  const editsBefore = env.gateway.edits.length;
  // 発言での取り消し・［やり直さない］
  await env.say("topic-1", "やっぱり別のこと", "m-3");
  assert.equal(env.handler.dropLimitRetry("guild-1", "topic-2"), true);
  await env.notice.idle();
  assert.deepEqual(env.limitRetries.all(), []);
  assert.equal(env.inboxNotices().length, 1);
  assert.equal(env.gateway.edits.length, editsBefore);

  // 再開（やり直しが通る）でも出さない
  const env2 = setup(t, [limited(new Date(NOW.getTime() + HOUR)), ok("続きをやりました")]);
  await env2.say("topic-1", "旅行の宿を探して", "m-1");
  assert.equal(env2.inboxNotices().length, 1);
  env2.clock.now = new Date(NOW.getTime() + 2 * HOUR);
  await env2.scheduler.tick();
  await env2.scheduler.idle();
  await env2.notice.idle();
  assert.deepEqual(env2.limitRetries.all(), []);
  assert.equal(env2.inboxNotices().length, 1);
  assert.deepEqual(env2.gateway.edits, []);
});

test("書き換えに失敗したら新しい 1 通を出す。#inbox が無ければ出さずに log だけ（本文は出さない）", async (t) => {
  const env = setup(t, [limited(new Date(NOW.getTime() + HOUR)), limited(new Date(NOW.getTime() + HOUR))]);
  await env.say("topic-1", "旅行の宿を探して", "m-1");
  env.gateway.beforeEdit = () => {
    throw new Error("Unknown Message");
  };
  await env.say("topic-2", "家計簿をつけて", "m-2");
  assert.deepEqual(env.inboxNotices().map((post) => post.message.text), ["利用枠待ち 1 件・13:01 ごろ再開", "利用枠待ち 2 件・13:01 ごろ再開"]);

  const notice = new LimitNotice({
    store: env.limitRetries,
    inboxOf: () => null,
    post: async () => {
      throw new Error("呼ばない");
    },
    edit: async () => {
      throw new Error("呼ばない");
    },
    now: () => NOW,
    timeZone: "Asia/Tokyo",
    log: (line) => env.logs.push(line),
  });
  notice.onStopped("guild-1");
  await notice.idle();
  assert.ok(env.logs.includes("利用枠待ちの知らせの宛先がありません（guild=guild-1）"));
  assert.ok(env.logs.every((line) => !line.includes("旅行の宿") && !line.includes("家計簿をつけて")));
});
