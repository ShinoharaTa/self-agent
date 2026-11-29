// 新しい入口の面（View）と押して入る画面（Push）（docs/plan/web-ui-home.md §4.5 の N0b）。props だけで描く。
// Push は画面の全部を覆う dialog（タブも隠す）。入りと出の動きは CSS の @keyframes で、動きを減らす設定ではトークンの速さが 1ms になる（特別な書き方はしない）
import { html } from "./c-lib.js";
import { Icon } from "./n-icon.js";

/**
 * 頭（題）と、縦に送れる中身。title が無ければ頭を出さない。
 * onScroll は縦に送る箱（.n-view-body）の scroll で呼ぶ（event を渡す）。over は箱の後ろ・面の中に重ねて置く節（箱と一緒に送られない）。
 * どちらも渡さない時の描き出しは N0b のまま
 */
export function View({ title, onScroll, over, children }) {
  if (typeof onScroll !== "function" && !over) {
    return html`<section class="n-view">
      ${title ? html`<header class="n-view-head"><h1 class="n-view-title">${title}</h1></header>` : null}
      <div class="n-view-body"><div class="n-view-in">${children}</div></div>
    </section>`;
  }
  return html`<section class="n-view">
    ${title ? html`<header class="n-view-head"><h1 class="n-view-title">${title}</h1></header>` : null}
    <div class="n-view-body" onScroll=${typeof onScroll === "function" ? onScroll : undefined}><div class="n-view-in">${children}</div></div>
    ${over || null}
  </section>`;
}

/** 入り・出のクラス（字をつないで作らない） */
const PUSH = { in: { class: "n-push" }, out: { class: "n-push n-push-out" } };

/**
 * 押して入る画面。戻るボタンはアイコンだけ（名前は aria-label）。leaving が真なら出の動きにし、その動きが終わったら onGone()
 * （入りの動きの終わりでは呼ばない。中の要素の動きの終わりも見ない）
 */
export function Push({ title, leaving, onBack, onGone, children }) {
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
  </section>`;
}
