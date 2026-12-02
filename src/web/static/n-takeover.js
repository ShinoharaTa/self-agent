// 新しい入口の取り込みの中身（docs/plan/web-ui-home.md §4.6 の N2d）: n-take.js の takeView が作った形を描く。props だけで描く（状態を持たない）。
// 札（題・場所・状態・最後の活動・説明）・下の文・確かめの 1 枚（強い色。［取り込む］［やめる］）・［確かめ直す］と今の殻・RC へのリンク。［取り込む］は押して入る画面の下（TakeFoot）。
// 見た目は話題を始める（n-new.css）と会話の中のカード（n-card.css）の部品にそろえる。押すと on.ok()・on.no()・on.recheck()、下の［取り込む］は on.take()
import { html } from "./c-lib.js";
import { TAKE_TEXT } from "./n-take.js";

/** 事実の 1 行 */
const fact = (key, label, value) => html`<div key=${key} class="n-card-dr"><dt class="n-card-dt">${label}</dt><dd class="n-card-dd">${value}</dd></div>`;

/** 下の文（失敗と結果が分からない時は理由の 1 行の形、ほかは薄い字） */
function Note({ note }) {
  if (!note) return null;
  if (note.tone === "error") return html`<p class="n-new-err" role="alert">${note.text}</p>`;
  return html`<p class="n-card-sub" role="status" aria-busy=${note.busy ? "true" : undefined}>${note.text}</p>`;
}

/** 中身。view は takeView の結果（無ければ何も描かない）、on = { ok(), no(), recheck() } */
export function Take({ view, on }) {
  if (!view || typeof view !== "object") return null;
  const h = on || {};
  const call = (name) => {
    if (typeof h[name] === "function") h[name]();
  };
  const c = view.confirm;
  return html`<div class="n-take" data-kind=${view.kind}>
    <section class="n-card" aria-label=${TAKE_TEXT.label}>
      <p class="n-card-h"><span class="n-card-kd">${TAKE_TEXT.label}</span></p>
      <h2 class="n-card-q">${view.title}</h2>
      <dl class="n-card-dl">
        ${fact("place", TAKE_TEXT.place, view.place ?? TAKE_TEXT.noPlace)}
        ${fact("state", TAKE_TEXT.state, view.state.text)}
        ${view.when ? fact("when", view.when.label, view.when.text) : null}
      </dl>
      ${view.lead ? html`<p class="n-card-sub">${view.lead}</p>` : null}
    </section>
    <${Note} note=${view.note} />
    ${c
      ? html`<section class="n-card n-card-strong" role="group" aria-label=${TAKE_TEXT.confirmTitle}>
          <p class="n-card-h"><span class="n-card-kd">${TAKE_TEXT.confirmTitle}</span></p>
          <p class="n-card-q">${c.target}</p>
          ${c.body ? html`<p class="n-take-body">${c.body}</p>` : null}
          <div class="n-card-acts">
            <button type="button" class="n-card-btn n-card-btn-p" onClick=${() => call("ok")}>${TAKE_TEXT.confirmOk}</button>
            <button type="button" class="n-card-btn" data-k="take-no" onClick=${() => call("no")}>${TAKE_TEXT.confirmNo}</button>
          </div>
        </section>`
      : null}
    ${view.recheck || view.old || view.rcUrl
      ? html`<div class="n-take-more">
          ${view.recheck ? html`<button type="button" class="n-card-btn" onClick=${() => call("recheck")}>${TAKE_TEXT.recheck}</button>` : null}
          ${view.old
            ? view.old.disabled
              ? html`<a class="n-take-link" aria-disabled="true" title=${view.old.reason || undefined}>${TAKE_TEXT.pane}</a>`
              : html`<a class="n-take-link" href=${view.old.href}>${TAKE_TEXT.pane}</a>`
            : null}
          ${view.rcUrl ? html`<a class="n-take-link" href=${view.rcUrl} target="_blank" rel="noreferrer noopener">${TAKE_TEXT.rc}</a>` : null}
        </div>`
      : null}
  </div>`;
}

/** 押して入る画面の下の［取り込む］（押せない間は disabled。進めている間は「取り込んでいます…」、title に押せない理由） */
export function TakeFoot({ view, on }) {
  const take = view && view.take ? view.take : { disabled: true, busy: false, reason: null };
  const busy = take.busy === true;
  return html`<div class="n-new-foot">
    <button type="button" class="n-new-go" disabled=${take.disabled === true} aria-busy=${busy ? "true" : undefined} title=${take.disabled && take.reason ? take.reason : undefined}
      onClick=${() => on && typeof on.take === "function" && on.take()}>${view && view.kind === "taking" ? TAKE_TEXT.taking : TAKE_TEXT.take}</button>
  </div>`;
}
