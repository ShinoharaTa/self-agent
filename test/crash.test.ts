import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import {
  createCrashHandler,
  crashDetail,
  crashMarkPath,
  crashReason,
  crashTime,
  readCrashMark,
  removeCrashMark,
  restartNotice,
  writeCrashMark,
} from "../src/app/crash.ts";
import { tempDir } from "./helpers/db.ts";

const NOW = new Date("2026-12-01T00:00:00.000Z");

test("crashReason: 種類と例外の名前と message の 1 行目を 1 行にまとめ、長ければ切る", () => {
  assert.equal(crashReason("uncaughtException", new Error("socket hang up")), "uncaughtException: Error: socket hang up");
  assert.equal(crashReason("unhandledRejection", new TypeError("a\nb")), "unhandledRejection: TypeError: a");
  assert.equal(crashReason("unhandledRejection", "oops"), "unhandledRejection: string: oops");
  assert.equal(crashReason("uncaughtException", new Error("")), "uncaughtException: Error");
  const long = crashReason("uncaughtException", new Error("x".repeat(500)));
  assert.equal(long.length, 120);
  assert.ok(long.endsWith("…"));
});

test("crashTime: 印の時刻を timeZone の M/D HH:MM にする。読めなければ undefined", () => {
  assert.equal(crashTime("2026-12-01T00:05:00.000Z", "Asia/Tokyo"), "12/1 09:05");
  assert.equal(crashTime("2026-11-30T15:00:00.000Z", "Asia/Tokyo"), "12/1 00:00");
  assert.equal(crashTime("", "Asia/Tokyo"), undefined);
  assert.equal(crashTime("not a date", "Asia/Tokyo"), undefined);
});

test("restartNotice: 前回の終了の時刻と理由を括弧に入れる。時刻が読めなければ理由だけ", () => {
  assert.equal(
    restartNotice({ reason: "uncaughtException: Error: socket hang up", at: NOW.toISOString() }, "Asia/Tokyo"),
    "起き直しました（前回の終了: 12/1 09:00 uncaughtException: Error: socket hang up）",
  );
  assert.equal(restartNotice({ reason: "不明", at: "" }, "Asia/Tokyo"), "起き直しました（前回の終了: 不明）");
});

test("crashDetail: stack を返し、無ければ String(error)", () => {
  const error = new Error("boom");
  assert.equal(crashDetail(error), error.stack);
  const noStack = new Error("plain");
  noStack.stack = undefined;
  assert.equal(crashDetail(noStack), "Error: plain");
  assert.equal(crashDetail(42), "42");
});

test("writeCrashMark / readCrashMark / removeCrashMark: 読むだけでは消えず、消すまで残る。無ければ undefined", (t) => {
  const dataDir = tempDir(t);
  assert.equal(readCrashMark(dataDir), undefined);
  const mark = { reason: "uncaughtException: Error: x", at: NOW.toISOString() };
  writeCrashMark(dataDir, mark);
  assert.equal(statSync(crashMarkPath(dataDir)).mode & 0o777, 0o600);
  assert.deepEqual(readCrashMark(dataDir), mark);
  // 知らせを出す前に止まった起動では、次の起動でまた読める
  assert.deepEqual(readCrashMark(dataDir), mark);
  removeCrashMark(dataDir);
  assert.equal(existsSync(crashMarkPath(dataDir)), false);
  assert.equal(readCrashMark(dataDir), undefined);
  // 無くても消せる
  removeCrashMark(dataDir);
});

test("readCrashMark: 壊れた印は理由を不明として返す（消さない）", (t) => {
  const dataDir = tempDir(t);
  for (const text of ["not json", "{}", '{"reason":"","at":"x"}', "null"]) {
    writeFileSync(crashMarkPath(dataDir), text);
    assert.deepEqual(readCrashMark(dataDir), { reason: "不明", at: "" });
    assert.equal(existsSync(crashMarkPath(dataDir)), true);
  }
});

function handlerEnv(t: Parameters<typeof tempDir>[0], cleanup: (() => Promise<void> | void) | undefined, timeoutMs = 50) {
  const dataDir = tempDir(t);
  const logs: string[] = [];
  const exits: number[] = [];
  const handle = createCrashHandler({
    dataDir,
    cleanup: () => cleanup,
    log: (line) => logs.push(line),
    exit: (code) => exits.push(code),
    now: () => NOW,
    timeoutMs,
  });
  return { dataDir, logs, exits, handle };
}

test("createCrashHandler: 1 行出し、印を書き、片付けを待ってから exit 1", async (t) => {
  const order: string[] = [];
  const env = handlerEnv(t, async () => {
    order.push("cleanup");
  });
  await env.handle("uncaughtException", new Error("socket hang up"));
  assert.deepEqual(order, ["cleanup"]);
  assert.deepEqual(env.exits, [1]);
  assert.equal(env.logs[0], "予期しない例外のため終了します（uncaughtException: Error: socket hang up）");
  // 詳細（stack）は console にだけ出す。印は 1 行のまま
  assert.match(env.logs[1]!, /^Error: socket hang up\n\s+at /);
  assert.equal(env.logs.length, 2);
  assert.deepEqual(JSON.parse(readFileSync(crashMarkPath(env.dataDir), "utf8")), {
    reason: "uncaughtException: Error: socket hang up",
    at: NOW.toISOString(),
  });
});

test("createCrashHandler: 片付けが上限で終わらなければ待たずに exit 1。失敗しても exit 1", async (t) => {
  const slow = handlerEnv(t, () => new Promise<void>(() => {}), 20);
  await slow.handle("unhandledRejection", new Error("x"));
  assert.deepEqual(slow.exits, [1]);
  assert.match(slow.logs[2]!, /終わらなかったため、待たずに終了します/);

  const failing = handlerEnv(t, () => {
    throw new Error("db busy");
  });
  await failing.handle("unhandledRejection", new Error("x"));
  assert.deepEqual(failing.exits, [1]);
  assert.equal(failing.logs[2], "片付けに失敗しました: db busy");
});

test("createCrashHandler: 片付けが用意できていなくても印を書いて exit 1。終わる途中の 2 つ目は log だけ", async (t) => {
  let release!: () => void;
  const env = handlerEnv(t, () => new Promise<void>((resolve) => (release = resolve)), 1000);
  const first = env.handle("uncaughtException", new Error("first"));
  await env.handle("unhandledRejection", new Error("second"));
  assert.deepEqual(env.exits, []);
  release();
  await first;
  assert.deepEqual(env.exits, [1]);
  assert.equal(env.logs[2], "終了の途中に予期しない例外を受けました（unhandledRejection: Error: second）");
  assert.match(readFileSync(crashMarkPath(env.dataDir), "utf8"), /first/);

  const none = handlerEnv(t, undefined);
  await none.handle("uncaughtException", new Error("early"));
  assert.deepEqual(none.exits, [1]);
  assert.equal(existsSync(crashMarkPath(none.dataDir)), true);
});
