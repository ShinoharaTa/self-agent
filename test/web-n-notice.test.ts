import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeEnv, flush, shellOf } from "./helpers/n-env.ts";
import { expand, find, textOf, type El, type Tree } from "./helpers/vnode.ts";

// 新しい入口の通知のタブ（docs/plan/web-ui-home.md §4.6 の N4b）: 面の形（src/web/static/n-notice.js の noticesView・nextSeen）・面（n-notices.js の Notices）・配線（n-run.js）。
// 面の形は純粋な関数なので入力の表を渡して返る表を見る。面は要素の木にして見る。配線は本物のデータ層と偽の通信の上で動かし、出た要求と描いた props を見る。ID・題は作り物
type Obj = Record<string, any>;
// 素の JS で型が無いので、URL を変数にして型の解決を避ける（test/web-vendor.test.ts と同じ）
const load = async (name: string): Promise<Obj> => (await import(new URL(`../src/web/static/${name}`, import.meta.url).href)) as Obj;
const { noticesView, nextSeen, actResult, actNote, githubParts, ACT_REASON, NOTICES_SEEN_KEY } = (await load("n-notice.js")) as {
  noticesView(input: Obj): Obj;
  nextSeen(view: Obj | null, seenAt: unknown, now: number, open: boolean): string | null;
  actResult(data: unknown): { text: string; open: string | null };
  actNote(err: unknown): string | null;
  githubParts(url: unknown): Obj | null;
  ACT_REASON: { item: string; off: string };
  NOTICES_SEEN_KEY: string;
};
const { Notices } = (await load("n-notices.js")) as { Notices(props: Obj): unknown };
const { createApp } = (await load("n-run.js")) as { createApp(env: Obj): Obj };

const ZONE = "Asia/Tokyo";
/** 2026-11-29 12:00（JST） */
const NOW = Date.parse("2026-11-29T03:00:00.000Z");
const at = (h: number, m = 0): string => new Date(Date.UTC(2026, 10, 29, h, m)).toISOString();

const GITHUB = [
  { id: 31, level: "red", label: "レビュー", title: "集計の関数を直す", url: "https://github.com/someone/kakeibo/pull/42", actorLogin: "reviewer", actorKnown: true, updatedAt: at(2, 30), handoff: true },
  { id: 32, level: "yellow", label: "新しい Issue", title: "", url: "https://github.com/someone/blog/issues/7", actorLogin: null, actorKnown: false, updatedAt: at(1), handoff: false },
];
const NOTICES = [
  { id: 1, at: at(2), guildId: "1", level: "danger", text: "GitHub の通知を取れません\n(gh の認証)", link: "https://discord.com/channels/1/2/3" },
  { id: 2, at: at(0), guildId: "1", level: "info", text: "再起動しました", link: null },
];
const TOPICS = {
  groups: [],
  topics: [{ id: "ch:5", title: "月ごとの集計", group: "project", place: { dir: "kakeibo" }, persona: null, mark: null, state: "active", last: { id: 9, at: at(2, 50), kind: "agent" } }],
  turnIds: [],
  rightHands: [{ id: "ch:100", title: "しのえもん", last: { id: 77, at: at(2, 45), kind: "notice", lead: true } }],
  reads: {},
};

const view = (o: Obj = {}): Obj =>
  noticesView({ notices: NOTICES, github: { notifications: GITHUB, handoff: true }, githubOn: true, topics: TOPICS, seen: {}, seenAt: at(1, 30), zone: ZONE, now: NOW, pending: {}, msg: null, ...o });

test("n-notice: GitHub・知らせ・右腕のまとめを新しい順に。未読の返事は混ぜない。数は見た印より新しい物", () => {
  const v = view();
  assert.equal(v.state, "ready");
  assert.equal(v.settled, true);
  assert.deepEqual(v.rows.map((r: Obj) => r.key), ["lead:ch:100:77", "gh:31", `notice:${at(2)}:0`, "gh:32", `notice:${at(0)}:1`]);
  // 1:30 より新しいのは まとめ・GitHub 1・知らせ 1（話題 ch:5 の返事は数えない・出さない）
  assert.equal(v.count, 3);
  assert.equal(v.newest, at(2, 45));
  const [lead, gh, notice, gh2, info] = v.rows;
  assert.deepEqual(
    { word: lead.word, head: lead.head, title: lead.title, readName: lead.readName, act: lead.act },
    { word: "しのえもん", head: "11:45", title: "しのえもんのまとめが届いています", readName: "しのえもんのまとめを読む", act: null },
  );
  assert.deepEqual(
    { word: gh.word, level: gh.level, head: gh.head, title: gh.title, href: gh.href, note: gh.note, act: gh.act },
    {
      word: "PR",
      level: "red",
      head: "someone/kakeibo · 11:30",
      title: "レビュー: 集計の関数を直す #42",
      href: "https://github.com/someone/kakeibo/pull/42",
      note: "reviewer",
      act: { can: true, busy: false, reason: null, name: "「レビュー: 集計の関数を直す #42」に対応する" },
    },
  );
  assert.deepEqual([notice.word, notice.level, notice.title, notice.href, notice.act], ["知らせ", "danger", "GitHub の通知を取れません\n(gh の認証)", "https://discord.com/channels/1/2/3", null]);
  // 押せない［対応］の理由・題の無い通知・誰の操作か分からない
  assert.deepEqual([gh2.word, gh2.title, gh2.note, gh2.act.can, gh2.act.reason], ["Issue", "新しい Issue: （題名なし） #7", "誰の操作か確かめられませんでした", false, ACT_REASON.item]);
  assert.equal(view({ github: { notifications: GITHUB, handoff: false } }).rows[3].act.reason, ACT_REASON.off);
  assert.deepEqual([info.level, info.href], ["info", null]);
  // 押している間
  assert.equal(view({ pending: { "gh:31": true } }).rows[1].act.busy, true);
});

test("n-notice: 読めていない・GitHub が無効・まとめが無い・見た印が無い", () => {
  assert.deepEqual([view({ notices: null }).state, view({ notices: null }).rows], ["wait", []]);
  // GitHub が有効でまだ読めていない間は、出せる物は出すが、見た印は決めない
  const early = view({ github: null });
  assert.deepEqual([early.state, early.settled, early.rows.length], ["ready", false, 3]);
  // 無効なら github を見ない
  // GitHub が有効か未定（status がまだ）の間も、見た印を決めない
  assert.deepEqual([view({ githubOn: null }).settled, view({ githubOn: null }).rows.some((r: Obj) => r.kind === "github")], [false, false]);
  const off = view({ githubOn: false });
  assert.deepEqual([off.settled, off.rows.some((r: Obj) => r.kind === "github")], [true, false]);
  // 右腕の最後の行がまとめでなければ出さない
  const plain = { ...TOPICS, rightHands: [{ id: "ch:100", title: "右腕", last: { id: 78, at: at(3), kind: "agent" } }] };
  assert.equal(view({ topics: plain }).rows.some((r: Obj) => r.kind === "lead"), false);
  // 名前の無い右腕は「右腕」
  const bare = { ...TOPICS, rightHands: [{ id: "ch:100", last: { id: 77, at: at(2, 45), kind: "notice", lead: true } }] };
  assert.equal(view({ topics: bare }).rows[0].title, "右腕のまとめが届いています");
  // 見た印が無い・読めない時は数えない
  assert.equal(view({ seenAt: null }).count, 0);
  assert.equal(view({ seenAt: "x" }).count, 0);
  // 押した行の 1 行（その行だけ。失敗には［開く］を付けない）
  const ok = view({ msg: { key: "gh:31", kind: "ok", text: "この通知の話題を作りました", open: "555" } });
  assert.deepEqual(ok.rows[1].msg, { kind: "ok", text: "この通知の話題を作りました", open: "555" });
  assert.equal(ok.rows.filter((r: Obj) => r.msg).length, 1);
  assert.deepEqual(view({ msg: { key: "gh:31", kind: "err", text: "x", open: "555" } }).rows[1].msg, { kind: "err", text: "x", open: null });
  // 入力を書き換えない
  const before = JSON.stringify(GITHUB);
  view();
  assert.equal(JSON.stringify(GITHUB), before);
});

test("n-notice: 見た印の次の値・［対応］の結果と失敗の文・GitHub の URL", () => {
  const v = view();
  // 印が無い・読めない時は一番新しい時刻（無ければ今）。タブが表なら進める・裏なら進めない・見ていない物が無ければ替えない
  assert.equal(nextSeen(v, null, NOW, false), at(2, 45));
  assert.equal(nextSeen(v, "x", NOW, false), at(2, 45));
  assert.equal(nextSeen(view({ notices: [], github: { notifications: [], handoff: true }, topics: null }), null, NOW, false), new Date(NOW).toISOString());
  assert.equal(nextSeen(v, at(1, 30), NOW, true), at(2, 45));
  assert.equal(nextSeen(v, at(1, 30), NOW, false), null);
  assert.equal(nextSeen(view({ seenAt: at(3) }), at(3), NOW, true), null);
  assert.equal(nextSeen(view({ github: null }), null, NOW, true), null);
  assert.equal(nextSeen(null, null, NOW, true), null);
  assert.deepEqual(actResult({ result: "created", text: "この通知の話題を作りました", channelId: "555" }), { text: "この通知の話題を作りました", open: "555" });
  assert.deepEqual(actResult({ result: "not_ready", text: "設定が済んでいません" }), { text: "設定が済んでいません", open: null });
  assert.deepEqual(actResult(null), { text: "この通知の話題を作りました", open: null });
  assert.equal(actNote({ status: 404 }), "この操作は古くなっています。");
  assert.equal(actNote({ status: 500 }), "操作に失敗しました。もう一度試してください。");
  assert.equal(actNote({ status: 401 }), null);
  assert.deepEqual(githubParts("https://github.com/a/b/pull/3"), { repo: "a/b", number: "3" });
  assert.equal(githubParts("https://example.com/a/b/pull/3"), null);
  assert.equal(NOTICES_SEEN_KEY, "self-agent-web:notices-seen");
});

const tree = (v: Obj | null, calls: string[] = []): Tree[] =>
  expand(Notices({ view: v, on: new Proxy({}, { get: (_t, name: string) => (...args: unknown[]) => calls.push([name, ...args].join(" ")) }) }));
const press = (e: El | undefined): void => {
  assert.ok(e !== undefined, "押す物が無い");
  (e.props.onClick as () => void)();
};

test("n-notices: 行を描き、［対応］・［読む］・［開く］で口を呼ぶ", () => {
  const calls: string[] = [];
  const t = tree(view({ msg: { key: "gh:31", kind: "ok", text: "この通知の話題を作りました", open: "555" } }), calls);
  assert.equal(textOf(find(t, "n-view-title")), "通知");
  const rows = find(t, "n-note");
  assert.deepEqual(rows.map((li) => li.props["data-k"]), ["lead:ch:100:77", "gh:31", `notice:${at(2)}:0`, "gh:32", `notice:${at(0)}:1`]);
  // 自分宛ての GitHub と danger の知らせだけ強く
  assert.deepEqual(find(t, "n-note-hot").map((li) => li.props["data-k"]), ["gh:31", `notice:${at(2)}:0`]);
  assert.deepEqual(find(t, "n-note-head").map(textOf), ["しのえもん · 11:45", "PR · someone/kakeibo · 11:30", "知らせ · 11:00", "Issue · someone/blog · 10:00", "知らせ · 9:00"].map((s) => s.replace("9:00", "09:00")));
  // リンクは GitHub と Discord の知らせだけ（新しいタブ）
  assert.deepEqual(find(t, "n-note-ln").map((a) => [a.type, a.props.href, a.props.target, a.props.rel]), [
    ["a", "https://github.com/someone/kakeibo/pull/42", "_blank", "noreferrer noopener"],
    ["a", "https://discord.com/channels/1/2/3", "_blank", "noreferrer noopener"],
    ["a", "https://github.com/someone/blog/issues/7", "_blank", "noreferrer noopener"],
  ]);
  const acts = find(t, "n-note-act");
  assert.deepEqual(acts.map((b) => [textOf(b), b.props.disabled, b.props.title ?? null]), [["対応", false, null], ["対応", true, ACT_REASON.item]]);
  press(acts[0]);
  press(find(rows[0], "n-rem-btn")[0]);
  // 結果の 1 行は role=status、［開く］
  const msg = find(rows[1], "n-task-msg")[0] as El;
  assert.deepEqual([msg.props.role, textOf(msg)], ["status", "この通知の話題を作りました"]);
  press(find(rows[1], "n-note-open")[0]);
  assert.deepEqual(calls, ["act 31", "hand", "open 555"]);
  // 失敗は role=alert で［開く］が無い・押している間は disabled
  const err = find(tree(view({ msg: { key: "gh:31", kind: "err", text: "操作に失敗しました。もう一度試してください。", open: null } })), "n-note")[1] as El;
  assert.deepEqual(find(err, "n-task-err").map((e) => e.props.role), ["alert"]);
  assert.deepEqual(find(err, "n-note-open"), []);
  assert.equal(find(tree(view({ pending: { "gh:31": true } })), "n-note-act")[0]?.props.disabled, true);
  // 空・読み込み中・手が無くても投げない
  assert.equal(textOf(find(tree(view({ notices: [], github: { notifications: [], handoff: true }, topics: null })), "n-tasks-msg")), "通知はありません。");
  assert.equal(textOf(find(tree(null), "n-tasks-msg")), "読み込み中");
  press(find(expand(Notices({ view: view() })), "n-note-act")[0]);
});

// ===== 配線（n-run.js） =====

const routes = (): Obj => ({
  "/api/status": { status: 200, body: { stopping: false, github: { enabled: true }, timeZone: ZONE } },
  "/api/topics": { status: 200, body: TOPICS },
  "/api/notices": { status: 200, body: { notices: NOTICES, recent24h: 2 } },
  "/api/github": { status: 200, body: { status: {}, handoff: true, notifications: GITHUB } },
});

function boot(hash: string, kept: Record<string, string> = {}) {
  const f = fakeEnv({ hash, kept });
  for (const [path, r] of Object.entries(routes())) f.http.routes.set(path, r);
  const app = createApp(f.env);
  app.start();
  const last = (): Obj => {
    const p = f.draws.at(-1);
    assert.ok(p !== undefined, "まだ描いていない");
    return p;
  };
  const posts = (): string[] => f.http.calls.filter((c) => c.method === "POST").map((c) => c.path);
  return { ...f, app, last, posts };
}

test("n-run: 通知と GitHub はいつも読み、下のタブの数は見た印より新しい物。初めての端末は今までの物を数えない", async () => {
  const t = boot("", { [NOTICES_SEEN_KEY]: at(1, 30) });
  await flush();
  assert.equal(t.http.gets("/api/notices"), 1);
  assert.equal(t.http.gets("/api/github"), 1);
  assert.deepEqual(t.last().badges.notices, { count: 3 });
  assert.equal(t.last().notices, null);
  assert.equal(t.keep.map.get(NOTICES_SEEN_KEY), at(1, 30));
  // 印が無い端末: 読めた時の一番新しい時刻を覚え、数は 0
  const u = boot("");
  await flush();
  assert.equal(u.keep.map.get(NOTICES_SEEN_KEY), at(2, 45));
  assert.deepEqual(u.last().badges.notices, { count: 0 });
});

test("n-run: 知らせが status より先に届いても、初めての端末は GitHub を読むまで見た印を決めない（古い GitHub の通知を数えない）", async () => {
  const f = fakeEnv({ hash: "" });
  for (const [path, r] of Object.entries(routes())) f.http.routes.set(path, r);
  let release: () => void = () => {};
  const status = routes()["/api/status"];
  f.http.routes.set("/api/status", () => new Promise<{ status: number; body?: unknown }>((resolve) => (release = () => resolve(status))));
  const app = createApp(f.env);
  app.start();
  await flush();
  // 知らせは届いたが status はまだ: 印を覚えない
  assert.ok(f.http.gets("/api/notices") >= 1);
  assert.equal(f.keep.map.get(NOTICES_SEEN_KEY), undefined);
  release();
  await flush();
  // status（GitHub 有効）→ GitHub が届いてから、一番新しい物（まとめ 11:45）で覚え、数は 0
  assert.equal(f.http.gets("/api/github"), 1);
  assert.equal(f.keep.map.get(NOTICES_SEEN_KEY), at(2, 45));
  assert.deepEqual(f.draws.at(-1)?.badges.notices, { count: 0 });
});

test("n-run: 通知のタブを開くと数が消え、印を覚える。ほかの窓が覚えた印も取り込む", async () => {
  const t = boot("", { [NOTICES_SEEN_KEY]: at(1, 30) });
  await flush();
  t.last().on.tab("notices");
  await flush();
  assert.deepEqual(t.last().badges.notices, { count: 0 });
  assert.equal(t.keep.map.get(NOTICES_SEEN_KEY), at(2, 45));
  const v = t.last().notices;
  assert.equal(v.state, "ready");
  assert.equal(v.rows.length, 5);
  assert.equal(find(shellOf(t.last()), "n-notes").length, 1);
  // 新しい知らせが来ても、タブの上なら数えない
  t.http.routes.set("/api/notices", { status: 200, body: { notices: [{ id: 3, at: at(3), guildId: "1", level: "info", text: "新しい", link: null }, ...NOTICES], recent24h: 3 } });
  t.store.refresh("notices");
  await flush();
  assert.deepEqual(t.last().badges.notices, { count: 0 });
  assert.equal(t.keep.map.get(NOTICES_SEEN_KEY), at(3));
  // ほかのタブで来た物は数える
  t.last().on.tab("tasks");
  t.http.routes.set("/api/notices", { status: 200, body: { notices: [{ id: 4, at: at(3, 10), guildId: "1", level: "info", text: "もっと新しい", link: null }], recent24h: 4 } });
  t.store.refresh("notices");
  await flush();
  assert.deepEqual(t.last().badges.notices, { count: 1 });
  // ほかの窓が見た
  t.keep.map.set(NOTICES_SEEN_KEY, at(3, 10));
  t.app.kept(NOTICES_SEEN_KEY);
  assert.deepEqual(t.last().badges.notices, { count: 0 });
});

test("n-run: ［対応］は今の口へ POST し、押している間は押せない。結果は押した行に 1 行と［開く］で会話へ、失敗は理由を 1 行", async () => {
  const t = boot("#/notices");
  await flush();
  const topics0 = t.http.gets("/api/topics");
  let done: (r: { status: number; body?: unknown }) => void = () => {};
  t.http.routes.set("/api/github/31/act", () => new Promise<{ status: number; body?: unknown }>((resolve) => (done = resolve)));
  t.page.lost = true;
  t.last().on.noteAct("31");
  await flush();
  assert.deepEqual(t.posts(), ["/api/github/31/act"]);
  assert.equal(t.last().notices.rows.find((r: Obj) => r.key === "gh:31").act.busy, true);
  // 2 回目は送らない
  t.last().on.noteAct("31");
  await flush();
  assert.deepEqual(t.posts(), ["/api/github/31/act"]);
  done({ status: 200, body: { result: "created", text: "この通知の話題を作りました", channelId: "555" } });
  await flush();
  const row = t.last().notices.rows.find((r: Obj) => r.key === "gh:31");
  assert.deepEqual([row.act.busy, row.msg], [false, { kind: "ok", text: "この通知の話題を作りました", open: "555" }]);
  assert.ok(t.log.includes('focusSel [data-k="gh:31"] button lost'));
  // 話題の一覧も読み直す（続けて読む間を空けて）
  await t.clock.advance(2000);
  assert.ok(t.http.gets("/api/topics") > topics0);
  // ［開く］で会話へ（履歴に積む）
  t.last().on.open("555");
  assert.deepEqual(t.last().route, { kind: "tab", tab: "talk", id: "555" });
  assert.equal(t.nav.pushes.at(-1)?.hash, "#/ch/555");
  // 戻ると結果の 1 行は消えている（タブを離れたら消す）
  t.last().on.tab("notices");
  assert.equal(t.last().notices.rows.some((r: Obj) => r.msg), false);
  // 失敗
  t.http.routes.set("/api/github/31/act", { status: 404, body: { error: "not_found" } });
  t.last().on.noteAct("31");
  await flush();
  assert.deepEqual(t.last().notices.rows.find((r: Obj) => r.key === "gh:31").msg, { kind: "err", text: "この操作は古くなっています。", open: null });
  // 右腕のまとめの［読む］は右腕の会話へ
  t.last().on.hand();
  assert.deepEqual(t.last().route, { kind: "tab", tab: "talk", id: "100" });
});

// ===== 鳴ったリマインド（/api/reminders/fired） =====

const FIRED = [
  { id: 7, text: "薬を飲む\n(食後)", rule: "daily@11:10", ruleText: "毎日 11:10", firedAt: at(2, 10), status: "active", channelId: "5", channelName: "月ごとの集計", taskId: null, link: null },
  { id: 8, text: "家賃の振込", rule: null, ruleText: null, firedAt: at(0, 30), status: "fired", channelId: "9", channelName: null, taskId: 3, link: null },
];

test("n-notice: 鳴ったリマインドを時刻の順に混ぜ、見ていない数に入れる。頼んだ会話を開ける時だけ open。無い・読めない間はほかの物だけ", () => {
  const v = view({ fired: FIRED });
  assert.deepEqual(v.rows.map((r: Obj) => r.key), ["lead:ch:100:77", "gh:31", `fired:7:${at(2, 10)}`, `notice:${at(2)}:0`, "gh:32", `fired:8:${at(0, 30)}`, `notice:${at(0)}:1`]);
  assert.equal(v.count, 4);
  const [rem, once] = v.rows.filter((r: Obj) => r.kind === "fired");
  assert.deepEqual(
    { word: rem.word, head: rem.head, title: rem.title, note: rem.note, href: rem.href, act: rem.act, open: rem.open, openName: rem.openName },
    { word: "リマインド", head: "月ごとの集計 · 11:10", title: "薬を飲む (食後)", note: "毎日 11:10", href: null, act: null, open: "5", openName: "「薬を飲む (食後)」を頼んだ会話を開く" },
  );
  // Web で開けない会話（channelName が null）は［開く］を出さない
  assert.deepEqual([once.head, once.note, once.open], ["09:30", "1 回だけ", null]);
  // 口が無い（null）・空なら今までと同じ
  assert.deepEqual(view({ fired: null }).rows.map((r: Obj) => r.key), view().rows.map((r: Obj) => r.key));
  assert.equal(view({ fired: [] }).count, 3);
});

test("n-notices: 鳴ったリマインドの［開く］で頼んだ会話を開く。開けない物にはボタンが無い", () => {
  const calls: string[] = [];
  const t = tree(view({ fired: FIRED }), calls);
  const rows = find(t, "n-note").filter((li) => String(li.props["data-k"]).startsWith("fired:"));
  assert.deepEqual(rows.map((li) => textOf(find(li, "n-note-head"))), ["リマインド · 月ごとの集計 · 11:10", "リマインド · 09:30"]);
  const open = find(rows[0], "n-rem-btn");
  assert.deepEqual(open.map((b) => [textOf(b), b.props["aria-label"]]), [["開く", "「薬を飲む (食後)」を頼んだ会話を開く"]]);
  press(open[0]);
  assert.deepEqual(find(rows[1], "n-rem-btn"), []);
  assert.deepEqual(calls, ["open 5"]);
});

test("n-run: 鳴ったリマインドも読み、下のタブの数に入れる。口が無い（404）間は行を出さない", async () => {
  const f = fakeEnv({ hash: "", kept: { [NOTICES_SEEN_KEY]: at(1, 30) } });
  for (const [path, r] of Object.entries(routes())) f.http.routes.set(path, r);
  f.http.routes.set("/api/reminders/fired", { status: 200, body: { reminders: FIRED } });
  createApp(f.env).start();
  await flush();
  assert.equal(f.http.gets("/api/reminders/fired"), 1);
  const last = (): Obj => f.draws.at(-1) as Obj;
  assert.deepEqual(last().badges.notices, { count: 4 });
  last().on.tab("notices");
  assert.ok(last().notices.rows.some((r: Obj) => r.key === `fired:7:${at(2, 10)}`));
  // 口が無いサーバー
  const u = boot("", { [NOTICES_SEEN_KEY]: at(1, 30) });
  await flush();
  assert.equal(u.http.gets("/api/reminders/fired"), 1);
  assert.deepEqual(u.last().badges.notices, { count: 3 });
  u.last().on.tab("notices");
  assert.equal(u.last().notices.state, "ready");
  assert.equal(u.last().notices.rows.some((r: Obj) => r.kind === "fired"), false);
});
