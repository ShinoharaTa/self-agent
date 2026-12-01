// 新しい入口のつなぎ直しの面（docs/plan/web-ui-home.md §4.5 の N0b）。この端末の確認が切れた（401）時に、タブも帯も出さずにこれだけを出す。props だけで描く
import { html } from "./c-lib.js";

/** ［開き直す］で onReopen（入口が今の入口 / を開く。tailnet の確認と /login は今の入口が持つ） */
export function Gate({ onReopen }) {
  return html`<main class="n-gate">
    <h1 class="n-gate-title">つなぎ直してください</h1>
    <p class="n-gate-text">この端末の確認が切れました。開き直すと戻ります。</p>
    <button type="button" class="n-gate-btn" onClick=${() => onReopen && onReopen()}>開き直す</button>
  </main>`;
}
