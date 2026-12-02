// 新しい入口のあなたの番のタブの面（docs/plan/web-ui-home.md §4.6 の N3a）: n-turn.js の turnView が作った表を描く。props だけで描く（状態を持たない）。
// 頭に番の数、番のカード（種類 · 場所 · 待ち始め、題、1 行の要約、［開く］。一番上の 1 枚だけ強い色）、その下に「返事が来ている」の節（番が 0 件ならこれが主役）。
// ［開く］と返事の行は on.open(channelId)。cc: の話題は取り込み（#/cc/<id>）へのリンク。
// その場で答える（§4.6 の N3b）: answer の在るカードは、1 行の要約の代わりに会話の中のカードの中身とボタン（n-card.js の CardBody）を出し、押す・選ぶは on.card(channelId, name, ...args)。
// 通らなかった時の 1 行（note）はボタンの下。答えるボタンの在るカードの［開く］は控えめの地（答えるボタンの主より弱く）。中身の無い番は［開く］だけ。
// 失敗の番（resend の在るカード。#622）は［もう一度送る］（塗り）と控えめの［開く］。押すと on.card(channelId, "resend")。送っている最中は押せない。通らなかった時の 1 行はボタンの下
import { html } from "./c-lib.js";
import { CardBody } from "./n-card.js";
import { View } from "./n-view.js";

/** カードと種類の語のクラス（字をつないで作らない） */
const CARD = { plain: { class: "n-turn" }, strong: { class: "n-turn n-turn-strong" } };
const KD = { plain: { class: "n-turn-kd" }, stop: { class: "n-turn-kd n-turn-stop" } };
/** 開く口（カードの［開く］・返事の行の全体） */
const OPEN = { btn: { class: "n-rem-btn n-turn-open" }, quiet: { class: "n-rem-btn n-turn-open n-turn-open-q" }, row: { class: "n-reply" } };
const SEP = " · ";

/** 開く口（ch: はボタン、cc: は取り込みへのリンク、どちらでもなければ出さない） */
function opener(r, call, cls, label, children) {
  if (r.href !== null) return html`<a class=${cls} href=${r.href} aria-label=${label}>${children}</a>`;
  if (r.id !== null) return html`<button type="button" class=${cls} aria-label=${label} onClick=${() => call("open", r.id)}>${children}</button>`;
  return null;
}

/** 番のカード */
function card(c, call) {
  const head = [c.place, c.time].filter((s) => s !== "");
  return html`<li key=${c.key} class=${c.strong ? CARD.strong.class : CARD.plain.class} data-k=${c.key}>
    <p class="n-turn-h"><span class=${c.stop ? KD.stop.class : KD.plain.class}>${c.word}</span>${head.length > 0 ? html`<span class="n-turn-hs">${SEP + head.join(SEP)}</span>` : null}</p>
    <p class="n-turn-t">${c.title}</p>
    ${c.answer
      ? html`<${CardBody} card=${c.answer} on=${(name, ...args) => call("card", c.id, name, ...args)} />`
      : c.summary !== ""
      ? html`<p class="n-turn-q">${c.summary}</p>`
      : null}
    ${c.answer && c.note ? html`<p class="n-turn-note" role="alert">${c.note}</p>` : null}
    <div class="n-turn-acts">
      ${c.resend ? html`<button type="button" class=${OPEN.btn.class} disabled=${c.resend.busy === true} onClick=${() => call("card", c.id, "resend")}>もう一度送る</button>` : null}
      ${opener(c, call, c.answer || c.resend ? OPEN.quiet.class : OPEN.btn.class, c.name, "開く")}
    </div>
    ${!c.answer && c.resend && c.note ? html`<p class="n-turn-note" role="alert">${c.note}</p>` : null}
  </li>`;
}

/** 返事が来ている話題の 1 行（行の全体が開く口。押せない行は字だけ） */
function reply(r, call) {
  const inner = html`<span class="n-reply-t">${r.title}</span>${r.place !== "" || r.time !== "" ? html`<span class="n-reply-h">${[r.place, r.time].filter((s) => s !== "").join(SEP)}</span>` : null}`;
  return html`<li key=${r.key} data-k=${r.key}>${opener(r, call, OPEN.row.class, undefined, inner) || html`<span class=${OPEN.row.class}>${inner}</span>`}</li>`;
}

/**
 * あなたの番のタブの面。view は turnView の結果（無ければ読み込み中）、on = { open(channelId), card(channelId, name, ...args) }。
 * after は面の中身の後ろ（同じ縦に送る箱の中）に置く節（1024px 以上の右の柱の「動いている」の札。§4.6 の N6b。在る時だけ）
 */
export function Turns({ view, on, after }) {
  const v = view && typeof view === "object" ? view : { state: "wait" };
  const h = on || {};
  const call = (name, ...args) => {
    if (typeof h[name] === "function") h[name](...args);
  };
  if (v.state !== "ready") return html`<${View} title="あなたの番"><div class="n-turns"><p class="n-tasks-msg" aria-busy="true">読み込み中</p></div>${after || null}<//>`;
  const cards = Array.isArray(v.cards) ? v.cards : [];
  const replies = Array.isArray(v.replies) ? v.replies : [];
  return html`<${View} title="あなたの番">
    <div class="n-turns">
      ${cards.length > 0
        ? html`<p class="n-turn-hero"><span class="n-turn-n n-num">${cards.length}</span><span class="n-turn-hw">件 待っています</span></p>
          <ul class="n-turn-list">${cards.map((c) => card(c, call))}</ul>`
        : html`<p class="n-tasks-msg">${replies.length > 0 ? "番は片付きました。" : "番は片付きました。新しい返事もありません。"}</p>`}
      ${replies.length > 0
        ? html`<section key="replies" class="n-tasks-sec n-replies">
            <h2 class="n-tasks-h">返事が来ている<span class="n-tasks-n n-num">${replies.length}</span></h2>
            <ul class="n-tasks-list">${replies.map((r) => reply(r, call))}</ul>
          </section>`
        : null}
    </div>
    ${after || null}
  <//>`;
}
