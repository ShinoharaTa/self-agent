import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeEnv, flush, shellOf } from "./helpers/n-env.ts";
import { expand, find, textOf, type El, type Tree } from "./helpers/vnode.ts";

// 新しい入口のあなたの番のタブ（docs/plan/web-ui-home.md §4.6 の N3a）: 面の形（src/web/static/n-turn.js の turnView・ago）・面（n-turns.js の Turns）・配線（n-run.js）。
// 面の形は純粋な関数なので入力の表を渡して返る表を見る。面は要素の木にして見る。配線は本物のデータ層と偽の通信の上で動かし、描いた props を見る。ID・題は作り物
type Obj = Record<string, any>;
// 素の JS で型が無いので、URL を変数にして型の解決を避ける（test/web-vendor.test.ts と同じ）
const load = async (name: string): Promise<Obj> => (await import(new URL(`../src/web/static/${name}`, import.meta.url).href)) as Obj;
const { turnView, ago } = (await load("n-turn.js")) as { turnView(input: Obj): Obj; ago(at: unknown, now: unknown): string };
const { Turns } = (await load("n-turns.js")) as { Turns(props: Obj): unknown };
const { OLD_SHELL } = (await load("n-route.js")) as { OLD_SHELL: string };
const { createApp } = (await load("n-run.js")) as { createApp(env: Obj): Obj };

const ZONE = "Asia/Tokyo";
/** 2026-11-29 12:00（JST） */
const NOW = Date.parse("2026-11-29T03:00:00.000Z");
const at = (h: number, m = 0): string => new Date(Date.UTC(2026, 10, 29, h, m)).toISOString();

const topic = (id: string, title: string, o: Obj = {}): Obj => ({ id, title, group: "p:kakeibo", place: { dir: "kakeibo" }, persona: null, mark: null, turn: null, state: "active", activityAt: at(1), last: null, pinned: false, ...o });
const TOPICS = {
  groups: [{ key: "p:kakeibo", kind: "project", name: "kakeibo" }, { key: "general", kind: "general", name: "General" }],
  topics: [
    topic("ch:1", "テストを回す", { mark: "turn", turn: { kind: "permission", summary: "Bash: npm test", since: at(2, 50) } }),
    topic("ch:2", "見出しを決める", { group: "general", mark: "turn", turn: { kind: "question", summary: "見出しはいくつにしますか", since: at(1) } }),
    topic("ch:3", "集計を直す", { mark: "turn", turn: { kind: "max_turns", summary: "手順の上限で止まりました", since: at(0) } }),
    topic("cc:abc/def", "端末の作業", { group: "other", mark: "turn", turn: { kind: "confirm", summary: "Claude Code に送る確認", since: at(2) } }),
    // 返事が来ている（未読）・読んだ・完了・動いている
    topic("ch:5", "月ごとの集計", { last: { id: 9, at: at(2, 40), kind: "agent" }, activityAt: at(2, 40) }),
    topic("ch:6", "読んだ話題", { last: { id: 4, at: at(2), kind: "agent" } }),
    topic("ch:7", "済んだ話題", { state: "done", last: { id: 12, at: at(2), kind: "agent" } }),
    topic("ch:8", "動いている話題", { mark: "running", last: { id: 13, at: at(2), kind: "agent" } }),
    topic("ch:9", "古い返事", { group: "general", last: { id: 20, at: "2026-11-27T05:05:00.000Z", kind: "agent" }, activityAt: "2026-11-27T05:05:00.000Z" }),
  ],
  turnIds: ["ch:100", "ch:1", "ch:2", "ch:3", "cc:abc/def", "ch:404"],
  rightHands: [{ id: "ch:100", title: "右腕", turn: { kind: "waiting", summary: "判断待ち", since: at(2, 58) }, last: { id: 77, at: at(2, 45), kind: "agent" } }],
  reads: { "6": 4 },
};
const SEEN = { "6": 4 };

const view = (o: Obj = {}): Obj => turnView({ topics: TOPICS, seen: SEEN, zone: ZONE, now: NOW, ...o });

test("n-turn: 番は turnIds の順で右腕の番も含み、数はカードの数。返事が来ている話題は新しい順で、番・右腕・完了・動いている・読んだ物は入らない", () => {
  const v = view();
  assert.equal(v.state, "ready");
  assert.equal(v.count, 5);
  assert.equal(v.cards.length, v.count);
  assert.deepEqual(v.cards.map((c: Obj) => c.key), ["turn:ch:100", "turn:ch:1", "turn:ch:2", "turn:ch:3", "turn:cc:abc/def"]);
  const [hand, perm, q, stop, cc] = v.cards;
  // 右腕は題が「右腕」で場所なし。一番上だけ強い
  assert.deepEqual(
    { word: hand.word, title: hand.title, place: hand.place, time: hand.time, summary: hand.summary, id: hand.id, href: hand.href, strong: hand.strong, stop: hand.stop },
    { word: "判断待ち", title: "右腕", place: "", time: "2 分前", summary: "判断待ち", id: "100", href: null, strong: true, stop: false },
  );
  assert.deepEqual(
    { word: perm.word, title: perm.title, place: perm.place, time: perm.time, summary: perm.summary, id: perm.id, name: perm.name, strong: perm.strong },
    { word: "許可", title: "テストを回す", place: "kakeibo", time: "10 分前", summary: "Bash: npm test", id: "1", name: "「テストを回す」を開く", strong: false },
  );
  assert.deepEqual([q.word, q.place, q.time], ["質問", "General", "2 時間前"]);
  assert.deepEqual([stop.word, stop.stop, stop.time], ["上限で停止", true, "3 時間前"]);
  // cc: の話題は今の殻へのリンク（群の無い場所は ""）
  assert.deepEqual([cc.word, cc.id, cc.href, cc.place], ["確認", null, OLD_SHELL + "#/cc/abc%2Fdef", ""]);
  assert.deepEqual(
    v.replies.map((r: Obj) => [r.key, r.title, r.place, r.time, r.id, r.href]),
    [
      ["topic:ch:5", "月ごとの集計", "kakeibo", "11:40", "5", null],
      ["topic:ch:9", "古い返事", "General", "11/27(金) 14:05", "9", null],
    ],
  );
});

test("n-turn: 読めていない間・番が 0 件・変な入力・待ち始めの字", () => {
  assert.deepEqual(view({ topics: null }), { state: "wait", count: 0, cards: [], replies: [] });
  const none = view({ topics: { ...TOPICS, turnIds: [], rightHands: [] } });
  assert.deepEqual([none.state, none.count, none.cards.length, none.replies.length], ["ready", 0, 0, 2]);
  // 読んだら返事の節は空
  const read = view({ topics: { ...TOPICS, turnIds: [] }, seen: { "5": 9, "6": 4, "9": 20 } });
  assert.deepEqual([read.count, read.replies.length], [0, 0]);
  // 知らない種類・時刻が無い・題が無い
  const odd = view({ topics: { groups: [], topics: [topic("ch:1", "", { mark: "turn", turn: { kind: "new_kind" } })], turnIds: ["ch:1"], rightHands: [] } });
  assert.deepEqual([odd.cards[0].word, odd.cards[0].time, odd.cards[0].title, odd.cards[0].summary, odd.cards[0].place], ["あなたの番", "", "（題名なし）", "", ""]);
  // 形の違う一覧でも投げない
  assert.equal(view({ topics: {} }).count, 0);
  // 入力を書き換えない
  const before = JSON.stringify(TOPICS);
  view();
  assert.equal(JSON.stringify(TOPICS), before);
  assert.equal(ago(at(2, 59), NOW), "1 分前");
  assert.equal(ago(at(3, 30), NOW), "0 分前");
  assert.equal(ago("2026-11-27T03:00:00.000Z", NOW), "2 日前");
  assert.equal(ago("x", NOW), "");
  assert.equal(ago(at(1), undefined), "");
});

const tree = (v: Obj | null, calls: string[] = []): Tree[] =>
  expand(Turns({ view: v, on: new Proxy({}, { get: (_t, name: string) => (...args: unknown[]) => calls.push([name, ...args].join(" ")) }) }));
const press = (e: El | undefined): void => {
  assert.ok(e !== undefined, "押す物が無い");
  (e.props.onClick as () => void)();
};

test("n-turns: 数・カード・返事が来ている節を描き、［開く］と返事の行で口を呼ぶ", () => {
  const calls: string[] = [];
  const t = tree(view(), calls);
  assert.equal(textOf(find(t, "n-view-title")), "あなたの番");
  assert.equal(textOf(find(t, "n-turn-n")), "5");
  const cards = find(t, "n-turn");
  assert.deepEqual(cards.map((li) => li.props["data-k"]), ["turn:ch:100", "turn:ch:1", "turn:ch:2", "turn:ch:3", "turn:cc:abc/def"]);
  assert.deepEqual(find(t, "n-turn-strong").map((li) => li.props["data-k"]), ["turn:ch:100"]);
  assert.deepEqual(find(t, "n-turn-h").map(textOf), ["判断待ち · 2 分前", "許可 · kakeibo · 10 分前", "質問 · General · 2 時間前", "上限で停止 · kakeibo · 3 時間前", "確認 · 1 時間前"]);
  assert.equal(find(t, "n-turn-stop").length, 1);
  assert.deepEqual(find(t, "n-turn-q").map(textOf), ["判断待ち", "Bash: npm test", "見出しはいくつにしますか", "手順の上限で止まりました", "Claude Code に送る確認"]);
  const opens = find(t, "n-turn-open");
  assert.deepEqual(opens.map((e) => [e.type, textOf(e), e.props["aria-label"], e.props.href ?? null]), [
    ["button", "開く", "「右腕」を開く", null],
    ["button", "開く", "「テストを回す」を開く", null],
    ["button", "開く", "「見出しを決める」を開く", null],
    ["button", "開く", "「集計を直す」を開く", null],
    ["a", "開く", "「端末の作業」を開く", "/static/v3.html#/cc/abc%2Fdef"],
  ]);
  press(opens[0]);
  press(opens[1]);
  // 返事が来ている節（頭と数・行の全体がボタン）
  assert.equal(textOf(find(t, "n-tasks-h")), "返事が来ている2");
  const replies = find(t, "n-reply");
  assert.deepEqual(replies.map(textOf), ["月ごとの集計kakeibo · 11:40", "古い返事General · 11/27(金) 14:05"]);
  press(replies[1]);
  assert.deepEqual(calls, ["open 100", "open 1", "open 9"]);
  // 番が 0 件: 数とカードは無く、返事の節が主役
  const zero = tree(view({ topics: { ...TOPICS, turnIds: [], rightHands: [] } }));
  assert.deepEqual([find(zero, "n-turn-n").length, find(zero, "n-turn").length, find(zero, "n-reply").length], [0, 0, 2]);
  assert.equal(textOf(find(zero, "n-tasks-msg")), "番は片付きました。");
  // 両方 0 件
  const none = tree(view({ topics: { ...TOPICS, turnIds: [], rightHands: [] }, seen: { "5": 9, "6": 4, "9": 20 } }));
  assert.equal(textOf(find(none, "n-tasks-msg")), "番は片付きました。新しい返事もありません。");
  assert.deepEqual(find(none, "n-replies"), []);
  // 読み込み中・手が無くても投げない
  assert.equal(textOf(find(tree(null), "n-tasks-msg")), "読み込み中");
  press(find(expand(Turns({ view: view() })), "n-turn-open")[0]);
});

// ===== 配線（n-run.js） =====

function boot(hash: string) {
  const f = fakeEnv({ hash });
  f.http.routes.set("/api/status", { status: 200, body: { stopping: false, github: { enabled: false }, timeZone: ZONE } });
  f.http.routes.set("/api/topics", { status: 200, body: TOPICS });
  const app = createApp(f.env);
  app.start();
  const last = (): Obj => {
    const p = f.draws.at(-1);
    assert.ok(p !== undefined, "まだ描いていない");
    return p;
  };
  return { ...f, app, last };
}

test("n-run: 下のタブの数は番の数（ほかのタブでも）。あなたの番のタブの時だけ面の形を渡し、［開く］で会話へ（履歴に積む）", async () => {
  const t = boot("#/tasks");
  await flush();
  assert.deepEqual(t.last().badges.turn, { count: 5 });
  assert.equal(t.last().turn, null);
  t.last().on.tab("turn");
  await flush();
  const v = t.last().turn;
  assert.equal(v.state, "ready");
  assert.equal(v.cards.length, 5);
  assert.deepEqual(v.replies.map((r: Obj) => r.key), ["topic:ch:5", "topic:ch:9"]);
  assert.equal(find(shellOf(t.last()), "n-turns").length, 1);
  assert.equal(find(shellOf(t.last()), "n-soon").length, 0);
  // ［開く］→ その会話
  t.last().on.open("1");
  assert.deepEqual(t.last().route, { kind: "tab", tab: "talk", id: "1" });
  assert.equal(t.nav.pushes.at(-1)?.hash, "#/ch/1");
  assert.deepEqual(t.last().badges.turn, { count: 5 });
  // 番が消えると数も消える
  t.http.routes.set("/api/topics", { status: 200, body: { ...TOPICS, turnIds: [], rightHands: [] } });
  t.store.refresh("topics");
  await t.clock.advance(2000);
  assert.deepEqual(t.last().badges.turn, { count: 0 });
});

// ===== その場で答える（§4.6 の N3b）: 番の turn の permission・closeDraft・moveProposal（V1）から、会話の中のカードと同じ形・同じ口 =====
const perm = (o: Obj = {}): Obj => ({ id: 41, sessionId: "s1", state: "pending", toolName: "Bash", summary: "npm test", alwaysRule: "Bash(npm test *)", alwaysNote: null, requestHash: "h41", permissionMode: "default", expiresAt: "2026-11-29T03:05:00.000Z", question: null, ...o });
const quest = (o: Obj = {}): Obj =>
  perm({ id: 42, toolName: "AskUserQuestion", requestHash: "h42", question: { questions: [{ question: "いくつ？", header: "数", options: [{ label: "3" }, { label: "5" }], multiSelect: false }], answers: null }, ...o });
/** 番が 付け替えの提案（右腕 ch:100）・許可（ch:1）・質問（ch:2）・締めの確認（ch:3）・上限（ch:4。中身なし）の一覧 */
function askTopics(o: { p?: Obj | null; q?: Obj | null } = {}): Obj {
  return {
    groups: TOPICS.groups,
    topics: [
      topic("ch:1", "テストを回す", { mark: "turn", turn: { kind: "permission", summary: "Bash: npm test", since: at(2, 50), ...(o.p === null ? {} : { permission: o.p ?? perm() }) } }),
      topic("ch:2", "見出しを決める", { mark: "turn", turn: { kind: "question", summary: "いくつ？", since: at(2, 40), ...(o.q === null ? {} : { permission: o.q ?? quest() }) } }),
      topic("ch:3", "集計を直す", { mark: "turn", turn: { kind: "confirm", summary: "閉じる前の確認", since: at(2, 30), closeDraft: { summary: "直しました", tasks: [{ title: "a" }, { title: "b", due: "2026-12-01" }] } } }),
      topic("ch:4", "止まった話題", { mark: "turn", turn: { kind: "max_turns", summary: "手順の上限で止まりました", since: at(2) } }),
    ],
    turnIds: ["ch:100", "ch:1", "ch:2", "ch:3", "ch:4"],
    rightHands: [{ id: "ch:100", title: "右腕", turn: { kind: "confirm", summary: "場所を kakeibo に変える確認", since: at(2, 58), moveProposal: { id: 12, from: "General", to: "kakeibo", expiresAt: "2026-11-29T03:05:00.000Z" } }, last: null }],
    reads: {},
  };
}

test("n-turn: 答えるのに要る物の在る番は answer（会話の中のカードと同じ形。強い色は一番上だけ）。中身の無い番は null。受け付けた番は出さず数からも外す", () => {
  const v = view({ topics: askTopics() });
  assert.deepEqual(v.cards.map((c: Obj) => c.answer?.key ?? null), ["move:12", "permit:41", "permit:42", "close:3", null]);
  assert.deepEqual(v.cards.map((c: Obj) => c.answer?.kind ?? null), ["move", "permission", "question", "close", null]);
  assert.deepEqual(v.cards.map((c: Obj) => c.answer?.strong ?? null), [true, false, false, false, null]);
  const [move, p, q, close] = v.cards;
  assert.deepEqual([move.answer.from, move.answer.to, move.answer.id], ["General", "kakeibo", "12"]);
  assert.deepEqual([p.answer.tool, p.answer.summary, p.answer.rule, p.answer.busy], ["Bash", "npm test", "Bash(npm test *)", false]);
  assert.deepEqual([q.answer.ready, q.answer.questions[0].options.map((x: Obj) => x.label)], [false, ["3", "5"]]);
  assert.deepEqual([close.answer.summary, close.answer.tasks], ["直しました", ["1. a", "2. b（期限 2026-12-01）"]]);
  // 送っている間は busy、締めを頼んで待っている間（締めの確認から送っていない）は締めの確認を出さない
  const busy = view({ topics: askTopics(), ask: { pending: { "permit:41": true, "close:3": true } } });
  assert.deepEqual([busy.cards[1].answer.busy, busy.cards[3].answer], [true, null]);
  const confirming = view({ topics: askTopics(), ask: { pending: { "close:3": true }, confirming: new Set(["3"]) } });
  assert.equal(confirming.cards[3].answer.busy, true);
  // 受け付けた番は出さない（数も減る）。通らなかった時の 1 行は note
  const done = view({ topics: askTopics(), ask: { answered: new Set(["permit:41"]), notes: new Map([["permit:42", "この質問はもうありません"]]) } });
  assert.deepEqual([done.count, done.cards.length], [4, 4]);
  assert.deepEqual(done.cards.map((c: Obj) => [c.key, c.note]), [["turn:ch:100", ""], ["turn:ch:2", "この質問はもうありません"], ["turn:ch:3", ""], ["turn:ch:4", ""]]);
  // 要求が替わった（id が違う）なら、受け付けた印では消えない
  assert.equal(view({ topics: askTopics({ p: perm({ id: 43, requestHash: "h43" }) }), ask: { answered: new Set(["permit:41"]) } }).count, 5);
  // 保留でない要求・形の合わない問は出さない（［開く］だけ）
  assert.equal(view({ topics: askTopics({ p: perm({ state: "allowed" }) }) }).cards[1].answer, null);
  assert.equal(view({ topics: askTopics({ q: quest({ question: { questions: [{ question: "x" }] } }) }) }).cards[2].answer, null);
});

test("n-turns: answer の在るカードは要約の代わりに中身とボタン（頭の行なし）を出し、押すと on.card(会話の id, ...)。［開く］は残る。note はボタンの下", () => {
  const calls: string[] = [];
  const v = view({ topics: askTopics(), ask: { notes: new Map([["permit:41", "この操作は古くなっています（もう答えられたか、時間切れです）"]]) } });
  const t = tree(v, calls);
  assert.deepEqual(find(t, "n-turn-q").map(textOf), ["手順の上限で止まりました"]);
  assert.deepEqual(find(t, "n-card-h"), []);
  assert.deepEqual(find(t, "n-card-bare").map((e) => e.props["data-kind"]), ["move", "permission", "question", "close"]);
  assert.deepEqual(find(t, "n-card-strong").map((e) => e.props["data-kind"]), ["move"]);
  const btn = (label: string): El | undefined => find(t, "n-card-btn").find((b) => textOf(b) === label);
  assert.deepEqual(find(t, "n-card-btn").map(textOf), ["替える", "このまま", "許可", "いつも許可", "断る", "答える", "やめる", "全部登録", "選んだものを登録", "登録しない"]);
  press(btn("いつも許可"));
  press(btn("替える"));
  press(btn("全部登録"));
  assert.deepEqual(calls, ["card 1 permit 41 always", "card 100 move 12 accept", "card 3 close all"]);
  assert.deepEqual(find(t, "n-turn-note").map((e) => [textOf(e), e.props.role]), [["この操作は古くなっています（もう答えられたか、時間切れです）", "alert"]]);
  assert.equal(find(t, "n-turn-open").length, 5);
});

function askBoot(topics: Obj) {
  const f = fakeEnv({ hash: "#/turn" });
  f.http.routes.set("/api/status", { status: 200, body: { stopping: false, github: { enabled: false }, timeZone: ZONE } });
  f.http.routes.set("/api/topics", { status: 200, body: topics });
  const app = createApp(f.env);
  app.start();
  const last = (): Obj => {
    const p = f.draws.at(-1);
    assert.ok(p !== undefined, "まだ描いていない");
    return p;
  };
  const posts = (): Array<[string, unknown]> => f.http.calls.filter((c) => c.method === "POST" && !c.path.endsWith("/read")).map((c) => [c.path, c.body]);
  return { ...f, app, last, posts };
}
function hold() {
  const waits: Array<(r: unknown) => void> = [];
  return {
    route: () => new Promise((resolve) => waits.push(resolve)),
    async release(r: unknown): Promise<void> {
      const next = waits.shift();
      assert.ok(next !== undefined, "待っている要求が無い");
      next(r);
      await flush();
    },
  };
}
const cardOfKey = (t: { last(): Obj }, key: string): Obj | undefined => t.last().turn.cards.find((c: Obj) => c.key === key);

test("n-run: 番のカードの［いつも許可］は requestHash 付きの POST（会話を開かない）。返るまで押せず 2 回目は送らない。受け付けたら番ごと消え、数も減る", async () => {
  const h = hold();
  const t = askBoot(askTopics());
  t.http.routes.set("/api/cc/permissions/41/always", h.route as never);
  await flush();
  assert.deepEqual(t.last().badges.turn, { count: 5 });
  const btn = find(shellOf(t.last()), "n-card-btn").find((b) => textOf(b) === "いつも許可");
  (btn?.props.onClick as () => void)();
  t.app.on.turnCard("1", "permit", 41, "always");
  t.app.on.turnCard("1", "permit", 41, "allow");
  assert.deepEqual(t.posts(), [["/api/cc/permissions/41/always", { requestHash: "h41" }]]);
  assert.equal(cardOfKey(t, "turn:ch:1")?.answer.busy, true);
  const card = find(shellOf(t.last()), "n-turn").find((e) => e.props["data-k"] === "turn:ch:1");
  assert.ok(card !== undefined);
  assert.deepEqual(find([card], "n-card-btn").map((b) => b.props.disabled), [true, true, true]);
  assert.deepEqual(t.last().route, { kind: "tab", tab: "turn", id: null });
  // 受け付けた: 一覧を読み直してもまだ在る間は出さない
  await h.release({ status: 200, body: { ok: true } });
  assert.equal(cardOfKey(t, "turn:ch:1"), undefined);
  assert.deepEqual(t.last().badges.turn, { count: 4 });
  // サーバーから消えて、次の要求が来たら出る
  t.http.routes.set("/api/topics", { status: 200, body: askTopics({ p: null }) });
  t.store.refresh("topics");
  await t.clock.advance(2000);
  t.http.routes.set("/api/topics", { status: 200, body: askTopics({ p: perm({ id: 43, requestHash: "h43" }) }) });
  t.store.refresh("topics");
  await t.clock.advance(2000);
  assert.equal(cardOfKey(t, "turn:ch:1")?.answer.key, "permit:43");
});

test("n-run: 番のカードが通らなかったら押せる形のまま、そのカードの下に理由を 1 行（タブを離れたら消える）。読みに無い要求・別の会話の id には送らない", async () => {
  const t = askBoot(askTopics());
  t.http.routes.set("/api/cc/permissions/41/deny", { status: 409, body: { error: "stale" } });
  await flush();
  // 読み直しで要求が替わった後の古い id・会話の id の違い・中身の無い番・知らない答えは送らない
  t.app.on.turnCard("1", "permit", 40, "allow");
  t.app.on.turnCard("2", "permit", 41, "allow");
  t.app.on.turnCard("4", "permit", 41, "allow");
  t.app.on.turnCard("1", "permit", 41, "maybe");
  assert.deepEqual(t.posts(), []);
  t.app.on.turnCard("1", "permit", 41, "deny");
  await flush();
  assert.deepEqual(t.posts(), [["/api/cc/permissions/41/deny", { requestHash: "h41" }]]);
  const c = cardOfKey(t, "turn:ch:1");
  assert.deepEqual([c?.answer.busy, c?.note], [false, "この操作は古くなっています（もう答えられたか、時間切れです）"]);
  t.last().on.tab("tasks");
  t.last().on.tab("turn");
  await flush();
  assert.equal(cardOfKey(t, "turn:ch:1")?.note, "");
  // あなたの番のタブが出ていない間は送らない
  t.last().on.tab("tasks");
  t.app.on.turnCard("1", "permit", 41, "allow");
  assert.equal(t.posts().length, 1);
});

test("n-run: 番のカードの質問は選んで［答える］で answers、締めの確認は selected、付け替えの提案は moves/<id>/<action>", async () => {
  const t = askBoot(askTopics());
  const sink: Obj[] = [];
  t.http.routes.set("/api/cc/permissions/42/answer", ((_p: string, body: Obj) => (sink.push(body), { status: 200, body: { ok: true } })) as never);
  t.http.routes.set("/api/sessions/3/close/confirm", ((_p: string, body: Obj) => (sink.push(body), { status: 200, body: { registered: 1 } })) as never);
  t.http.routes.set("/api/topics/moves/12/keep", { status: 200, body: { ok: true } });
  await flush();
  t.app.on.turnCard("2", "answer", 42);
  assert.equal(sink.length, 0);
  t.app.on.turnCard("2", "pick", 42, 0, "5", true);
  assert.deepEqual([cardOfKey(t, "turn:ch:2")?.answer.ready, cardOfKey(t, "turn:ch:2")?.answer.questions[0].picked], [true, ["5"]]);
  t.app.on.turnCard("2", "answer", 42);
  await flush();
  assert.equal(cardOfKey(t, "turn:ch:2"), undefined);
  t.app.on.turnCard("3", "close", "picked");
  t.app.on.turnCard("3", "task", 1, true);
  t.app.on.turnCard("3", "task", 9, true);
  assert.deepEqual(cardOfKey(t, "turn:ch:3")?.answer.picked, [1]);
  t.app.on.turnCard("3", "close", "picked");
  await flush();
  assert.deepEqual(sink, [{ requestHash: "h42", answers: [{ labels: ["5"] }] }, { selected: [1] }]);
  t.app.on.turnCard("100", "move", "12", "keep");
  await flush();
  assert.deepEqual(t.posts().map(([path]) => path), ["/api/cc/permissions/42/answer", "/api/sessions/3/close/confirm", "/api/topics/moves/12/keep"]);
  assert.deepEqual(t.last().turn.cards.map((c: Obj) => c.key), ["turn:ch:1", "turn:ch:4"]);
  assert.deepEqual(t.last().badges.turn, { count: 2 });
});

test("n-turns: 番のカードの許可・質問は先頭に残り時間の 1 行（60 秒を切ったら印）。締め・付け替えは出さない", () => {
  const near = Date.parse("2026-11-29T03:04:30.000Z");
  const v = turnView({ topics: askTopics(), seen: {}, zone: ZONE, now: near });
  assert.deepEqual(v.cards.map((c: Obj) => c.answer?.left ?? null), [null, "残り 30 秒", "残り 30 秒", null, null]);
  const t = tree(v);
  const lefts = find(t, "n-card-left");
  assert.deepEqual(lefts.map((e) => [textOf(e), e.props["data-urgent"]]), [["残り 30 秒", "true"], ["残り 30 秒", "true"]]);
  const far = tree(view({ topics: askTopics() }));
  assert.deepEqual(find(far, "n-card-left").map(textOf), ["残り 5 分 0 秒", "残り 5 分 0 秒"]);
});

test("n-run: あなたの番のタブで許可・質問の残りが出ている間は 1 秒ごとに描き直す（ほかのタブ・残りの無い番だけなら掛けない）", async () => {
  // 作り物の時計の今は 2026-11-29T00:00Z
  const soon = "2026-11-29T00:05:00.000Z";
  const t = askBoot(askTopics({ p: perm({ expiresAt: soon }), q: quest({ expiresAt: soon }) }));
  await flush();
  const tickSets = (): number => t.clock.app.sets.filter((j: { id: number; ms: number }) => j.ms === 1000 && t.clock.pending(j.id)).length;
  assert.equal(cardOfKey(t, "turn:ch:1")?.answer.left, "残り 5 分 0 秒");
  assert.equal(tickSets(), 1);
  t.clock.late(2000);
  const id = t.clock.app.sets.find((j: { id: number; ms: number }) => j.ms === 1000 && t.clock.pending(j.id))?.id ?? -1;
  await t.clock.ring(id);
  assert.equal(cardOfKey(t, "turn:ch:1")?.answer.left, "残り 4 分 58 秒");
  assert.equal(tickSets(), 1);
  t.last().on.tab("tasks");
  assert.equal(tickSets(), 0);
  const none = askBoot(askTopics({ p: null, q: null }));
  await flush();
  assert.equal(none.clock.app.sets.filter((j: { id: number; ms: number }) => j.ms === 1000 && none.clock.pending(j.id)).length, 0);
});

test("n-run: 会話の中のカードで答えた直後は、同じ要求の番のカードを出さない（受け付けた印は共通。一覧からも会話からも消えたら外す）", async () => {
  const f = fakeEnv({ hash: "#/ch/1" });
  f.http.routes.set("/api/status", { status: 200, body: { stopping: false, github: { enabled: false }, timeZone: ZONE } });
  f.http.routes.set("/api/topics", { status: 200, body: askTopics() });
  let pending: Obj | null = perm();
  f.http.routes.set("/api/channels/1/turns", () => ({ status: 200, body: { channel: { id: "1", kind: "session", name: "ch-1", title: "", state: "active", permission: pending, closeDraft: null, moveProposal: null }, turns: [], hasMore: false } }));
  f.http.routes.set("/api/topics/ch:1/read", { status: 200, body: { ok: true } });
  f.http.routes.set("/api/cc/permissions/41/allow", { status: 200, body: { ok: true } });
  const app = createApp(f.env);
  app.start();
  await flush();
  const last = (): Obj => f.draws.at(-1) as Obj;
  assert.deepEqual(last().talk.cards.map((c: Obj) => c.key), ["permit:41"]);
  app.on.card("permit", 41, "allow");
  await flush();
  assert.deepEqual(last().talk.cards, []);
  // 一覧はまだ古い（許可の番が在る）が、番のカードは出さず、押しても送らない
  last().on.tab("turn");
  await flush();
  assert.equal(last().turn.cards.find((c: Obj) => c.key === "turn:ch:1"), undefined);
  app.on.turnCard("1", "permit", 41, "deny");
  assert.equal(f.http.calls.filter((c) => c.method === "POST" && c.path.startsWith("/api/cc/")).length, 1);
  // 一覧からも消えたら印を外す（同じ key の要求が後で来ても出る）
  pending = null;
  f.http.routes.set("/api/topics", { status: 200, body: askTopics({ p: null }) });
  f.store.refresh("topics");
  await f.clock.advance(2000);
  f.http.routes.set("/api/topics", { status: 200, body: askTopics() });
  f.store.refresh("topics");
  await f.clock.advance(2000);
  assert.equal(last().turn.cards.find((c: Obj) => c.key === "turn:ch:1")?.answer.key, "permit:41");
});

// ===== ［もう一度送る］（#622）: 失敗の番 =====

/** ch:3 を失敗の番にした一覧（右腕の番も失敗にして、右腕には出ない事を見る） */
const failedTopics = (since = at(2, 30)): Obj => ({
  ...TOPICS,
  topics: TOPICS.topics.map((t: Obj) => (t.id === "ch:3" ? { ...t, turn: { kind: "failed", summary: "処理に失敗しました", since } } : t)),
  rightHands: [{ ...TOPICS.rightHands[0], turn: { kind: "failed", summary: "処理に失敗しました", since: at(2, 58) } }],
});

test("n-turn: 失敗の番（ch: の話題）は resend（鍵は会話の id と待ち始め・送っている間は busy）。右腕・ほかの種類は null。受け付けた番は出さず数からも外す", () => {
  const v = view({ topics: failedTopics() });
  assert.deepEqual(v.cards.map((c: Obj) => [c.key, c.resend]), [
    ["turn:ch:100", null],
    ["turn:ch:1", null],
    ["turn:ch:2", null],
    ["turn:ch:3", { key: `again:3:${at(2, 30)}`, busy: false }],
    ["turn:cc:abc/def", null],
  ]);
  assert.equal(view({ topics: failedTopics(), ask: { pending: { "resend:3": true } } }).cards[3].resend.busy, true);
  const note = view({ topics: failedTopics(), ask: { notes: new Map([[`again:3:${at(2, 30)}`, "この操作は古くなっています"]]) } });
  assert.equal(note.cards[3].note, "この操作は古くなっています");
  const done = view({ topics: failedTopics(), ask: { resent: new Set([`again:3:${at(2, 30)}`]) } });
  assert.deepEqual([done.count, done.cards.map((c: Obj) => c.key)], [4, ["turn:ch:100", "turn:ch:1", "turn:ch:2", "turn:cc:abc/def"]]);
  // また失敗した（待ち始めが替わった）番は、前に受け付けた印では消えない
  assert.equal(view({ topics: failedTopics(at(2, 55)), ask: { resent: new Set([`again:3:${at(2, 30)}`]) } }).count, 5);
});

test("n-turns: 失敗の番のカードは［もう一度送る］（押すと on.card(会話の id, \"resend\")・送っている間は押せない）と控えめの［開く］。note はボタンの下", () => {
  const calls: string[] = [];
  const v = view({ topics: failedTopics(), ask: { notes: new Map([[`again:3:${at(2, 30)}`, "この操作は古くなっています"]]) } });
  const t = tree(v, calls);
  const card = find(t, "n-turn").find((e) => e.props["data-k"] === "turn:ch:3") as El;
  const btns = find([card], "n-rem-btn");
  assert.deepEqual(btns.map((b) => [textOf(b), b.props.class, b.props.disabled ?? null]), [
    ["もう一度送る", "n-rem-btn n-turn-open", false],
    ["開く", "n-rem-btn n-turn-open n-turn-open-q", null],
  ]);
  press(btns[0]);
  assert.deepEqual(calls, ["card 3 resend"]);
  assert.deepEqual(find([card], "n-turn-note").map((e) => [textOf(e), e.props.role]), [["この操作は古くなっています", "alert"]]);
  // 右腕の失敗の番には出さない
  const hand = find(t, "n-turn").find((e) => e.props["data-k"] === "turn:ch:100") as El;
  assert.deepEqual(find([hand], "n-rem-btn").map(textOf), ["開く"]);
  const busy = tree(view({ topics: failedTopics(), ask: { pending: { "resend:3": true } } }), []);
  const busyCard = find(busy, "n-turn").find((e) => e.props["data-k"] === "turn:ch:3") as El;
  assert.equal(find([busyCard], "n-rem-btn")[0]?.props.disabled, true);
});

test("n-run: 番のカードの［もう一度送る］は resend の POST（会話を開かない）。返るまで押せず 2 回目は送らない。受け付けたら番ごと消え、また失敗したら出る。通らなければ理由を 1 行", async () => {
  const h = hold();
  const t = askBoot(failedTopics());
  t.http.routes.set("/api/channels/3/resend", h.route as never);
  await flush();
  assert.deepEqual(t.last().badges.turn, { count: 5 });
  t.app.on.turnCard("3", "resend");
  t.app.on.turnCard("3", "resend");
  // 失敗の番でない会話には送らない
  t.app.on.turnCard("1", "resend");
  assert.deepEqual(t.posts(), [["/api/channels/3/resend", {}]]);
  assert.equal(cardOfKey(t, "turn:ch:3")?.resend.busy, true);
  assert.deepEqual(t.last().route, { kind: "tab", tab: "turn", id: null });
  await h.release({ status: 202, body: { accepted: true } });
  assert.equal(cardOfKey(t, "turn:ch:3"), undefined);
  assert.deepEqual(t.last().badges.turn, { count: 4 });
  // 送り直しがまた失敗した（待ち始めが替わった）ら出る
  t.http.routes.set("/api/topics", { status: 200, body: failedTopics(at(2, 59)) });
  t.store.refresh("topics");
  await t.clock.advance(2000);
  assert.deepEqual(cardOfKey(t, "turn:ch:3")?.resend, { key: `again:3:${at(2, 59)}`, busy: false });
  // 通らなかった（口が無い）: 押せる形のまま理由を 1 行
  t.http.routes.set("/api/channels/3/resend", { status: 404, body: { error: "not_found" } });
  t.app.on.turnCard("3", "resend");
  await flush();
  const c = cardOfKey(t, "turn:ch:3");
  assert.deepEqual([c?.resend.busy, c?.note], [false, "この操作は古くなっています"]);
});
