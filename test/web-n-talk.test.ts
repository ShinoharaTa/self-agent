import { test } from "node:test";
import assert from "node:assert/strict";

// 新しい入口の会話の面の形（src/web/static/n-talk.js の talkView・placeText。docs/plan/web-ui-home.md §4.6 の N1a-4）。純粋な関数なので、入力の表を渡して返る表を見る。
// ID・本文は作り物（"5"・"100" のような短い番号）
type Obj = Record<string, any>;
// 素の JS で型が無いので、URL を変数にして型の解決を避ける（test/web-vendor.test.ts と同じ）
const talkUrl = new URL("../src/web/static/n-talk.js", import.meta.url).href;
const { talkView, placeText } = (await import(talkUrl)) as { talkView(input: Obj): Obj; placeText(topic: unknown): string };

const ZONE = "Asia/Tokyo";
const NOW = Date.parse("2026-11-29T03:00:00.000Z");

/** 話題の一覧（右腕は "100"、話題は "5"・"7"・"8"・"9"・"11"・"12"） */
function topicsOf(): Obj {
  return {
    topics: [
      { id: "ch:5", title: "月ごとの集計", group: "project", place: { dir: "kakeibo" }, persona: null, mark: null, state: "active" },
      { id: "ch:7", title: "庭の水やり", group: "general", place: { dir: null }, persona: "相談", mark: "turn", state: "waiting" },
      { id: "ch:8", title: "RSS の取り込み", group: "other", place: { dir: "/x" }, cwdLabel: "rss", persona: null, mark: "running", state: "active" },
      { id: "ch:9", title: "済んだ話", group: "general", place: { dir: "/y" }, persona: null, mark: null, state: "done" },
      { id: "ch:11", title: "待ちの話", group: "project", place: { dir: "w" }, persona: null, mark: null, state: "waiting" },
      { id: "ch:12", title: "状態の無い話", group: "project", place: null, persona: null, mark: null, state: "x" },
      { id: "cc:abc", title: "端末", group: "other" },
    ],
    rightHands: [{ id: "ch:100", title: "右腕" }],
  };
}

let seq = 0;
const turn = (o: Obj): Obj => ({ id: ++seq, at: "2026-11-28T01:00:00.000Z", kind: "agent", source: null, persona: null, text: "", outcome: null, steps: null, toolCalls: null, durationMs: null, messageId: null, link: null, ...o });
const loaded = (turns: Array<Obj | null>, o: Obj = {}): Obj => ({ channel: { id: "5", kind: "session", name: "kakeibo-1", title: "チャンネルの題" }, turns, hasMore: false, loaded: true, missing: false, ...o });
const view = (o: Obj): Obj => talkView({ id: "5", turns: undefined, topics: topicsOf(), zone: ZONE, now: NOW, ...o });

test("n-talk: 読む前は wait、404 は missing、読めたら ready", () => {
  assert.equal(view({ turns: undefined }).state, "wait");
  assert.equal(view({ turns: { channel: null, turns: [], hasMore: false, loaded: false, missing: false } }).state, "wait");
  const missing = view({ turns: { channel: null, turns: [], hasMore: false, loaded: true, missing: true } });
  assert.equal(missing.state, "missing");
  assert.equal(missing.title, "会話");
  assert.equal(missing.canHand, true);
  // 右腕そのものが開けない時は［右腕を開く］を出さない
  assert.equal(view({ id: "100", turns: { channel: null, turns: [], hasMore: false, loaded: true, missing: true } }).canHand, false);
  const empty = view({ turns: loaded([]) });
  assert.equal(empty.state, "ready");
  assert.equal(empty.empty, true);
  assert.deepEqual(empty.rows, []);
  assert.equal(view({ turns: loaded([turn({ text: "あ" })]) }).empty, false);
  // 会話が決まらない: 一覧の前は wait、一覧が読めて右腕も無ければ開ける会話が無い（missing・ボタンなし）
  assert.equal(view({ id: null, topics: null }).state, "wait");
  const none = view({ id: null, topics: { topics: [], rightHands: [] } });
  assert.deepEqual([none.state, none.id, none.canHand, none.title], ["missing", null, false, "会話"]);
});

test("n-talk: 面の題は 一覧の題 → チャンネルの題 → 名前 →「会話」", () => {
  const rows = [turn({ text: "あ" })];
  assert.equal(view({ turns: loaded(rows) }).title, "月ごとの集計");
  assert.equal(view({ id: "100", turns: loaded(rows) }).title, "右腕");
  assert.equal(view({ id: "50", turns: loaded(rows) }).title, "チャンネルの題");
  assert.equal(view({ id: "50", turns: loaded(rows, { channel: { id: "50", name: "inbox", title: "" } }) }).title, "inbox");
  assert.equal(view({ id: "50", turns: loaded(rows, { channel: null }) }).title, "会話");
  // 読み込み中でも引ければ話題の題
  assert.equal(view({ turns: undefined }).title, "月ごとの集計");
  assert.equal(view({ id: "50", turns: undefined }).title, "会話");
});

test("n-talk: 頭は前の行が残っていない時だけ出る", () => {
  const more = view({ turns: loaded([turn({ text: "あ" })], { hasMore: true }) });
  assert.equal(more.intro, null);
  assert.equal(more.older, "more");
  const all = view({ turns: loaded([turn({ text: "あ" })], { hasMore: false }) });
  assert.notEqual(all.intro, null);
  assert.equal(all.older, "none");
  // 読めていない・消えた話題は頭を出さない
  assert.equal(view({ turns: undefined }).intro, null);
  assert.equal(view({ turns: { channel: null, turns: [], hasMore: false, loaded: true, missing: true } }).intro, null);
});

test("n-talk: 前の行を読み足している間は older が busy（前が無ければ none のまま）", () => {
  const rows = [turn({ text: "あ" })];
  assert.equal(view({ turns: loaded(rows, { hasMore: true }), olderBusy: true }).older, "busy");
  assert.equal(view({ turns: loaded(rows, { hasMore: true }), olderBusy: false }).older, "more");
  assert.equal(view({ turns: loaded(rows, { hasMore: true }) }).older, "more");
  // 真のほかは busy にしない
  assert.equal(view({ turns: loaded(rows, { hasMore: true }), olderBusy: 1 }).older, "more");
  // 前が無い会話は読み足しの最中でも none で、頭を出す
  const all = view({ turns: loaded(rows, { hasMore: false }), olderBusy: true });
  assert.deepEqual([all.older, all.intro?.kind], ["none", "topic"]);
  // 読めていない会話は none
  assert.equal(view({ turns: undefined, olderBusy: true }).older, "none");
});

test("n-talk: 面の形に種類（chan）が在り、below は無い", () => {
  const rows = [turn({ kind: "owner", text: "質問" }), turn({ text: "返事" })];
  assert.equal(view({ turns: loaded(rows) }).chan, "session");
  for (const kind of ["inbox", "tasks", "cc", "x"]) assert.equal(view({ turns: loaded(rows, { channel: { id: "5", kind, name: "n", title: "" } }) }).chan, kind, kind);
  // channel.kind が無い・字でない・channel が無い は null
  for (const channel of [{ id: "5", name: "n", title: "" }, { id: "5", kind: 1, name: "n", title: "" }, null]) {
    assert.equal(view({ turns: loaded(rows, { channel }) }).chan, null, JSON.stringify(channel));
  }
  // 読み込み中・消えた話題・会話が決まらない面にも在る（読めていなければ null）
  assert.equal(view({ turns: undefined }).chan, null);
  assert.equal(view({ turns: { channel: null, turns: [], hasMore: false, loaded: true, missing: true } }).chan, null);
  assert.equal(view({ id: null, topics: { topics: [], rightHands: [] } }).chan, null);
  // 「↓ 新しい返事」は配線（n-run.js）が描くたびに足す。面の形には無く、下端の近さ・見た行を渡しても替わらない
  const a = view({ turns: loaded(rows) });
  const b = view({ turns: loaded(rows), near: false, seenId: 0 });
  assert.equal("below" in a, false);
  assert.equal("below" in b, false);
  assert.deepEqual(a, b);
  assert.equal("below" in view({ turns: undefined }), false);
});

test("n-talk: 送っている最中の文を、行の末尾に仮の行で出す", () => {
  const rows = [turn({ kind: "owner", text: "質問" }), turn({ text: "返事" })];
  const sends = [
    { key: "1", text: "送っている 1", at: "2026-11-28T02:00:00.000Z", state: "sending" },
    { key: "2", text: "送れなかった", at: "2026-11-28T02:00:01.000Z", state: "failed", code: "bot_disconnected" },
    { key: "3", text: "送っている 2\n2 行目", at: "2026-11-28T02:00:02.000Z", state: "sending" },
  ];
  const v = view({ turns: loaded(rows), sends });
  // 全部の行の後ろに、送っている物だけ（送れなかった物は描かない）。鍵は "s:" + 送った鍵で、文は解析しない
  assert.deepEqual(v.rows.slice(2), [
    { key: "s:1", kind: "me", text: "送っている 1", pending: true },
    { key: "s:3", kind: "me", text: "送っている 2\n2 行目", pending: true },
  ]);
  assert.deepEqual(v.rows.slice(0, 2).map((r: Obj) => [r.kind, "pending" in r]), [["me", false], ["ai", false]]);
  // 空の会話に送った: 仮の行が在れば空の面ではない
  const first = view({ turns: loaded([]), sends: [sends[0]] });
  assert.deepEqual([first.rows.length, first.empty], [1, false]);
  assert.equal(view({ turns: loaded([]), sends: [sends[1]] }).empty, true);
  // 送れなかった物だけ・空・無い・形が変 は足さない
  for (const s of [[sends[1]], [], undefined, null, "x", [null, 1, { key: "9", state: "sending" }, { key: null, text: "x", state: "sending" }, { key: "8", text: "x" }]]) {
    assert.equal(view({ turns: loaded(rows), sends: s }).rows.length, 2, JSON.stringify(s));
  }
  // 読めていない・消えた話題の面には出さない
  assert.deepEqual(view({ turns: undefined, sends }).rows, []);
  assert.deepEqual(view({ turns: { channel: null, turns: [], hasMore: false, loaded: true, missing: true }, sends }).rows, []);
  // 送っている最中の物があっても入力を書き換えない
  const input = freeze({ id: "5", turns: loaded(rows), topics: topicsOf(), zone: ZONE, now: NOW, sends });
  const before = JSON.stringify(input);
  talkView(input);
  assert.equal(JSON.stringify(input), before);
});

test("n-talk: 右腕の頭は名前と 1 文、話題の頭は 人格・場所・始めた日 と題", () => {
  const rows = [turn({ kind: "divider", text: "会話を新しくしました", at: "2026-11-20T01:00:00.000Z" }), turn({ kind: "owner", text: "はじめ", at: "2026-11-27T01:00:00.000Z" })];
  const h = view({ id: "100", turns: loaded(rows) });
  assert.equal(h.hand, true);
  assert.deepEqual(h.intro, { kind: "hand", name: "右腕", text: "右腕。ほかの話題の様子を、ここでまとめて伝えます。" });
  // 右腕の題が空なら「右腕」
  const blank = topicsOf();
  blank.rightHands[0].title = "";
  assert.equal(view({ id: "100", topics: blank, turns: loaded(rows) }).intro.name, "右腕");
  // 人格なし（persona が null）· 場所 · 始めた日（区切りでない最初の行の日付）
  const t = view({ turns: loaded(rows) });
  assert.equal(t.hand, false);
  assert.deepEqual(t.intro, { kind: "topic", meta: "kakeibo · 11/27(金)", title: "月ごとの集計" });
  // 人格の名前が在れば頭に。場所の無い話題（場所の字が「なし」）は頭に場所を出さない（区切りも余らせない）
  assert.equal(view({ id: "7", turns: loaded(rows) }).intro.meta, "相談 · 11/27(金)");
  assert.equal(view({ id: "12", turns: loaded(rows) }).intro.meta, "11/27(金)");
  assert.equal(view({ id: "12", turns: loaded([]) }).intro.meta, null);
  assert.doesNotMatch(String(view({ id: "7", turns: loaded(rows) }).intro.meta), /なし/);
  // 場所が在る・ほかの場所・General は今までどおり
  assert.equal(view({ id: "8", turns: loaded(rows) }).intro.meta, "ほかの場所（rss） · 11/27(金)");
  assert.equal(view({ id: "9", turns: loaded(rows) }).intro.meta, "General · 11/27(金)");
  // 札の下の字は「なし」のまま（placeText は変えない）
  assert.equal(placeText({ group: "general", place: { dir: null } }), "なし");
  // 一覧に無い会話は場所なし。行が無ければ日付なし。出す物が無ければ 1 行目ごと null
  assert.equal(view({ id: "50", turns: loaded(rows) }).intro.meta, "11/27(金)");
  assert.equal(view({ id: "50", turns: loaded([]) }).intro.meta, null);
  assert.equal(view({ turns: loaded([]) }).intro.meta, "kakeibo");
});

test("n-talk: 場所の字は今の画面と同じ", () => {
  assert.equal(placeText({ group: "other", cwdLabel: "rss" }), "ほかの場所（rss）");
  assert.equal(placeText({ group: "other" }), "ほかの場所");
  assert.equal(placeText({ group: "general", place: { dir: "/x" } }), "General");
  assert.equal(placeText({ group: "general", place: { dir: null } }), "なし");
  assert.equal(placeText({ group: "general" }), "なし");
  assert.equal(placeText({ group: "project", place: { dir: "kakeibo" } }), "kakeibo");
  assert.equal(placeText({ group: "project", place: null }), "なし");
  assert.equal(placeText(null), "なし");
});

test("n-talk: 自分の行は解析しない", () => {
  const text = "**太字** と `コード`\n# 見出し\nhttps://example.com/a <#7>";
  const v = view({ turns: loaded([turn({ kind: "owner", text })]) });
  assert.deepEqual(v.rows, [{ key: seq, kind: "me", text }]);
  assert.equal("blocks" in v.rows[0], false);
});

test("n-talk: 終わり方は今の画面と同じ字で、done で手順 0 は出さず、知らない終わり方は「終わりました」", () => {
  const end = (o: Obj): Obj | null => view({ turns: loaded([turn({ text: "本文", ...o })]) }).rows[0].end;
  assert.equal(end({ outcome: null }), null);
  assert.equal(end({ outcome: undefined }), null);
  assert.equal(end({ outcome: "done", steps: [] }), null);
  assert.equal(end({ outcome: "done", steps: null, toolCalls: 0, durationMs: 1000 }), null);
  assert.deepEqual(end({ outcome: "done", steps: ["Read a", "Bash b"], toolCalls: 2, durationMs: 83_000 }), { tone: "plain", text: "完了（1 分 23 秒・ツール 2 回）", steps: ["Read a", "Bash b"] });
  assert.deepEqual(end({ outcome: "max_turns", steps: ["a"] }), { tone: "stop", text: "手順の上限で止まりました", steps: ["a"] });
  assert.deepEqual(end({ outcome: "aborted", toolCalls: 1, durationMs: 9_000 }), { tone: "plain", text: "中断しました（0 分 9 秒・ツール 1 回）", steps: [] });
  assert.deepEqual(end({ outcome: "failed" }), { tone: "stop", text: "止まりました", steps: [] });
  // 時間と回数の片方だけなら括弧を付けない
  assert.equal(end({ outcome: "failed", durationMs: 1000 })?.text, "止まりました");
  // 知らない終わり方は今の画面と同じ「終わりました」（印なし）で、手順も出す
  assert.deepEqual(end({ outcome: "x" }), { tone: "plain", text: "終わりました", steps: [] });
  assert.deepEqual(end({ outcome: "x", steps: ["Read a"], toolCalls: 1, durationMs: 2000 }), { tone: "plain", text: "終わりました（0 分 2 秒・ツール 1 回）", steps: ["Read a"] });
  assert.deepEqual(end({ outcome: "constructor" }), { tone: "plain", text: "終わりました", steps: [] });
});

test("n-talk: 札は出た順に 5 つまで、一覧で引けた物だけ", () => {
  const text = "<#7> と <#5> と <#7> と <#404> と <#8> と <#9> と <#11> と <#12>";
  const refs = view({ turns: loaded([turn({ text })]) }).rows[0].refs;
  // 番号は先頭 5 つ（7・5・404・8・9）のうち、引けた 4 つ
  assert.deepEqual(refs, [
    { id: "7", title: "庭の水やり", meta: "なし・あなたの番" },
    { id: "5", title: "月ごとの集計", meta: "kakeibo・進行中" },
    { id: "8", title: "RSS の取り込み", meta: "ほかの場所（rss）・作業中" },
    { id: "9", title: "済んだ話", meta: "General・完了" },
  ]);
  const meta = view({ turns: loaded([turn({ text: "<#11> <#12> <#100>" })]) }).rows[0].refs;
  // 待ち・状態なし。右腕は場所も状態も無い
  assert.deepEqual(meta, [
    { id: "11", title: "待ちの話", meta: "w・待ち" },
    { id: "12", title: "状態の無い話", meta: "なし" },
    { id: "100", title: "右腕", meta: "" },
  ]);
  // 引けない番号だけなら札なし（本文の木はそのまま）
  const none = view({ turns: loaded([turn({ text: "<#404>" })]) });
  assert.deepEqual(none.rows[0].refs, []);
  assert.equal(none.names["404"], undefined);
  assert.equal(none.names["7"], "庭の水やり");
  assert.equal(none.names["100"], "右腕");
});

test("n-talk: 知らせの字は題に替え、改行が在れば block", () => {
  const lead = "終わった話題 2 件\n<#5> 完了（4 分）\n<#404> 完了（30 秒）\n動いている 1 件";
  const rows = view({ turns: loaded([turn({ kind: "notice", text: lead, at: "2026-11-29T02:30:00.000Z" }), turn({ kind: "notice", text: "<#7> を始めました", at: "2026-11-27T05:04:00.000Z" })]) }).rows;
  assert.deepEqual(rows[0], { key: seq - 1, kind: "note", text: "終わった話題 2 件\n「月ごとの集計」 完了（4 分）\n<#404> 完了（30 秒）\n動いている 1 件", time: "11:30", block: true, refs: [{ id: "5", title: "月ごとの集計", meta: "kakeibo・進行中" }] });
  assert.deepEqual(rows[1], { key: seq, kind: "note", text: "「庭の水やり」 を始めました", time: "11/27(金) 14:04", block: false, refs: [{ id: "7", title: "庭の水やり", meta: "なし・あなたの番" }] });
});

test("n-talk: 知らない kind・空の返事は落とす", () => {
  const rows = view({
    turns: loaded([
      turn({ kind: "x", text: "知らない" }),
      turn({ text: "", outcome: null }),
      turn({ text: "", outcome: "failed" }),
      turn({ kind: "divider", text: "会話を新しくしました" }),
      null,
    ]),
  }).rows;
  assert.deepEqual(rows.map((r: Obj) => r.kind), ["ai", "cut"]);
  // 本文の無い返事は、木を持たず終わり方だけ
  assert.deepEqual(rows[0].blocks, []);
  assert.equal(rows[0].end.text, "止まりました");
  assert.deepEqual(rows[1], { key: seq, kind: "cut", text: "会話を新しくしました" });
  // 返事の本文は木になる
  const ai = view({ turns: loaded([turn({ text: "# 題\n本文" })]) }).rows[0];
  assert.deepEqual(ai.blocks.map((b: Obj) => b.type), ["heading", "paragraph"]);
});

/** 深く凍らせる */
function freeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const v of Object.values(value)) freeze(v);
    Object.freeze(value);
  }
  return value;
}

test("n-talk: 純粋（同じ入力に同じ出力・入力を書き換えない）", () => {
  const input = freeze({
    id: "100",
    turns: loaded([
      turn({ kind: "owner", text: "<#5> は？" }),
      turn({ text: "<#5> と <#7> です。", outcome: "done", steps: ["topic_list"], toolCalls: 1, durationMs: 4000 }),
      turn({ kind: "notice", text: "まとめ\n<#8> 完了" }),
      turn({ kind: "divider", text: "区切り" }),
    ]),
    topics: topicsOf(),
    zone: ZONE,
    now: NOW,
  });
  const before = JSON.stringify(input);
  const a = talkView(input);
  const b = talkView(input);
  assert.deepEqual(a, b);
  assert.notEqual(a, b);
  assert.equal(JSON.stringify(input), before);
});
