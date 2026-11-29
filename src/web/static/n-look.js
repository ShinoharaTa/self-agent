// 新しい入口の設定の中身（docs/plan/web-ui-home.md §4.5 の N0b）: 明るさ（1 列）と色の組（2 列・見本の丸）。説明の文は足さない。props だけで描く
import { html } from "./c-lib.js";
import { Picks } from "./n-pick.js";
import { COLORS, THEMES } from "./n-pref.js";

/** theme・color は今の id。選ぶと onTheme(id)・onColor(id) */
export function Look({ theme, color, onTheme, onColor }) {
  return html`<div class="n-look">
    <${Picks} legend="明るさ" name="n-theme" value=${theme} options=${THEMES} columns=${1} onPick=${onTheme} />
    <${Picks} legend="色" name="n-color" value=${color} options=${COLORS} columns=${2} swatch=${true} onPick=${onColor} />
  </div>`;
}
