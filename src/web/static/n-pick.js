// 新しい入口の選ぶ札（docs/plan/web-ui-home.md §4.5 の N0b）。ラジオの組なので、矢印キーで替わる（ブラウザの決まりの動き。足さない）。props だけで描く
import { html } from "./c-lib.js";
import { Icon } from "./n-icon.js";

/** 列の数のクラス（1・2・3。ほかは 1） */
const GRID = { 1: { class: "n-picks-in n-picks-1" }, 2: { class: "n-picks-in n-picks-2" }, 3: { class: "n-picks-in n-picks-3" } };
/** 札の中身の並び（添え字が在る組は、名前と添え字を縦に） */
const FACE = { row: { class: "n-pick-face" }, stack: { class: "n-pick-face n-pick-stack" } };
/** 色の見本の丸のクラス（知らない id は丸を出さない） */
const SWATCH = {
  ai: { class: "n-pick-sw n-pick-sw-ai" },
  wakatake: { class: "n-pick-sw n-pick-sw-wakatake" },
  kaki: { class: "n-pick-sw n-pick-sw-kaki" },
  nezumi: { class: "n-pick-sw n-pick-sw-nezumi" },
};

/**
 * options = [{ id, label, note? }]。value の札だけ checked。選ぶと onPick(id)。
 * swatch が真なら、札の中に色の見本の丸（選んだ時だけ中に印）。note（字）を持つ組は、名前の下に小さく添え字（空の字なら添えない）。
 * after は組の下に置く節（場所の 1 行など。在る時だけ）。disabled が真なら組ごと押せない（fieldset の disabled）
 */
export function Picks({ legend, name, value, options, columns, swatch, onPick, after, disabled }) {
  const list = Array.isArray(options) ? options.filter((o) => o && typeof o.id === "string") : [];
  const grid = columns === 2 || columns === 3 ? GRID[columns] : GRID[1];
  const face = list.some((o) => typeof o.note === "string") ? FACE.stack : FACE.row;
  const note = (o) => (typeof o.note === "string" && o.note !== "" ? html`<span class="n-pick-note">${o.note}</span>` : null);
  const dot = (id) => (swatch === true && Object.hasOwn(SWATCH, id) ? html`<span class=${SWATCH[id].class}><${Icon} name="check" size="xs" /></span>` : null);
  return html`<fieldset class="n-picks" disabled=${disabled === true}>
    <legend class="n-picks-legend">${legend}</legend>
    <div class=${grid.class}>
      ${list.map(
        (o) => html`<label class="n-pick" key=${o.id}>
          <input class="n-pick-input" type="radio" name=${name} value=${o.id} checked=${o.id === value} onChange=${() => onPick && onPick(o.id)} />
          <span class=${face.class}>${dot(o.id)}${o.label}${note(o)}</span>
        </label>`,
      )}
    </div>
    ${after || null}
  </fieldset>`;
}
