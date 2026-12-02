// 新しい入口の面（View）と押して入る画面（Push）（docs/plan/web-ui-home.md §4.5 の N0b）。props だけで描く。
// Push は画面の全部を覆う dialog（タブも隠す）。入りと出の動きは CSS の @keyframes で、動きを減らす設定ではトークンの速さが 1ms になる（特別な書き方はしない）
import { html } from "./c-lib.js";
import { Icon } from "./n-icon.js";

/**
 * 頭（題）と、縦に送れる中身。title が無ければ頭を出さない。
 * onScroll は縦に送る箱（.n-view-body）の scroll で呼ぶ（event を渡す）。over は箱と同じ包み（.n-view-main）の中・箱の後ろに重ねて置く節（箱と一緒に送られない。下からの間は包みの下端から測る）。
 * foot は包みの下・箱の外に置く節（入力欄。在る時だけ）。どれも渡さない時は、頭と包みと箱だけ。
 * tools は頭の題の右に置く節、drop は頭のすぐ下（包みの上）に置く節（§4.6 の N1c の「動いている N · 待ち N」と、押すと開く一覧。在る時だけ。tools は頭が在る時だけ）。
 * lead は頭の題の左に置く節（1024px 以上の真ん中のタスク・通知の「‹ 会話」。§4.6 の N6a。在る時だけ。頭が在る時だけ）
 */
export function View({ title, onScroll, over, foot, tools, drop, lead, children }) {
  const body = typeof onScroll === "function"
    ? html`<div class="n-view-body" onScroll=${onScroll}><div class="n-view-in">${children}</div></div>`
    : html`<div class="n-view-body"><div class="n-view-in">${children}</div></div>`;
  return html`<section class="n-view">
    ${title ? html`<header class="n-view-head">${lead || null}<h1 class="n-view-title">${title}</h1>${tools || null}</header>` : null}
    ${drop || null}
    <div class="n-view-main">${body}${over || null}</div>
    ${foot || null}
  </section>`;
}

/** 入り・出のクラス（字をつないで作らない） */
const PUSH = { in: { class: "n-push" }, out: { class: "n-push n-push-out" } };

/**
 * 押して入る画面。戻るボタンはアイコンだけ（名前は aria-label）。leaving が真なら出の動きにし、その動きが終わったら onGone()
 * （入りの動きの終わりでは呼ばない。中の要素の動きの終わりも見ない）。foot は中身の下・送る箱の外に置く節（話題を始めるの［始める］。在る時だけ）
 */
export function Push({ title, leaving, onBack, onGone, foot, children }) {
  const out = leaving === true;
  const end = (event) => {
    if (out && event && event.target === event.currentTarget && onGone) onGone();
  };
  return html`<section class=${out ? PUSH.out.class : PUSH.in.class} role="dialog" aria-modal="true" aria-labelledby="n-push-title" onAnimationEnd=${end}>
    <header class="n-view-head">
      <button type="button" class="n-back" aria-label="戻る" onClick=${() => onBack && onBack()}><${Icon} name="back" size="back" /></button>
      <h1 id="n-push-title" class="n-view-title">${title}</h1>
    </header>
    <div class="n-view-body"><div class="n-view-in">${children}</div></div>
    ${foot || null}
  </section>`;
}
