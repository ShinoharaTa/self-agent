// 新しい入口の「動いている」（docs/plan/web-ui-home.md §4.6 の N1c）: 実行中のターン・順番待ち・［続ける］の形を作る純粋な関数と字。画面の物・時計に触らない（今の時刻は呼ぶ側が now で渡す）。引数が変でも投げない。
// 決まりは今の画面と同じ: 許可待ちの字は api.js の waitingText、経過は受け取った後の時間を足す（api.js の runningElapsed）、［続ける］を出す条件は chat.js の continuable、［止める］は実行中のターンが消えるまで押せない（chat.js の aborting）
// 見た目の字は案 D の見本（いま · 経過、「順番待ち。前の話題が終わると始まります。」、「動いている N · 待ち N」）
// 利用枠待ち（docs/plan/rate-limit-retry.md §4.6。#483 の PR-3b）: 会話の尾に「利用枠の上限で止まりました。HH:MM ごろ自動でやり直します」と［やり直さない］、右の柱の順番待ちの後ろに利用枠待ちの行
import { hm } from "./n-time.js";
import { limitText, limitedUntil } from "./n-topic.js";


/** 順番待ちの会話の文 */
export const QUEUED_TEXT = "順番待ち。前の話題が終わると始まります。";
/** 手順がまだ無い時の「いま」 */
const NOW_FIRST = "考えています";
/** 一覧の順番待ちの行の「いま」 */
const NOW_QUEUED = "順番待ち";

const str = (value) => (typeof value === "string" ? value : "");
const listOf = (data, key) => (data && typeof data === "object" && Array.isArray(data[key]) ? data[key] : []);
const num = (value) => (typeof value === "number" && Number.isFinite(value) ? value : 0);

/** 実行中のターンの並び（channelId が字の物だけ。同じ会話は先の 1 つ） */
function runsOf(running) {
  if (!Array.isArray(running)) return [];
  const seen = new Set();
  const out = [];
  for (const r of running) {
    if (!r || typeof r !== "object" || typeof r.channelId !== "string" || r.channelId === "" || seen.has(r.channelId)) continue;
    seen.add(r.channelId);
    out.push(r);
  }
  return out;
}

/** 実行中のターンの会話の id（受け取った順。同じ会話は 1 つ） */
export function runIds(running) {
  return runsOf(running).map((r) => r.channelId);
}

/** その会話の実行中のターン（無ければ null） */
export function runOf(running, channelId) {
  return runsOf(running).find((r) => r.channelId === channelId) || null;
}

/** 経過の字（「1:05」。1 時間を超えたら「1:02:05」） */
export function clockText(ms) {
  const s = Math.max(0, Math.floor(num(ms) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? h + ":" + String(m).padStart(2, "0") + ":" + ss : m + ":" + ss;
}

/** 経過（ms）。サーバーが測った elapsedMs に、受け取った時刻 at から今 now までを足す（時計が戻っても減らさない） */
export function runElapsed(run, at, now) {
  return num(run && run.elapsedMs) + Math.max(0, num(now) - num(at));
}

/** 許可を待っている要求の 1 行（api.js の waitingText と同じ）。待っていなければ null */
function waitingText(run) {
  const w = run && run.waitingPermission;
  if (!w || typeof w.toolName !== "string") return null;
  if (w.toolName === "AskUserQuestion") return "質問の答えを待っています";
  return "許可を待っています: " + (typeof w.displayName === "string" && w.displayName !== "" ? w.displayName : w.toolName);
}

/** 「いま」の字（許可待ち → 直近の手順 → 最後の手順 → 考えています） */
export function nowText(run) {
  const waiting = waitingText(run);
  if (waiting !== null) return waiting;
  if (run && typeof run.label === "string" && run.label !== "") return run.label;
  const steps = run && Array.isArray(run.steps) ? run.steps.filter((s) => typeof s === "string" && s !== "") : [];
  return steps.length > 0 ? steps[steps.length - 1] : NOW_FIRST;
}

/** 一覧（話題と右腕）の会話の id（"ch:" を外した物）→ 項目 */
function entries(topics) {
  const out = new Map();
  for (const e of [...listOf(topics, "topics"), ...listOf(topics, "rightHands")]) {
    if (e && typeof e === "object" && typeof e.id === "string" && e.id.startsWith("ch:") && e.id.length > 3 && !out.has(e.id.slice(3))) out.set(e.id.slice(3), e);
  }
  return out;
}

/** 会話の題（一覧で引けた物。無ければ「会話」） */
export function liveTitle(topics, id) {
  const e = entries(topics).get(id);
  return str(e && e.title) || "会話";
}

/** 会話の尾の利用枠待ちの文（時刻が読めなければ時刻を除く） */
export function limitTail(until, zone) {
  const t = hm(until, zone);
  return "利用枠の上限で止まりました。" + (t === "" ? "" : t + " ごろ") + "自動でやり直します";
}

/** サーバーの待つ文（limit-retry.ts の limitRetryWaitingText。時刻入り）。取り消した文（LIMIT_RETRY_DROPPED_TEXT）は当たらない */
const WAITING_RE = /^利用枠の上限で止まりました。\d{1,2}:\d{2} ごろ自動でやり直します/;

/** 最後の行が、待つ文の返事か（尾で同じ文を繰り返さない） */
const saysWaiting = (last) => !!last && typeof last === "object" && last.kind === "agent" && typeof last.text === "string" && WAITING_RE.test(last.text);

/** 順番待ちの会話の id（一覧で queued が真で、実行中のターンが無い物。一覧の順） */
function queuedIds(topics, runs) {
  const busy = new Set(runs.map((r) => r.channelId));
  return [...entries(topics)].filter(([id, e]) => e.queued === true && !busy.has(id)).map(([id]) => id);
}

/** 1 つのターンの形（いま・経過・手順の数・［止める］。止められないターンは stop が null。busy は止めている最中） */
function runRow(run, at, now, stopping) {
  return {
    now: nowText(run),
    elapsed: clockText(runElapsed(run, at, now)),
    steps: Math.max(0, Math.floor(num(run.toolCalls))),
    stop: run.abortable === true ? { busy: stopping instanceof Map && stopping.has(run.channelId) } : null,
  };
}

/**
 * 頭の「動いている N · 待ち N」と、押すと開く一覧。running はデータ層の running、topics は話題の一覧、at は running を受け取った時刻、now は今、
 * stopping は止めている最中の会話（id → turnSeq の Map）、open は一覧を開いているか。動いている・待ちがどちらも 0 なら null（行を出さない）。
 * 一覧の行は 動いている（受け取った順）→ 順番待ち（一覧の順）。題は一覧で引けた物、無ければ「会話」
 */
export function liveView({ running, topics, at, now, stopping, open }) {
  const runs = runsOf(running);
  const waits = queuedIds(topics, runs);
  if (runs.length === 0 && waits.length === 0) return null;
  const title = (id) => liveTitle(topics, id);
  const rows = [
    ...runs.map((r) => ({ id: r.channelId, kind: "run", title: title(r.channelId), ...runRow(r, at, now, stopping) })),
    ...waits.map((id) => ({ id, kind: "wait", title: title(id), now: NOW_QUEUED, elapsed: null, steps: null, stop: null })),
  ];
  return { run: runs.length, wait: waits.length, open: open === true, rows };
}

/**
 * 会話の尾（行の後ろ）。id は開いている会話、chan はチャンネルの種類、turns はデータ層の turns[id]（読めた物）、continued は［続ける］・［もう一度送る］を受け付けた返事の id の Set、
 * continuing はそれを送っている最中の会話の Set。{ run, wait, cont } か、どれも無ければ null。
 * run: 実行中のターン（runRow の形）。wait: 順番待ちなら QUEUED_TEXT。cont: 最後の行が止まった返事で、セッションで、実行中のターンが無く、まだ受け付けていない時だけ { key, busy, kind }。
 * kind は手順の上限なら "cont"（［続ける］）、失敗（利用枠の上限を含む）なら "resend"（［もう一度送る］。#622）。
 * limit: 一覧でその会話が利用枠待ち（limited）で、Claude Code のチャンネルでなく、実行中のターンが無く、［やり直さない］をまだ受け付けていない時だけ { key, text, busy }（#483）。
 * text は最後の行が待つ文の返事なら null（印と文を出さず、ボタンだけ）。行がまだ読めていない時だけ文を出す。
 * key は "<id>|<until>"（dropped は受け付けた key の Set。一覧が読み直されるまで出さない）、busy は送っている最中（noretrying は会話の id の Set）。zone は時刻の字のため
 */
export function tailView({ id, chan, turns, running, topics, at, now, stopping, continued, continuing, zone, dropped, noretrying }) {
  if (typeof id !== "string" || id === "") return null;
  const runs = runsOf(running);
  const run = runs.find((r) => r.channelId === id) || null;
  const wait = run === null && queuedIds(topics, runs).includes(id) ? QUEUED_TEXT : null;
  const rows = listOf(turns, "turns");
  const last = rows.length > 0 ? rows[rows.length - 1] : null;
  const stopped = !!last && typeof last === "object" && last.kind === "agent" && chan === "session" && run === null && !(continued instanceof Set && continued.has(last.id));
  // 失敗のうち送り直せるのは、サーバーの失敗の返事（FAILURE_REPLY。利用枠の上限で自動にしない・諦めた時は理由が後に付く）の行だけ
  // （プロジェクトのセッションを動かせない等の失敗は 409 not_failed になる）
  const kind =
    stopped && last.outcome === "max_turns"
      ? "cont"
      : stopped && last.outcome === "failed" && typeof last.text === "string" && last.text.startsWith(RESENDABLE_TEXT)
        ? "resend"
        : null;
  const cont = kind !== null ? { key: last.id, busy: continuing instanceof Set && continuing.has(id), kind } : null;
  const until = run === null && chan !== "cc" ? limitedUntil(entries(topics).get(id)) : null;
  const limitKey = until === null ? null : id + "|" + until;
  const limit =
    limitKey !== null && !(dropped instanceof Set && dropped.has(limitKey))
      ? { key: limitKey, text: saysWaiting(last) ? null : limitTail(until, zone), busy: noretrying instanceof Set && noretrying.has(id) }
      : null;
  if (run === null && wait === null && cont === null && limit === null) return null;
  return { run: run === null ? null : runRow(run, at, now, stopping), wait, cont, limit };
}

/** 送り直せる失敗の返事の字（サーバーの FAILURE_REPLY。利用枠の上限で止まった時も同じ字） */
export const RESENDABLE_TEXT = "処理に失敗しました。時間をおいてもう一度送ってください。";

/** 止めている最中の印を、実行中のターンが消えた・別のターンになった会話から外した新しい Map（替わらなければ同じ物） */
export function pruneStopping(stopping, running) {
  if (!(stopping instanceof Map) || stopping.size === 0) return stopping;
  const runs = runsOf(running);
  const next = new Map([...stopping].filter(([id, seq]) => runs.some((r) => r.channelId === id && r.turnSeq === seq)));
  return next.size === stopping.size ? stopping : next;
}

/** 落ちた約束の値（{ status, code }）の字。401 はつなぎ直しの面が出るので null */
function noteOf(err, other, codes) {
  const e = err && typeof err === "object" ? err : {};
  if (e.status === 401) return null;
  if (typeof e.code === "string" && Object.hasOwn(codes, e.code)) return codes[e.code];
  if (e.status === 404) return "この操作は古くなっています";
  if (e.status === 0) return other + "サーバーにつながりません";
  return other + "もう一度試してください";
}

/** ［止める］が通らなかった時の字（409 は今の画面と同じ「この操作は古くなっています」） */
export const stopNote = (err) => noteOf(err, "止められませんでした。", { stale: "この操作は古くなっています" });
/** ［続ける］が通らなかった時の字（今の画面と同じ: 実行中は「実行中のターンがあります」） */
export const contNote = (err) => noteOf(err, "続けられませんでした。", { running: "実行中のターンがあります", stale: "この操作は古くなっています" });
/** ［もう一度送る］が通らなかった時の字（実行中は［続ける］と同じ。送り直せない（再起動の後・区切りの後など）は「この返事は送り直せません」、口が無い（404）は「この操作は古くなっています」） */
export const resendNote = (err) => noteOf(err, "送り直せませんでした。", { running: "実行中のターンがあります", not_failed: "この返事は送り直せません" });
/** ［やり直さない］が通らなかった時の字（409 stale = もう利用枠待ちでない（放った・取り消した・諦めた）は［止める］と同じ「この操作は古くなっています」） */
export const noretryNote = (err) => noteOf(err, "取り消せませんでした。", { stale: "この操作は古くなっています" });

// ===== 右の柱の「動いている」の札（§4.6 の N6b。1024px 以上だけ） =====
// 形は案 D の PC の右の柱: 札ごとに 題・直近 3 行・いま · 経過・［止める］・小さい入力欄。札の下に順番待ちの行。行の字は案 D の logLines と同じ削り方（知らせの行は入れない）

/** 札に出す直近の行の数 */
export const CARD_LINES = 3;

/** 札の 1 行の字: コードの段は「（コード）」、<#番号> は「題」（引けなければ消す）、印の字（` * # >）を外し、改行を空白に */
export function cardLine(text, names) {
  const n = names instanceof Map ? names : new Map();
  return str(text)
    .replace(/```[\s\S]*?(```|$)/g, "（コード）")
    .replace(/<#([1-9]\d*)>/g, (all, id) => (n.has(id) ? "「" + n.get(id) + "」" : ""))
    .replace(/[`*#>]/g, "")
    .replace(/\s*\n+\s*/g, " ")
    .trim();
}

/** その会話の直近の行（自分・返事。送っている最中の文も自分の行で後ろに。字の無い行は飛ばす）。読めていなければ空 */
function cardLines(t, sends, names) {
  const rows = [];
  if (!t || typeof t !== "object" || t.loaded !== true || t.missing === true) return rows;
  for (const turn of listOf(t, "turns")) {
    if (!turn || typeof turn !== "object" || (turn.kind !== "owner" && turn.kind !== "agent")) continue;
    const text = cardLine(turn.text, names);
    if (text !== "") rows.push({ key: String(turn.id), me: turn.kind === "owner", text });
  }
  for (const s of Array.isArray(sends) ? sends : []) {
    if (!s || typeof s !== "object" || s.state !== "sending" || typeof s.text !== "string") continue;
    const text = cardLine(s.text, names);
    if (text !== "") rows.push({ key: "s:" + String(s.key), me: true, text });
  }
  return rows.slice(-CARD_LINES);
}

/**
 * 右の柱の札の形（livesView）。running・topics・at・now・stopping は liveView と同じ、turns と sends はデータ層の turns・sends（会話の id → 物）。
 * { run, wait, cards, waits }。cards は動いている会話ごと（受け取った順）に { id, title, lines, now, elapsed, stop }（lines は { key, me, text }。読めていない会話は空）、
 * waits は順番待ちの会話ごと（一覧の順）に { id, title, limit: null }、その後ろに利用枠待ちの会話（動いている・順番待ちでない物。一覧の順）ごとに { id, title, limit: 「利用枠待ち · HH:MM ごろ」 }（#483）。
 * 入力欄の形は呼ぶ側が足す（n-send.js の composeView）。zone は利用枠待ちの時刻の字のため
 */
export function livesView({ running, topics, turns, sends, at, now, stopping, zone }) {
  const runs = runsOf(running);
  const names = new Map([...entries(topics)].filter(([, e]) => str(e.title) !== "").map(([id, e]) => [id, e.title]));
  const tt = turns && typeof turns === "object" ? turns : {};
  const ss = sends && typeof sends === "object" ? sends : {};
  const cards = runs.map((r) => {
    const row = runRow(r, at, now, stopping);
    return { id: r.channelId, title: liveTitle(topics, r.channelId), lines: cardLines(tt[r.channelId], ss[r.channelId], names), now: row.now, elapsed: row.elapsed, stop: row.stop };
  });
  const queued = queuedIds(topics, runs);
  const busy = new Set([...runs.map((r) => r.channelId), ...queued]);
  const limits = [...entries(topics)]
    .filter(([id, e]) => !busy.has(id) && limitedUntil(e) !== null)
    .map(([id, e]) => ({ id, title: liveTitle(topics, id), limit: limitText(limitedUntil(e), zone) }));
  const waits = [...queued.map((id) => ({ id, title: liveTitle(topics, id), limit: null })), ...limits];
  return { run: cards.length, wait: waits.length, cards, waits };
}
