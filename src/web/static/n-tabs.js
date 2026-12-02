// 新しい入口の下のタブ（docs/plan/web-ui-home.md §4.5 の N0b）。5 つの並びは n-calc.js の MAIN。props だけで描く（状態を持たない）。
// 印の形は n-calc.js の tabBadges の返す物。形が違う・無い時は印を 1 つも出さない（数の配線は、その数を読む段が入れる）
import { html } from "./c-lib.js";
import { MAIN } from "./n-calc.js";
import { Icon } from "./n-icon.js";

/** タブの数（1 以上の整数のときだけ。ほかは 0 = 出さない。1024px 以上の左の柱の足元の数も同じ。§4.6 の N6a） */
export function countOf(badges, id) {
  const b = badges && typeof badges === "object" ? badges[id] : null;
  const n = b && typeof b === "object" ? b.count : 0;
  return Number.isInteger(n) && n >= 1 ? n : 0;
}

/** 名前の後ろに数を付けるタブ（タスク・通知）の名前 */
const COUNTED = { tasks: "タスク", notices: "通知" };
/** 印の無いタブの名前とアイコン */
const PLAIN = { talk: { label: "会話", icon: "conv" }, topics: { label: "話題", icon: "list" } };

/**
 * current は今のタブの id（aria-current="page"）。押すと onTab(id)（今のタブを押しても呼ぶ。どうするかは入口）。
 * inert は押して入る画面が出ている間（裏に焦点が行かない）
 */
export function Tabs({ current, badges, onTab, inert }) {
  const press = (id) => () => {
    if (onTab) onTab(id);
  };
  const cur = (id) => (id === current ? "page" : undefined);
  const one = (id) => {
    if (id === "turn") {
      const n = countOf(badges, id);
      if (n >= 1) {
        return html`<button type="button" class="n-tab" aria-current=${cur(id)} aria-label=${`あなたの番 ${n} 件`} onClick=${press(id)}>
          <span class="n-tab-i"><span class="n-tab-pn n-num">${n}</span></span>あなたの番</button>`;
      }
      return html`<button type="button" class="n-tab" aria-current=${cur(id)} onClick=${press(id)}>
        <span class="n-tab-i"><${Icon} name="next" size="tab" /></span>次にやる事</button>`;
    }
    if (Object.hasOwn(COUNTED, id)) {
      const n = countOf(badges, id);
      const label = COUNTED[id];
      return html`<button type="button" class="n-tab" aria-current=${cur(id)} aria-label=${n >= 1 ? `${label} ${n} 件` : undefined} onClick=${press(id)}>
        <span class="n-tab-i"><${Icon} name=${id === "tasks" ? "task" : "bell"} size="tab" /></span><span>${label}${n >= 1 ? html`<span class="n-tab-c n-num">${n}</span>` : null}</span></button>`;
    }
    const p = PLAIN[id];
    return html`<button type="button" class="n-tab" aria-current=${cur(id)} onClick=${press(id)}>
      <span class="n-tab-i"><${Icon} name=${p.icon} size="tab" /></span>${p.label}</button>`;
  };
  return html`<nav class="n-tabs" aria-label="画面の切り替え" inert=${inert === true}>${MAIN.map(one)}</nav>`;
}
