// 新しい入口の通知のタブの面（docs/plan/web-ui-home.md §4.6 の N4b）: n-notice.js の noticesView が作った表を描く。props だけで描く（状態を持たない）。
// 行は GitHub・知らせ・右腕のまとめを 1 つの流れで（時刻の新しい順）。GitHub の［対応］で on.act(id)（押している間・押せない通知は disabled。押せない理由は title）、
// 右腕のまとめの［読む］で on.hand()、鳴ったリマインドの［開く］（頼んだ会話を Web で開ける時だけ）で on.open(channelId)。［対応］の結果と失敗は、その行の下に 1 行（話題が出来た・もう在る時は［開く］で on.open(channelId)）。
// 題は、GitHub の PR・Issue と Discord の知らせのリンクが在る時だけ新しいタブで開くリンク
import { html } from "./c-lib.js";
import { View } from "./n-view.js";

/** 行と字のクラス（字をつないで作らない） */
const ROW = { plain: { class: "n-note" }, hot: { class: "n-note n-note-hot" } };
const MSG = { ok: { class: "n-task-msg" }, err: { class: "n-task-msg n-task-err" } };

/** 行の id（"gh:5" → "5"） */
const idOf = (key) => (typeof key === "string" && key.startsWith("gh:") ? key.slice(3) : "");

/** 強く知らせる行か（自分宛ての GitHub・danger の知らせ。頭の前に --stop の丸） */
const hot = (r) => (r.kind === "github" && r.level === "red") || (r.kind === "notice" && r.level === "danger");

/** 押した行の 1 行（結果は role=status、失敗は role=alert。話題が出来た・もう在る時は［開く］） */
function msgLine(m, call) {
  if (!m || typeof m !== "object") return null;
  const err = m.kind === "err";
  return html`<div class="n-task-mr">
    <p class=${err ? MSG.err.class : MSG.ok.class} role=${err ? "alert" : "status"}>${m.text}</p>
    ${typeof m.open === "string" && m.open !== "" ? html`<button type="button" class="n-rem-btn n-note-open" onClick=${() => call("open", m.open)}>開く</button>` : null}
  </div>`;
}

/** 行の操作（GitHub は［対応］、右腕のまとめは［読む］、鳴ったリマインドは［開く］） */
function acts(r, call) {
  if (r.kind === "fired") {
    if (typeof r.open !== "string" || r.open === "") return null;
    return html`<div class="n-rem-acts"><button type="button" class="n-rem-btn" aria-label=${r.openName} onClick=${() => call("open", r.open)}>開く</button></div>`;
  }
  if (r.kind === "lead") {
    return html`<div class="n-rem-acts"><button type="button" class="n-rem-btn" aria-label=${r.readName} onClick=${() => call("hand")}>読む</button></div>`;
  }
  if (!r.act) return null;
  const off = !r.act.can || r.act.busy === true;
  return html`<div class="n-rem-acts">
    <button type="button" class="n-rem-btn n-note-act" aria-label=${r.act.name} title=${r.act.reason || undefined} disabled=${off} onClick=${() => call("act", idOf(r.key))}>対応</button>
  </div>`;
}

/** 通知の 1 行（上に 種類 · 場所 · 時刻、題、補足、操作、押した行の 1 行） */
function noteRow(r, call) {
  return html`<li key=${r.key} class=${hot(r) ? ROW.hot.class : ROW.plain.class} data-k=${r.key}>
    <span class="n-note-head">${[r.word, r.head].filter((s) => s).join(" · ")}</span>
    ${r.href
      ? html`<a class="n-note-tx n-note-ln" href=${r.href} target="_blank" rel="noreferrer noopener">${r.title}</a>`
      : html`<span class="n-note-tx">${r.title}</span>`}
    ${r.note ? html`<span class="n-note-sub">${r.note}</span>` : null}
    ${acts(r, call)}
    ${msgLine(r.msg, call)}
  </li>`;
}

/** 通知のタブの面。view は noticesView の結果（無ければ読み込み中）、on = { act(id), open(channelId), hand() }、lead は頭の題の左（1024px 以上の「‹ 会話」。§4.6 の N6a） */
export function Notices({ view, on, lead }) {
  const v = view && typeof view === "object" ? view : { state: "wait" };
  const h = on || {};
  const call = (name, ...args) => {
    if (typeof h[name] === "function") h[name](...args);
  };
  if (v.state !== "ready") return html`<${View} title="通知" lead=${lead}><div class="n-notes"><p class="n-tasks-msg" aria-busy="true">読み込み中</p></div><//>`;
  const rows = Array.isArray(v.rows) ? v.rows : [];
  return html`<${View} title="通知" lead=${lead}>
    <div class="n-notes">
      ${rows.length === 0 ? html`<p class="n-tasks-msg">通知はありません。</p>` : html`<ul class="n-tasks-list">${rows.map((r) => noteRow(r, call))}</ul>`}
    </div>
  <//>`;
}
