import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

// 新しい入口のデータ層（src/web/static/n-store.js。docs/plan/web-ui-home.md §4.4 の P3）。偽の通信・偽の時計とタイマーで振る舞いを見る。
// DOM・本物の通信・本物のタイマーは使わない（時刻は advance で進め、Promise は flush で進める）
const STATIC_DIR = fileURLToPath(new URL("../src/web/static/", import.meta.url));
const read = (name: string): string => readFileSync(join(STATIC_DIR, name), "utf8");

// 応答と状態は形がまちまちなので any で受ける
type Obj = Record<string, any>;
type Op = (...args: any[]) => Promise<any>;
type Store = {
  get(): Obj;
  subscribe(kind: string, fn: () => void): () => void;
  need(kinds: string[]): void;
  refresh(kind: string): Promise<void>;
  older(channelId: string): Promise<void>;
  wake(): void;
  stop(): void;
  markSeen(channelId: string, id: unknown): boolean;
  dropSend(channelId: string, key: string): void;
  send: Op;
  abort: Op;
  resume: Op;
  permit: Op;
  answer: Op;
  moveAnswer: Op;
  close: Op;
  closeConfirm: Op;
  wait: Op;
  renew: Op;
  pin: Op;
  place: Op;
  mode: Op;
  start: Op;
  taskDone: Op;
  taskReopen: Op;
  reminderSkip: Op;
  reminderCancel: Op;
  githubAct: Op;
};
type Init = { method: string; headers: Record<string, string>; credentials: string; cache: string; body?: string };
type Env = {
  http(path: string, init: Init): Promise<{ status: number; json(): Promise<unknown> }>;
  now(): number;
  timer: { set(fn: () => void, ms: number): number; clear(t: number): void };
  visible(): boolean;
  onError?(err: unknown): void;
};
type NStore = {
  POLL: Readonly<Record<string, number>>;
  pollMs(kind: string, state: unknown, needs: unknown): number | null;
  createStore(env: Env): Store;
};
// 素の JS で型が無いので、URL を変数にして型の解決を避ける（test/web-render-text.test.ts と同じ）
const storeUrl = new URL("../src/web/static/n-store.js", import.meta.url).href;
const ns = (await import(storeUrl)) as NStore;

// ===== 偽の通信・時計・タイマー =====
/** raw: body を JSON に通さずにそのまま返す（取り込みの関数が投げる道を作るため） */
type Reply = { status: number; body?: unknown; raw?: boolean } | "throw";
type Route = Reply | ((path: string, init: Init) => Reply | Promise<Reply>);
const T0 = Date.parse("2026-11-28T00:00:00.000Z");

/** GET /api/topics の応答の形（足りない鍵は空） */
function topicsBody(o: Obj = {}): Obj {
  return { turns: 0, turnIds: [], groups: [], topics: [], rightHands: [], pins: [], pinMax: 4, handPins: [], reads: {}, ...o };
}
const run = (channelId: string, turnSeq = 1): Obj => ({ channelId, turnSeq, steps: [], toolCalls: 0, elapsedMs: 0, label: "" });
const rows = (from: number, n: number, kind = "agent"): Obj[] => Array.from({ length: n }, (_, i) => ({ id: from + i, kind }));

/** 決めていない道の応答（成功・空） */
function defaults(path: string, init: Init): Reply {
  if (init.method === "POST") return { status: 200, body: {} };
  const base = path.split("?")[0] ?? path;
  if (base === "/api/status") return { status: 200, body: { stopping: false, github: { enabled: false } } };
  if (base === "/api/usage") return { status: 200, body: { date: "2026-11-28" } };
  if (base === "/api/topics") return { status: 200, body: topicsBody() };
  if (base === "/api/running") return { status: 200, body: { turns: [] } };
  if (base.startsWith("/api/channels/")) return { status: 200, body: { turns: [], channel: null } };
  if (base === "/api/tasks") return { status: 200, body: { tasks: [], counts: {} } };
  if (base === "/api/reminders") return { status: 200, body: { reminders: [] } };
  if (base === "/api/notices") return { status: 200, body: { notices: [], recent24h: 0 } };
  if (base === "/api/github") return { status: 200, body: { status: {}, notifications: [], handoff: false } };
  return { status: 404, body: { error: "not_found" } };
}

function deferred(): { promise: Promise<Reply>; resolve(r: Reply): void } {
  let resolve: (r: Reply) => void = () => undefined;
  const promise = new Promise<Reply>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/**
 * 偽の物をそろえて store を作る。道の応答は routes に「"POST /道"」「"/道?問い"」「"/道"」の順で引く（関数なら呼ぶ。"throw" は通信が投げる）。
 * タイマーは set で { fn, at } を覚え、advance(ms) で時刻を進めて順に呼ぶ（now も同じ時刻を返す）
 */
function harness(o: { visible?: boolean; onError?: (err: unknown) => void } = {}) {
  let now = T0;
  let seq = 0;
  let visible = o.visible ?? true;
  const jobs = new Map<number, { fn: () => void; at: number }>();
  const calls: Array<{ path: string; init: Init; at: number }> = [];
  const routes = new Map<string, Route>();
  const env: Env = {
    async http(path, init) {
      calls.push({ path, init, at: now });
      const route = routes.get(init.method + " " + path) ?? routes.get(path) ?? routes.get(path.split("?")[0] ?? path);
      const r = route === undefined ? defaults(path, init) : typeof route === "function" ? await route(path, init) : route;
      if (r === "throw") throw new TypeError("network");
      return {
        status: r.status,
        json: async () => {
          if (r.body === undefined) throw new SyntaxError("no body");
          return r.raw === true ? r.body : JSON.parse(JSON.stringify(r.body));
        },
      };
    },
    now: () => now,
    timer: {
      set(fn, ms) {
        const id = ++seq;
        jobs.set(id, { fn, at: now + ms });
        return id;
      },
      clear(t) {
        jobs.delete(t);
      },
    },
    visible: () => visible,
  };
  if (o.onError) env.onError = o.onError;
  const store = ns.createStore(env);
  async function flush(): Promise<void> {
    for (let i = 0; i < 300; i++) await Promise.resolve();
  }
  async function advance(ms: number): Promise<void> {
    // 先に今の時刻の Promise を進める（読みの終わりに掛ける予約を、時刻を進める前に入れる）
    await flush();
    const end = now + ms;
    for (;;) {
      let next: [number, { fn: () => void; at: number }] | null = null;
      for (const e of jobs) if (e[1].at <= end && (next === null || e[1].at < next[1].at)) next = e;
      if (next === null) break;
      jobs.delete(next[0]);
      now = Math.max(now, next[1].at);
      next[1].fn();
      await flush();
    }
    now = end;
    await flush();
  }
  const gets = () => calls.filter((c) => c.init.method === "GET");
  return {
    store,
    calls,
    routes,
    flush,
    advance,
    show(v: boolean) {
      visible = v;
    },
    now: () => now,
    jobs: () => jobs.size,
    /** その道（? の後ろまで同じ）の GET の数 */
    count: (path: string) => gets().filter((c) => c.path === path).length,
    /** その頭で始まる GET の数 */
    countStart: (head: string) => gets().filter((c) => c.path.startsWith(head)).length,
    /** その道の GET の時刻（T0 からの ms） */
    times: (path: string) => gets().filter((c) => c.path === path).map((c) => c.at - T0),
    posts: () => calls.filter((c) => c.init.method === "POST"),
    paths: () => calls.map((c) => c.path),
  };
}
type H = ReturnType<typeof harness>;

const TURNS5 = "/api/channels/5/turns?limit=50";
/** 会話 5 を、行 1・2 を読んだ形にする */
async function loaded5(h: H, needs: string[]): Promise<void> {
  h.routes.set(TURNS5, { status: 200, body: { turns: [{ id: 1, kind: "owner", text: "a" }, { id: 2, kind: "agent" }], channel: { id: "5" } } });
  h.store.need(needs);
  await h.flush();
  assert.equal(h.store.get().turns["5"].loaded, true);
}
/** 会話 ids の最初の読みに行を 1 つ返す（席を取る会話にする。行の無い会話は外れるとすぐ消える） */
function fill(h: H, ids: string[]): void {
  for (const id of ids) h.routes.set("/api/channels/" + id + "/turns?limit=50", { status: 200, body: { turns: [{ id: 10, kind: "agent" }] } });
}
const rejected = async (p: Promise<unknown>): Promise<Obj> => {
  try {
    await p;
  } catch (err) {
    return err as Obj;
  }
  throw new Error("resolved");
};

// ===== 1. 間隔 =====

test("n-store (1): pollMs は種類と状態ごとに決めた間隔を返す", () => {
  const { pollMs, POLL } = ns;
  assert.deepEqual(
    { ...POLL },
    {
      STATUS: 10000,
      TODAY: 300000,
      TOPICS_BUSY: 10000,
      TOPICS_IDLE: 30000,
      TOPICS_GAP: 2000,
      RUNNING_OPEN: 1000,
      RUNNING_BUSY: 2000,
      RUNNING_IDLE: 10000,
      TURNS_BUSY: 2000,
      TURNS_IDLE: 5000,
      LISTS: 60000,
      END_RELOAD: 2500,
      RESTART_PROBE: 3000,
    },
  );
  assert.ok(Object.isFrozen(POLL));
  const st = (o: Obj = {}): Obj => ({ conn: "ok", topics: null, running: [], ...o });
  assert.equal(pollMs("status", st(), []), 10000);
  // つながらない間の status も 3 秒（戻ったと早く分かるため）
  assert.equal(pollMs("status", st({ conn: "offline" }), []), 3000);
  assert.equal(pollMs("status", st({ conn: "restarting" }), []), 3000);
  assert.equal(pollMs("today", st(), []), 300000);
  // topics: 止まった物の外に番が在る・作業中の話題が在る → 10 秒。何も無い・止まった番だけ・まだ読んでいない・形が違う → 30 秒
  assert.equal(pollMs("topics", st(), []), 30000);
  assert.equal(pollMs("topics", st({ topics: topicsBody({ turns: 1, topics: [{ id: "ch:1", mark: "turn", turn: { kind: "question" } }] }) }), []), 10000);
  assert.equal(pollMs("topics", st({ topics: topicsBody({ topics: [{ id: "ch:1", mark: "running" }] }) }), []), 10000);
  assert.equal(pollMs("topics", st({ topics: topicsBody({ turns: 1, topics: [{ id: "ch:1", mark: "turn", turn: { kind: "failed" } }] }) }), []), 30000);
  assert.equal(pollMs("topics", st({ topics: {} }), []), 30000);
  // running: need に在る会話が動いている → 1 秒／ほかが動いている → 2 秒／何も → 10 秒
  assert.equal(pollMs("running", st({ running: [run("5")] }), ["turns:5"]), 1000);
  assert.equal(pollMs("running", st({ running: [run("7"), run("5")] }), ["status", "turns:5"]), 1000);
  assert.equal(pollMs("running", st({ running: [run("7")] }), ["turns:5"]), 2000);
  assert.equal(pollMs("running", st({ running: [run("5")] }), ["topics"]), 2000);
  assert.equal(pollMs("running", st(), ["turns:5"]), 10000);
  // turns: その会話が動いている → 2 秒、でなければ 5 秒
  assert.equal(pollMs("turns:5", st({ running: [run("5")] }), []), 2000);
  assert.equal(pollMs("turns:5", st({ running: [run("7")] }), []), 5000);
  assert.equal(pollMs("turns:5", st(), []), 5000);
  for (const kind of ["tasks", "reminders", "notices", "github"]) assert.equal(pollMs(kind, st(), []), 60000, kind);
  assert.equal(pollMs("tasks:done", st(), []), null);
  assert.equal(pollMs("turns:", st(), []), null);
  assert.equal(pollMs("other", st(), []), null);
  // 状態・needs が欠けても落ちない
  assert.equal(pollMs("running", null, null), 10000);
  assert.equal(pollMs("topics", undefined, undefined), 30000);
});

test("n-store (1): 予約は pollMs の間隔で 1 回ずつ読む", async () => {
  // status 10 秒
  {
    const h = harness();
    h.store.need(["status"]);
    await h.flush();
    assert.equal(h.count("/api/status"), 1);
    await h.advance(9999);
    assert.equal(h.count("/api/status"), 1);
    await h.advance(1);
    assert.equal(h.count("/api/status"), 2);
    await h.advance(10000);
    assert.deepEqual(h.times("/api/status"), [0, 10000, 20000]);
  }
  // tasks 60 秒・today 5 分
  {
    const h = harness();
    h.store.need(["tasks", "today"]);
    await h.flush();
    await h.advance(59999);
    assert.equal(h.count("/api/tasks"), 1);
    await h.advance(1);
    assert.equal(h.count("/api/tasks"), 2);
    await h.advance(300000 - 60000 - 1);
    assert.deepEqual(h.times("/api/usage?last=1"), [0]);
    await h.advance(1);
    assert.deepEqual(h.times("/api/usage?last=1"), [0, 300000]);
  }
  // running 10 秒（何も動いていない）
  {
    const h = harness();
    h.store.need(["running"]);
    await h.flush();
    await h.advance(30000);
    assert.deepEqual(h.times("/api/running"), [0, 10000, 20000, 30000]);
  }
  // running 2 秒（need に無い会話が動いている）
  {
    const h = harness();
    h.routes.set("/api/running", { status: 200, body: { turns: [run("7")] } });
    h.store.need(["running", "turns:5"]);
    await h.flush();
    await h.advance(6000);
    assert.deepEqual(h.times("/api/running"), [0, 2000, 4000, 6000]);
  }
  // running 1 秒・動いている会話の turns 2 秒
  {
    const h = harness();
    h.routes.set("/api/running", { status: 200, body: { turns: [run("5")] } });
    await loaded5(h, ["running", "turns:5"]);
    const first = h.countStart("/api/channels/5/turns");
    await h.advance(1999);
    assert.equal(h.countStart("/api/channels/5/turns"), first);
    assert.deepEqual(h.times("/api/running"), [0, 1000]);
    await h.advance(1);
    assert.equal(h.countStart("/api/channels/5/turns"), first + 1);
    await h.advance(2000);
    assert.equal(h.countStart("/api/channels/5/turns"), first + 2);
    assert.deepEqual(h.times("/api/running"), [0, 1000, 2000, 3000, 4000]);
  }
  // 動いていない会話の turns は 5 秒
  {
    const h = harness();
    await loaded5(h, ["turns:5"]);
    await h.advance(4999);
    assert.equal(h.countStart("/api/channels/5/turns"), 1);
    await h.advance(1);
    assert.equal(h.countStart("/api/channels/5/turns"), 2);
  }
  // topics: 番が在れば 10 秒、無ければ 30 秒（読むたびに今の応答で決める）
  {
    const h = harness();
    h.routes.set("/api/topics", { status: 200, body: topicsBody({ turns: 1, topics: [{ id: "ch:1", mark: "turn", turn: { kind: "question" } }] }) });
    h.store.need(["topics"]);
    await h.flush();
    await h.advance(10000);
    assert.deepEqual(h.times("/api/topics"), [0, 10000]);
    h.routes.set("/api/topics", { status: 200, body: topicsBody() });
    await h.advance(10000);
    assert.deepEqual(h.times("/api/topics"), [0, 10000, 20000]);
    await h.advance(29999);
    assert.deepEqual(h.times("/api/topics"), [0, 10000, 20000]);
    await h.advance(1);
    assert.deepEqual(h.times("/api/topics"), [0, 10000, 20000, 50000]);
  }
  // tasks:done は予約しない（need に入った時に 1 回だけ）
  {
    const h = harness();
    h.store.need(["tasks:done"]);
    await h.flush();
    await h.advance(600000);
    assert.equal(h.count("/api/tasks?status=done"), 1);
    assert.equal(h.jobs(), 0);
  }
});

test("n-store (1): topics は前の読みから 2 秒空くまで待つ", async () => {
  const h = harness();
  h.store.need(["topics"]);
  await h.flush();
  assert.equal(h.count("/api/topics"), 1);
  // 続けて呼んでも、2 秒に 1 回
  await h.store.refresh("topics");
  await h.store.refresh("topics");
  await h.advance(1000);
  await h.store.refresh("topics");
  await h.advance(999);
  assert.equal(h.count("/api/topics"), 1);
  await h.advance(1);
  assert.deepEqual(h.times("/api/topics"), [0, 2000]);
  // ちょうど 2 秒空いていれば待たない
  await h.advance(2000);
  await h.store.refresh("topics");
  assert.deepEqual(h.times("/api/topics"), [0, 2000, 4000]);
  // 1 ms 足りなければ待つ
  await h.advance(1999);
  await h.store.refresh("topics");
  assert.deepEqual(h.times("/api/topics"), [0, 2000, 4000]);
  await h.advance(1);
  assert.deepEqual(h.times("/api/topics"), [0, 2000, 4000, 6000]);
  // 待った後の読みの後は、いつもの間隔（30 秒）
  await h.advance(29999);
  assert.equal(h.count("/api/topics"), 4);
  await h.advance(1);
  assert.equal(h.count("/api/topics"), 5);
  // 読んでいる最中の refresh は、終わった後に（2 秒空けて）1 回だけ。同時に 2 つは走らない
  const d = deferred();
  h.routes.set("/api/topics", () => d.promise);
  await h.advance(5000);
  void h.store.refresh("topics");
  await h.flush();
  assert.equal(h.count("/api/topics"), 6);
  await h.advance(3000);
  void h.store.refresh("topics");
  void h.store.refresh("topics");
  h.store.wake();
  await h.flush();
  assert.equal(h.count("/api/topics"), 6);
  h.routes.set("/api/topics", { status: 200, body: topicsBody() });
  d.resolve({ status: 200, body: topicsBody() });
  await h.flush();
  assert.equal(h.count("/api/topics"), 7);
  await h.advance(60000);
  // 7 回目の後はいつもの間隔だけ（もう 1 回の重なりが残らない）
  assert.equal(h.count("/api/topics"), 9);
});

// ===== 2. 失敗 =====

test("n-store (2): 失敗が続くと間隔が倍々になり 60 秒で止まり、成功で元に戻る", async () => {
  // status の 5xx はつながらない状態にして 3 秒おきに読むので、間隔の同じ running で見る（ほかの種類の 5xx は conn を変えず、倍々だけ）
  const h = harness();
  h.routes.set("/api/running", { status: 500, body: { error: "boom" } });
  h.store.need(["running"]);
  await h.flush();
  assert.equal(h.store.get().fails.running, 1);
  await h.advance(20000);
  assert.equal(h.store.get().fails.running, 2);
  await h.advance(40000);
  assert.equal(h.store.get().fails.running, 3);
  await h.advance(59999);
  assert.equal(h.store.get().fails.running, 3);
  await h.advance(1);
  assert.equal(h.store.get().fails.running, 4);
  h.routes.set("/api/running", { status: 200, body: { turns: [] } });
  await h.advance(60000);
  assert.equal(h.store.get().fails.running, 0);
  await h.advance(10000);
  // 10 秒 → 20 → 40 → 60（80 を 60 で止める）→ 60 → 成功 → 10 秒
  assert.deepEqual(h.times("/api/running"), [0, 20000, 60000, 120000, 180000, 190000]);
  assert.equal(h.store.get().conn, "ok");
  // 種類ごとに数える（status の失敗は tasks の間隔を変えない）
  const h2 = harness();
  h2.routes.set("/api/status", "throw");
  h2.store.need(["status", "tasks"]);
  await h2.flush();
  await h2.advance(60000);
  assert.deepEqual(h2.times("/api/tasks"), [0, 60000]);
  assert.equal(h2.store.get().fails.tasks ?? 0, 0);
  // 形の違う応答も失敗として数える（today の日付）
  const h3 = harness();
  h3.routes.set("/api/usage?last=1", { status: 200, body: { date: "28 Nov" } });
  h3.store.need(["today"]);
  await h3.flush();
  assert.equal(h3.store.get().today, null);
  assert.equal(h3.store.get().fails.today, 1);
  // 間隔が上限（60 秒）より長い種類は、倍にせずそのまま
  await h3.advance(600000);
  assert.deepEqual(h3.times("/api/usage?last=1"), [0, 300000, 600000]);
});

// ===== 3. 隠れている間 =====

const ALL = ["status", "today", "topics", "running", "tasks", "tasks:done", "reminders", "notices", "github", "turns:5"];

test("n-store (3): 隠れている間は 1 回も読まない", async () => {
  const h = harness({ visible: false });
  h.store.need(ALL);
  await h.flush();
  void h.store.refresh("status");
  await h.advance(600000);
  assert.equal(h.calls.length, 0);
  assert.equal(h.jobs(), 0);
  // 表で読んでいた物も、隠れた後に予約の時刻が来たら読まず、次の予約も掛けない
  const h2 = harness();
  h2.store.need(["status", "tasks"]);
  await h2.flush();
  assert.equal(h2.calls.length, 2);
  h2.show(false);
  await h2.advance(600000);
  assert.equal(h2.calls.length, 2);
  assert.equal(h2.jobs(), 0);
  // 終わった会話の 2.5 秒後の読み直しも、その時に隠れていれば読まない
  const h3 = harness();
  h3.routes.set("/api/running", { status: 200, body: { turns: [run("5")] } });
  await loaded5(h3, ["running", "turns:5"]);
  h3.routes.set("/api/running", { status: 200, body: { turns: [] } });
  await h3.advance(1000);
  const n = h3.countStart("/api/channels/5/turns");
  h3.show(false);
  await h3.advance(600000);
  assert.equal(h3.countStart("/api/channels/5/turns"), n);
  // 前の行を読むのも、隠れている間はしない
  h3.store.get().turns["5"].hasMore = true;
  await h3.store.older("5");
  assert.equal(h3.countStart("/api/channels/5/turns?before="), 0);
});

test("n-store (3): wake で、need の全種類を待たずに 1 回ずつ読む", async () => {
  const h = harness({ visible: false });
  h.routes.set("/api/status", { status: 200, body: { stopping: false, github: { enabled: true } } });
  h.store.need(ALL);
  await h.flush();
  assert.equal(h.calls.length, 0);
  h.show(true);
  h.store.wake();
  await h.flush();
  for (const path of ["/api/status", "/api/usage?last=1", "/api/topics", "/api/running", "/api/tasks", "/api/tasks?status=done", "/api/reminders", "/api/notices?last=50", "/api/github?last=50", TURNS5]) {
    assert.equal(h.count(path), 1, path);
  }
  assert.equal(h.calls.length, 10);
  // 予約を掛け直す
  await h.advance(10000);
  assert.equal(h.count("/api/status"), 2);
  // need に無い種類は wake でも読まない
  const h2 = harness({ visible: false });
  h2.store.need(["status"]);
  h2.show(true);
  h2.store.wake();
  await h2.flush();
  assert.deepEqual(h2.paths(), ["/api/status"]);
});

// ===== 4. 要求の頭 =====

test("n-store (4): GET は X-Self-Agent と same-origin と no-store を付ける", async () => {
  const h = harness();
  h.store.need(["status", "tasks"]);
  await h.flush();
  for (const c of h.calls) {
    assert.deepEqual(c.init, { method: "GET", headers: { "X-Self-Agent": "1" }, credentials: "same-origin", cache: "no-store" });
    assert.equal("body" in c.init, false);
  }
  assert.equal(h.calls.length, 2);
});

test("n-store (4): POST は Content-Type と JSON の body を付け、body が無ければ {} を送る", async () => {
  const h = harness();
  await h.store.start({ place: "p1", title: "題" });
  await h.store.start(undefined);
  await h.store.wait("5");
  const head = { "X-Self-Agent": "1", "Content-Type": "application/json" };
  assert.deepEqual(
    h.calls.map((c) => c.init),
    [
      { method: "POST", headers: head, credentials: "same-origin", cache: "no-store", body: JSON.stringify({ place: "p1", title: "題" }) },
      { method: "POST", headers: head, credentials: "same-origin", cache: "no-store", body: "{}" },
      { method: "POST", headers: head, credentials: "same-origin", cache: "no-store", body: "{}" },
    ],
  );
  assert.deepEqual(h.paths(), ["/api/topics", "/api/topics", "/api/sessions/5/wait"]);
});

// ===== 5. つながりの状態 =====

test("n-store (5): 401 で conn が auth になり、予約が全部消え、以後読まない", async () => {
  // GET の 401
  const h = harness();
  h.routes.set("/api/tasks", { status: 401, body: { error: "unauthorized" } });
  h.store.need(["status", "tasks", "running"]);
  await h.flush();
  assert.equal(h.store.get().conn, "auth");
  assert.equal(h.jobs(), 0);
  const n = h.calls.length;
  h.store.need(["status", "tasks", "topics", "notices"]);
  void h.store.refresh("status");
  h.store.wake();
  await h.advance(600000);
  assert.equal(h.calls.length, n);
  // 2xx が返っても auth からは戻らない
  await h.store.wait("5");
  assert.equal(h.store.get().conn, "auth");
  // POST の 401（終わった会話の読み直しの予約も消える）
  const h2 = harness();
  h2.routes.set("/api/running", { status: 200, body: { turns: [run("5")] } });
  await loaded5(h2, ["status", "running", "turns:5"]);
  h2.routes.set("/api/running", { status: 200, body: { turns: [] } });
  await h2.advance(1000);
  assert.ok(h2.jobs() >= 3);
  h2.routes.set("POST /api/sessions/5/wait", { status: 401 });
  const err = await rejected(h2.store.wait("5"));
  assert.deepEqual(err, { status: 401, code: null, data: null });
  assert.equal(h2.store.get().conn, "auth");
  assert.equal(h2.jobs(), 0);
  // auth の後の 503 stopping でも restarting にしない
  h2.routes.set("POST /api/sessions/5/wait", { status: 503, body: { error: "stopping" } });
  await rejected(h2.store.wait("5"));
  assert.equal(h2.store.get().conn, "auth");
  assert.equal(h2.jobs(), 0);
  const m = h2.calls.length;
  await h2.advance(600000);
  assert.equal(h2.calls.length, m);
  await h2.store.older("5");
  assert.equal(h2.calls.length, m);
});

test("n-store (5): POST の 503 stopping で conn が restarting になり、status だけを 3 秒おきに読む", async () => {
  const h = harness();
  h.routes.set("/api/status", { status: 200, body: { stopping: false, github: { enabled: true } } });
  h.routes.set("/api/running", { status: 200, body: { turns: [run("5")] } });
  await loaded5(h, ["status", "today", "topics", "running", "tasks", "reminders", "notices", "github", "turns:5"]);
  await h.advance(500);
  h.routes.set("/api/running", { status: 200, body: { turns: [] } });
  await h.advance(500);
  h.routes.set("POST /api/channels/5/messages", { status: 503, body: { error: "stopping" } });
  h.routes.set("/api/status", { status: 200, body: { stopping: true } });
  const err = await rejected(h.store.send("5", "hi"));
  assert.equal(err.status, 503);
  assert.equal(err.code, "stopping");
  assert.equal(h.store.get().conn, "restarting");
  // 予約は status の 1 つだけ（終わった会話の読み直しも消える）
  assert.equal(h.jobs(), 1);
  const before = h.calls.length;
  const t = h.now() - T0;
  await h.advance(2999);
  assert.equal(h.calls.length, before);
  await h.advance(1);
  assert.deepEqual(h.times("/api/status").slice(-1), [t + 3000]);
  // 落ちていても倍にしない
  h.routes.set("/api/status", "throw");
  await h.advance(30000);
  const probes = h.times("/api/status").filter((x) => x > t);
  assert.deepEqual(probes, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((i) => t + 3000 * i));
  assert.equal(h.store.get().conn, "restarting");
  // status のほかは 1 回も呼ばれない（refresh・wake・need でも）
  void h.store.refresh("tasks");
  h.store.wake();
  h.store.need(["status", "today", "topics", "running", "tasks", "reminders", "notices", "github", "turns:5", "tasks:done"]);
  await h.advance(60000);
  const others = h.calls.slice(before).filter((c) => c.path !== "/api/status");
  assert.deepEqual(
    others.map((c) => c.path),
    [],
  );
});

test("n-store (5): status が stopping でなくなると ok に戻り、全種類をすぐ読む", async () => {
  const h = harness();
  h.routes.set("/api/status", { status: 200, body: { stopping: true } });
  h.store.need(["status", "tasks", "topics", "notices"]);
  await h.flush();
  // status の応答の stopping: true でも restarting に
  assert.equal(h.store.get().conn, "restarting");
  await h.advance(3000);
  assert.equal(h.store.get().conn, "restarting");
  const n = h.calls.length;
  h.routes.set("/api/status", { status: 200, body: { stopping: false } });
  await h.advance(3000);
  assert.equal(h.store.get().conn, "ok");
  // 時刻を進めずに、ほかの種類を読む
  assert.deepEqual(
    h.calls
      .slice(n)
      .map((c) => c.path)
      .sort(),
    ["/api/notices?last=50", "/api/status", "/api/tasks", "/api/topics"],
  );
  assert.ok(h.calls.slice(n).every((c) => c.at === h.now()));
  // status は元の 10 秒に戻る
  const t = h.now() - T0;
  await h.advance(10000);
  assert.deepEqual(h.times("/api/status").slice(-2), [t, t + 10000]);
  // status が 500 を返しても戻らない（200 で stopping でない時だけ）
  const h2 = harness();
  h2.routes.set("/api/status", { status: 200, body: { stopping: true } });
  h2.store.need(["status", "tasks"]);
  await h2.flush();
  h2.routes.set("/api/status", { status: 500, body: { stopping: false } });
  await h2.advance(9000);
  assert.equal(h2.store.get().conn, "restarting");
  assert.equal(h2.count("/api/tasks"), 1);
});

test("n-store (5): 503 bot_disconnected では conn が変わらない", async () => {
  const h = harness();
  h.store.need(["status", "tasks"]);
  await h.flush();
  h.routes.set("POST /api/channels/5/messages", { status: 503, body: { error: "bot_disconnected" } });
  const err = await rejected(h.store.send("5", "hi"));
  assert.deepEqual(err, { status: 503, code: "bot_disconnected", data: { error: "bot_disconnected" } });
  assert.equal(h.store.get().conn, "ok");
  // ほかの 4xx・5xx・code の無い 503 も変えない
  h.routes.set("POST /api/sessions/5/wait", { status: 409, body: { error: "stopping" } });
  assert.equal((await rejected(h.store.wait("5"))).code, "stopping");
  h.routes.set("POST /api/sessions/5/wait", { status: 302, body: { a: 1 } });
  assert.deepEqual(await rejected(h.store.wait("5")), { status: 302, code: null, data: { a: 1 } });
  h.routes.set("POST /api/sessions/5/wait", { status: 409, body: { error: "running" } });
  assert.equal((await rejected(h.store.wait("5"))).code, "running");
  h.routes.set("POST /api/sessions/5/wait", { status: 503 });
  assert.deepEqual(await rejected(h.store.wait("5")), { status: 503, code: null, data: null });
  h.routes.set("POST /api/sessions/5/wait", { status: 500, body: { error: 7 } });
  assert.deepEqual(await rejected(h.store.wait("5")), { status: 500, code: null, data: { error: 7 } });
  assert.equal(h.store.get().conn, "ok");
  // 読み直しも変わらない
  await h.advance(10000);
  assert.deepEqual(h.times("/api/status"), [0, 10000]);
});

test("n-store (5): つながらない間は offline、次の成功で ok", async () => {
  const conns: string[] = [];
  const h = harness();
  h.store.subscribe("conn", () => conns.push(h.store.get().conn));
  h.routes.set("/api/status", "throw");
  h.store.need(["status"]);
  await h.flush();
  assert.equal(h.store.get().conn, "offline");
  h.routes.set("/api/status", { status: 502, body: null });
  await h.advance(3000);
  assert.equal(h.store.get().conn, "offline");
  h.routes.set("/api/status", { status: 200, body: { stopping: false } });
  await h.advance(3000);
  assert.equal(h.store.get().conn, "ok");
  assert.deepEqual(conns, ["offline", "ok"]);
  assert.deepEqual(h.times("/api/status"), [0, 3000, 6000]);
  // status の 500 ちょうども offline
  const h4 = harness();
  h4.routes.set("/api/status", { status: 500 });
  h4.store.need(["status"]);
  await h4.flush();
  assert.equal(h4.store.get().conn, "offline");
  // 通信そのものの失敗は、どの種類でも offline（会話の行・前の行の読みも）
  for (const kind of ["today", "topics", "running", "tasks", "tasks:done", "reminders", "notices", "turns:5"]) {
    const hk = harness();
    hk.routes.set("/api/usage", "throw");
    for (const path of ["/api/topics", "/api/running", "/api/tasks", "/api/tasks?status=done", "/api/reminders", "/api/notices?last=50", TURNS5]) hk.routes.set(path, "throw");
    hk.store.need([kind]);
    await hk.flush();
    assert.equal(hk.store.get().conn, "offline", kind);
  }
  // ほかの種類の 5xx は offline にしない（その種類が倍々になるだけ）
  const h5 = harness();
  h5.routes.set("/api/tasks", { status: 500 });
  h5.store.need(["tasks"]);
  await h5.flush();
  assert.equal(h5.store.get().conn, "ok");
  assert.equal(h5.store.get().fails.tasks, 1);
  for (const [kind, path] of [["topics", "/api/topics"], ["turns:5", TURNS5], ["github", "/api/github?last=50"]]) {
    const hk = harness();
    hk.routes.set("/api/status", { status: 200, body: { stopping: false, github: { enabled: true } } });
    hk.routes.set(path as string, { status: 503 });
    hk.store.need(["status", kind as string]);
    await hk.flush();
    assert.equal(hk.store.get().conn, "ok", kind);
    assert.equal(hk.store.get().fails[kind as string], 1, kind);
  }
  // stopping が true でなければ再起動中にしない
  const h6 = harness();
  h6.routes.set("/api/status", { status: 200, body: { stopping: "yes" } });
  h6.store.need(["status"]);
  await h6.flush();
  assert.equal(h6.store.get().conn, "ok");
  // 4xx（401・404 のほか）は offline にしない
  const h2 = harness();
  h2.routes.set("/api/tasks", { status: 403, body: { error: "forbidden" } });
  h2.store.need(["tasks"]);
  await h2.flush();
  assert.equal(h2.store.get().conn, "ok");
  assert.equal(h2.store.get().fails.tasks, 1);
  // POST が投げても offline にしない。POST の 2xx でも offline から戻る
  const h3 = harness();
  h3.routes.set("POST /api/sessions/5/wait", "throw");
  assert.deepEqual(await rejected(h3.store.wait("5")), { status: 0, code: null, data: null });
  assert.equal(h3.store.get().conn, "ok");
  h3.routes.set("/api/tasks", "throw");
  h3.store.need(["tasks"]);
  await h3.flush();
  assert.equal(h3.store.get().conn, "offline");
  // （戻った時に need の tasks をすぐ読み直すので、tasks も通す）
  h3.routes.delete("/api/tasks");
  h3.routes.delete("POST /api/sessions/5/wait");
  await h3.store.wait("5");
  assert.equal(h3.store.get().conn, "ok");
  // 応答の json が読めなくても 2xx は成功（値は null）
  h3.routes.set("POST /api/sessions/6/wait", { status: 204 });
  assert.equal(await h3.store.wait("6"), null);
});

test("n-store: offline の間、status は 3 秒おきで、戻ったらほかの種類をすぐ読む", async () => {
  const h = harness();
  // 倍々で先になった予約を作る（running は 10 秒 → 20 秒 → 40 秒。次は 60000）
  h.routes.set("/api/running", { status: 500 });
  h.store.need(["status", "running"]);
  await h.flush();
  await h.advance(20000);
  assert.equal(h.store.get().fails.running, 2);
  assert.equal(h.store.get().conn, "ok");
  h.routes.delete("/api/running");
  // status が通信ごと落ちる（30000）→ offline。その後は 3 秒おき（倍々にしない）
  h.routes.set("/api/status", "throw");
  await h.advance(10000);
  assert.equal(h.store.get().conn, "offline");
  await h.advance(9000);
  assert.deepEqual(h.times("/api/status"), [0, 10000, 20000, 30000, 33000, 36000, 39000]);
  assert.equal(h.store.get().fails.status, 4);
  // ほかの種類は倍々のまま（running は 60000 の予約のまま）
  assert.deepEqual(h.times("/api/running"), [0, 20000]);
  // status を 200 に戻す → ok。その時、need の running をすぐ読む（60000 を待たない）
  h.routes.delete("/api/status");
  await h.advance(3000);
  assert.equal(h.store.get().conn, "ok");
  assert.deepEqual(h.times("/api/running"), [0, 20000, 42000]);
  // ok に戻った後の status は 10 秒おき
  await h.advance(10000);
  assert.deepEqual(h.times("/api/status").slice(-2), [42000, 52000]);
  // ほかの種類の通信の失敗で offline に入った時も、status の予約を 3 秒後に掛け直す（10 秒を待たない）
  const h2 = harness();
  h2.store.need(["status", "tasks"]);
  await h2.flush();
  await h2.advance(1000);
  h2.routes.set("/api/tasks", "throw");
  await h2.store.refresh("tasks");
  assert.equal(h2.store.get().conn, "offline");
  h2.routes.delete("/api/tasks");
  await h2.advance(3000);
  assert.deepEqual(h2.times("/api/status"), [0, 4000]);
  assert.equal(h2.store.get().conn, "ok");
  assert.deepEqual(h2.times("/api/tasks"), [0, 1000, 4000]);
  // 読んでいる最中に offline に入った status は、その読みの終わりに 3 秒で掛ける
  const h3 = harness();
  const d = deferred();
  h3.routes.set("/api/status", () => d.promise);
  h3.routes.set("/api/tasks", "throw");
  h3.store.need(["status", "tasks"]);
  await h3.flush();
  assert.equal(h3.store.get().conn, "offline");
  d.resolve({ status: 502 });
  await h3.flush();
  h3.routes.set("/api/status", { status: 502 });
  await h3.advance(9000);
  assert.deepEqual(h3.times("/api/status"), [0, 3000, 6000, 9000]);
  // status が need に無ければ、offline に入っても status を読まない
  const h4 = harness();
  h4.routes.set("/api/tasks", "throw");
  h4.store.need(["tasks"]);
  await h4.flush();
  assert.equal(h4.store.get().conn, "offline");
  await h4.advance(30000);
  assert.equal(h4.count("/api/status"), 0);
});

test("n-store: status の 5xx で入った offline は、ほかの種類の 2xx では戻らない", async () => {
  const conns: string[] = [];
  const h = harness();
  h.store.subscribe("conn", () => conns.push(h.store.get().conn));
  h.routes.set("/api/status", { status: 502 });
  h.store.need(["status", "tasks", "turns:5"]);
  await h.flush();
  assert.equal(h.store.get().conn, "offline");
  // status は 502 のまま、tasks・会話は 200 を返し続ける（会話は 5 秒おき、tasks は refresh）
  for (let i = 0; i < 6; i++) {
    void h.store.refresh("tasks");
    await h.advance(5000);
  }
  assert.ok(h.count("/api/tasks") >= 6);
  assert.ok(h.countStart("/api/channels/5/turns") >= 6);
  // POST の 2xx でも戻らない
  await h.store.wait("5");
  assert.equal(h.store.get().conn, "offline");
  assert.deepEqual(conns, ["offline"]);
  h.routes.set("/api/status", { status: 200, body: { stopping: false } });
  await h.advance(3000);
  assert.equal(h.store.get().conn, "ok");
  assert.deepEqual(conns, ["offline", "ok"]);
  // 通信の失敗で入った offline は、ほかの種類の 2xx で戻る（status が 5xx を返していない時）
  const h2 = harness();
  h2.store.need(["status", "tasks"]);
  await h2.flush();
  h2.routes.set("/api/tasks", "throw");
  await h2.store.refresh("tasks");
  assert.equal(h2.store.get().conn, "offline");
  h2.routes.delete("/api/tasks");
  await h2.store.refresh("tasks");
  assert.equal(h2.store.get().conn, "ok");
  // status の通信の失敗で入った offline も、ほかの種類の 2xx で戻る（旗が立つのは status の 5xx の時だけ）
  const h3 = harness();
  h3.store.need(["status", "tasks"]);
  await h3.flush();
  h3.routes.set("/api/status", "throw");
  await h3.store.refresh("status");
  assert.equal(h3.store.get().conn, "offline");
  await h3.store.refresh("tasks");
  assert.equal(h3.store.get().conn, "ok");
  // status が need から外れたら、status の 5xx で入った offline もほかの種類の 2xx で戻る
  const h4 = harness();
  h4.routes.set("/api/status", { status: 502 });
  h4.store.need(["status", "tasks"]);
  await h4.flush();
  assert.equal(h4.store.get().conn, "offline");
  await h4.store.refresh("tasks");
  assert.equal(h4.store.get().conn, "offline");
  h4.store.need(["tasks"]);
  await h4.store.refresh("tasks");
  assert.equal(h4.store.get().conn, "ok");
  assert.equal(h4.count("/api/status"), 1);
  // status の 4xx（403・429）では conn を変えない（失敗として数えるだけ）
  for (const code of [403, 429]) {
    const hk = harness();
    hk.routes.set("/api/status", { status: code });
    hk.store.need(["status"]);
    await hk.flush();
    assert.equal(hk.store.get().conn, "ok", String(code));
    assert.equal(hk.store.get().fails.status, 1, String(code));
    await hk.advance(20000);
    assert.equal(hk.store.get().conn, "ok", String(code));
    assert.deepEqual(hk.times("/api/status"), [0, 20000], String(code));
  }
});

test("n-store: 1 つの口の 5xx では conn が動かない", async () => {
  const conns: string[] = [];
  const h = harness();
  h.store.subscribe("conn", () => conns.push(h.store.get().conn));
  h.routes.set("/api/tasks", { status: 500 });
  h.routes.set("/api/channels/5/turns?limit=50", { status: 502 });
  h.store.need(["status", "tasks", "turns:5"]);
  await h.flush();
  for (let i = 0; i < 12; i++) {
    void h.store.refresh("tasks");
    await h.advance(5000);
  }
  assert.deepEqual(conns, []);
  assert.equal(h.store.get().conn, "ok");
  assert.ok(h.store.get().fails.tasks >= 12);
  assert.ok(h.store.get().fails["turns:5"] >= 3);
  // status は 10 秒おきのまま
  assert.deepEqual(h.times("/api/status"), [0, 10000, 20000, 30000, 40000, 50000, 60000]);
});

test("n-store: offline の間も、status のほかの種類は倍々のまま", async () => {
  const h = harness();
  h.routes.set("/api/status", "throw");
  h.routes.set("/api/running", { status: 500 });
  h.store.need(["status", "running"]);
  await h.flush();
  assert.equal(h.store.get().conn, "offline");
  await h.advance(60000);
  assert.equal(h.store.get().conn, "offline");
  // running は 10 秒 → 20 → 40（3 秒おきにしない）。status は 3 秒おき
  assert.deepEqual(h.times("/api/running"), [0, 20000, 60000]);
  assert.equal(h.times("/api/status").length, 21);
});

test("n-store: offline から戻ってほかの種類をすぐ読む時、読んでいる最中の種類は飛ばす", async () => {
  const h = harness();
  h.store.need(["status", "tasks", "reminders", "turns:5"]);
  await h.flush();
  h.routes.set("/api/tasks", "throw");
  await h.store.refresh("tasks");
  assert.equal(h.store.get().conn, "offline");
  h.routes.delete("/api/tasks");
  const n = h.calls.length;
  // 表に戻った（wake）: 全部の種類が飛んでいる間に最初の 2xx で戻る → 同じ種類をもう一度読まない
  h.store.wake();
  await h.flush();
  assert.equal(h.store.get().conn, "ok");
  assert.deepEqual(
    h.calls
      .slice(n)
      .map((c) => c.path)
      .sort(),
    ["/api/channels/5/turns?limit=50", "/api/reminders", "/api/status", "/api/tasks"],
  );
});

test("n-store: older の 2xx で offline から戻った時、その会話の普段の読みもすぐ読む", async () => {
  const h = harness();
  h.routes.set(TURNS5, { status: 200, body: { turns: rows(51, 50) } });
  h.store.need(["turns:5", "tasks"]);
  await h.flush();
  // 会話の after と tasks が通信ごと落ち続ける（会話は 5 → 10 → 20 秒と倍々で先へ）
  h.routes.set("/api/channels/5/turns?after=100&limit=50", "throw");
  h.routes.set("/api/tasks", "throw");
  await h.store.refresh("tasks");
  await h.advance(5000 + 10000 + 20000);
  assert.equal(h.store.get().conn, "offline");
  assert.equal(h.store.get().fails["turns:5"], 3);
  h.routes.delete("/api/channels/5/turns?after=100&limit=50");
  h.routes.delete("/api/tasks");
  const n = h.count("/api/channels/5/turns?after=100&limit=50");
  const m = h.count("/api/tasks");
  await h.store.older("5");
  await h.flush();
  assert.equal(h.store.get().conn, "ok");
  assert.equal(h.count("/api/channels/5/turns?after=100&limit=50"), n + 1);
  assert.equal(h.count("/api/tasks"), m + 1);
  assert.equal(h.store.get().fails["turns:5"], 0);
});

// ===== 6. 操作の直後 =====

test("n-store (6): send の直後に、その会話の turns と running を待たずに読む", async () => {
  const h = harness();
  await loaded5(h, ["turns:5", "running", "topics"]);
  await h.advance(3000);
  const post = deferred();
  h.routes.set("POST /api/channels/5/messages", () => post.promise);
  const turns = deferred();
  h.routes.set("/api/channels/5/turns?after=2&limit=50", () => turns.promise);
  const p = h.store.send("5", "hello");
  // 仮の行（sends）
  const sends = h.store.get().sends["5"];
  assert.equal(sends.length, 1);
  assert.deepEqual(sends[0], { key: sends[0].key, text: "hello", at: new Date(h.now()).toISOString(), state: "sending" });
  assert.equal(typeof sends[0].key, "string");
  assert.deepEqual(JSON.parse(h.posts()[0]!.init.body!), { text: "hello" });
  assert.equal(h.posts()[0]!.path, "/api/channels/5/messages");
  const n = h.calls.length;
  post.resolve({ status: 202, body: { turnId: 3, link: null } });
  assert.deepEqual(await p, { turnId: 3, link: null });
  // optimistic の行に入れ替わり、sends から消える
  assert.equal(h.store.get().sends["5"], undefined);
  const mid = h.store.get().turns["5"].turns;
  assert.deepEqual(
    mid.map((r: Obj) => [r.id, r.kind, r.optimistic === true, r.text]),
    [
      [1, "owner", false, "a"],
      [2, "agent", false, undefined],
      [3, "owner", true, "hello"],
    ],
  );
  assert.equal(mid[2].at, sends[0].at);
  // 時刻を進めずに turns・running・topics を読む
  assert.deepEqual(
    h.calls
      .slice(n)
      .map((c) => c.path)
      .sort(),
    ["/api/channels/5/turns?after=2&limit=50", "/api/running", "/api/topics"],
  );
  // 本物の行に入れ替わる
  turns.resolve({ status: 200, body: { turns: [{ id: 3, kind: "owner", text: "hello" }] } });
  await h.flush();
  assert.deepEqual(
    h.store.get().turns["5"].turns.map((r: Obj) => [r.id, r.optimistic === true]),
    [
      [1, false],
      [2, false],
      [3, false],
    ],
  );
  // まだ読んでいない会話には仮の行を足さないが、sends からは消す
  await h.store.send("8", "x");
  assert.equal(h.store.get().turns["8"], undefined);
  assert.equal(h.store.get().sends["8"], undefined);
  // turnId が数でない・もう同じ id の行が在る → 足さない
  h.routes.set("POST /api/channels/5/messages", { status: 202, body: { turnId: "4" } });
  await h.store.send("5", "y");
  h.routes.set("POST /api/channels/5/messages", { status: 202, body: { turnId: 2 } });
  await h.store.send("5", "z");
  assert.deepEqual(
    h.store.get().turns["5"].turns.map((r: Obj) => [r.id, r.optimistic === true]),
    [
      [1, false],
      [2, false],
      [3, false],
    ],
  );
  // need に無い種類は、操作の後でも読まない
  const h2 = harness();
  await h2.store.send("5", "hi");
  assert.deepEqual(h2.paths(), ["/api/channels/5/messages"]);
});

test("n-store (6): permit・answer の直後に、その会話の turns と running を待たずに読む", async () => {
  const h = harness();
  await loaded5(h, ["turns:5", "running"]);
  await h.advance(3000);
  for (const [call, path, body] of [
    [() => h.store.permit("5", 7, "allow", "h1"), "/api/cc/permissions/7/allow", { requestHash: "h1" }],
    [() => h.store.permit("5", "7", "always", "h2"), "/api/cc/permissions/7/always", { requestHash: "h2" }],
    [() => h.store.permit("5", 7, "deny", "h3"), "/api/cc/permissions/7/deny", { requestHash: "h3" }],
    [() => h.store.answer("5", 8, "h4", { q: "a" }), "/api/cc/permissions/8/answer", { requestHash: "h4", answers: { q: "a" } }],
  ] as Array<[() => Promise<unknown>, string, unknown]>) {
    const n = h.calls.length;
    await call();
    await h.flush();
    const after = h.calls.slice(n);
    assert.equal(after[0]!.path, path);
    assert.deepEqual(JSON.parse(after[0]!.init.body!), body);
    assert.deepEqual(after.slice(1).map((c) => c.path).sort(), ["/api/channels/5/turns?after=2&limit=50", "/api/running"], path);
    assert.ok(after.every((c) => c.at === h.now()));
  }
  // 決めた答えのほかは送らない
  const n = h.calls.length;
  assert.equal((await rejected(h.store.permit("5", 7, "../../topics", "h"))).code, "bad_arg");
  assert.equal((await rejected(h.store.permit("5", "7/x", "allow", "h"))).code, "bad_id");
  assert.equal((await rejected(h.store.answer("x5", 7, "h", {}))).code, "bad_id");
  assert.equal(h.calls.length, n);
});

test("n-store (6): abort の直後に、running とその会話の turns を待たずに読む", async () => {
  const h = harness();
  await loaded5(h, ["turns:5", "running", "topics"]);
  await h.advance(3000);
  const n = h.calls.length;
  assert.deepEqual(await h.store.abort("5", 9), {});
  await h.flush();
  const after = h.calls.slice(n);
  assert.equal(after[0]!.path, "/api/channels/5/turns/9/abort");
  assert.equal(after[0]!.init.body, "{}");
  // topics は読まない（abort の後に読むのは running と turns だけ）
  assert.deepEqual(after.slice(1).map((c) => c.path).sort(), ["/api/channels/5/turns?after=2&limit=50", "/api/running"]);
  assert.equal((await rejected(h.store.abort("5", "9a"))).code, "bad_id");
  assert.equal((await rejected(h.store.abort("", 9))).code, "bad_id");
  assert.equal(h.calls.length, n + 3);
});

test("n-store (6): send が失敗したら、行が failed で残る", async () => {
  const h = harness();
  h.routes.set("POST /api/channels/5/messages", { status: 503, body: { error: "bot_disconnected" } });
  const p1 = h.store.send("5", "one");
  h.routes.set("POST /api/channels/5/messages", "throw");
  const p2 = h.store.send("5", "two");
  assert.deepEqual(
    h.store.get().sends["5"].map((r: Obj) => [r.text, r.state]),
    [
      ["one", "sending"],
      ["two", "sending"],
    ],
  );
  assert.equal((await rejected(p1)).code, "bot_disconnected");
  assert.equal((await rejected(p2)).status, 0);
  const rows5 = h.store.get().sends["5"];
  assert.deepEqual(
    rows5.map((r: Obj) => [r.text, r.state, r.code]),
    [
      ["one", "failed", "bot_disconnected"],
      ["two", "failed", null],
    ],
  );
  assert.notEqual(rows5[0].key, rows5[1].key);
  // もう一度は dropSend してから send
  h.store.dropSend("5", rows5[0].key);
  assert.deepEqual(h.store.get().sends["5"].map((r: Obj) => r.text), ["two"]);
  h.store.dropSend("5", rows5[1].key);
  assert.equal(h.store.get().sends["5"], undefined);
  // 開けない会話（404）・turnId が 0 の応答には仮の行を足さない
  h.routes.set("/api/channels/5/turns?limit=50", { status: 404 });
  h.store.need(["turns:5"]);
  await h.flush();
  assert.equal(h.store.get().turns["5"].missing, true);
  h.routes.set("POST /api/channels/5/messages", { status: 202, body: { turnId: 4 } });
  await h.store.send("5", "x");
  assert.deepEqual(h.store.get().turns["5"].turns, []);
  h.routes.set("/api/channels/6/turns?limit=50", { status: 200, body: { turns: [{ id: 1, kind: "agent" }] } });
  h.store.need(["turns:5", "turns:6"]);
  await h.flush();
  h.routes.set("POST /api/channels/6/messages", { status: 202, body: { turnId: 0 } });
  await h.store.send("6", "x");
  assert.deepEqual(h.store.get().turns["6"].turns.map((r: Obj) => r.id), [1]);
  // 数字でない会話には送らない
  const n = h.calls.length;
  assert.deepEqual(await rejected(h.store.send("cc:1", "x")), { status: 0, code: "bad_id", data: null });
  assert.equal(h.calls.length, n);
  assert.equal(h.store.get().sends["cc:1"], undefined);
});

// ===== 7. 見ていない種類 =====

test("n-store (7): need に無い種類は読まない", async () => {
  const h = harness();
  h.routes.set("/api/status", { status: 200, body: { stopping: false, github: { enabled: true } } });
  h.store.need(["status"]);
  await h.flush();
  for (const kind of ["tasks", "topics", "running", "turns:5", "tasks:done", "github", "unknown"]) await h.store.refresh(kind);
  await h.store.taskDone(1);
  await h.store.pin("5", true);
  await h.advance(120000);
  assert.deepEqual([...new Set(h.calls.filter((c) => c.init.method === "GET").map((c) => c.path))], ["/api/status"]);
  // 決まった口の無い種類は need に在っても読まない
  const h2 = harness();
  h2.store.need(["unknown", "turns:", "sends:5"]);
  await h2.advance(60000);
  assert.equal(h2.calls.length, 0);
  assert.deepEqual(h2.store.get().fails, {});
  assert.equal(h2.jobs(), 0);
});

test("n-store (7): need から外した種類の予約は消える", async () => {
  const h = harness();
  h.store.need(["status", "tasks", "turns:5"]);
  await h.flush();
  assert.equal(h.jobs(), 3);
  h.store.need(["status"]);
  assert.equal(h.jobs(), 1);
  await h.advance(120000);
  assert.equal(h.count("/api/tasks"), 1);
  assert.equal(h.countStart("/api/channels/5/turns"), 1);
  // 読んでいる最中に外した種類は、終わっても予約しない
  const d = deferred();
  h.routes.set("/api/reminders", () => d.promise);
  h.store.need(["status", "reminders"]);
  await h.flush();
  void h.store.refresh("reminders");
  h.store.need(["status"]);
  d.resolve({ status: 200, body: { reminders: [] } });
  await h.flush();
  await h.advance(120000);
  assert.equal(h.count("/api/reminders"), 1);
  // 入れ直すとすぐ読む
  h.store.need(["status", "tasks"]);
  await h.flush();
  assert.equal(h.count("/api/tasks"), 2);
  // 重なった種類は 1 つとして読む
  const h3 = harness();
  h3.store.need(["tasks", "tasks", "status", "status"]);
  await h3.flush();
  assert.deepEqual(h3.paths(), ["/api/tasks", "/api/status"]);
  // 同じ集まりを渡し直しても読み直さない
  const n = h.calls.length;
  h.store.need(["tasks", "status", "tasks"]);
  await h.flush();
  assert.equal(h.calls.length, n);
});

test("n-store (7): github は status で有効と分かるまで読まない", async () => {
  const h = harness();
  h.store.need(["status", "github"]);
  await h.flush();
  await h.store.refresh("github");
  await h.advance(60000);
  assert.equal(h.count("/api/github?last=50"), 0);
  h.routes.set("/api/status", { status: 200, body: { stopping: false, github: { enabled: true } } });
  await h.advance(10000);
  assert.deepEqual(h.times("/api/github?last=50"), [70000]);
  // 分かった後は status のたびではなく 60 秒おき
  await h.advance(60000);
  assert.deepEqual(h.times("/api/github?last=50"), [70000, 130000]);
  // 予約の時刻に無効だった（読まなかった）後に有効に戻れば、次の status ですぐ読む
  h.routes.set("/api/status", { status: 200, body: { stopping: false, github: { enabled: false } } });
  await h.advance(10000);
  await h.advance(60000);
  assert.deepEqual(h.times("/api/github?last=50"), [70000, 130000]);
  h.routes.set("/api/status", { status: 200, body: { stopping: false, github: { enabled: true } } });
  await h.advance(10000);
  assert.deepEqual(h.times("/api/github?last=50"), [70000, 130000, 210000]);
  // github を読んでいる最中の status では、もう 1 回を頼まない
  const gd = deferred();
  h.routes.set("/api/github?last=50", () => gd.promise);
  await h.advance(60000);
  assert.equal(h.count("/api/github?last=50"), 4);
  await h.advance(10000);
  gd.resolve({ status: 200, body: { notifications: [] } });
  await h.flush();
  assert.equal(h.count("/api/github?last=50"), 4);
  // enabled が true でなければ読まない
  const h2 = harness();
  h2.routes.set("/api/status", { status: 200, body: { stopping: false, github: { enabled: "true" } } });
  h2.store.need(["status", "github"]);
  await h2.advance(60000);
  assert.equal(h2.count("/api/github?last=50"), 0);
});

// ===== 8. 購読 =====

test("n-store (8): 変わった種類の購読者だけが呼ばれる", async () => {
  const h = harness();
  const seen: string[] = [];
  for (const kind of ["status", "topics", "tasks", "tasks:done", "reminders", "notices", "github", "today", "running", "turns:5", "turns:6", "seen", "pending", "sends:5", "conn"]) {
    h.store.subscribe(kind, () => seen.push(kind));
  }
  h.store.need(["tasks"]);
  await h.flush();
  // 最初の応答は前（null）と違う
  assert.deepEqual(seen, ["tasks"]);
  const before = h.store.get();
  h.routes.set("/api/tasks", { status: 200, body: { tasks: [{ id: 1 }], counts: { open: 1 } } });
  await h.store.refresh("tasks");
  assert.deepEqual(seen, ["tasks", "tasks"]);
  const after = h.store.get();
  assert.deepEqual(after.tasks, [{ id: 1 }]);
  assert.deepEqual(after.taskCounts, { open: 1 });
  // 変わった鍵だけ新しい参照
  assert.notEqual(after, before);
  assert.notEqual(after.tasks, before.tasks);
  for (const key of ["topics", "seen", "turns", "running", "pending", "sends", "status"]) assert.equal(after[key], before[key], key);
  // turns は会話ごと
  h.routes.set("/api/channels/6/turns?limit=50", { status: 200, body: { turns: [{ id: 1, kind: "agent" }] } });
  h.store.need(["tasks", "turns:6"]);
  await h.flush();
  assert.deepEqual(seen.slice(2), ["turns:6"]);
  // markSeen は seen と pending、send は sends と pending
  seen.length = 0;
  h.store.markSeen("5", 3);
  await h.flush();
  assert.deepEqual(seen, ["seen"]);
  seen.length = 0;
  await h.store.send("5", "x");
  // 鍵と印を先に消してから応答を取り込む
  assert.deepEqual(seen, ["sends:5", "pending", "pending", "sends:5"]);
});

test("n-store (8): 応答が前と同じなら購読者を呼ばない", async () => {
  const h = harness();
  let calls = 0;
  h.store.subscribe("tasks", () => calls++);
  h.routes.set("/api/tasks", { status: 200, body: { tasks: [{ id: 1, title: "a" }], counts: { open: 1 } } });
  h.store.need(["tasks"]);
  await h.flush();
  assert.equal(calls, 1);
  const state = h.store.get();
  await h.advance(180000);
  assert.equal(h.count("/api/tasks"), 4);
  assert.equal(calls, 1);
  // 状態は入れ替えない（同じ参照）
  assert.equal(h.store.get(), state);
  // 1 字でも変われば呼ぶ
  h.routes.set("/api/tasks", { status: 200, body: { tasks: [{ id: 1, title: "b" }], counts: { open: 1 } } });
  await h.advance(60000);
  assert.equal(calls, 2);
  // counts だけ変わっても呼ぶ
  h.routes.set("/api/tasks", { status: 200, body: { tasks: [{ id: 1, title: "b" }], counts: { open: 2 } } });
  await h.advance(60000);
  assert.equal(calls, 3);
  // 会話の行も同じ（after の応答が空なら呼ばない）
  let tc = 0;
  h.store.subscribe("turns:5", () => tc++);
  await loaded5(h, ["tasks", "turns:5"]);
  assert.equal(tc, 1);
  await h.advance(20000);
  assert.equal(h.countStart("/api/channels/5/turns"), 5);
  assert.equal(tc, 1);
  // status も同じ
  let st = 0;
  h.store.subscribe("status", () => st++);
  h.store.need(["tasks", "status"]);
  await h.advance(30000);
  assert.equal(h.count("/api/status"), 4);
  assert.equal(st, 1);
});

test("n-store (8): 外した購読者は呼ばれない", async () => {
  const h = harness();
  const got: string[] = [];
  const off = h.store.subscribe("tasks", () => got.push("a"));
  h.store.subscribe("tasks", () => got.push("b"));
  // 同じ関数を 2 回入れても、外すのは 1 つずつ
  const fn = () => got.push("c");
  const offC1 = h.store.subscribe("tasks", fn);
  h.store.subscribe("tasks", fn);
  h.store.need(["tasks"]);
  await h.flush();
  assert.deepEqual(got, ["a", "b", "c", "c"]);
  off();
  off();
  offC1();
  h.routes.set("/api/tasks", { status: 200, body: { tasks: [{ id: 2 }], counts: {} } });
  await h.store.refresh("tasks");
  assert.deepEqual(got, ["a", "b", "c", "c", "b", "c"]);
  // 呼ばれている最中に足された購読者は、その回には呼ばれない
  const h3 = harness();
  const late: string[] = [];
  let added = false;
  h3.store.subscribe("tasks", () => {
    late.push("first");
    if (!added) {
      added = true;
      h3.store.subscribe("tasks", () => late.push("late"));
    }
  });
  h3.store.need(["tasks"]);
  await h3.flush();
  assert.deepEqual(late, ["first"]);
  // 呼ばれている最中に外された購読者は、その回から呼ばれない。購読者が投げても読み直しは続く
  const h2 = harness();
  const order: string[] = [];
  let off2: () => void = () => undefined;
  h2.store.subscribe("tasks", () => {
    order.push("x");
    off2();
    throw new Error("boom");
  });
  off2 = h2.store.subscribe("tasks", () => order.push("y"));
  h2.store.need(["tasks"]);
  await h2.flush();
  assert.deepEqual(order, ["x"]);
  h2.routes.set("/api/tasks", { status: 200, body: { tasks: [{ id: 3 }], counts: {} } });
  await h2.advance(60000);
  assert.deepEqual(order, ["x", "x"]);
  assert.equal(h2.count("/api/tasks"), 2);
  assert.equal(h2.jobs(), 1);
  // 購読者の失敗は読みの失敗に数えない
  assert.equal(h2.store.get().fails.tasks ?? 0, 0);
  assert.deepEqual(h2.store.get().tasks, [{ id: 3 }]);
});

// ===== 会話の行 =====

test("n-store: turns は最初に 50 件、その後は after で読み、50 件ちょうどなら続けて最大 4 回", async () => {
  const h = harness();
  const base = "/api/channels/5/turns?";
  h.routes.set(base + "limit=50", { status: 200, body: { turns: rows(1, 50), channel: { id: "5", title: "a" } } });
  for (let i = 1; i <= 5; i++) h.routes.set(base + "after=" + 50 * i + "&limit=50", { status: 200, body: { turns: rows(50 * i + 1, 50) } });
  h.store.need(["turns:5"]);
  await h.flush();
  let t = h.store.get().turns["5"];
  assert.equal(t.turns.length, 50);
  assert.equal(t.hasMore, true);
  assert.equal(t.loaded, true);
  assert.equal(t.missing, false);
  assert.deepEqual(t.channel, { id: "5", title: "a" });
  await h.advance(5000);
  // 4 回目が 50 件ちょうどでも 5 回目は読まない（次の予約で続きから）
  assert.deepEqual(h.paths(), [base + "limit=50", base + "after=50&limit=50", base + "after=100&limit=50", base + "after=150&limit=50", base + "after=200&limit=50"]);
  t = h.store.get().turns["5"];
  assert.equal(t.turns.length, 250);
  assert.deepEqual(t.turns.slice(-1)[0], { id: 250, kind: "agent" });
  // after の応答に channel が無ければ前のまま
  assert.deepEqual(t.channel, { id: "5", title: "a" });
  await h.advance(5000);
  assert.deepEqual(h.paths().slice(5), [base + "after=250&limit=50", base + "after=300&limit=50"]);
  // 49 件で止まる。channel が在れば入れ替える
  const h2 = harness();
  h2.routes.set(base + "limit=50", { status: 200, body: { turns: rows(1, 49) } });
  h2.routes.set(base + "after=49&limit=50", { status: 200, body: { turns: rows(50, 50), channel: { id: "5", title: "b" } } });
  h2.routes.set(base + "after=99&limit=50", { status: 200, body: { turns: rows(100, 49) } });
  h2.store.need(["turns:5"]);
  await h2.flush();
  assert.equal(h2.store.get().turns["5"].hasMore, false);
  assert.equal(h2.store.get().turns["5"].channel, null);
  await h2.advance(5000);
  assert.deepEqual(h2.paths(), [base + "limit=50", base + "after=49&limit=50", base + "after=99&limit=50"]);
  assert.deepEqual(h2.store.get().turns["5"].channel, { id: "5", title: "b" });
  assert.equal(h2.store.get().turns["5"].turns.length, 148);
  // 本物の行が 0 なら、次も limit=50。after の基準は仮の行を除いた最後の行
  const h3 = harness();
  h3.store.need(["turns:5"]);
  await h3.flush();
  await h3.advance(5000);
  assert.deepEqual(h3.paths(), [base + "limit=50", base + "limit=50"]);
  h3.routes.set(base + "limit=50", { status: 200, body: { turns: rows(1, 2) } });
  await h3.advance(5000);
  h3.routes.set("POST /api/channels/5/messages", { status: 202, body: { turnId: 9 } });
  await h3.store.send("5", "hi");
  await h3.flush();
  assert.equal(h3.paths().slice(-1)[0], base + "after=2&limit=50");
  // 会話の id は % に直す
  const h4 = harness();
  h4.store.need(["turns:a b"]);
  await h4.flush();
  assert.deepEqual(h4.paths(), ["/api/channels/a%20b/turns?limit=50"]);
});

test("n-store: turns の 404 で missing になり、need に在る間はもう読まない", async () => {
  const h = harness();
  h.routes.set("/api/channels/5/turns?limit=50", { status: 404, body: { error: "not_found" } });
  h.routes.set("/api/running", { status: 200, body: { turns: [run("5")] } });
  h.store.need(["turns:5", "running"]);
  await h.flush();
  const t = h.store.get().turns["5"];
  assert.equal(t.missing, true);
  assert.equal(t.loaded, true);
  // 失敗として数えない（conn も変えない）
  assert.equal(h.store.get().fails["turns:5"] ?? 0, 0);
  assert.equal(h.store.get().conn, "ok");
  await h.store.refresh("turns:5");
  h.routes.set("/api/running", { status: 200, body: { turns: [] } });
  await h.advance(60000);
  assert.equal(h.countStart("/api/channels/5/turns"), 1);
  // 表に戻った時（wake）だけ最初から読み直す（「n-store: wake は missing の会話を読み直す」）
  h.store.wake();
  await h.flush();
  assert.equal(h.countStart("/api/channels/5/turns"), 2);
  assert.equal(h.store.get().turns["5"].missing, true);
  // 後の after の読みの 404 でも同じ
  const h2 = harness();
  await loaded5(h2, ["turns:5"]);
  h2.routes.set("/api/channels/5/turns?after=2&limit=50", { status: 404 });
  await h2.advance(5000);
  assert.equal(h2.store.get().turns["5"].missing, true);
  assert.equal(h2.store.get().turns["5"].turns.length, 2);
  await h2.advance(60000);
  assert.equal(h2.countStart("/api/channels/5/turns"), 2);
  // 404 のほかの失敗は数えて、また読む
  const h3 = harness();
  h3.routes.set("/api/channels/5/turns?limit=50", { status: 500 });
  h3.store.need(["turns:5"]);
  await h3.flush();
  assert.equal(h3.store.get().turns["5"], undefined);
  assert.equal(h3.store.get().fails["turns:5"], 1);
  await h3.advance(10000);
  assert.equal(h3.countStart("/api/channels/5/turns"), 2);
  // 403 も開けない会話ではない
  h3.routes.set("/api/channels/5/turns?limit=50", { status: 403 });
  await h3.advance(20000);
  assert.equal(h3.store.get().turns["5"], undefined);
  assert.equal(h3.countStart("/api/channels/5/turns"), 3);
  // 最初の読み（limit=50）は、手元の行をサーバーの行で置き換える（api.js と同じ）
  const h4 = harness();
  h4.routes.set("/api/channels/5/turns?limit=50", { status: 200, body: { turns: [] } });
  h4.store.need(["turns:5"]);
  await h4.flush();
  h4.routes.set("POST /api/channels/5/messages", { status: 202, body: { turnId: 9 } });
  await h4.store.send("5", "a");
  assert.deepEqual(h4.store.get().turns["5"].turns.map((r: Obj) => r.id), [9]);
  h4.routes.set("/api/channels/5/turns?limit=50", { status: 200, body: { turns: [{ id: 8, kind: "agent" }] } });
  await h4.advance(5000);
  assert.deepEqual(h4.store.get().turns["5"].turns, [{ id: 8, kind: "agent" }]);
});

test("n-store: need から外れた会話は新しい順に 3 つ残し、古い物を消す", async () => {
  const h = harness();
  for (const id of ["1", "2", "3", "4", "5", "6", "7", "8", "9"]) h.routes.set("/api/channels/" + id + "/turns?limit=50", { status: 200, body: { turns: [{ id: 10, kind: "agent" }] } });
  h.routes.set("/api/topics", { status: 200, body: topicsBody({ topics: [{ id: "ch:1" }, { id: "ch:2" }], reads: { "1": 4, "2": 7 } }) });
  h.store.need(["topics", "turns:1"]);
  await h.flush();
  // 1 は行を読んだ後に after の読みが 1 回落ちた（失敗の数が在る）
  h.routes.set("/api/channels/1/turns?after=10&limit=50", { status: 500 });
  await h.advance(5000);
  assert.equal(h.store.get().fails["turns:1"], 1);
  assert.deepEqual(h.store.get().seen, { "1": 4, "2": 7 });
  const told: string[] = [];
  for (const id of ["1", "2", "3", "4", "5", "6"]) h.store.subscribe("turns:" + id, () => told.push(id));
  // 1 → 2 → 3 → 4 → 5 と順に開いて外す（今開いているのは 5）。外れたのは 4・3・2・1 の順で、1 が 4 つ目なので消える
  for (const id of ["2", "3", "4", "5"]) {
    h.store.need(["topics", "turns:" + id]);
    await h.flush();
  }
  assert.deepEqual(Object.keys(h.store.get().turns).sort(), ["2", "3", "4", "5"]);
  // 失敗の数も消え、消す時は購読者に知らせる
  assert.equal("turns:1" in h.store.get().fails, false);
  assert.ok(told.includes("1"));
  // seen は消えない
  assert.deepEqual(h.store.get().seen, { "1": 4, "2": 7 });
  // 入り直した会話は並びから抜ける（3 を開き直して外すと、3 が一番新しい）
  h.store.need(["topics", "turns:3"]);
  await h.flush();
  assert.deepEqual(Object.keys(h.store.get().turns).sort(), ["2", "3", "4", "5"]);
  h.store.need(["topics", "turns:1"]);
  await h.flush();
  // 外れた順: 3・5・4（2 は消える）
  assert.deepEqual(Object.keys(h.store.get().turns).sort(), ["1", "3", "4", "5"]);
  // 残した会話に帰ると、読み込み中を挟まず after で新しい分だけ足す
  told.length = 0;
  h.store.need(["topics", "turns:5"]);
  await h.flush();
  assert.equal(h.store.get().turns["5"].loaded, true);
  assert.deepEqual(h.paths().slice(-1), ["/api/channels/5/turns?after=10&limit=50"]);
  // need に在る会話は、外れた並びが 3 を超えても消さない（開き直した 5 を開いたまま、ほかを 4 つ開いて外す）
  for (const id of ["6", "7", "8", "9"]) {
    h.store.need(["topics", "turns:5", "turns:" + id]);
    await h.flush();
  }
  assert.equal(h.store.get().turns["5"].loaded, true);
  assert.deepEqual(Object.keys(h.store.get().turns).sort(), ["5", "6", "7", "8", "9"]);
  // 一度に 2 つ外しても、合わせて 3 つ
  const h2 = harness();
  for (const id of ["1", "2", "3", "4"]) h2.routes.set("/api/channels/" + id + "/turns?limit=50", { status: 200, body: { turns: [{ id: 10, kind: "agent" }] } });
  h2.store.need(["turns:1", "turns:2", "turns:3", "turns:4"]);
  await h2.flush();
  h2.store.need([]);
  assert.equal(Object.keys(h2.store.get().turns).length, 3);
});

test("n-store: 手元に行の無い会話は、外れてもほかの会話の席を取らない", async () => {
  const h = harness();
  h.routes.set("/api/channels/1/turns?limit=50", { status: 200, body: { turns: [{ id: 10, kind: "agent" }] } });
  h.store.need(["turns:1"]);
  await h.flush();
  // 2・3・4 は読み込む前に次々離れる（応答は返らない）。5 は行が 0 の会話
  const never = new Promise<Reply>(() => undefined);
  for (const id of ["2", "3", "4"]) h.routes.set("/api/channels/" + id + "/turns?limit=50", () => never);
  for (const id of ["2", "3", "4", "5", "6"]) {
    h.store.need(["turns:" + id]);
    await h.flush();
  }
  assert.deepEqual(Object.keys(h.store.get().turns).sort(), ["1", "6"]);
  // 最初の読みが 500 だった会話も、失敗の数ごと消える
  const h2 = harness();
  h2.routes.set(TURNS5, { status: 500 });
  h2.store.need(["turns:5"]);
  await h2.flush();
  assert.equal(h2.store.get().fails["turns:5"], 1);
  h2.store.need(["turns:6"]);
  await h2.flush();
  assert.equal(h2.store.get().turns["5"], undefined);
  assert.equal("turns:5" in h2.store.get().fails, false);
  // wake の読み直しの最中（読み込み中）に離れ、404 が遅れて届いても、空の会話が席を取らない
  const h3 = harness();
  h3.routes.set(TURNS5, { status: 404 });
  h3.store.need(["turns:5"]);
  await h3.flush();
  const d = deferred();
  h3.routes.set(TURNS5, () => d.promise);
  h3.store.wake();
  await h3.flush();
  assert.equal(h3.store.get().turns["5"].loaded, false);
  h3.store.need(["turns:6"]);
  await h3.flush();
  assert.equal(h3.store.get().turns["5"], undefined);
  d.resolve({ status: 404 });
  await h3.flush();
  assert.equal(h3.store.get().turns["5"], undefined);
  assert.deepEqual(Object.keys(h3.store.get().turns), ["6"]);
});

test("n-store: 消した会話に遅れて届いた応答で作り直さない", async () => {
  const h = harness();
  fill(h, ["2", "3", "4", "5"]);
  const d = deferred();
  h.routes.set("/api/channels/1/turns?limit=50", () => d.promise);
  h.store.need(["turns:1"]);
  await h.flush();
  const told: string[] = [];
  h.store.subscribe("turns:1", () => told.push("1"));
  for (const id of ["2", "3", "4", "5"]) {
    h.store.need(["turns:" + id]);
    await h.flush();
  }
  d.resolve({ status: 200, body: { turns: [{ id: 3, kind: "agent" }] } });
  await h.flush();
  assert.equal(h.store.get().turns["1"], undefined);
  assert.deepEqual(told, []);
  // after の読みの途中に消した会話にも書かない（行を足さない）
  const h2 = harness();
  fill(h2, ["6", "7", "8", "9"]);
  await loaded5(h2, ["turns:5"]);
  const d2 = deferred();
  h2.routes.set("/api/channels/5/turns?after=2&limit=50", () => d2.promise);
  await h2.advance(5000);
  for (const id of ["6", "7", "8", "9"]) {
    h2.store.need(["turns:" + id]);
    await h2.flush();
  }
  assert.equal(h2.store.get().turns["5"], undefined);
  d2.resolve({ status: 200, body: { turns: [{ id: 3, kind: "agent" }] } });
  await h2.flush();
  assert.equal(h2.store.get().turns["5"], undefined);
  // 失敗としても数えない（消した失敗の数を作り直さない）
  assert.equal("turns:5" in h2.store.get().fails, false);
  // older の途中に消した会話にも書かない
  const h3 = harness();
  fill(h3, ["6", "7", "8", "9"]);
  h3.routes.set(TURNS5, { status: 200, body: { turns: rows(51, 50) } });
  h3.store.need(["turns:5"]);
  await h3.flush();
  const d3 = deferred();
  h3.routes.set("/api/channels/5/turns?before=51&limit=50", () => d3.promise);
  const p = h3.store.older("5");
  for (const id of ["6", "7", "8", "9"]) {
    h3.store.need(["turns:" + id]);
    await h3.flush();
  }
  d3.resolve({ status: 200, body: { turns: rows(1, 50), hasMore: true } });
  await p;
  assert.equal(h3.store.get().turns["5"], undefined);
  // 3 つの内でも、まだ手元に無かった会話は、外れた後に届いた最初の読みで作らない
  const h4 = harness();
  const d4 = deferred();
  h4.routes.set("/api/channels/1/turns?limit=50", () => d4.promise);
  h4.store.need(["turns:1"]);
  await h4.flush();
  h4.store.need(["turns:2"]);
  await h4.flush();
  d4.resolve({ status: 200, body: { turns: [{ id: 3, kind: "agent" }] } });
  await h4.flush();
  assert.equal(h4.store.get().turns["1"], undefined);
  // 手元に残した会話（3 つの内）には、外れた後に届いた after の応答を足す
  const h5 = harness();
  await loaded5(h5, ["turns:5"]);
  const d5 = deferred();
  h5.routes.set("/api/channels/5/turns?after=2&limit=50", () => d5.promise);
  await h5.advance(5000);
  h5.store.need(["turns:6"]);
  d5.resolve({ status: 200, body: { turns: [{ id: 3, kind: "agent" }] } });
  await h5.flush();
  assert.deepEqual(h5.store.get().turns["5"].turns.map((r: Obj) => r.id), [1, 2, 3]);
});

test("n-store: missing の会話は外れたら消え、開き直すと読み直す", async () => {
  const h = harness();
  fill(h, ["6", "7", "8"]);
  h.routes.set(TURNS5, { status: 404, body: { error: "not_found" } });
  h.store.need(["turns:5"]);
  await h.flush();
  assert.equal(h.store.get().turns["5"].missing, true);
  const told: string[] = [];
  h.store.subscribe("turns:5", () => told.push("5"));
  h.store.need(["turns:6"]);
  await h.flush();
  assert.equal(h.store.get().turns["5"], undefined);
  assert.deepEqual(told, ["5"]);
  h.routes.set(TURNS5, { status: 200, body: { turns: [{ id: 1, kind: "agent" }] } });
  h.store.need(["turns:5"]);
  await h.flush();
  assert.equal(h.store.get().turns["5"].missing, false);
  assert.deepEqual(h.store.get().turns["5"].turns, [{ id: 1, kind: "agent" }]);
  // 消えた会話は 3 つの数に入らない（6 は残り、外れた 3 つを足しても 6 が消えるのは 4 つ目の時）
  for (const id of ["7", "8"]) {
    h.store.need(["turns:" + id]);
    await h.flush();
  }
  assert.deepEqual(Object.keys(h.store.get().turns).sort(), ["5", "6", "7", "8"]);
  // 行を読んだ後の after で 404 になった会話（行は残っている）も、外れたらすぐ消す
  const h3 = harness();
  await loaded5(h3, ["turns:5"]);
  h3.routes.set("/api/channels/5/turns?after=2&limit=50", { status: 404 });
  await h3.advance(5000);
  assert.equal(h3.store.get().turns["5"].missing, true);
  assert.equal(h3.store.get().turns["5"].turns.length, 2);
  h3.store.need(["turns:6"]);
  assert.equal(h3.store.get().turns["5"], undefined);
  // 外れた後に 404 が届いた会話は missing と覚えない（開き直すと読む）
  const h2 = harness();
  await loaded5(h2, ["turns:5"]);
  const d = deferred();
  h2.routes.set("/api/channels/5/turns?after=2&limit=50", () => d.promise);
  await h2.advance(5000);
  h2.store.need(["turns:6"]);
  d.resolve({ status: 404 });
  await h2.flush();
  assert.equal(h2.store.get().turns["5"].missing, false);
  h2.routes.set("/api/channels/5/turns?after=2&limit=50", { status: 200, body: { turns: [{ id: 3, kind: "agent" }] } });
  h2.store.need(["turns:5"]);
  await h2.flush();
  assert.deepEqual(h2.store.get().turns["5"].turns.map((r: Obj) => r.id), [1, 2, 3]);
});

test("n-store: 消して入り直した会話に、古い older の応答を足さない", async () => {
  const h = harness();
  fill(h, ["6", "7", "8", "9"]);
  const base = "/api/channels/5/turns?";
  h.routes.set(TURNS5, { status: 200, body: { turns: rows(101, 50) } });
  h.routes.set(base + "before=101&limit=50", { status: 200, body: { turns: rows(51, 50), hasMore: true } });
  h.store.need(["turns:5"]);
  await h.flush();
  await h.store.older("5");
  assert.equal(h.store.get().turns["5"].turns.length, 100);
  // before=51 が返らないうちに 5 が消える
  const d = deferred();
  h.routes.set(base + "before=51&limit=50", () => d.promise);
  const p = h.store.older("5");
  for (const id of ["6", "7", "8", "9"]) {
    h.store.need(["turns:" + id]);
    await h.flush();
  }
  assert.equal(h.store.get().turns["5"], undefined);
  // 入り直すと最初から読む（101..150）
  h.store.need(["turns:5"]);
  await h.flush();
  assert.deepEqual(h.store.get().turns["5"].turns.map((r: Obj) => r.id), rows(101, 50).map((r) => r.id));
  // 入り直した後の older は、古い約束を返さず自分の要求を 1 つ出す
  const d2 = deferred();
  h.routes.set(base + "before=101&limit=50", () => d2.promise);
  const n = h.countStart(base + "before=101");
  const p2 = h.store.older("5");
  assert.notEqual(p2, p);
  assert.equal(h.countStart(base + "before=101"), n + 1);
  // 古い応答（1..50・前はもう無い）が届いても足さない
  d.resolve({ status: 200, body: { turns: rows(1, 50), hasMore: false } });
  await p;
  let t = h.store.get().turns["5"];
  assert.deepEqual(t.turns.map((r: Obj) => r.id), rows(101, 50).map((r) => r.id));
  assert.equal(t.hasMore, true);
  // 古い読みの終わりが、新しい読みの印を消さない（読んでいる最中の 2 つ目は同じ約束）
  assert.equal(h.store.older("5"), p2);
  d2.resolve({ status: 200, body: { turns: rows(51, 50), hasMore: true } });
  await p2;
  t = h.store.get().turns["5"];
  assert.deepEqual(t.turns.map((r: Obj) => r.id), rows(51, 100).map((r) => r.id));
  assert.equal(t.hasMore, true);
});

test("n-store: after の読みの最中に消して入り直した会話は、最初から読み直す", async () => {
  const h = harness();
  fill(h, ["6", "7", "8", "9"]);
  await loaded5(h, ["turns:5"]);
  const d = deferred();
  h.routes.set("/api/channels/5/turns?after=2&limit=50", () => d.promise);
  await h.advance(5000);
  for (const id of ["6", "7", "8", "9"]) {
    h.store.need(["turns:" + id]);
    await h.flush();
  }
  assert.equal(h.store.get().turns["5"], undefined);
  h.routes.set(TURNS5, { status: 200, body: { turns: rows(10, 3) } });
  const n = h.calls.length;
  h.store.need(["turns:5"]);
  await h.flush();
  // 古い after がまだ飛んでいるので、終わってから読む
  assert.deepEqual(h.paths().slice(n), []);
  d.resolve({ status: 200, body: { turns: [{ id: 3, kind: "agent" }] } });
  await h.flush();
  assert.deepEqual(h.store.get().turns["5"].turns.map((r: Obj) => r.id), [10, 11, 12]);
  assert.deepEqual(h.paths().slice(n), [TURNS5]);
  // 古い応答を失敗として数えない
  assert.equal("turns:5" in h.store.get().fails, false);
});

test("n-store: 消した会話に遅れて届いた失敗で、失敗の数を作り直さない", async () => {
  const h = harness();
  fill(h, ["6", "7", "8", "9"]);
  await loaded5(h, ["turns:5"]);
  const d = deferred();
  h.routes.set("/api/channels/5/turns?after=2&limit=50", () => d.promise);
  await h.advance(5000);
  for (const id of ["6", "7", "8", "9"]) {
    h.store.need(["turns:" + id]);
    await h.flush();
  }
  assert.equal(h.store.get().turns["5"], undefined);
  d.resolve({ status: 500 });
  await h.flush();
  assert.equal("turns:5" in h.store.get().fails, false);
  // 最初の読みの通信の失敗（読み込む前に離れた会話）も
  const h2 = harness();
  const d2 = deferred();
  h2.routes.set(TURNS5, () => d2.promise);
  h2.store.need(["turns:5"]);
  await h2.flush();
  h2.store.need(["turns:6"]);
  await h2.flush();
  d2.resolve("throw");
  await h2.flush();
  assert.equal("turns:5" in h2.store.get().fails, false);
  assert.equal(h2.store.get().turns["5"], undefined);
});

test("n-store: 会話の行を消しても、送れなかった行・送った既読・断られた会話は残す", async () => {
  const h = harness();
  fill(h, ["6", "7", "8", "9", "10"]);
  h.routes.set("/api/topics", { status: 200, body: topicsBody({ topics: [{ id: "ch:5" }, { id: "ch:6" }] }) });
  await loaded5(h, ["topics", "turns:5"]);
  // 5: 送れなかった行と、断られた既読
  h.routes.set("POST /api/channels/5/messages", { status: 500 });
  await rejected(h.store.send("5", "a"));
  h.routes.set("POST /api/topics/ch:5/read", { status: 404 });
  h.store.markSeen("5", 2);
  await h.flush();
  assert.equal(h.store.get().sends["5"].length, 1);
  // 6: 送って 200 が返った既読
  h.store.need(["topics", "turns:6"]);
  await h.flush();
  h.routes.set("POST /api/topics/ch:6/read", { status: 200, body: { lastReadId: 10 } });
  h.store.markSeen("6", 10);
  await h.flush();
  // 5・6 を消す
  for (const id of ["7", "8", "9", "10"]) {
    h.store.need(["topics", "turns:" + id]);
    await h.flush();
  }
  assert.equal(h.store.get().turns["5"], undefined);
  assert.equal(h.store.get().turns["6"], undefined);
  assert.equal(h.store.get().sends["5"].length, 1);
  const posts = h.posts().length;
  // 断られた会話には送り直さない
  assert.equal(h.store.markSeen("5", 3), true);
  await h.flush();
  // 送った既読より先に進んでいなければ、サーバーの既読が古くても送らない
  await h.store.refresh("topics");
  await h.advance(2000);
  await h.store.refresh("topics");
  assert.equal(h.posts().length, posts);
});

test("n-store: wake は auth の間と隠れている間、missing を戻さない", async () => {
  const h = harness();
  h.routes.set(TURNS5, { status: 404 });
  h.store.need(["status", "turns:5"]);
  await h.flush();
  h.routes.set("/api/status", { status: 401 });
  await h.store.refresh("status");
  assert.equal(h.store.get().conn, "auth");
  let told = 0;
  h.store.subscribe("turns:5", () => told++);
  h.store.wake();
  await h.flush();
  assert.equal(h.store.get().turns["5"].missing, true);
  assert.equal(told, 0);
  const h2 = harness();
  h2.routes.set(TURNS5, { status: 404 });
  h2.store.need(["turns:5"]);
  await h2.flush();
  h2.show(false);
  let told2 = 0;
  h2.store.subscribe("turns:5", () => told2++);
  h2.store.wake();
  await h2.flush();
  assert.equal(h2.store.get().turns["5"].missing, true);
  assert.equal(h2.store.get().turns["5"].loaded, true);
  assert.equal(told2, 0);
  assert.equal(h2.countStart("/api/channels/5/turns"), 1);
});

test("n-store: wake は missing の会話を読み直す", async () => {
  const h = harness();
  h.routes.set(TURNS5, { status: 404, body: { error: "not_found" } });
  h.store.need(["status", "turns:5"]);
  await h.flush();
  assert.equal(h.store.get().turns["5"].missing, true);
  await h.advance(5000);
  assert.equal(h.countStart("/api/channels/5/turns"), 1);
  h.routes.set(TURNS5, { status: 200, body: { turns: [{ id: 1, kind: "agent" }], channel: { id: "5" } } });
  const seen: Obj[] = [];
  h.store.subscribe("turns:5", () => seen.push(h.store.get().turns["5"]));
  h.store.wake();
  // 読み直す間は読み込み中（missing も loaded も偽）
  assert.equal(seen[0]?.missing, false);
  assert.equal(seen[0]?.loaded, false);
  await h.flush();
  const t = h.store.get().turns["5"];
  assert.equal(t.missing, false);
  assert.equal(t.loaded, true);
  assert.deepEqual(t.turns, [{ id: 1, kind: "agent" }]);
  assert.equal(h.countStart("/api/channels/5/turns"), 2);
  // また読み直しの予約に乗る（5 秒後に after）
  await h.advance(5000);
  assert.equal(h.count("/api/channels/5/turns?after=1&limit=50"), 1);
  // 再起動中の wake は status だけ（missing は残す）
  const h2 = harness();
  h2.routes.set(TURNS5, { status: 404 });
  h2.store.need(["status", "turns:5"]);
  await h2.flush();
  h2.routes.set("/api/status", { status: 200, body: { stopping: true } });
  await h2.store.refresh("status");
  assert.equal(h2.store.get().conn, "restarting");
  h2.store.wake();
  await h2.flush();
  assert.equal(h2.store.get().turns["5"].missing, true);
  assert.equal(h2.countStart("/api/channels/5/turns"), 1);
});

test("n-store: 外した購読者の種類は空の集まりを残さない", async () => {
  // 中の Map は覗かず、振る舞いだけ見る: 外した後に同じ種類が変わっても呼ばれず、付け直した購読者は呼ばれる
  const h = harness();
  const calls: string[] = [];
  const off1 = h.store.subscribe("turns:5", () => calls.push("a"));
  const off2 = h.store.subscribe("turns:5", () => calls.push("b"));
  off1();
  off2();
  off2();
  await loaded5(h, ["turns:5"]);
  assert.equal(calls.length, 0);
  const off3 = h.store.subscribe("turns:5", () => calls.push("c"));
  // 前の外す関数をもう一度呼んでも、新しい購読者は外れない
  off1();
  h.routes.set("/api/channels/5/turns?after=2&limit=50", { status: 200, body: { turns: [{ id: 3, kind: "agent" }] } });
  await h.advance(5000);
  assert.deepEqual(calls, ["c"]);
  off3();
  // 外した後も、older・need は今までどおり動く
  h.store.get().turns["5"].hasMore = true;
  await h.store.older("5");
  assert.equal(h.countStart("/api/channels/5/turns?before=1"), 1);
  h.store.need(["turns:6"]);
  await h.flush();
  assert.equal(h.store.get().turns["6"].loaded, true);
  assert.deepEqual(calls, ["c"]);
});

test("n-store: running で終わった会話は、すぐと 2.5 秒後に turns を読む", async () => {
  const turnTimes = (h: H, id: string): number[] => h.calls.filter((c) => c.path.startsWith("/api/channels/" + id + "/turns")).map((c) => c.at - T0);
  const h = harness();
  h.routes.set("/api/running", { status: 200, body: { turns: [run("5")] } });
  await loaded5(h, ["running", "turns:5", "topics"]);
  await h.advance(4000);
  const topicsBefore = h.count("/api/topics");
  h.routes.set("/api/running", { status: 200, body: { turns: [] } });
  await h.advance(1000);
  const end = h.now() - T0;
  assert.equal(end, 5000);
  const after = () => turnTimes(h, "5").filter((x) => x >= end);
  assert.deepEqual(after(), [end]);
  // 変化が在れば topics もすぐ
  assert.equal(h.count("/api/topics"), topicsBefore + 1);
  assert.deepEqual(h.times("/api/topics").slice(-1), [end]);
  await h.advance(2499);
  assert.deepEqual(after(), [end]);
  await h.advance(1);
  assert.deepEqual(after(), [end, end + 2500]);
  // その後は動いていない会話の間隔（5 秒）
  await h.advance(5000);
  assert.deepEqual(after(), [end, end + 2500, end + 7500]);
  // 2.5 秒後の読み直しは turns だけ（topics は読まない）
  assert.deepEqual(h.times("/api/topics").filter((x) => x > end), []);
  // 前のターンが終わって次が始まった（turnSeq が違う）も終わったと見る。手順が進んだだけなら読まない
  const h2 = harness();
  h2.routes.set("/api/running", { status: 200, body: { turns: [run("5", 1)] } });
  await loaded5(h2, ["running", "turns:5"]);
  await h2.advance(500);
  h2.routes.set("/api/running", { status: 200, body: { turns: [{ ...run("5", 1), toolCalls: 3, steps: ["a"] }] } });
  await h2.advance(500);
  assert.equal(h2.store.get().running[0].toolCalls, 3);
  assert.equal(turnTimes(h2, "5").includes(1000), false);
  await h2.advance(1500);
  h2.routes.set("/api/running", { status: 200, body: { turns: [run("5", 2)] } });
  await h2.advance(500);
  await h2.advance(2500);
  // 3000 = 差の読み、5000 = 動いている会話の 2 秒の予約、5500 = 終わった会話の読み直し
  assert.deepEqual(turnTimes(h2, "5").filter((x) => x >= 2500), [3000, 5000, 5500]);
  // 動き始めた会話もすぐ読み、topics も読む（予約の時刻と重ならない所で）
  const h5 = harness();
  h5.routes.set("/api/running", { status: 200, body: { turns: [run("7")] } });
  await loaded5(h5, ["running", "turns:5", "topics"]);
  h5.routes.set("/api/running", { status: 200, body: { turns: [run("7"), run("5")] } });
  await h5.advance(2000);
  assert.deepEqual(turnTimes(h5, "5"), [0, 2000]);
  assert.deepEqual(h5.times("/api/topics"), [0, 2000]);
  // need に無い会話は読まない
  const h3 = harness();
  await loaded5(h3, ["running", "turns:5"]);
  await h3.advance(2000);
  h3.routes.set("/api/running", { status: 200, body: { turns: [run("5"), run("6")] } });
  await h3.advance(8000);
  assert.deepEqual(turnTimes(h3, "5"), [0, 5000, 10000]);
  await h3.advance(500);
  h3.routes.set("/api/running", { status: 200, body: { turns: [] } });
  await h3.advance(10000);
  await h3.advance(3000);
  assert.deepEqual(turnTimes(h3, "6"), []);
  // running の形の違う行は捨て、足りない数は 0・空で埋める
  const h4 = harness();
  h4.routes.set("/api/running", { status: 200, body: { turns: [null, { channelId: 5 }, { channelId: "7", turnSeq: 1 }] } });
  h4.store.need(["running"]);
  await h4.flush();
  assert.deepEqual(h4.store.get().running, [{ channelId: "7", turnSeq: 1, steps: [], toolCalls: 0, elapsedMs: 0 }]);
});

test("n-store: topics の応答の形が違えば失敗として数え、前の値を残す", async () => {
  const good = topicsBody({ topics: [{ id: "ch:1", mark: null }] });
  const h = harness();
  h.routes.set("/api/topics", { status: 200, body: good });
  h.store.need(["topics"]);
  await h.flush();
  const first = h.store.get().topics;
  assert.deepEqual(first, good);
  let calls = 0;
  h.store.subscribe("topics", () => calls++);
  let fails = 0;
  for (const key of ["groups", "topics", "turnIds", "rightHands"]) {
    h.routes.set("/api/topics", { status: 200, body: { ...good, [key]: {} } });
    await h.advance(60000);
    fails++;
    assert.equal(h.store.get().topics, first, key);
    assert.equal(h.store.get().fails.topics, fails, key);
  }
  h.routes.set("/api/topics", { status: 200, body: null });
  await h.advance(60000);
  assert.equal(h.store.get().topics, first);
  assert.equal(h.store.get().fails.topics, 5);
  assert.equal(calls, 0);
  // 2xx なので conn は ok のまま。直れば数を戻す
  assert.equal(h.store.get().conn, "ok");
  h.routes.set("/api/topics", { status: 200, body: { ...good, turns: 1 } });
  await h.advance(60000);
  assert.equal(h.store.get().fails.topics, 0);
  assert.equal(h.store.get().topics.turns, 1);
  assert.equal(calls, 1);
});

// ===== 既読 =====

test("n-store: markSeen は進んだときだけ送り、同じ会話に同時に 1 つ、400・404 の会話には送り直さない", async () => {
  const h = harness();
  const d = deferred();
  h.routes.set("POST /api/topics/ch:5/read", () => d.promise);
  assert.equal(h.store.markSeen("5", 3), true);
  assert.deepEqual(h.store.get().seen, { "5": 3 });
  assert.equal(h.posts().length, 1);
  assert.equal(h.posts()[0]!.path, "/api/topics/ch:5/read");
  assert.deepEqual(JSON.parse(h.posts()[0]!.init.body!), { lastId: 3 });
  // 進まない（同じ・小さい・数でない）
  assert.equal(h.store.markSeen("5", 3), false);
  assert.equal(h.store.markSeen("5", 2), false);
  assert.equal(h.store.markSeen("5", "9"), false);
  // 1 より小さい値は手元だけ（送らない）
  assert.equal(h.store.markSeen("15", 0.5), true);
  assert.equal(h.posts().length, 1);
  // 送っている最中に進んでも、2 つ目は今送らない
  assert.equal(h.store.markSeen("5", 4), true);
  assert.equal(h.posts().length, 1);
  h.routes.set("POST /api/topics/ch:5/read", { status: 200, body: { lastReadId: 3 } });
  d.resolve({ status: 200, body: { lastReadId: 3 } });
  await h.flush();
  // 終わった後に、進んだ値でもう 1 回
  assert.deepEqual(
    h.posts().map((c) => JSON.parse(c.init.body!)),
    [{ lastId: 3 }, { lastId: 4 }],
  );
  // 応答の lastReadId が手元より大きければ取り込む（その後は送り直さない）
  h.routes.set("POST /api/topics/ch:6/read", { status: 200, body: { lastReadId: 20 } });
  h.store.markSeen("6", 10);
  await h.flush();
  assert.equal(h.store.get().seen["6"], 20);
  assert.equal(h.posts().length, 3);
  // 400・404 の会話には、その store ではもう送らない
  for (const [id, status] of [
    ["7", 400],
    ["8", 404],
  ] as Array<[string, number]>) {
    h.routes.set("POST /api/topics/ch:" + id + "/read", { status, body: { error: "x" } });
    h.store.markSeen(id, 1);
    await h.flush();
    const n = h.posts().length;
    h.routes.set("POST /api/topics/ch:" + id + "/read", { status: 200, body: { lastReadId: 2 } });
    assert.equal(h.store.markSeen(id, 2), true);
    await h.flush();
    assert.equal(h.posts().length, n, id);
    assert.equal(h.store.get().seen[id], 2);
  }
  // ほかの失敗（500）の後は送り直す
  h.routes.set("POST /api/topics/ch:9/read", { status: 500 });
  h.store.markSeen("9", 1);
  await h.flush();
  h.routes.set("POST /api/topics/ch:9/read", { status: 200, body: {} });
  const n = h.posts().length;
  h.store.markSeen("9", 2);
  await h.flush();
  assert.equal(h.posts().length, n + 1);
  // 数字でない会話は手元だけ進めて送らない
  const m = h.posts().length;
  assert.equal(h.store.markSeen("cc:1", 4), true);
  await h.flush();
  assert.equal(h.posts().length, m);
  assert.equal(h.store.get().seen["cc:1"], 4);
});

test("n-store: topics の応答の reads を取り込み、手元が進んでいる会話を送る", async () => {
  const h = harness();
  // 手元で進めたが送れなかった（500）会話 2 と右腕 9、送れた会話 3
  h.routes.set("POST /api/topics/ch:2/read", { status: 500 });
  h.routes.set("POST /api/topics/ch:9/read", { status: 500 });
  h.store.markSeen("2", 8);
  h.store.markSeen("9", 4);
  h.store.markSeen("3", 6);
  h.store.markSeen("4", 6);
  h.routes.set("POST /api/topics/ch:12/read", { status: 500 });
  h.store.markSeen("12", 6);
  await h.flush();
  h.routes.delete("POST /api/topics/ch:12/read");
  h.routes.delete("POST /api/topics/ch:2/read");
  h.routes.delete("POST /api/topics/ch:9/read");
  const n = h.posts().length;
  assert.equal(n, 5);
  h.routes.set("/api/topics", {
    status: 200,
    body: topicsBody({
      topics: [{ id: "ch:1" }, { id: "ch:2" }, { id: "ch:3" }, { id: "cc:4" }, { id: "cc:12" }],
      rightHands: [{ id: "ch:9" }],
      reads: { "1": 5, "2": 3, "3": 1, "4": 2, "9": 1, "10": 7, "11": "8" },
    }),
  });
  h.store.need(["topics"]);
  await h.flush();
  // 取り込む（下げない・数でない値は捨てる）
  assert.deepEqual(h.store.get().seen, { "1": 5, "2": 8, "3": 6, "4": 6, "9": 4, "10": 7, "12": 6 });
  // 送る: 手元がサーバーより進んでいて、200 が返った値よりも進んでいる話題と右腕（cc: は送らない。3 は 200 済み）
  assert.deepEqual(
    h
      .posts()
      .slice(n)
      .map((c) => [c.path, JSON.parse(c.init.body!)]),
    [
      ["/api/topics/ch:2/read", { lastId: 8 }],
      ["/api/topics/ch:9/read", { lastId: 4 }],
    ],
  );
  // reads が無い応答は何も変えない
  let seenCalls = 0;
  h.store.subscribe("seen", () => seenCalls++);
  const seen = h.store.get().seen;
  h.routes.set("/api/topics", { status: 200, body: topicsBody({ topics: [{ id: "ch:2" }], reads: null }) });
  await h.advance(30000);
  assert.equal(h.store.get().seen, seen);
  assert.equal(seenCalls, 0);
});

// ===== 書く操作 =====

test("n-store: pin はすぐ手元を変え、409 pin_limit で元に戻す。読んでいる最中の topics の応答は pins を上書きしない", async () => {
  const h = harness();
  h.routes.set("/api/topics", { status: 200, body: topicsBody({ topics: [{ id: "ch:1" }, { id: "ch:2" }, { id: "ch:3" }], rightHands: [{ id: "ch:9" }], pins: ["1"], handPins: [] }) });
  h.store.need(["topics"]);
  await h.flush();
  // 先に変える → 409 で戻す
  const d = deferred();
  h.routes.set("POST /api/topics/ch:2/pin", () => d.promise);
  const p = h.store.pin("2", true);
  assert.deepEqual(h.store.get().topics.pins, ["1", "2"]);
  assert.deepEqual(h.store.get().pending, { "pin:2": true });
  assert.deepEqual(JSON.parse(h.posts()[0]!.init.body!), { on: true });
  d.resolve({ status: 409, body: { error: "pin_limit", max: 4 } });
  const err = await rejected(p);
  assert.equal(err.code, "pin_limit");
  assert.equal(err.data.max, 4);
  assert.deepEqual(h.store.get().topics.pins, ["1"]);
  assert.deepEqual(h.store.get().pending, {});
  // 404 でも戻す。外すのも先に
  h.routes.set("POST /api/topics/ch:1/pin", { status: 404 });
  const q = h.store.pin("1", false);
  assert.deepEqual(h.store.get().topics.pins, []);
  await rejected(q);
  assert.deepEqual(h.store.get().topics.pins, ["1"]);
  // 右腕は handPins（pins は変えない）。成功したら応答の値を取り込む
  const hd = deferred();
  h.routes.set("POST /api/topics/ch:9/pin", () => hd.promise);
  const r = h.store.pin("9", true);
  assert.deepEqual(h.store.get().topics.handPins, ["9"]);
  assert.deepEqual(h.store.get().topics.pins, ["1"]);
  hd.resolve({ status: 200, body: { pins: ["1"], pinMax: 5, handPins: ["9"] } });
  await r;
  assert.equal(h.store.get().topics.pinMax, 5);
  // 応答の形が違う鍵は取り込まない
  h.routes.set("POST /api/topics/ch:3/pin", { status: 200, body: { pins: "x", pinMax: "4", handPins: null } });
  await h.store.pin("3", true);
  assert.deepEqual(h.store.get().topics.pins, ["1", "3"]);
  assert.equal(h.store.get().topics.pinMax, 5);
  assert.deepEqual(h.store.get().topics.handPins, ["9"]);
  // 読んでいる最中の topics の応答は pins・pinMax・handPins を上書きしない（ほかの鍵は取り込む）
  await h.advance(30000);
  assert.deepEqual(h.times("/api/topics"), [0, 2000]);
  const td = deferred();
  h.routes.set("/api/topics", () => td.promise);
  await h.advance(2000);
  assert.deepEqual(h.times("/api/topics"), [0, 2000, 32000]);
  h.routes.set("POST /api/topics/ch:2/pin", { status: 200, body: { pins: ["1", "2"], pinMax: 5, handPins: ["9"] } });
  await h.store.pin("2", true);
  assert.deepEqual(h.store.get().topics.pins, ["1", "2"]);
  td.resolve({ status: 200, body: topicsBody({ turns: 2, topics: [{ id: "ch:1" }], rightHands: [{ id: "ch:9" }], pins: ["1"], pinMax: 4, handPins: [] }) });
  await h.flush();
  const after = h.store.get().topics;
  assert.deepEqual([after.pins, after.pinMax, after.handPins, after.turns], [["1", "2"], 5, ["9"], 2]);
  // ピンの操作の無かった読みは、応答の pins を取り込む（pin の後の読み直しが 2 秒空けて来る）
  h.routes.set("/api/topics", { status: 200, body: topicsBody({ topics: [{ id: "ch:3" }], rightHands: [{ id: "ch:9" }], pins: ["3"], pinMax: 4, handPins: [] }) });
  await h.advance(2000);
  assert.deepEqual(h.times("/api/topics").slice(-1), [34000]);
  assert.deepEqual(h.store.get().topics.pins, ["3"]);
  // 失敗で戻す
  const fd = deferred();
  h.routes.set("POST /api/topics/ch:1/pin", () => fd.promise);
  const f = h.store.pin("1", true);
  assert.deepEqual(h.store.get().topics.pins, ["3", "1"]);
  fd.resolve({ status: 409, body: { error: "pin_limit" } });
  await rejected(f);
  assert.deepEqual(h.store.get().topics.pins, ["3"]);
  // 操作の後に始まった読みの値は、失敗でも古い値で戻さない
  const gd = deferred();
  h.routes.set("POST /api/topics/ch:1/pin", () => gd.promise);
  const g = h.store.pin("1", true);
  h.routes.set("/api/topics", { status: 200, body: topicsBody({ topics: [{ id: "ch:3" }], rightHands: [{ id: "ch:9" }], pins: ["3", "5"], pinMax: 4, handPins: [] }) });
  await h.advance(2000);
  await h.store.refresh("topics");
  assert.deepEqual(h.store.get().topics.pins, ["3", "5"]);
  gd.resolve({ status: 409, body: { error: "pin_limit" } });
  await rejected(g);
  assert.deepEqual(h.store.get().topics.pins, ["3", "5"]);
  // 留めている物をもう一度留めても重ねない（手元は変えずに送る）
  h.routes.set("POST /api/topics/ch:3/pin", { status: 200, body: { pins: ["3", "5"], pinMax: 4, handPins: [] } });
  const pinsNow = h.store.get().topics.pins;
  const again = h.store.pin("3", true);
  assert.equal(h.store.get().topics.pins, pinsNow);
  await again;
  assert.deepEqual(h.store.get().topics.pins, ["3", "5"]);
  // 手元を変えなかった pin でも、読んでいる最中の応答は通った後の pins を上書きしない
  const rdReads = h.count("/api/topics");
  const rd = deferred();
  h.routes.set("/api/topics", () => rd.promise);
  await h.advance(2000);
  void h.store.refresh("topics");
  await h.flush();
  // 1 つだけ読んでいる最中（応答は rd を待つ）
  assert.equal(h.count("/api/topics"), rdReads + 1);
  h.routes.set("POST /api/topics/ch:5/pin", { status: 200, body: { pins: ["3", "5", "7"], pinMax: 4, handPins: [] } });
  await h.store.pin("5", true);
  rd.resolve({ status: 200, body: topicsBody({ topics: [{ id: "ch:3" }], rightHands: [{ id: "ch:9" }], pins: ["3"], pinMax: 4, handPins: [] }) });
  await h.flush();
  assert.deepEqual(h.store.get().topics.pins, ["3", "5", "7"]);
  // 応答より先に、読んでいる最中の topics が返っても、先に変えた手元を上書きしない
  const rd2Reads = h.count("/api/topics");
  const rd2 = deferred();
  h.routes.set("/api/topics", () => rd2.promise);
  await h.advance(2000);
  void h.store.refresh("topics");
  await h.flush();
  // 1 つだけ読んでいる最中（応答は rd2 を待つ）
  assert.equal(h.count("/api/topics"), rd2Reads + 1);
  const pd = deferred();
  h.routes.set("POST /api/topics/ch:7/pin", () => pd.promise);
  const off7 = h.store.pin("7", false);
  assert.deepEqual(h.store.get().topics.pins, ["3", "5"]);
  rd2.resolve({ status: 200, body: topicsBody({ topics: [{ id: "ch:3" }], rightHands: [{ id: "ch:9" }], pins: ["3", "5", "7"], pinMax: 4, handPins: [] }) });
  await h.flush();
  assert.deepEqual(h.store.get().topics.pins, ["3", "5"]);
  pd.resolve({ status: 200, body: { pins: ["3", "5"], pinMax: 4, handPins: [] } });
  await off7;
  // まだ一覧を読んでいなければ手元は変えずに送る
  const h2 = harness();
  await h2.store.pin("4", true);
  assert.equal(h2.store.get().topics, null);
  assert.deepEqual(h2.paths(), ["/api/topics/ch:4/pin"]);
});

test("n-store: taskDone・reminderCancel はすぐ行を外し、失敗で戻す", async () => {
  const h = harness();
  h.routes.set("/api/tasks", { status: 200, body: { tasks: [{ id: 1 }, { id: 2 }], counts: {} } });
  h.routes.set("/api/tasks?status=done", { status: 200, body: { tasks: [{ id: 5 }] } });
  h.routes.set("/api/reminders", { status: 200, body: { reminders: [{ id: 3 }, { id: 4 }] } });
  h.store.need(["tasks", "tasks:done", "reminders"]);
  await h.flush();
  const list = h.store.get().tasks;
  const d = deferred();
  h.routes.set("POST /api/tasks/1/complete", () => d.promise);
  const p = h.store.taskDone(1);
  assert.deepEqual(h.store.get().tasks, [{ id: 2 }]);
  d.resolve({ status: 500 });
  await rejected(p);
  assert.equal(h.store.get().tasks, list);
  const r = deferred();
  h.routes.set("POST /api/reminders/4/cancel", () => r.promise);
  const q = h.store.reminderCancel("4");
  assert.deepEqual(h.store.get().reminders, [{ id: 3 }]);
  r.resolve({ status: 404 });
  await rejected(q);
  assert.deepEqual(h.store.get().reminders, [{ id: 3 }, { id: 4 }]);
  // 成功したら外したまま、通った後に読む（tasks・reminders・tasks:done）
  const n = h.calls.length;
  const ok = deferred();
  h.routes.set("POST /api/tasks/2/complete", () => ok.promise);
  const done = h.store.taskDone("2");
  assert.deepEqual(h.store.get().tasks, [{ id: 1 }]);
  h.routes.set("/api/tasks", { status: 200, body: { tasks: [{ id: 1 }], counts: {} } });
  ok.resolve({ status: 200, body: {} });
  await done;
  assert.deepEqual(h.store.get().tasks, [{ id: 1 }]);
  await h.flush();
  assert.deepEqual(
    h.calls
      .slice(n)
      .map((c) => c.path)
      .sort(),
    ["/api/reminders", "/api/tasks", "/api/tasks/2/complete", "/api/tasks?status=done"],
  );
  // taskReopen は doneTasks から
  const o = deferred();
  h.routes.set("POST /api/tasks/5/reopen", () => o.promise);
  const reopen = h.store.taskReopen(5);
  assert.deepEqual(h.store.get().doneTasks, []);
  o.resolve({ status: 500 });
  await rejected(reopen);
  assert.deepEqual(h.store.get().doneTasks, [{ id: 5 }]);
  // 一覧に無い id は手元を変えずに送る。数字でない id は送らない
  const m = h.calls.length;
  await h.store.taskDone(77);
  assert.deepEqual(h.store.get().tasks, [{ id: 1 }]);
  assert.equal((await rejected(h.store.taskDone(1.5))).code, "bad_id");
  assert.equal((await rejected(h.store.reminderCancel("1/../x"))).code, "bad_id");
  assert.equal(h.posts().filter((c) => h.calls.indexOf(c) >= m).length, 1);
  // 失敗の前に一覧を読み直していたら、古い値で戻さない
  const h2 = harness();
  h2.routes.set("/api/tasks", { status: 200, body: { tasks: [{ id: 1 }, { id: 2 }], counts: {} } });
  h2.store.need(["tasks"]);
  await h2.flush();
  const e = deferred();
  h2.routes.set("POST /api/tasks/1/complete", () => e.promise);
  const z = h2.store.taskDone(1);
  h2.routes.set("/api/tasks", { status: 200, body: { tasks: [{ id: 1 }, { id: 2 }, { id: 3 }], counts: {} } });
  await h2.advance(60000);
  e.resolve({ status: 500 });
  await rejected(z);
  assert.deepEqual(h2.store.get().tasks, [{ id: 1 }, { id: 2 }, { id: 3 }]);
});

test("n-store: 押している間（pending）の同じ操作は 2 度送らない", async () => {
  const h = harness();
  const d = deferred();
  h.routes.set("POST /api/sessions/5/wait", () => d.promise);
  const pend: Obj[] = [];
  h.store.subscribe("pending", () => pend.push(h.store.get().pending));
  const a = h.store.wait("5");
  const b = h.store.wait("5");
  assert.equal(a, b);
  assert.equal(h.posts().length, 1);
  assert.deepEqual(h.store.get().pending, { "wait:5": true });
  // 別の鍵は送る
  await h.store.wait("6");
  assert.equal(h.posts().length, 2);
  d.resolve({ status: 200, body: { ok: 1 } });
  assert.deepEqual(await a, { ok: 1 });
  assert.deepEqual(h.store.get().pending, {});
  assert.deepEqual(pend, [{ "wait:5": true }, { "wait:5": true, "wait:6": true }, { "wait:5": true }, {}]);
  // 終わった後はまた送る
  await h.store.wait("5");
  assert.equal(h.posts().length, 3);
  // 失敗でも消える
  h.routes.set("POST /api/sessions/5/wait", { status: 500 });
  await rejected(h.store.wait("5"));
  assert.deepEqual(h.store.get().pending, {});
  // permit と answer は同じ鍵（permit:<pid>）、close と closeConfirm も同じ鍵、taskDone と taskReopen も同じ鍵
  for (const [first, second, path, key] of [
    [() => h.store.permit("5", 7, "allow", "h"), () => h.store.answer("5", 7, "h", {}), "/api/cc/permissions/7/allow", "permit:7"],
    [() => h.store.close("5"), () => h.store.closeConfirm("5", []), "/api/sessions/5/close", "close:5"],
    [() => h.store.taskDone(3), () => h.store.taskReopen(3), "/api/tasks/3/complete", "task:3"],
    [() => h.store.reminderSkip(4), () => h.store.reminderCancel(4), "/api/reminders/4/skip", "rem:4"],
  ] as Array<[() => Promise<unknown>, () => Promise<unknown>, string, string]>) {
    const hold = deferred();
    h.routes.set("POST " + path, () => hold.promise);
    const n = h.posts().length;
    const x = first();
    assert.deepEqual(Object.keys(h.store.get().pending), [key]);
    const y = second();
    assert.equal(x, y, key);
    assert.equal(h.posts().length, n + 1, key);
    assert.equal(h.posts()[n]!.path, path, key);
    hold.resolve({ status: 200, body: {} });
    await x;
    assert.deepEqual(h.store.get().pending, {}, key);
  }
});

// ===== 書く操作の道（docs/plan/web-ui-home.md §4.4 の P3） =====

test("n-store: 書く操作は決めた道・body・pending の鍵で送り、通った後に決めた種類を読む", async () => {
  const kinds = ["status", "topics", "running", "turns:5", "tasks", "tasks:done", "reminders", "github"];
  const cases: Array<[string, (s: Store) => Promise<unknown>, string, unknown, string, string[]]> = [
    ["resume", (s) => s.resume("5"), "/api/channels/5/continue", {}, "resume:5", ["/api/running", "turns", "/api/topics"]],
    ["moveAnswer accept", (s) => s.moveAnswer("5", 12, "accept"), "/api/topics/moves/12/accept", {}, "move:12", ["turns", "/api/topics"]],
    ["moveAnswer keep", (s) => s.moveAnswer("5", "12", "keep"), "/api/topics/moves/12/keep", {}, "move:12", ["turns", "/api/topics"]],
    ["close", (s) => s.close("5"), "/api/sessions/5/close", {}, "close:5", ["turns", "/api/topics"]],
    ["closeConfirm", (s) => s.closeConfirm("5", ["a"]), "/api/sessions/5/close/confirm", { selected: ["a"] }, "close:5", ["turns", "/api/topics"]],
    ["wait", (s) => s.wait("5"), "/api/sessions/5/wait", {}, "wait:5", ["turns", "/api/topics"]],
    ["renew", (s) => s.renew("5"), "/api/channels/5/renew", {}, "renew:5", ["turns", "/api/topics"]],
    ["pin", (s) => s.pin("5", false), "/api/topics/ch:5/pin", { on: false }, "pin:5", ["/api/topics"]],
    ["place", (s) => s.place("5", "p2"), "/api/topics/ch:5/place", { place: "p2" }, "place:5", ["/api/topics", "turns"]],
    ["mode", (s) => s.mode("5", "plan"), "/api/topics/ch:5/mode", { mode: "plan" }, "mode:5", ["/api/topics", "turns"]],
    ["start", (s) => s.start({ place: "p1", text: "t" }), "/api/topics", { place: "p1", text: "t" }, "start", ["/api/topics"]],
    ["taskDone", (s) => s.taskDone(3), "/api/tasks/3/complete", {}, "task:3", ["/api/tasks", "/api/reminders", "/api/tasks?status=done"]],
    ["taskReopen", (s) => s.taskReopen(3), "/api/tasks/3/reopen", {}, "task:3", ["/api/tasks", "/api/tasks?status=done"]],
    ["reminderSkip", (s) => s.reminderSkip(4), "/api/reminders/4/skip", {}, "rem:4", ["/api/reminders"]],
    ["reminderCancel", (s) => s.reminderCancel(4), "/api/reminders/4/cancel", {}, "rem:4", ["/api/reminders"]],
    ["githubAct", (s) => s.githubAct(6), "/api/github/6/act", {}, "gh:6", ["/api/github?last=50", "/api/topics"]],
  ];
  for (const [name, call, path, body, key, reads] of cases) {
    const h = harness();
    h.routes.set("/api/status", { status: 200, body: { stopping: false, github: { enabled: true } } });
    await loaded5(h, kinds);
    await h.advance(3000);
    const n = h.calls.length;
    const hold = deferred();
    h.routes.set("POST " + path, () => hold.promise);
    const p = call(h.store);
    assert.deepEqual(h.store.get().pending, { [key]: true }, name);
    hold.resolve({ status: 200, body: { done: name } });
    assert.deepEqual(await p, { done: name }, name);
    await h.flush();
    const after = h.calls.slice(n);
    assert.equal(after[0]!.path, path, name);
    assert.equal(after[0]!.init.method, "POST", name);
    assert.deepEqual(JSON.parse(after[0]!.init.body!), body, name);
    const want = reads.map((r) => (r === "turns" ? "/api/channels/5/turns?after=2&limit=50" : r)).sort();
    assert.deepEqual(after.slice(1).map((c) => c.path).sort(), want, name);
    assert.ok(after.every((c) => c.at === h.now()), name);
  }
  // 数字でない id・決めていない答えは送らない
  const h = harness();
  const errs = await Promise.all(
    [
    h.store.resume("a"),
    h.store.moveAnswer("5", 1, "drop"),
    h.store.moveAnswer("5", "x", "keep"),
    h.store.close("1".repeat(26)),
    h.store.closeConfirm(null, []),
    h.store.wait(undefined),
    h.store.renew("5 "),
    h.store.pin("ch:5", true),
    h.store.place("-1", "p"),
    h.store.mode(5.5, "m"),
    h.store.reminderSkip("x"),
    h.store.githubAct(""),
    ].map(rejected),
  );
  for (const err of errs) {
    assert.equal(err.status, 0);
    assert.ok(err.code === "bad_id" || err.code === "bad_arg");
    assert.equal(err.data, null);
  }
  assert.equal(h.calls.length, 0);
  // 25 桁までは送る・数は字に直す
  await h.store.wait("1".repeat(25));
  await h.store.wait(42);
  assert.deepEqual(h.paths(), ["/api/sessions/" + "1".repeat(25) + "/wait", "/api/sessions/42/wait"]);
});

// ===== 一覧の取り込み・前の行・止める =====

test("n-store: 一覧は決めた道で読み、形の違う値は空にする", async () => {
  const h = harness();
  h.routes.set("/api/status", { status: 200, body: { stopping: false, github: { enabled: true }, timeZone: "Asia/Tokyo" } });
  h.routes.set("/api/tasks", { status: 200, body: { tasks: [{ id: 1 }], counts: { open: 1 } } });
  h.routes.set("/api/tasks?status=done", { status: 200, body: { tasks: [{ id: 2 }] } });
  h.routes.set("/api/reminders", { status: 200, body: { reminders: [{ id: 3 }] } });
  h.routes.set("/api/notices?last=50", { status: 200, body: { notices: [{ at: "x" }], recent24h: 4 } });
  h.routes.set("/api/github?last=50", { status: 200, body: { status: { a: 1 }, notifications: [{ id: 5 }], handoff: 1 } });
  h.store.need(["status", "today", "tasks", "tasks:done", "reminders", "notices", "github"]);
  await h.flush();
  const s = h.store.get();
  assert.deepEqual(
    [s.status, s.today, s.tasks, s.taskCounts, s.doneTasks, s.reminders, s.notices, s.recent24h, s.github],
    [
      { stopping: false, github: { enabled: true }, timeZone: "Asia/Tokyo" },
      "2026-11-28",
      [{ id: 1 }],
      { open: 1 },
      [{ id: 2 }],
      [{ id: 3 }],
      [{ at: "x" }],
      4,
      { status: { a: 1 }, notifications: [{ id: 5 }], handoff: true },
    ],
  );
  // 配列でない値（字・object）も空にする
  h.routes.set("/api/tasks", { status: 200, body: { tasks: "x", counts: "y" } });
  h.routes.set("/api/reminders", { status: 200, body: { reminders: { id: 3 } } });
  await h.store.refresh("tasks");
  await h.store.refresh("reminders");
  assert.deepEqual([h.store.get().tasks, h.store.get().taskCounts, h.store.get().reminders], [[], null, []]);
  for (const path of ["/api/tasks", "/api/tasks?status=done", "/api/reminders", "/api/notices?last=50", "/api/github?last=50"]) h.routes.set(path, { status: 200, body: {} });
  for (const kind of ["tasks", "tasks:done", "reminders", "notices", "github"]) await h.store.refresh(kind);
  const e = h.store.get();
  assert.deepEqual(
    [e.tasks, e.taskCounts, e.doneTasks, e.reminders, e.notices, e.recent24h, e.github],
    [[], null, [], [], [], 0, { status: null, notifications: [], handoff: false }],
  );
  // 日付は YYYY-MM-DD の形だけ取り込む
  for (const [date, want] of [
    ["2026-11-29", "2026-11-29"],
    ["2026-11-29T00:00", "2026-11-29"],
    [20261129, "2026-11-29"],
    ["2026-1-30", "2026-11-29"],
    ["x2026-11-30", "2026-11-29"],
  ] as Array<[unknown, string]>) {
    h.routes.set("/api/usage?last=1", { status: 200, body: { date } });
    await h.store.refresh("today");
    assert.equal(h.store.get().today, want, String(date));
  }
});

test("n-store: older は最初の行の前を 50 件足し、hasMore は応答の hasMore", async () => {
  const h = harness();
  const base = "/api/channels/5/turns?";
  h.routes.set(base + "limit=50", { status: 200, body: { turns: rows(51, 50) } });
  h.store.need(["turns:5"]);
  await h.flush();
  const d = deferred();
  h.routes.set(base + "before=51&limit=50", () => d.promise);
  const p = h.store.older("5");
  // 読んでいる最中は 2 つ目を送らない
  assert.equal(h.store.older("5"), p);
  d.resolve({ status: 200, body: { turns: rows(1, 50), hasMore: true } });
  await p;
  let t = h.store.get().turns["5"];
  assert.equal(t.turns.length, 100);
  assert.equal(t.turns[0].id, 1);
  assert.equal(t.hasMore, true);
  h.routes.set(base + "before=1&limit=50", { status: 200, body: { turns: [], hasMore: "yes" } });
  await h.store.older("5");
  t = h.store.get().turns["5"];
  assert.equal(t.hasMore, false);
  // hasMore が無い・読んでいない会話は読まない
  await h.store.older("5");
  await h.store.older("6");
  assert.equal(h.countStart(base + "before="), 2);
  // 前の行と同じ id が返っても、今の行を残す
  const h3 = harness();
  h3.routes.set(base + "limit=50", { status: 200, body: { turns: rows(51, 50) } });
  h3.store.need(["turns:5"]);
  await h3.flush();
  h3.routes.set(base + "before=51&limit=50", { status: 200, body: { turns: [{ id: 50, kind: "agent" }, { id: 51, kind: "old" }], hasMore: false } });
  await h3.store.older("5");
  assert.deepEqual(h3.store.get().turns["5"].turns.slice(0, 2), [{ id: 50, kind: "agent" }, { id: 51, kind: "agent" }]);
  // 失敗しても reject しない
  const h2 = harness();
  h2.routes.set(base + "limit=50", { status: 200, body: { turns: rows(51, 50) } });
  h2.store.need(["turns:5"]);
  await h2.flush();
  h2.routes.set(base + "before=51&limit=50", "throw");
  await h2.store.older("5");
  assert.equal(h2.store.get().turns["5"].turns.length, 50);
  assert.equal(h2.store.get().conn, "offline");
});

test("n-store: stop の後は予約が無く、何も読まない", async () => {
  const h = harness();
  h.routes.set("/api/running", { status: 200, body: { turns: [run("5")] } });
  await loaded5(h, ["status", "running", "turns:5", "tasks"]);
  h.routes.set("/api/running", { status: 200, body: { turns: [] } });
  const d = deferred();
  h.routes.set("/api/tasks", () => d.promise);
  await h.advance(1000);
  void h.store.refresh("tasks");
  h.store.stop();
  assert.equal(h.jobs(), 0);
  const n = h.calls.length;
  d.resolve({ status: 200, body: { tasks: [], counts: {} } });
  h.store.need(["status", "topics"]);
  h.store.wake();
  void h.store.refresh("status");
  await h.advance(600000);
  assert.equal(h.calls.length, n);
  assert.equal(h.jobs(), 0);
});

// ===== レビューの後の直し（#553） =====

test("n-store: 再起動中は need に status が無くても status だけを 3 秒おきに読み、戻ったら読み続けない", async () => {
  const h = harness();
  h.store.need(["topics", "running"]);
  await h.flush();
  h.routes.set("POST /api/channels/5/messages", { status: 503, body: { error: "stopping" } });
  h.routes.set("/api/status", { status: 200, body: { stopping: true } });
  await rejected(h.store.send("5", "hi"));
  assert.equal(h.store.get().conn, "restarting");
  const n = h.calls.length;
  await h.advance(9000);
  assert.deepEqual(h.times("/api/status"), [3000, 6000, 9000]);
  assert.equal(h.calls.length, n + 3);
  // wake・refresh でも status だけ
  h.store.wake();
  void h.store.refresh("topics");
  await h.flush();
  assert.deepEqual(h.calls.slice(n).map((c) => c.path), ["/api/status", "/api/status", "/api/status", "/api/status"]);
  // 隠れている間は読まない
  h.show(false);
  await h.advance(30000);
  assert.equal(h.count("/api/status"), 4);
  h.show(true);
  h.store.wake();
  await h.flush();
  assert.equal(h.count("/api/status"), 5);
  // 戻ったら ok にし、need の種類を読み、その後は need に無い status を読まない
  h.routes.set("/api/status", { status: 200, body: { stopping: false } });
  await h.advance(3000);
  assert.equal(h.store.get().conn, "ok");
  const back = h.calls.length;
  assert.deepEqual(h.calls.slice(back - 3).map((c) => c.path).sort(), ["/api/running", "/api/status", "/api/topics"]);
  await h.advance(60000);
  assert.equal(h.count("/api/status"), 6);
  // need に在った status を再起動中に need から外しても、確かめは止まらない
  const h2 = harness();
  h2.store.need(["status", "tasks"]);
  await h2.flush();
  h2.routes.set("POST /api/sessions/5/wait", { status: 503, body: { error: "stopping" } });
  h2.routes.set("/api/status", { status: 200, body: { stopping: true } });
  await rejected(h2.store.wait("5"));
  h2.store.need(["tasks"]);
  await h2.advance(9000);
  assert.deepEqual(h2.times("/api/status"), [0, 3000, 6000, 9000]);
  assert.equal(h2.count("/api/tasks"), 1);
});

test("n-store: 書く操作がだめだった時も、その種類を読み直し、サーバーの値に合わせる", async () => {
  // S1: 最中の読み直しで既に外れていたら、409 の後に戻しても、読み直しでサーバーの値になる
  const h = harness();
  h.routes.set("/api/tasks", { status: 200, body: { tasks: [{ id: 1 }, { id: 2 }], counts: {} } });
  h.store.need(["tasks", "reminders", "tasks:done"]);
  await h.flush();
  const d = deferred();
  h.routes.set("POST /api/tasks/1/complete", () => d.promise);
  const p = h.store.taskDone(1);
  h.routes.set("/api/tasks", { status: 200, body: { tasks: [{ id: 2 }], counts: {} } });
  await h.store.refresh("tasks");
  assert.deepEqual(h.store.get().tasks, [{ id: 2 }]);
  const n = h.calls.length;
  d.resolve({ status: 409, body: { error: "stale" } });
  await rejected(p);
  await h.flush();
  // 直後に kinds（tasks・reminders・tasks:done）を 1 回ずつ読む
  assert.deepEqual(h.calls.slice(n).map((c) => c.path).sort(), ["/api/reminders", "/api/tasks", "/api/tasks?status=done"]);
  assert.deepEqual(h.store.get().tasks, [{ id: 2 }]);
  // reminderCancel も同じ道
  h.routes.set("/api/reminders", { status: 200, body: { reminders: [{ id: 3 }, { id: 4 }] } });
  await h.store.refresh("reminders");
  h.routes.set("POST /api/reminders/4/cancel", { status: 500 });
  h.routes.set("/api/reminders", { status: 200, body: { reminders: [{ id: 3 }] } });
  const m = h.calls.length;
  await rejected(h.store.reminderCancel(4));
  await h.flush();
  assert.deepEqual(h.calls.slice(m).map((c) => c.path), ["/api/reminders/4/cancel", "/api/reminders"]);
  assert.deepEqual(h.store.get().reminders, [{ id: 3 }]);
  // S2: ピンの POST が通信の失敗（サーバーでは留まった）でも、読んでいる最中の応答の pins を取り込む
  const h2 = harness();
  h2.routes.set("/api/topics", { status: 200, body: topicsBody({ topics: [{ id: "ch:5" }], pins: [] }) });
  h2.store.need(["topics"]);
  await h2.flush();
  await h2.advance(2000);
  const pd = deferred();
  h2.routes.set("POST /api/topics/ch:5/pin", () => pd.promise);
  const pin = h2.store.pin("5", true);
  const td = deferred();
  h2.routes.set("/api/topics", () => td.promise);
  void h2.store.refresh("topics");
  await h2.flush();
  pd.resolve("throw");
  await rejected(pin);
  assert.deepEqual(h2.store.get().topics.pins, []);
  td.resolve({ status: 200, body: topicsBody({ topics: [{ id: "ch:5" }], pins: ["5"] }) });
  await h2.flush();
  assert.deepEqual(h2.store.get().topics.pins, ["5"]);
});

test("n-store: 購読者は種類ごとに、最初の読み・先に変えた手元・戻した手元・応答の取り込みで呼ばれる", async () => {
  const h = harness();
  const got: Record<string, number> = {};
  for (const kind of ["today", "running", "tasks", "tasks:done", "reminders", "notices", "github", "seen", "topics"]) {
    h.store.subscribe(kind, () => {
      got[kind] = (got[kind] ?? 0) + 1;
    });
  }
  h.routes.set("/api/status", { status: 200, body: { stopping: false, github: { enabled: true } } });
  h.routes.set("/api/running", { status: 200, body: { turns: [run("7")] } });
  h.routes.set("/api/tasks", { status: 200, body: { tasks: [{ id: 1 }], counts: {} } });
  h.routes.set("/api/reminders", { status: 200, body: { reminders: [{ id: 2 }] } });
  h.routes.set("/api/topics", { status: 200, body: topicsBody({ topics: [{ id: "ch:5" }], reads: { "5": 3 } }) });
  h.store.need(["status", "today", "running", "tasks", "tasks:done", "reminders", "notices", "github", "topics"]);
  await h.flush();
  assert.deepEqual({ ...got }, { today: 1, running: 1, tasks: 1, "tasks:done": 1, reminders: 1, notices: 1, github: 1, seen: 1, topics: 1 });
  // 既読の応答の取り込み（lastReadId が手元より大きい）
  h.routes.set("POST /api/topics/ch:6/read", { status: 200, body: { lastReadId: 9 } });
  h.store.markSeen("6", 4);
  await h.flush();
  assert.equal(got.seen, 3);
  // 先に外す → だめで戻す（tasks・reminders）
  for (const [call, path, kind] of [
    [() => h.store.taskDone(1), "POST /api/tasks/1/complete", "tasks"],
    [() => h.store.reminderCancel(2), "POST /api/reminders/2/cancel", "reminders"],
  ] as Array<[() => Promise<unknown>, string, string]>) {
    const d = deferred();
    h.routes.set(path, () => d.promise);
    const before = got[kind]!;
    const p = call();
    assert.equal(got[kind], before + 1, kind);
    d.resolve({ status: 500 });
    await rejected(p);
    assert.equal(got[kind], before + 2, kind);
    await h.flush();
  }
  // ピン: 先の変更・戻し・応答の取り込み
  await h.advance(2000);
  const t0 = got.topics!;
  const d = deferred();
  h.routes.set("POST /api/topics/ch:5/pin", () => d.promise);
  const p = h.store.pin("5", true);
  assert.equal(got.topics, t0 + 1);
  d.resolve({ status: 409, body: { error: "pin_limit" } });
  await rejected(p);
  assert.equal(got.topics, t0 + 2);
  await h.advance(2000);
  const t1 = got.topics!;
  h.routes.set("POST /api/topics/ch:5/pin", { status: 200, body: { pins: ["5"], pinMax: 6, handPins: [] } });
  const q = h.store.pin("5", true);
  assert.equal(got.topics, t1 + 1);
  await q;
  // 応答の pinMax の取り込みで 1 回
  assert.equal(got.topics, t1 + 2);
  assert.equal(h.store.get().topics.pinMax, 6);
});

test("n-store: 401 の後に通信の失敗が届いても auth のまま、wake しても読まない", async () => {
  const h = harness();
  const a = deferred();
  const b = deferred();
  h.routes.set("/api/tasks", () => a.promise);
  h.routes.set("/api/reminders", () => b.promise);
  h.store.need(["tasks", "reminders"]);
  await h.flush();
  a.resolve({ status: 401 });
  await h.flush();
  b.resolve("throw");
  await h.flush();
  assert.equal(h.store.get().conn, "auth");
  h.store.wake();
  await h.advance(60000);
  assert.equal(h.calls.length, 2);
  // auth の間は既読を送らない（手元だけ進める）。人が押した操作は送る
  assert.equal(h.store.markSeen("5", 3), true);
  await h.flush();
  assert.equal(h.store.get().seen["5"], 3);
  assert.equal(h.posts().length, 0);
  await h.store.wait("5");
  assert.equal(h.posts().length, 1);
  // older も読まない
  const h2 = harness();
  h2.routes.set(TURNS5, { status: 200, body: { turns: rows(51, 50) } });
  h2.store.need(["turns:5"]);
  await h2.flush();
  h2.routes.set("POST /api/sessions/5/wait", { status: 401 });
  await rejected(h2.store.wait("5"));
  await h2.store.older("5");
  assert.equal(h2.countStart("/api/channels/5/turns?before="), 0);
});

test("n-store: 細かい振る舞い（hasMore・既読の送り直し・同じ会話の 2 つの send・押している間の行・読み直しの重なり）", async () => {
  // after の読みが 0 件でも hasMore は変えない
  const h = harness();
  h.routes.set(TURNS5, { status: 200, body: { turns: rows(1, 50) } });
  h.store.need(["turns:5"]);
  await h.flush();
  await h.advance(5000);
  assert.equal(h.paths().slice(-1)[0], "/api/channels/5/turns?after=50&limit=50");
  assert.equal(h.store.get().turns["5"].hasMore, true);
  // 既読の POST が通信の失敗・503・500 なら、次の markSeen でもう一度送る
  let id = 1;
  for (const reply of ["throw", { status: 503 }, { status: 500 }] as Reply[]) {
    h.routes.set("POST /api/topics/ch:8/read", reply);
    h.store.markSeen("8", id++);
    await h.flush();
    const n = h.posts().length;
    h.routes.delete("POST /api/topics/ch:8/read");
    h.store.markSeen("8", id++);
    await h.flush();
    assert.equal(h.posts().length, n + 1, JSON.stringify(reply));
  }
  // 同じ会話に 2 つ同時に送り、1 つ目だけ通ると、2 つ目の行は sending のまま
  const s2 = deferred();
  let first = true;
  h.routes.set("POST /api/channels/5/messages", () => {
    if (first) {
      first = false;
      return { status: 202, body: { turnId: 51 } };
    }
    return s2.promise;
  });
  const one = h.store.send("5", "a");
  const two = h.store.send("5", "b");
  await one;
  assert.deepEqual(h.store.get().sends["5"].map((r: Obj) => [r.text, r.state]), [["b", "sending"]]);
  s2.resolve({ status: 202, body: { turnId: 52 } });
  await two;
  assert.equal(h.store.get().sends["5"], undefined);
  // reminderSkip の最中は行を外さない（印だけ）
  const h2 = harness();
  h2.routes.set("/api/reminders", { status: 200, body: { reminders: [{ id: 1 }] } });
  h2.store.need(["reminders"]);
  await h2.flush();
  const sk = deferred();
  h2.routes.set("POST /api/reminders/1/skip", () => sk.promise);
  const skip = h2.store.reminderSkip(1);
  assert.deepEqual(h2.store.get().reminders, [{ id: 1 }]);
  assert.deepEqual(h2.store.get().pending, { "rem:1": true });
  sk.resolve({ status: 200, body: {} });
  await skip;
  // 予約が在る間の refresh は予約を外して今読む（読んでいる最中に予約の時刻が来ても重ねない）
  const h4 = harness();
  h4.store.need(["tasks"]);
  await h4.flush();
  await h4.advance(59000);
  const td = deferred();
  h4.routes.set("/api/tasks", () => td.promise);
  void h4.store.refresh("tasks");
  await h4.advance(2000);
  h4.routes.set("/api/tasks", { status: 200, body: { tasks: [], counts: {} } });
  td.resolve({ status: 200, body: { tasks: [], counts: {} } });
  await h4.flush();
  assert.deepEqual(h4.times("/api/tasks"), [0, 59000]);
  // 次の予約は読み終わり（61 秒）から 60 秒
  await h4.advance(59999);
  assert.deepEqual(h4.times("/api/tasks"), [0, 59000]);
  await h4.advance(1);
  assert.deepEqual(h4.times("/api/tasks"), [0, 59000, 121000]);
  // 既読の応答の lastReadId が有限の数でなければ取り込まない
  h4.routes.set("POST /api/topics/ch:4/read", { status: 200, body: { lastReadId: Infinity }, raw: true });
  h4.store.markSeen("4", 2);
  await h4.flush();
  assert.equal(h4.store.get().seen["4"], 2);
  // 読みの最中に refresh を 3 回 → 終わった後に 1 回だけ（計 2 回）
  const rd = deferred();
  h2.routes.set("/api/reminders", () => rd.promise);
  await h2.advance(60000);
  const before = h2.count("/api/reminders");
  void h2.store.refresh("reminders");
  void h2.store.refresh("reminders");
  void h2.store.refresh("reminders");
  h2.routes.set("/api/reminders", { status: 200, body: { reminders: [] } });
  rd.resolve({ status: 200, body: { reminders: [] } });
  await h2.flush();
  assert.equal(h2.count("/api/reminders"), before + 1);
  // abort の最中の同じ会話の abort は送らず同じ Promise
  const ab = deferred();
  h2.routes.set("POST /api/channels/5/turns/1/abort", () => ab.promise);
  const x = h2.store.abort("5", 1);
  const y = h2.store.abort("5", 2);
  assert.equal(x, y);
  assert.equal(h2.posts().filter((c) => c.path.includes("/abort")).length, 1);
  ab.resolve({ status: 200, body: {} });
  await x;
  // permit・answer が通ると topics を 1 回読む
  const h3 = harness();
  h3.store.need(["topics"]);
  await h3.flush();
  for (const call of [() => h3.store.permit("5", 7, "allow", "h"), () => h3.store.answer("5", 8, "h", {})]) {
    await h3.advance(2000);
    const n = h3.count("/api/topics");
    await call();
    assert.equal(h3.count("/api/topics"), n + 1);
  }
  // pin の on が真偽でなければ送らない
  const n = h3.posts().length;
  for (const on of ["yes", 1, undefined, null]) {
    assert.deepEqual(await rejected(h3.store.pin("5", on)), { status: 0, code: "bad_arg", data: null });
  }
  assert.equal(h3.posts().length, n);
});

test("n-store: 取り込みが投げても、同じ鍵でまた送れる", async () => {
  const h = harness();
  h.routes.set("/api/topics", { status: 200, body: topicsBody({ topics: [{ id: "ch:5" }] }) });
  h.store.need(["topics"]);
  await h.flush();
  // 応答の pins を読むと投げる object（pin の取り込みが投げる）
  const trap = Object.defineProperty({}, "pins", {
    get() {
      throw new Error("trap");
    },
  });
  h.routes.set("POST /api/topics/ch:5/pin", { status: 200, body: trap, raw: true });
  await rejected(h.store.pin("5", true));
  assert.deepEqual(h.store.get().pending, {});
  h.routes.set("POST /api/topics/ch:5/pin", { status: 200, body: { pins: ["5"], pinMax: 4, handPins: [] } });
  const n = h.posts().length;
  await h.store.pin("5", true);
  assert.equal(h.posts().length, n + 1);
});

test("n-store: 購読者が投げたら onError で知らせ、onError が投げても止めない", async () => {
  const errors: unknown[] = [];
  const boom = new Error("boom");
  const h = harness({
    onError: (err) => {
      errors.push(err);
      throw new Error("again");
    },
  });
  let calls = 0;
  h.store.subscribe("tasks", () => {
    calls++;
    throw boom;
  });
  h.store.need(["tasks"]);
  await h.flush();
  assert.deepEqual(errors, [boom]);
  assert.equal(calls, 1);
  assert.equal(h.store.get().fails.tasks ?? 0, 0);
  h.routes.set("/api/tasks", { status: 200, body: { tasks: [{ id: 1 }], counts: {} } });
  await h.advance(60000);
  assert.equal(errors.length, 2);
  assert.equal(h.jobs(), 1);
});

test("n-store: stop の後に届いた応答は状態を変えず、購読者も呼ばない", async () => {
  const h = harness();
  const d = deferred();
  h.routes.set("/api/tasks", () => d.promise);
  h.store.need(["tasks"]);
  await h.flush();
  let calls = 0;
  for (const kind of ["tasks", "pending", "sends:5", "conn"]) h.store.subscribe(kind, () => calls++);
  const state = h.store.get();
  const post = deferred();
  h.routes.set("POST /api/sessions/5/wait", () => post.promise);
  const w = h.store.wait("5");
  const c0 = calls;
  h.store.stop();
  d.resolve({ status: 200, body: { tasks: [{ id: 1 }], counts: {} } });
  post.resolve({ status: 200, body: { ok: 1 } });
  // 書く操作の Promise は応答のとおり
  assert.deepEqual(await w, { ok: 1 });
  await h.flush();
  assert.equal(calls, c0);
  assert.equal(h.store.get().tasks, state.tasks);
  assert.deepEqual(h.store.get().pending, { "wait:5": true });
  // 届いた失敗でも conn は変えない
  h.routes.set("POST /api/sessions/6/wait", "throw");
  h.routes.set("POST /api/sessions/7/wait", { status: 401 });
  await rejected(h.store.wait("6"));
  await rejected(h.store.wait("7"));
  assert.equal(h.store.get().conn, "ok");
  assert.equal(calls, c0);
  // 既読も進めず、前の行も読まない
  assert.equal(h.store.markSeen("5", 3), false);
  assert.deepEqual(h.store.get().seen, {});
  assert.equal(h.calls.filter((c) => c.path.includes("/read")).length, 0);
  const h2 = harness();
  h2.routes.set(TURNS5, { status: 200, body: { turns: rows(51, 50) } });
  h2.store.need(["turns:5"]);
  await h2.flush();
  h2.store.stop();
  await h2.store.older("5");
  assert.equal(h2.calls.length, 1);
  // 会話の行・送っている行・失敗の数も変えない
  const h3 = harness();
  const td = deferred();
  const fd = deferred();
  h3.routes.set(TURNS5, () => td.promise);
  h3.routes.set("/api/tasks", () => fd.promise);
  h3.store.need(["turns:5", "tasks"]);
  await h3.flush();
  const before = h3.store.get();
  h3.store.stop();
  td.resolve({ status: 200, body: { turns: rows(1, 3) } });
  fd.resolve({ status: 500 });
  h3.routes.set("POST /api/channels/5/messages", { status: 503, body: { error: "bot_disconnected" } });
  await rejected(h3.store.send("5", "x"));
  await h3.flush();
  assert.equal(h3.store.get(), before);
  assert.deepEqual([before.turns, before.sends, before.fails], [{}, {}, {}]);
});

// ===== 字の見張り =====

test("n-store: 画面の物・時計・タイマーの字が無く、import は n-calc だけ", () => {
  const text = read("n-store.js");
  for (const re of [
    /\bdocument\b/,
    /\bwindow\b/,
    /\bSA\b/,
    /Date\.now/,
    /new Date\(\s*\)/,
    /\bsetTimeout\b/,
    /\bsetInterval\b/,
    /\bclearTimeout\b/,
    /\blocalStorage\b/,
    /\bnavigator\b/,
    /\blocation\b/,
    /\bfetch\b/,
    /Math\.random/,
  ]) {
    assert.doesNotMatch(text, re);
  }
  assert.deepEqual([...text.matchAll(/from "([^"]+)"/g)].map((m) => m[1]), ["./n-calc.js"]);
  assert.doesNotMatch(text, /\bimport\(/);
  assert.doesNotMatch(text, /export default/);
  // 頭の階層の行は コメント・import・export・const・function・閉じ括弧 だけ（読み込んだだけで何も起きない）
  for (const line of text.split("\n")) {
    if (line === "" || line.startsWith(" ")) continue;
    assert.match(line, /^(\/\/|\/\*\*|import \{ |export (const|function) |const |function |\}|\);)/, line);
  }
  assert.deepEqual(Object.keys(ns).sort(), ["POLL", "createStore", "pollMs"]);
  // 部品は store を直に呼ばない（n-store の字が在って良いのは n-store.js と入口の n-app.js だけ。n-app.js は実際に ./n-store.js を import している）
  for (const name of readdirSync(STATIC_DIR).filter((n) => /\.(?:js|html)$/.test(n) && n !== "n-store.js" && n !== "n-app.js")) {
    assert.equal(read(name).includes("n-store"), false, name);
  }
  assert.match(read("n-app.js"), /^import \{ createStore \} from "\.\/n-store\.js";$/m);
});

// test/web-static.test.ts の stringLiterals の写し（コメントを除いた二重引用符の文字列）
function stringLiterals(js: string): string[] {
  const code = js.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'\\])\/\/.*$/gm, "$1");
  return [...code.matchAll(/"((?:[^"\\\n]|\\.)*)"/g)].map((m) => m[1] ?? "");
}

test("n-store: 二重引用符の文字列に日本語の字が無い", () => {
  const strings = stringLiterals(read("n-store.js"));
  assert.ok(strings.includes("X-Self-Agent"));
  for (const s of strings) assert.doesNotMatch(s, /[ぁ-んァ-ヶ一-龠]/, s);
  // 見張りが効く事（日本語の文字列を拾える。コメントは拾わない）
  assert.deepEqual(stringLiterals('// "コメント"\nconst a = "つながりません";'), ["つながりません"]);
});
