// 新しい入口の「この話題」の 1 枚の形（docs/plan/web-ui-home.md §2.4 の 5〜7・§4.6 の N2c）: 会話の読み（GET …/turns の channel）と話題の一覧から「描く物の表」を作る純粋な関数と字だけ。
// 画面の物・時計に触らない（今の時刻は呼ぶ側が now で渡す）。決まりと字は今の画面と同じ: 操作の行は chat.js の sessionMenu（待ちにする・閉じる はセッションだけ、会話を新しくする はどれも。
// 押せない時は理由の字）、確かめの字は chat.js の closeSession・renew、結果と失敗の字は chat.js の setWaiting・opFailed、許可のモードは shell.js の MODE_ROWS・modeBusy・setMode、
// リンクは chat.js の discordUrl・pageUrl。Claude Code のチャンネルは操作を写さず（リモコンには手をかけない）、今の殻のその会話へのリンクを 1 行足す。要約を待っている間（閉じる・新しくするが受け付けられてから、後ろに行が来るか閉じるまで。SUMMARY_MAX_MS で諦める）は chat.js の pendingOf と同じ

import { oldHref } from "./n-route.js";

/** 要約を待っている間の字（chat.js の BUSY_TEXT と同じ） */
export const BUSY_TEXT = "要約しています。終わると使えます";
/** 古い操作・閉じている時の字（chat.js の STALE_TEXT・CLOSED_TEXT と同じ） */
export const STALE_TEXT = "この操作は古くなっています";
export const CLOSED_TEXT = "このセッションは閉じています";
/** 要約を待つ印を諦めるまでの時間（ms。chat.js の PENDING_MAX_MS と同じ） */
export const SUMMARY_MAX_MS = 3 * 60 * 1000;
/** 許可のモードを変えられない間の字（shell.js の MODE_BUSY と同じ） */
export const MODE_BUSY = "担当が作業中です。終わってから変えてください";
/** 選べる許可のモードと字（shell.js の MODE_ROWS・サーバーの MODE_LABELS と同じ字。片方を直したらもう片方も直す） */
export const MODE_ROWS = Object.freeze([
  Object.freeze({ id: "default", label: "default（使うたびに確認）" }),
  Object.freeze({ id: "acceptEdits", label: "acceptEdits（編集は確認なし）" }),
  Object.freeze({ id: "plan", label: "plan（計画だけ）" }),
]);
/** 確かめの字（chat.js の closeSession・renew の確認と同じ。題・本文・押す字） */
export const ASK = Object.freeze({
  close: Object.freeze({ title: "閉じますか", body: "会話を要約してから完了に移します。やることの候補があれば、ここか Discord で選んでから閉じます。", ok: "閉じる" }),
  renew: Object.freeze({ title: "会話を新しくしますか", body: "今の会話を要約して、新しい会話に引き継ぎます。状態は変わりません。", ok: "新しくする" }),
  // モデルを変える（docs/plan/models.md §5 の PR-5）は押す字の代わりにモデルの行を並べ、押したモデルで送る
  model: Object.freeze({ title: "モデルを変えますか", body: "会話は新しくなり、要点を引き継ぎます。要約は今のモデルで作ります。", ok: "" }),
});
/** モデルを変えられない話題の字 */
export const MODEL_PERSONA_TEXT = "モデルを変えられるのは既定の人格の話題だけです";
/** Discord のチャンネルの URL の頭（chat.js の DISCORD_PREFIX と同じ） */
const DISCORD_PREFIX = "https://discord.com/channels/";
/** 確かめの題の対象の字の長さ（ui.js の TARGET_MAX と同じ） */
const TARGET_MAX = 80;

const str = (value) => (typeof value === "string" ? value : "");

/** Discord で開く URL（chat.js の discordUrl と同じ。頭が違えば null） */
export const discordUrl = (url) => (typeof url === "string" && url.startsWith(DISCORD_PREFIX) ? url : null);
/** プロジェクトのページの URL（chat.js の pageUrl と同じ。http(s) でなければ null） */
export const pageUrl = (url) => (typeof url === "string" && /^https?:\/\//.test(url) ? url : null);

/** 確かめの対象の 1 行（ui.js の targetLine と同じ。空なら ""） */
export function targetLine(text) {
  const chars = [...str(text).replace(/\s+/g, " ").trim()];
  if (chars.length === 0) return "";
  return "「" + (chars.length > TARGET_MAX ? chars.slice(0, TARGET_MAX).join("") + "…" : chars.join("")) + "」";
}

/** サーバーから受け取った最後の行の id（仮の行を除く。無ければ 0。chat.js の lastRealId と同じ） */
export function lastRealId(turns) {
  const list = turns && typeof turns === "object" && Array.isArray(turns.turns) ? turns.turns : [];
  const real = list.filter((r) => r !== null && typeof r === "object" && r.optimistic !== true && typeof r.id === "number");
  return real.length > 0 ? real[real.length - 1].id : 0;
}

/**
 * 要約を待つ印（{ kind: "close" | "renew", afterId, at }）がまだ生きているか（chat.js の pendingOf と同じ向き）。
 * afterId より後の行が来た・閉じる の後に完了になった・SUMMARY_MAX_MS 経った なら終わり
 */
export function summaryLive(mark, turns, now) {
  if (!mark || typeof mark !== "object") return false;
  if (lastRealId(turns) > mark.afterId) return false;
  const ch = turns && typeof turns === "object" && turns.channel && typeof turns.channel === "object" ? turns.channel : null;
  if (mark.kind === "close" && ch && ch.state === "done") return false;
  return !(typeof now === "number" && now - mark.at >= SUMMARY_MAX_MS);
}

/** 落ちた約束の値（{ status, code }）の字（chat.js の opFailed と api.js の文と同じ）。401 はつなぎ直しの面が出るので null */
export function opNote(err) {
  const e = err && typeof err === "object" ? err : {};
  if (e.status === 401) return null;
  if (e.status === 404) return STALE_TEXT;
  if (e.status === 409) return e.code === "no_draft" ? STALE_TEXT : e.code === "closing" ? BUSY_TEXT : CLOSED_TEXT;
  if (e.status === 0) return "サーバーにつながりません";
  return "操作に失敗しました。もう一度試してください";
}

/** モデルを変えるのが通らなかった時の字（サーバーの /renew model: の断りと同じ向き）。401 は null */
export function modelNote(err) {
  const e = err && typeof err === "object" ? err : {};
  if (e.status === 401) return null;
  if (e.status === 409 && e.code === "busy") return MODE_BUSY;
  if (e.status === 409 && e.code === "persona") return MODEL_PERSONA_TEXT;
  if (e.status === 409 && e.code === "same_model") return "もうそのモデルです";
  if (e.status === 409 && e.code === "not_session") return "モデルを変えられるのはセッションだけです";
  if (e.status === 409) return CLOSED_TEXT;
  if (e.status === 400 && e.code === "invalid_model") return "そのモデルは使えません";
  return opNote(e);
}

/** モデルを変えるのを受け付けた時の字 */
export const modelText = (label) => "受け付けました。要約してから " + str(label) + " に変えます";

/** 許可のモードが通らなかった時の字（shell.js の setMode と同じ）。401 は null */
export function modeNote(err) {
  const e = err && typeof err === "object" ? err : {};
  if (e.status === 401) return null;
  if (e.status === 409 && e.code === "busy") return MODE_BUSY;
  if (e.status === 409 && e.code === "closed") return "閉じています";
  if (e.status === 409 && e.code === "not_project") return "このセッションに許可のモードはありません。";
  if (e.status === 0) return "サーバーにつながりません";
  return "操作に失敗しました。もう一度試してください";
}

/** 待ちにした時の字（chat.js の setWaiting と同じ） */
export const waitText = (title) => "「" + str(title) + "」を待ちにしました";
/** 許可のモードを替えた時の字（shell.js の setMode と同じ） */
export const modeText = (value) => "許可のモードを " + str(value) + " にしました";

/** チャンネルの題（chat.js の channelTitle と同じ: セッションは題、Claude Code は名前、入口は # と名前） */
export function chanTitle(ch) {
  const c = ch && typeof ch === "object" ? ch : {};
  if (c.kind === "session") return str(c.title) || "セッション";
  if (c.kind === "cc") return str(c.name) || "Claude Code";
  return "#" + (str(c.name) || str(c.kind));
}

/** 一覧の中のその会話の話題の行（無ければ null） */
function topicOf(topics, id) {
  const list = topics && typeof topics === "object" && Array.isArray(topics.topics) ? topics.topics : [];
  return list.find((t) => t !== null && typeof t === "object" && t.id === "ch:" + id) || null;
}

/** 許可のモードを変えられない間（shell.js の modeBusy と同じ: 作業中と、許可の要求・質問の待ち） */
function modeBusy(t) {
  if (!t) return false;
  if (t.mark === "running") return true;
  return !!t.turn && typeof t.turn === "object" && (t.turn.kind === "permission" || t.turn.kind === "question");
}

/**
 * 「この話題」の 1 枚の表。id は会話のチャンネル、turns はデータ層の turns[id]、topics は話題の一覧、title は会話の面の題、pending はデータ層の押した印、
 * summing はこの会話の要約を待つ印（無ければ null）、ask は確かめを出している操作（"close" | "renew" | "model" | null）、msg は押した行の 1 行（{ key, kind: "ok" | "err", text } か null）、now は今の時刻。
 * models は n-start.js の modelsOf の結果（null なら モデルを変える の行を出さない）。
 * 返す: { state: "wait" | "missing" | "ready", title, acts: [{ key, label, off, why, ask, msg }], ask（確かめの { key, title, target, body, ok, choices? } か null。
 * choices はモデルを変えるの確かめだけで [{ key, label, now }]（now は話題の今のモデル。押せない）),
 * mode（{ value, options, off, why, msg } か null）, links: [{ key, label, href, here? }] }（here が真のリンクは同じタブで開く）。
 * 操作の行は セッション（kind session）なら 待ちにする・閉じる・会話を新しくする（既定の人格の話題で、モデルの一覧が読めていれば モデルを変える も）、
 * 入口（#inbox・#tasks・人格の入口）なら 会話を新しくする だけ、Claude Code のチャンネルは無し。
 * off は押せないか（送っている最中・要約を待っている・状態で押せない）、why は押せない理由の字（送っている最中は ""）。同じ入力には同じ出力で、入力を書き換えない
 */
export function opsView({ id, turns, topics, title, pending, summing, ask, msg, now, models }) {
  const t = turns && typeof turns === "object" ? turns : null;
  const state = typeof id !== "string" || id === "" || (t && t.missing) ? "missing" : !t || !t.loaded || !t.channel || typeof t.channel !== "object" ? "wait" : "ready";
  const name = str(title) || "会話";
  if (state !== "ready") return { state, title: name, acts: [], ask: null, mode: null, links: [] };
  const ch = t.channel;
  const p = pending && typeof pending === "object" ? pending : {};
  const busy = summaryLive(summing, t, now);
  const line = (key) => (msg && typeof msg === "object" && msg.key === key ? msg : null);
  const acts = [];
  if (ch.kind === "session") {
    const waitOff = ch.state !== "active";
    const closeOff = ch.state === "done";
    acts.push({ key: "wait", label: "待ちにする", off: busy || waitOff || !!p["wait:" + id], why: busy ? BUSY_TEXT : waitOff ? "進行中のときだけ" : "", ask: false, msg: line("wait") });
    acts.push({ key: "close", label: "閉じる", off: busy || closeOff || !!p["close:" + id], why: busy ? BUSY_TEXT : closeOff ? "閉じています" : "", ask: ask === "close", msg: line("close") });
  }
  if (ch.kind === "session" || ch.kind === "inbox" || ch.kind === "tasks") {
    acts.push({ key: "renew", label: "会話を新しくする", off: busy || !!p["renew:" + id], why: busy ? BUSY_TEXT : "", ask: ask === "renew", msg: line("renew") });
  }
  // モデルを変える（docs/plan/models.md §5）: 既定の人格のセッションだけ（#inbox・#tasks は対象外。人格の話題は人格のモデルが決める）
  const list = models && typeof models === "object" && Array.isArray(models.models) ? models.models : [];
  if (ch.kind === "session" && str(ch.persona) === "default" && list.length > 0) {
    const closed = ch.state === "done";
    acts.push({ key: "model", label: "モデルを変える", off: busy || closed || !!p["model:" + id], why: busy ? BUSY_TEXT : closed ? "閉じています" : "", ask: ask === "model", msg: line("model") });
  }
  // 確かめは、出している操作の行が押せる間だけ
  const asking = acts.find((a) => a.ask && !a.off);
  for (const a of acts) if (a !== asking) a.ask = false;
  const askView = asking ? { key: asking.key, title: ASK[asking.key].title, target: targetLine(chanTitle(ch)), body: ASK[asking.key].body, ok: ASK[asking.key].ok } : null;
  if (askView && askView.key === "model") {
    // 今のモデル: 話題に付いたモデル。付いていなければ全体の既定（字が同じ行。n-start.js の placeModel と同じ引き方）
    const cur = ch.model && typeof ch.model === "object" ? ch.model : null;
    const nowKey = cur ? (typeof cur.key === "string" ? cur.key : null) : (list.find((m) => m.label === str(models.defaultLabel)) || {}).key || null;
    askView.choices = list.map((m) => ({ key: m.key, label: m.label, now: m.key === nowKey }));
  }
  const dir = ch.kind === "session" && ch.projectDir && typeof ch.projectDir === "object" ? ch.projectDir : null;
  let mode = null;
  if (dir && typeof dir.permissionMode === "string" && dir.permissionMode !== "") {
    const stuck = modeBusy(topicOf(topics, id));
    mode = { value: dir.permissionMode, options: MODE_ROWS, off: stuck || !!p["mode:" + id], why: stuck ? MODE_BUSY : "", msg: line("mode") };
  }
  const links = [];
  // Claude Code のチャンネルの操作（RC で開く・閉じる など）は今の殻のその会話で（同じタブで開く）
  if (ch.kind === "cc") links.push({ key: "old", label: "今までの画面で開く", href: oldHref("#/ch/" + id), here: true });
  const page = ch.project && typeof ch.project === "object" ? pageUrl(ch.project.url) : null;
  if (page) links.push({ key: "page", label: "ページを開く", href: page });
  const discord = discordUrl(ch.link);
  if (discord) links.push({ key: "discord", label: "Discord で開く", href: discord });
  return { state, title: name, acts, ask: askView, mode, links };
}
