import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  clipLimitRetryRequest,
  LIMIT_RETRY_CANCELLED_LINE,
  LIMIT_RETRY_PROMPT_HEAD,
  limitRetryFloor,
  limitRetryGiveUpText,
  limitRetryPrompt,
  limitRetryWaitingText,
  nextLimitRetryAttempts,
  planLimitRetry,
} from "../src/app/limit-retry.ts";
import { FAILURE_REPLY } from "../src/app/turn-replies.ts";
import { MIGRATIONS, openDb } from "../src/store/db.ts";
import { HistoryStore } from "../src/store/history.ts";
import { type LimitRetry, LimitRetryStore } from "../src/store/limit-retries.ts";
import { tempDb, tempDir } from "./helpers/db.ts";

const NOW = new Date("2026-12-02T03:00:00.000Z");
const MINUTE = 60_000;
const at = (offsetMs: number): Date => new Date(NOW.getTime() + offsetMs);

function retry(channelId: string, overrides: Partial<LimitRetry> = {}): LimitRetry {
  return {
    channelId,
    guildId: "guild-1",
    stoppedAt: NOW,
    resetsAt: at(60 * MINUTE),
    limitType: "five_hour",
    dueAt: at(61 * MINUTE),
    attempts: 0,
    requestText: `${channelId} の依頼`,
    ...overrides,
  };
}

function setup(t: TestContext) {
  const db = tempDb(t);
  return { db, store: new LimitRetryStore(db) };
}

test("openDb: v49 の DB を開くと最新（v50 以上）に上がり、limit_retries と due_at の索引が在る。ほかの表と行は変わらない", (t) => {
  const path = join(tempDir(t), "self-agent.db");
  const before = MIGRATIONS.findIndex((migration) => migration.includes("CREATE TABLE limit_retries"));
  assert.equal(before, 49);
  const old = new DatabaseSync(path);
  for (const migration of MIGRATIONS.slice(0, before)) old.exec(migration);
  old.exec(`PRAGMA user_version = ${before}`);
  old.exec(
    "INSERT INTO history (guild_id, channel_id, kind, source, text, at) VALUES ('guild-1', 'topic-1', 'owner', 'web', 'こんにちは', 'a')",
  );
  const others = "SELECT name, sql FROM sqlite_master WHERE tbl_name <> 'limit_retries' ORDER BY name";
  const defsBefore = old.prepare(others).all().map((row) => ({ ...row }));
  old.close();

  const db = openDb(path);
  t.after(() => db.close());
  assert.equal(db.prepare("PRAGMA user_version").get()?.user_version, MIGRATIONS.length);
  assert.ok(MIGRATIONS.length >= 50);
  assert.deepEqual(db.prepare(others).all().map((row) => ({ ...row })), defsBefore);
  assert.equal(new HistoryStore(db).list("topic-1", { limit: 10 })[0]?.text, "こんにちは");
  assert.deepEqual(
    db
      .prepare("PRAGMA table_info(limit_retries)")
      .all()
      .map((column) => [String(column.name), String(column.type), Number(column.notnull), Number(column.pk)]),
    [
      ["channel_id", "TEXT", 0, 1],
      ["guild_id", "TEXT", 1, 0],
      ["stopped_at", "TEXT", 1, 0],
      ["resets_at", "TEXT", 1, 0],
      ["limit_type", "TEXT", 0, 0],
      ["due_at", "TEXT", 1, 0],
      ["attempts", "INTEGER", 1, 0],
      ["request_text", "TEXT", 1, 0],
    ],
  );
  const indexes = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'limit_retries' AND sql IS NOT NULL")
    .all()
    .map((row) => String(row.name));
  assert.deepEqual(indexes, ["limit_retries_due"]);
  assert.deepEqual(new LimitRetryStore(db).all(), []);
});

test("limit_retries: attempts は 0〜2 だけ（CHECK）", (t) => {
  const { store } = setup(t);
  store.put(retry("a", { attempts: 2 }));
  assert.throws(() => store.put(retry("b", { attempts: 3 })), /CHECK/);
  assert.throws(() => store.put(retry("c", { attempts: -1 })), /CHECK/);
});

test("put・get: 書いた行を読める。limitType は省ける。同じチャンネルは全部の列を置き換える（1 チャンネル 1 行）", (t) => {
  const { store } = setup(t);
  assert.equal(store.get("a"), undefined);
  store.put(retry("a"));
  assert.deepEqual(store.get("a"), retry("a"));
  const { limitType: _, ...noType } = retry("b");
  store.put(noType);
  assert.deepEqual(store.get("b"), noType);
  const replaced = retry("a", { attempts: 1, dueAt: at(90 * MINUTE), requestText: "新しい依頼" });
  store.put(replaced);
  assert.deepEqual(store.get("a"), replaced);
  assert.equal(store.all().length, 2);
});

test("due・all: due_at が今以前の行だけを、stopped_at の古い順に返す（同じなら channel_id の順）", (t) => {
  const { store } = setup(t);
  store.put(retry("late", { stoppedAt: at(-1 * MINUTE), dueAt: at(-5 * MINUTE) }));
  store.put(retry("old", { stoppedAt: at(-30 * MINUTE), dueAt: at(0) }));
  store.put(retry("future", { stoppedAt: at(-60 * MINUTE), dueAt: at(1) }));
  store.put(retry("b", { stoppedAt: at(-10 * MINUTE), dueAt: at(-1 * MINUTE) }));
  store.put(retry("a", { stoppedAt: at(-10 * MINUTE), dueAt: at(-1 * MINUTE) }));
  assert.deepEqual(
    store.due(NOW).map((row) => row.channelId),
    ["old", "a", "b", "late"],
  );
  assert.deepEqual(
    store.all().map((row) => row.channelId),
    ["future", "old", "a", "b", "late"],
  );
});

test("take: 取った行が消え、ほかの行の due_at が下限より前なら下限に動く（後ろの行はそのまま）", (t) => {
  const { store } = setup(t);
  const floor = limitRetryFloor(NOW);
  store.put(retry("taken", { dueAt: at(-1 * MINUTE) }));
  store.put(retry("early", { dueAt: at(2 * MINUTE) }));
  store.put(retry("edge", { dueAt: floor }));
  store.put(retry("later", { dueAt: at(30 * MINUTE) }));
  assert.deepEqual(store.take("taken", floor), retry("taken", { dueAt: at(-1 * MINUTE) }));
  assert.equal(store.get("taken"), undefined);
  assert.deepEqual(store.get("early")?.dueAt, floor);
  assert.deepEqual(store.get("edge")?.dueAt, floor);
  assert.deepEqual(store.get("later")?.dueAt, at(30 * MINUTE));
});

test("take: 行が無ければ undefined で、ほかの行は動かさない", (t) => {
  const { store } = setup(t);
  store.put(retry("early", { dueAt: at(2 * MINUTE) }));
  assert.equal(store.take("missing", limitRetryFloor(NOW)), undefined);
  assert.deepEqual(store.get("early")?.dueAt, at(2 * MINUTE));
});

test("take: 途中で失敗すれば行は消えず、ほかの行も動かない（1 トランザクション）", (t) => {
  const { db, store } = setup(t);
  store.put(retry("taken", { dueAt: at(-1 * MINUTE) }));
  store.put(retry("early", { dueAt: at(2 * MINUTE) }));
  db.exec("CREATE TRIGGER fail_update BEFORE UPDATE ON limit_retries BEGIN SELECT RAISE(ABORT, 'boom'); END");
  assert.throws(() => store.take("taken", limitRetryFloor(NOW)), /boom/);
  assert.equal(db.isTransaction, false);
  assert.ok(store.get("taken") !== undefined);
  assert.deepEqual(store.get("early")?.dueAt, at(2 * MINUTE));
});

test("deferAll: 全部の行の due_at を下限より前にならないよう動かす", (t) => {
  const { store } = setup(t);
  const floor = limitRetryFloor(NOW);
  store.put(retry("a", { dueAt: at(-1 * MINUTE) }));
  store.put(retry("b", { dueAt: at(20 * MINUTE) }));
  store.deferAll(floor);
  assert.deepEqual(store.get("a")?.dueAt, floor);
  assert.deepEqual(store.get("b")?.dueAt, at(20 * MINUTE));
});

test("remove: 消した行が在れば true、無ければ false", (t) => {
  const { store } = setup(t);
  store.put(retry("a"));
  assert.equal(store.remove("a"), true);
  assert.equal(store.remove("a"), false);
  assert.equal(store.get("a"), undefined);
});

test("planLimitRetry: 解ける時刻が無い・数でない → 自動にしない（no_reset）", () => {
  assert.deepEqual(planLimitRetry(undefined, NOW), { auto: false, reason: "no_reset" });
  assert.deepEqual(planLimitRetry(Number.NaN, NOW), { auto: false, reason: "no_reset" });
});

test("planLimitRetry: 今 - 11 分 → 自動にしない（stale）。今 - 9 分 → due_at = 今 + 5 分。ちょうど今 - 10 分 → 自動", () => {
  assert.deepEqual(planLimitRetry(at(-11 * MINUTE).getTime(), NOW), { auto: false, reason: "stale" });
  assert.deepEqual(planLimitRetry(at(-9 * MINUTE).getTime(), NOW), { auto: true, dueAt: at(5 * MINUTE) });
  assert.deepEqual(planLimitRetry(at(-10 * MINUTE).getTime(), NOW), { auto: true, dueAt: at(5 * MINUTE) });
});

test("planLimitRetry: 今 + 1 時間 → due_at = その時刻 + 60 秒。今 + 4 分 → 今 + 5 分（下限）", () => {
  assert.deepEqual(planLimitRetry(at(60 * MINUTE).getTime(), NOW), { auto: true, dueAt: at(61 * MINUTE) });
  assert.deepEqual(planLimitRetry(at(4 * MINUTE).getTime(), NOW), { auto: true, dueAt: at(5 * MINUTE) });
});

test("planLimitRetry: ちょうど今 + 24 時間 → 自動。今 + 24 時間 + 1 秒 → 自動にしない（far）", () => {
  const day = 24 * 60 * MINUTE;
  assert.deepEqual(planLimitRetry(at(day).getTime(), NOW), { auto: true, dueAt: at(day + MINUTE) });
  assert.deepEqual(planLimitRetry(at(day + 1000).getTime(), NOW), { auto: false, reason: "far" });
});

test("nextLimitRetryAttempts: 放った回数 0・1 の後の上限は 1・2 で続ける。2 の後（3 回目のやり直し）の上限は諦める", () => {
  assert.equal(nextLimitRetryAttempts(0), 1);
  assert.equal(nextLimitRetryAttempts(1), 2);
  assert.equal(nextLimitRetryAttempts(2), undefined);
});

test("limitRetryFloor: その時刻 + 10 分", () => {
  assert.deepEqual(limitRetryFloor(NOW), at(10 * MINUTE));
});

test("clipLimitRetryRequest: 先頭 1,000 字（サロゲートペアを割らない）", () => {
  assert.equal(clipLimitRetryRequest("短い"), "短い");
  assert.equal(clipLimitRetryRequest("あ".repeat(1001)), "あ".repeat(1000));
  assert.equal(clipLimitRetryRequest("😀".repeat(1001)), "😀".repeat(1000));
});

test("文面: やり直しの 1 通は §4.4 の頭 + 行ごとの引用。取り消しの 1 行。待つ間の文は due_at を timeZone の HH:MM で", () => {
  assert.equal(limitRetryPrompt("一行目\n二行目"), `${LIMIT_RETRY_PROMPT_HEAD}\n\n> 一行目\n> 二行目`);
  assert.ok(LIMIT_RETRY_PROMPT_HEAD.startsWith("（自動の送信）利用枠の上限で止まっていた依頼の続きです。"));
  assert.equal(LIMIT_RETRY_CANCELLED_LINE, "（利用枠待ちだった依頼の自動のやり直しは取り消しました）");
  assert.equal(
    limitRetryWaitingText(new Date("2026-12-02T06:01:00Z"), "Asia/Tokyo"),
    "利用枠の上限で止まりました。15:01 ごろ自動でやり直します。",
  );
  assert.equal(limitRetryWaitingText(new Date("2026-12-02T15:05:00Z"), "Asia/Tokyo").includes("00:05 ごろ"), true);
});

test("文面: 自動にしない・諦めた時は今の失敗の返事に理由を添える", () => {
  assert.equal(limitRetryGiveUpText("no_reset"), `${FAILURE_REPLY}（自動ではやり直しません: 解除の時刻が分かりません）`);
  assert.equal(limitRetryGiveUpText("stale"), `${FAILURE_REPLY}（自動ではやり直しません: 解除の時刻が読めません）`);
  assert.equal(limitRetryGiveUpText("far"), `${FAILURE_REPLY}（自動ではやり直しません: 解除が 24 時間より先です）`);
  assert.equal(limitRetryGiveUpText("gave_up"), `${FAILURE_REPLY}（自動ではやり直しません: 3 回やり直しても上限でした）`);
});
