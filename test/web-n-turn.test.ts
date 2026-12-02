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
    ["a", "開く", "「端末の作業」を開く", "/#/cc/abc%2Fdef"],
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
