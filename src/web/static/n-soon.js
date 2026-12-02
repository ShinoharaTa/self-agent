// 新しい入口のタブの中身の仮の面（docs/plan/web-ui-home.md §4.5 の N0b）。各域の段が置き換え、全部入ったら消す。props だけで描く
import { html } from "./c-lib.js";
import { OLD_SHELL } from "./n-route.js";

/** 準備中の文と［設定］（onLook）と、今までの画面へのリンク */
export function Soon({ onLook }) {
  return html`<div class="n-soon">
    <p class="n-soon-text">この画面は準備中です。</p>
    <button type="button" class="n-soon-btn" onClick=${() => onLook && onLook()}>設定</button>
    <a class="n-soon-link" href=${OLD_SHELL}>今までの画面を開く</a>
  </div>`;
}
