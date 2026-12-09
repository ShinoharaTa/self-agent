// 新しい入口の組み立て（docs/plan/web-ui-home.md §4.5 の N0b）: 帯 → 下のタブの面 → 下のタブ → 押して入る画面。組むだけで、状態は入口（n-app.js）が持つ。
// 会話のタブは会話の面（Conv。§4.6 の N1a-4）、話題のタブは話題の面（Topics。§4.6 の N2a）、タスクのタブはタスクの面（Tasks。§4.6 の N4a）、通知のタブは通知の面（Notices。§4.6 の N4b）、あなたの番のタブはあなたの番の面（Turns。§4.6 の N3a）。押して入る画面は設定（Look）と話題を始める（Start。§4.6 の N2b）と取り込み（Take。§4.6 の N2d）と「この話題」（Ops）と「場所を替える」（Place。どちらも §4.6 の N2c）。押して入る画面が出ている間、裏の面とタブは inert（焦点が行かない）
// 1024px 以上（wide。§4.6 の N6a）は 3 本柱: 左 = 話題の面と足元の 通知・タスク、真ん中 = 会話・タスク・通知（タスク・通知は頭に「‹ 会話」）と押して入る画面、右 = あなたの番の面。下のタブは出さない。
// 押して入る画面は真ん中の柱だけを覆い、出ている間は 3 本とも inert。右の柱の動いている札（Lives。§4.6 の N6b）は、あなたの番の面の下（同じ縦に送る箱の中）に置く
import { html } from "./c-lib.js";
import { Band } from "./n-band.js";
import { Conv } from "./n-conv.js";
import { Gate } from "./n-gate.js";
import { Look } from "./n-look.js";
import { Start, StartFoot } from "./n-new.js";
import { Notices } from "./n-notices.js";
import { Ops, Place } from "./n-ops.js";
import { PUSH_TITLE } from "./n-route.js";
import { Icon } from "./n-icon.js";
import { Lives } from "./n-lives.js";
import { Tabs, countOf } from "./n-tabs.js";
import { Take, TakeFoot } from "./n-takeover.js";
import { Tasks } from "./n-tasks.js";
import { Topics } from "./n-topics.js";
import { Turns } from "./n-turns.js";
import { Push } from "./n-view.js";

/** タブの面の題（あなたの番は、0 件でタブの名前が「次にやる事」でも同じ題） */
export const TAB_TITLE = Object.freeze({ talk: "会話", topics: "話題", turn: "あなたの番", tasks: "タスク", notices: "通知" });

/** 根のクラス（打っている間は下のタブを描かず、入力欄の帯が下の安全域を持つ。1024px 以上は 3 本柱。字をつないで作らない） */
const ROOT = { plain: { class: "n-shell" }, typing: { class: "n-shell n-shell-typing" }, wide: { class: "n-shell n-shell-wide" } };

/** 左の柱の足元の行（通知・タスク。名前の後ろに数） */
const FOOT = [
  { id: "notices", label: "通知", icon: "bell" },
  { id: "tasks", label: "タスク", icon: "task" },
];

/**
 * route は今の経路、base はその下に在るタブの経路（n-route.js の baseOf）、leaving は押して入る画面の出の最中、band は帯の字か null、
 * gate が真ならつなぎ直しの面だけ、pref = { theme, color }、badges はタブの印（n-tabs.js。無ければ null）、talk は会話の面の形（n-talk.js の talkView に配線が below・compose・live・tail・cards を足した物。会話のタブの時だけ使う）、
 * tasks はタスクの面の形（n-task.js の tasksView。タスクのタブの時だけ使う）、notices は通知の面の形（n-notice.js の noticesView。通知のタブの時だけ使う）、topics は話題の面の形（n-topic.js の topicsView に配線が dev を足した物。話題のタブの時だけ使う）、turn はあなたの番の面の形（n-turn.js の turnView。あなたの番のタブの時だけ使う）。
 * start は話題を始めるの形（n-start.js の startView。#/new の時だけ使う）。take は取り込みの形（n-take.js の takeView。#/cc/<id> の時だけ使う）。ops は「この話題」の形（n-op.js の opsView。#/ch/<id>/topic の時だけ使う）。place は「場所を替える」の形（n-place.js の placeView。#/ch/<id>/place の時だけ使う）。
 * typing が真なら打っている間（§4.6 の N1b-3。タッチが主の端末で入力欄に焦点が在る間）で、下のタブを描かない。
 * wide が真なら 1024px 以上の 3 本柱（§4.6 の N6a）。base は真ん中のタブ（会話・タスク・通知）で、topics と turn はいつも渡る。タスク・通知の頭の「‹ 会話」は on.talkBack()、足元の行は tab(id)。
 * lives は右の柱の札の形（n-live.js の livesView に札ごとの form を足した物。wide の時だけ使う。§4.6 の N6b）。札の題・順番待ちの行は open(id)、［止める］は liveStop(id)、入力欄は liveInput(id, text)・liveSend(id)・liveKey(id, k) → boolean。
 * on = { tab(id), look(), back(), gone(), theme(id), color(id), reopen(), open(id), hand(), older(), end(), scroll(box), input(id, text), send(id), key(id, k) → boolean,
 * live(), goLive(id), stop(id), cont(id)（§4.6 の N1c）, card(name, ...args)（§4.6 の N1d）, taskDone(id), taskReopen(id), remSkip(id), remAsk(id), remKeep(), remStop(id), taskMore()（§4.6 の N4a）, noteAct(id)（§4.6 の N4b）,
 * topicFind(text), topicDone(key), topicOthers()（§4.6 の N2a。行は open(id)・右腕は hand()・［設定］は look()）, start(place?), startPlace(id), startModel(id), startInput(text), startSubmit()（§4.6 の N2b）,
 * takeGo(), takeOk(), takeNo(), takeRecheck()（§4.6 の N2d）, more(), moreOff(), moreGo(key), opAct(key), opKeep(), opYes(key, choice?), opMode(id), placePick(id), placeKeep(), placeYes(id)（§4.6 の N2c）, lookPlace(id), lookModel(id), lookLabel(text), lookSave()（設定の場所の担当。#451 の PR-4） }
 */
export function Shell({ route, base, leaving, band, gate, pref, badges, talk, tasks, notices, topics, turn, start, take, ops, place, placeSet, typing, wide, lives, on }) {
  const h = on || {};
  const call = (name, ...args) => {
    if (typeof h[name] === "function") h[name](...args);
  };
  if (gate === true) return html`<${Gate} onReopen=${() => call("reopen")} />`;
  const tab = base && Object.hasOwn(TAB_TITLE, base.tab) ? base.tab : "talk";
  const pushed = !!route && route.kind === "push" && Object.hasOwn(PUSH_TITLE, route.name);
  const p = pref || {};
  // 会話の面の口（鍵は Enter で送ったかを返す。返した真で部品が改行を止める）
  const talkOn = {
    open: (id) => call("open", id),
    hand: () => call("hand"),
    older: () => call("older"),
    end: () => call("end"),
    scroll: (box) => call("scroll", box),
    input: (id, text) => call("input", id, text),
    send: (id) => call("send", id),
    key: (id, k) => typeof h.key === "function" && h.key(id, k) === true,
    focus: () => call("focus"),
    blur: () => call("blur"),
    live: () => call("live"),
    goLive: (id) => call("goLive", id),
    stop: (id) => call("stop", id),
    cont: (id) => call("cont", id),
    noretry: (id) => call("noretry", id),
    card: (name, ...args) => call("card", name, ...args),
    more: () => call("more"),
    moreOff: () => call("moreOff"),
    moreGo: (key) => call("moreGo", key),
  };
  // タスクの面の口
  const tasksOn = {
    done: (id) => call("taskDone", id),
    reopen: (id) => call("taskReopen", id),
    skip: (id) => call("remSkip", id),
    ask: (id) => call("remAsk", id),
    keep: () => call("remKeep"),
    stop: (id) => call("remStop", id),
    more: () => call("taskMore"),
  };
  // 通知の面の口（［開く］・［読む］は会話の面と同じ口）
  const noticesOn = { act: (id) => call("noteAct", id), open: (id) => call("open", id), hand: () => call("hand") };
  // 話題の面の口
  const topicsOn = {
    find: (text) => call("topicFind", text),
    open: (id) => call("open", id),
    hand: () => call("hand"),
    done: (key) => call("topicDone", key),
    others: () => call("topicOthers"),
    look: () => call("look"),
    start: (place) => call("start", place),
  };
  // 話題を始めるの口
  const startOn = {
    place: (id) => call("startPlace", id),
    model: (id) => call("startModel", id),
    input: (text) => call("startInput", text),
    submit: () => call("startSubmit"),
  };
  // 取り込みの口
  const takeOn = { take: () => call("takeGo"), ok: () => call("takeOk"), no: () => call("takeNo"), recheck: () => call("takeRecheck") };
  // 「この話題」の口
  const opsOn = {
    act: (key) => call("opAct", key),
    keep: () => call("opKeep"),
    yes: (key, choice) => call("opYes", key, choice),
    mode: (id) => call("opMode", id),
  };
  // 「場所を替える」の口
  const placeOn = { pick: (id) => call("placePick", id), keep: () => call("placeKeep"), yes: (id) => call("placeYes", id) };
  // 設定の「場所の担当」の口
  const placeSetOn = { place: (id) => call("lookPlace", id), model: (id) => call("lookModel", id), label: (text) => call("lookLabel", text), save: () => call("lookSave") };
  const isNew = pushed && route.name === "new";
  const isTake = pushed && route.name === "take" && !!take;
  const hide = typing === true;
  const body = pushed && route.name === "look"
    ? html`<${Look} theme=${p.theme} color=${p.color} onTheme=${(id) => call("theme", id)} onColor=${(id) => call("color", id)} places=${placeSet} placeOn=${placeSetOn} />`
    : isNew && start
    ? html`<${Start} view=${start} on=${startOn} />`
    : isTake
    ? html`<${Take} view=${take} on=${takeOn} />`
    : pushed && route.name === "topic" && ops
    ? html`<${Ops} view=${ops} on=${opsOn} />`
    : pushed && route.name === "place" && place
    ? html`<${Place} view=${place} on=${placeOn} />`
    : html`<p class="n-soon-text">この画面は準備中です。</p>`;
  const turnsOn = { open: (id) => call("open", id), card: (id, name, ...args) => call("turnCard", id, name, ...args) };
  const pushView = pushed
    ? html`<${Push} title=${PUSH_TITLE[route.name]} leaving=${leaving === true} onBack=${() => call("back")} onGone=${() => call("gone")} foot=${isNew && start ? html`<${StartFoot} view=${start} />` : isTake ? html`<${TakeFoot} view=${take} on=${takeOn} />` : null}>${body}<//>`
    : null;
  if (wide === true) {
    const livesOn = {
      open: (id) => call("open", id),
      stop: (id) => call("liveStop", id),
      input: (id, text) => call("liveInput", id, text),
      send: (id) => call("liveSend", id),
      key: (id, k) => typeof h.liveKey === "function" && h.liveKey(id, k) === true,
    };
    const back = html`<button type="button" class="n-col-back" onClick=${() => call("talkBack")}><${Icon} name="back" size="back" />会話</button>`;
    return html`<div class=${ROOT.wide.class}>
      <${Band} text=${band} />
      <aside class="n-col n-col-l" aria-label="話題と通知・タスク" inert=${pushed}>
        <${Topics} view=${topics} on=${topicsOn} />
        <nav class="n-col-foot" aria-label="通知とタスク">
          ${FOOT.map((f) => {
            const n = countOf(badges, f.id);
            return html`<button key=${f.id} type="button" class="n-col-go" aria-current=${tab === f.id ? "page" : undefined} aria-label=${n >= 1 ? `${f.label} ${n} 件` : undefined} onClick=${() => call("tab", f.id)}>
              <${Icon} name=${f.icon} /><span class="n-col-gl">${f.label}</span>${n >= 1 ? html`<span class="n-col-c n-num">${n}</span>` : null}</button>`;
          })}
        </nav>
      </aside>
      <main class="n-main" inert=${pushed}>
        ${tab === "tasks"
          ? html`<${Tasks} view=${tasks} on=${tasksOn} lead=${back} />`
          : tab === "notices"
          ? html`<${Notices} view=${notices} on=${noticesOn} lead=${back} />`
          : html`<${Conv} view=${talk} on=${talkOn} />`}
      </main>
      <aside class="n-col n-col-r" aria-label="あなたの番と動いている話題" inert=${pushed}>
        <${Turns} view=${turn} on=${turnsOn} after=${html`<${Lives} view=${lives} on=${livesOn} />`} />
      </aside>
      ${pushView}
    </div>`;
  }
  return html`<div class=${hide ? ROOT.typing.class : ROOT.plain.class}>
    <${Band} text=${band} />
    <main class="n-main" inert=${pushed}>
      ${tab === "talk"
        ? html`<${Conv} view=${talk} on=${talkOn} />`
        : tab === "tasks"
        ? html`<${Tasks} view=${tasks} on=${tasksOn} />`
        : tab === "notices"
        ? html`<${Notices} view=${notices} on=${noticesOn} />`
        : tab === "topics"
        ? html`<${Topics} view=${topics} on=${topicsOn} />`
        : html`<${Turns} view=${turn} on=${turnsOn} />`}
    </main>
    ${hide ? null : html`<${Tabs} current=${tab} badges=${badges} onTab=${(id) => call("tab", id)} inert=${pushed} />`}
    ${pushView}
  </div>`;
}
