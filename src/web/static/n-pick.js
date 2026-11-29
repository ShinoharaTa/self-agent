// 新しい入口の選ぶ札（docs/plan/web-ui-home.md §4.5 の N0b）。ラジオの組なので、矢印キーで替わる（ブラウザの決まりの動き。足さない）。props だけで描く
import { html } from "./c-lib.js";
import { Icon } from "./n-icon.js";

/** 列の数のクラス（1 か 2。ほかは 1） */
const GRID = { 1: { class: "n-picks-in n-picks-1" }, 2: { class: "n-picks-in n-picks-2" } };
/** 色の見本の丸のクラス（知らない id は丸を出さない） */
const SWATCH = {
  ai: { class: "n-pick-sw n-pick-sw-ai" },
  wakatake: { class: "n-pick-sw n-pick-sw-wakatake" },
  kaki: { class: "n-pick-sw n-pick-sw-kaki" },
  nezumi: { class: "n-pick-sw n-pick-sw-nezumi" },
};

/**
 * options = [{ id, label }]。value の札だけ checked。選ぶと onPick(id)。
 * swatch が真なら、札の中に色の見本の丸（選んだ時だけ中に印）
 */
export function Picks({ legend, name, value, options, columns, swatch, onPick }) {
  const list = Array.isArray(options) ? options.filter((o) => o && typeof o.id === "string") : [];
  const grid = columns === 2 ? GRID[2] : GRID[1];
  const dot = (id) => (swatch === true && Object.hasOwn(SWATCH, id) ? html`<span class=${SWATCH[id].class}><${Icon} name="check" size="xs" /></span>` : null);
  return html`<fieldset class="n-picks">
    <legend class="n-picks-legend">${legend}</legend>
    <div class=${grid.class}>
      ${list.map(
        (o) => html`<label class="n-pick" key=${o.id}>
          <input class="n-pick-input" type="radio" name=${name} value=${o.id} checked=${o.id === value} onChange=${() => onPick && onPick(o.id)} />
          <span class="n-pick-face">${dot(o.id)}${o.label}</span>
        </label>`,
      )}
    </div>
  </fieldset>`;
}
