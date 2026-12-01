import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import {
  createCrashHandler,
  crashMarkPath,
  crashReason,
  restartNotice,
  takeCrashMark,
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

test("restartNotice: 前回の終了の理由を括弧に入れる", () => {
  assert.equal(restartNotice({ reason: "uncaughtException: Error: socket hang up", at: NOW.toISOString() }), "起き直しました（前回の終了: uncaughtException: Error: socket hang up）");
});

test("writeCrashMark / takeCrashMark: 書いた印を読んで消す。無ければ undefined", (t) => {
  const dataDir = tempDir(t);
  assert.equal(takeCrashMark(dataDir), undefined);
  const mark = { reason: "uncaughtException: Error: x", at: NOW.toISOString() };
  writeCrashMark(dataDir, mark);
  assert.equal(statSync(crashMarkPath(dataDir)).mode & 0o777, 0o600);
  assert.deepEqual(takeCrashMark(dataDir), mark);
  assert.equal(existsSync(crashMarkPath(dataDir)), false);
  assert.equal(takeCrashMark(dataDir), undefined);
});

test("takeCrashMark: 壊れた印も消し、理由を不明として返す", (t) => {
  const dataDir = tempDir(t);
  for (const text of ["not json", "{}", '{"reason":"","at":"x"}', "null"]) {
    writeFileSync(crashMarkPath(dataDir), text);
    assert.deepEqual(takeCrashMark(dataDir), { reason: "不明", at: "" });
    assert.equal(existsSync(crashMarkPath(dataDir)), false);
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
  assert.deepEqual(env.logs, ["予期しない例外のため終了します（uncaughtException: Error: socket hang up）"]);
  assert.deepEqual(JSON.parse(readFileSync(crashMarkPath(env.dataDir), "utf8")), {
    reason: "uncaughtException: Error: socket hang up",
    at: NOW.toISOString(),
  });
});

test("createCrashHandler: 片付けが上限で終わらなければ待たずに exit 1。失敗しても exit 1", async (t) => {
  const slow = handlerEnv(t, () => new Promise<void>(() => {}), 20);
  await slow.handle("unhandledRejection", new Error("x"));
  assert.deepEqual(slow.exits, [1]);
  assert.match(slow.logs[1]!, /終わらなかったため、待たずに終了します/);

  const failing = handlerEnv(t, () => {
    throw new Error("db busy");
  });
  await failing.handle("unhandledRejection", new Error("x"));
  assert.deepEqual(failing.exits, [1]);
  assert.equal(failing.logs[1], "片付けに失敗しました: db busy");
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
  assert.equal(env.logs[1], "終了の途中に予期しない例外を受けました（unhandledRejection: Error: second）");
  assert.match(readFileSync(crashMarkPath(env.dataDir), "utf8"), /first/);

  const none = handlerEnv(t, undefined);
  await none.handle("uncaughtException", new Error("early"));
  assert.deepEqual(none.exits, [1]);
  assert.equal(existsSync(crashMarkPath(none.dataDir)), true);
});
