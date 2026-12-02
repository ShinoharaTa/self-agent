// 新しい入口のタスクのタブの面（docs/plan/web-ui-home.md §4.6 の N4a）: n-task.js の tasksView が作った表を描く。props だけで描く（状態を持たない）。
// 節は 期限切れ・今日・そのあと・完了・リマインド。タスクの印を押すと on.done(id)（完了の節では on.reopen(id)）。リマインドは［飛ばす］で on.skip(id)、
// ［止める］で on.ask(id)（その行に止める前の確かめを出す）、確かめの［やめる］で on.keep()・［止める］で on.stop(id)。押している間のボタンは disabled。
// 押した行の結果と失敗は、その行の下に 1 行（完了の結果には［戻す］で on.reopen(id)）。行が一覧から消えた時は、その 1 行だけの行（ghost）。完了の節の［もっと見る］は on.more()
import { html } from "./c-lib.js";
import { Icon } from "./n-icon.js";
import { View } from "./n-view.js";

/** 行と字のクラス（字をつないで作らない） */
const TASK = { open: { class: "n-task" }, done: { class: "n-task n-task-done" } };
const DUE = { plain: { class: "n-task-due" }, over: { class: "n-task-due n-task-over" } };
const MSG = { ok: { class: "n-task-msg" }, err: { class: "n-task-msg n-task-err" } };
const BTN = { plain: { class: "n-rem-btn" }, quiet: { class: "n-rem-btn n-rem-stop" }, yes: { class: "n-rem-btn n-rem-yes" } };

/** 行の id（"task:5" → "5"） */
const idOf = (key, prefix) => (typeof key === "string" && key.startsWith(prefix) ? key.slice(prefix.length) : "");

/** 節の頭（数は在る時だけ） */
const head = (label, n) => html`<h2 class="n-tasks-h">${label}${typeof n === "number" ? html`<span class="n-tasks-n n-num">${n}</span>` : null}</h2>`;

/** 押した行の 1 行（結果は role=status、失敗は role=alert。完了の結果は［戻す］付き） */
function msgLine(m, key, call) {
  if (!m || typeof m !== "object") return null;
  const err = m.kind === "err";
  return html`<div class="n-task-mr">
    <p class=${err ? MSG.err.class : MSG.ok.class} role=${err ? "alert" : "status"}>${m.text}</p>
    ${m.undo === true ? html`<button type="button" class="n-rem-btn n-task-undo" onClick=${() => call("reopen", idOf(key, "task:"))}>戻す</button>` : null}
  </div>`;
}

/** 一覧から消えた行の 1 行だけの行（失敗なら題も） */
function ghostRow(r, call) {
  return html`<li key=${"g:" + r.key} class="n-task n-task-gone" data-k=${r.key}>
    <div class="n-task-main">
      ${r.msg && r.msg.kind === "err" && r.title ? html`<span class="n-task-tx">${r.title}</span>` : null}
      ${msgLine(r.msg, r.key, call)}
    </div>
  </li>`;
}

/** タスクの 1 行。印は checkbox の役（押すと完了・完了の行では戻す） */
function taskRow(r, call) {
  if (r.ghost === true) return ghostRow(r, call);
  const id = idOf(r.key, "task:");
  return html`<li key=${r.key} class=${r.done ? TASK.done.class : TASK.open.class} data-k=${r.key}>
    <button type="button" class="n-task-chk" role="checkbox" aria-checked=${r.done ? "true" : "false"} aria-label=${r.name} disabled=${r.busy === true}
      onClick=${() => call(r.done ? "reopen" : "done", id)}><span class="n-task-box"><${Icon} name="check" size="xs" /></span></button>
    <div class="n-task-main">
      <span class="n-task-tx">${r.title}</span>
      ${r.due ? html`<span class=${r.over ? DUE.over.class : DUE.plain.class}>${r.due}</span>` : null}
      ${msgLine(r.msg, r.key, call)}
    </div>
  </li>`;
}

/** リマインドの操作（確かめの間は文と［やめる］［止める］） */
function remActs(r, call) {
  const id = idOf(r.key, "rem:");
  const busy = r.busy === true;
  if (r.ask) {
    return html`<div class="n-rem-ask" role="group" aria-label="止める前の確かめ">
      <p class="n-rem-q">止めますか。止めたリマインドは戻せません。</p>
      <div class="n-rem-acts">
        <button type="button" class=${BTN.plain.class} disabled=${busy} onClick=${() => call("keep")}>やめる</button>
        <button type="button" class=${BTN.yes.class} disabled=${busy} onClick=${() => call("stop", id)}>止める</button>
      </div>
    </div>`;
  }
  return html`<div class="n-rem-acts">
    ${r.skip ? html`<button type="button" class=${BTN.plain.class} aria-label=${r.skipName} disabled=${busy} onClick=${() => call("skip", id)}>飛ばす</button>` : null}
    <button type="button" class=${BTN.quiet.class} aria-label=${r.stopName} disabled=${busy} onClick=${() => call("ask", id)}>止める</button>
  </div>`;
}

/** リマインドの 1 行（上に繰り返し、題、次の時刻と頼んだ場所、操作） */
function remRow(r, call) {
  if (r.ghost === true) return ghostRow(r, call);
  return html`<li key=${r.key} class="n-rem" data-k=${r.key}>
    <span class="n-rem-when">${r.when}</span>
    <span class="n-task-tx">${r.text}</span>
    ${r.next ? html`<span class="n-task-due">${r.next}</span>` : null}
    ${remActs(r, call)}
    ${msgLine(r.msg, r.key, call)}
  </li>`;
}

/** タスクのタブの面。view は tasksView の結果（無ければ読み込み中）、on = { done(id), reopen(id), skip(id), ask(id), keep(), stop(id), more() }、lead は頭の題の左（1024px 以上の「‹ 会話」。§4.6 の N6a） */
export function Tasks({ view, on, lead }) {
  const v = view && typeof view === "object" ? view : { state: "wait" };
  const h = on || {};
  const call = (name, ...args) => {
    if (typeof h[name] === "function") h[name](...args);
  };
  if (v.state !== "ready") return html`<${View} title="タスク" lead=${lead}><div class="n-tasks"><p class="n-tasks-msg" aria-busy="true">読み込み中</p></div><//>`;
  const groups = Array.isArray(v.groups) ? v.groups : [];
  const done = Array.isArray(v.done) ? v.done : [];
  const rems = Array.isArray(v.reminders) ? v.reminders : null;
  return html`<${View} title="タスク" lead=${lead}>
    <div class="n-tasks">
      ${groups.map((g) => html`<section key=${g.key} class="n-tasks-sec">${head(g.label, g.rows.filter((r) => r.ghost !== true).length)}<ul class="n-tasks-list">${g.rows.map((r) => taskRow(r, call))}</ul></section>`)}
      ${v.open === true && groups.length === 0 ? html`<p class="n-tasks-msg">やる事は残っていません。</p>` : null}
      ${done.length > 0 ? html`<section key="done" class="n-tasks-sec">${head("完了", done.filter((r) => r.ghost !== true).length)}<ul class="n-tasks-list">${done.map((r) => taskRow(r, call))}</ul>
        ${v.more === true ? html`<button type="button" class="n-rem-btn n-tasks-more" onClick=${() => call("more")}>もっと見る</button>` : null}</section>` : null}
      <section key="rem" class="n-tasks-sec">
        ${head("リマインド", null)}
        ${rems === null
          ? html`<p class="n-tasks-msg" aria-busy="true">読み込み中</p>`
          : rems.length === 0
            ? html`<p class="n-tasks-msg">動いているリマインドはありません。</p>`
            : html`<ul class="n-tasks-list">${rems.map((r) => remRow(r, call))}</ul>`}
      </section>
    </div>
  <//>`;
}
