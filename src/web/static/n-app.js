// 新しい入口（index.html）の画面の入口（docs/plan/web-ui-home.md §4.5 の N0b・§4.6 の N1a-2）。画面・時計・履歴・localStorage・データ層に触るのはここだけ。
// 本物の口を env に組んで配線（n-run.js の createApp）に渡し、イベントをつなぐだけ。判断は配線が持つ（ここに残すと検査の外になる）
import { html, render } from "./c-lib.js";
import { ENTRY, oldHref } from "./n-route.js";
import { createApp } from "./n-run.js";
import { Shell } from "./n-shell.js";
import { createStore } from "./n-store.js";

const root = document.documentElement;
const box = document.getElementById("n-root");
/** 押して入る画面を開く前に焦点が在った要素 */
let focusBack = null;
/** 3 本柱の幅（§4.6 の N6a。n-shell.css の n-shell-wide はこの答えで付く） */
const wideQuery = matchMedia("(min-width: 1024px)");
/** Mac か（探す欄へのキーが ⌘K か Ctrl+K かは配線が決める。userAgentData が在ればその platform、無ければ navigator.platform） */
const mac = /mac|iphone|ipad|ipod/i.test((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || "");

const store = createStore({
  http: (path, init) => fetch(path, init),
  now: () => Date.now(),
  timer: { set: (fn, ms) => setTimeout(fn, ms), clear: (id) => clearTimeout(id) },
  visible: () => document.visibilityState === "visible",
  // 購読者（描き直し）が投げた時: 決まった 1 文とエラーの種類だけを出す（文・本文・ID・URL は出さない）
  onError: (err) => console.error("n-app: 画面を描き直せませんでした", err instanceof Error ? err.name : typeof err),
});

/** ブラウザの上の帯の色を、根の今の --ground にする（色の値をここに書かない。空なら触らない） */
function paintMeta() {
  const ground = getComputedStyle(root).getPropertyValue("--ground").trim();
  if (ground === "") return;
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) meta.setAttribute("content", ground);
}

const app = createApp({
  store,
  draw: (props) => render(html`<${Shell} ...${props} />`, box),
  nav: {
    hash: () => location.hash,
    mark: () => history.state,
    push: (mark, hash) => history.pushState(mark, "", hash),
    replace: (mark, hash) => history.replaceState(mark, "", hash || location.pathname),
    back: () => history.back(),
    toOld: () => location.replace(oldHref(location.hash)),
    reopen: () => location.assign(ENTRY),
  },
  keep: {
    get(key) {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem(key, value);
      } catch {
        // 覚えられない端末でも、この画面の間は替える
      }
    },
  },
  clock: { now: () => Date.now(), set: (fn, ms) => setTimeout(fn, ms), clear: (id) => clearTimeout(id) },
  page: {
    visible: () => document.visibilityState === "visible",
    paint(a) {
      if (a.theme === null) root.removeAttribute("data-theme");
      else root.setAttribute("data-theme", a.theme);
      if (a.color === null) root.removeAttribute("data-color");
      else root.setAttribute("data-color", a.color);
      paintMeta();
    },
    holdFocus() {
      focusBack = document.activeElement;
    },
    /** 焦点を戻す（開く前の要素。無ければ今のタブ） */
    backFocus() {
      const el = focusBack;
      focusBack = null;
      const target = el && el.isConnected ? el : document.querySelector('.n-tab[aria-current="page"]');
      if (target) target.focus();
    },
    /** 押して入る画面の戻るへ（焦点がその中に在れば動かさない） */
    focusPush() {
      const push = document.querySelector(".n-push");
      if (!push || push.contains(document.activeElement)) return;
      const back = push.querySelector(".n-back");
      if (back) back.focus();
    },
    /** 下のタブの面の題へ（会話を替えた時。押した札は画面から消えるので行き先を決めておく。題は焦点を受けないので -1 を付ける） */
    focusTitle() {
      const title = document.querySelector(".n-main .n-view-title");
      if (!title) return;
      title.setAttribute("tabindex", "-1");
      title.focus();
    },
    /** 会話の上の 1 段を、今の会話の札が端まで見える所へ横に送る（見えていれば動かさない。縦には送らない。§4.6 の N5） */
    stripTo() {
      const strip = document.querySelector(".n-main .n-strip");
      const chip = strip ? strip.querySelector('[aria-current="true"]') : null;
      if (!chip) return;
      const s = strip.getBoundingClientRect();
      const c = chip.getBoundingClientRect();
      const cs = getComputedStyle(strip);
      const pl = parseFloat(cs.paddingLeft) || 0;
      const pr = parseFloat(cs.paddingRight) || 0;
      if (c.left < s.left + pl) strip.scrollLeft += c.left - s.left - pl;
      else if (c.right > s.right - pr) strip.scrollLeft += c.right - s.right + pr;
    },
    /** 会話のタブの縦に送る箱の今（測るだけ。無ければ null） */
    talkBox() {
      const el = document.querySelector(".n-main .n-view-body");
      return el ? { scrollTop: el.scrollTop, clientHeight: el.clientHeight, scrollHeight: el.scrollHeight } : null;
    },
    /** 会話のタブの箱を送る（"end" なら下端。書くだけ。動きは付けない） */
    talkTo(top) {
      const el = document.querySelector(".n-main .n-view-body");
      if (el) el.scrollTop = top === "end" ? el.scrollHeight : top;
    },
    /** タッチが主の端末か（測るだけ。Enter を改行にするか・enterkeyhint を決めるのは配線） */
    touch: () => matchMedia("(pointer: coarse) and (hover: none)").matches,
    /** 入力欄の字と伸びの写し（親の data-v）を書く（会話が替わった・送った・戻した時だけ。無ければ何もしない） */
    draft(text) {
      const ta = document.querySelector(".n-main .n-compose-ta");
      if (!ta) return;
      ta.value = text;
      const grow = ta.closest(".n-compose-grow");
      if (grow) grow.setAttribute("data-v", text);
    },
    /** 右の柱の札のその会話の入力欄に字を書く（札が出た・送った・戻した時だけ。無ければ何もしない。§4.6 の N6b） */
    liveDraft(id, text) {
      const ta = document.getElementById("n-lv-ta-" + id);
      if (ta) ta.value = text;
    },
    /** 伸びの写しだけを書く（打った時。value は触らない = 変換中の字と caret を壊さない） */
    grow(text) {
      const grow = document.querySelector(".n-main .n-compose-grow");
      if (grow) grow.setAttribute("data-v", text);
    },
    /** 焦点が失われている時だけ（無い・body・画面から外れた）、"input" なら入力欄（無ければ題）・ほかは題へ送る。焦点が生きていれば何もしない（行き先は配線が決める） */
    refocus(to) {
      const el = document.activeElement;
      if (el && el !== document.body && el.isConnected) return;
      const ta = to === "input" ? document.querySelector(".n-main .n-compose-ta") : null;
      if (ta) {
        ta.focus();
        return;
      }
      const title = document.querySelector(".n-main .n-view-title");
      if (!title) return;
      title.setAttribute("tabindex", "-1");
      title.focus();
    },
    /** 下のタブの面の中で sel に当たる最初の要素へ焦点を送る（無ければ何もしない。lost が真なら焦点が失われている時だけ。行き先は配線が決める） */
    focusSel(sel, lost) {
      const now = document.activeElement;
      if (lost === true && now && now !== document.body && now.isConnected) return;
      const el = document.querySelector(".n-main " + sel);
      if (el) el.focus();
    },
    /** 押して入る画面の中で sel に当たる最初の要素へ焦点を送る（無ければ何もしない。lost が真なら焦点が失われている時だけ。取り込みの確かめの［やめる］・§4.6 の N2c） */
    focusPushSel(sel, lost) {
      const now = document.activeElement;
      if (lost === true && now && now !== document.body && now.isConnected) return;
      const el = document.querySelector(".n-push " + sel);
      if (el) el.focus();
    },
    /** 1024px 以上か（測るだけ） */
    wide: () => wideQuery.matches,
    /** Mac か（測るだけ） */
    mac: () => mac,
    /** 左の柱の探す欄へ焦点を送り、字を選ぶ（無ければ何もしない。Ctrl+K） */
    focusFind() {
      const q = document.querySelector(".n-col-l .n-tp-q");
      if (!q) return;
      q.focus();
      q.select();
    },
    /** 今 焦点が入力欄に在るか（測るだけ） */
    inInput() {
      const el = document.activeElement;
      return !!el && el.classList.contains("n-compose-ta");
    },
    /** 見えている所の大きさ・上のずれ・拡大（測るだけ。visualViewport が無ければ null） */
    view() {
      const vv = window.visualViewport;
      return vv ? { height: vv.height, width: vv.width, top: vv.offsetTop, scale: vv.scale } : null;
    },
    /** 見えている高さと上のずれを根に書く（null なら全部 外す）。kb の間は箱（#n-root）に data-kb（n-app.css が見えている所に置き、n-tokens.css が下の安全域を足さない） */
    fit(f) {
      if (f === null) {
        root.style.removeProperty("--vvh");
        root.style.removeProperty("--vvt");
        box.removeAttribute("data-kb");
        return;
      }
      root.style.setProperty("--vvh", f.h + "px");
      root.style.setProperty("--vvt", f.top + "px");
      if (f.kb) box.setAttribute("data-kb", "");
      else box.removeAttribute("data-kb");
    },
    /** ずらされたページを上へ戻す（ずれていなければ何もしない） */
    pin() {
      if (window.scrollY !== 0) window.scrollTo(0, 0);
    },
  },
});

if (app.start()) {
  addEventListener("popstate", app.routeChanged);
  addEventListener("hashchange", app.routeChanged);
  addEventListener("keydown", (event) => {
    if (app.keyDown(event.key, event.isComposing || event.keyCode === 229, { ctrl: event.ctrlKey, meta: event.metaKey, shift: event.shiftKey, alt: event.altKey })) event.preventDefault();
  });
  addEventListener("storage", (event) => app.kept(event.key));
  addEventListener("resize", app.resized);
  wideQuery.addEventListener("change", app.widened);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", app.schemeChanged);
  document.addEventListener("visibilitychange", app.shown);
  // スマホのキーボード（今の画面の bindViewport と同じ。在る時だけつなぎ、起動の時に 1 回 見る）
  const vv = window.visualViewport;
  if (vv) {
    vv.addEventListener("resize", () => app.viewport());
    vv.addEventListener("scroll", () => app.viewport());
    app.viewport();
  }
}
