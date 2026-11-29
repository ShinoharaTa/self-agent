// 新しい入口（next.html）の画面の入口（docs/plan/web-ui-home.md §4.5 の N0b）。画面・時計・履歴・localStorage・データ層に触るのはここだけ。
// 持つ状態は経路と押して入る前のタブ・出の最中か・明るさと色・帯の 5 秒の起点。変わるたびに Shell を描き直す（部品は props だけで描く）。
// タブは履歴を置き換え、押して入る画面は履歴に積む（戻るで元のタブに帰る）。表に無い経路は、同じ hash を付けて今の入口 / へ送る
import { html, render } from "./c-lib.js";
import { BAND_HOLD_MS, bandOf } from "./n-band.js";
import { COLOR_KEY, THEME_KEY, colorOf, rootAttrs, themeOf } from "./n-pref.js";
import { baseOf, hashOf, parseRoute } from "./n-route.js";
import { Shell } from "./n-shell.js";
import { createStore } from "./n-store.js";

/** 出の動きの終わり（animationend）が来ない時の保険（ms） */
const PUSH_LEAVE_MS = 400;

const root = document.documentElement;
const box = document.getElementById("n-root");

/** 保存した明るさと色（読めなければ OS に合わせる・藍） */
function readPref() {
  try {
    return { theme: themeOf(localStorage.getItem(THEME_KEY)), color: colorOf(localStorage.getItem(COLOR_KEY)) };
  } catch {
    return { theme: "system", color: "ai" };
  }
}

const S = {
  route: parseRoute(location.hash),
  /** 押して入る前のタブの経路（直に開いた時は null。下のタブは baseOf が決める） */
  under: null,
  /** 押して入る画面の出の最中なら、出た後の経路 */
  next: null,
  pref: readPref(),
  /** conn が offline になった時刻（offline でなければ null） */
  offlineAt: null,
  /** 押して入る画面を開く前に焦点が在った要素 */
  focusBack: null,
};
let leaveTimer = null;
let bandTimer = null;

const store = createStore({
  http: (path, init) => fetch(path, init),
  now: () => Date.now(),
  timer: { set: (fn, ms) => setTimeout(fn, ms), clear: (id) => clearTimeout(id) },
  visible: () => document.visibilityState === "visible",
  onError: () => {},
});

const sameRoute = (a, b) => hashOf(a) === hashOf(b) && a.kind === b.kind;
const pushed = () => S.route.kind === "push";
/** 履歴の印（押して入る画面を、この入口の中から開いた） */
const marked = () => !!history.state && history.state.n === 1;

// ===== 根の属性と theme-color =====

/** ブラウザの上の帯の色を、根の今の --ground にする（色の値をここに書かない。空なら触らない） */
function paintMeta() {
  const ground = getComputedStyle(root).getPropertyValue("--ground").trim();
  if (ground === "") return;
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) meta.setAttribute("content", ground);
}

function applyPref() {
  const a = rootAttrs(S.pref);
  if (a.theme === null) root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", a.theme);
  if (a.color === null) root.removeAttribute("data-color");
  else root.setAttribute("data-color", a.color);
  paintMeta();
}

function setPref(key, value) {
  S.pref = key === THEME_KEY ? { ...S.pref, theme: themeOf(value) } : { ...S.pref, color: colorOf(value) };
  try {
    localStorage.setItem(key, key === THEME_KEY ? S.pref.theme : S.pref.color);
  } catch {
    // 覚えられない端末でも、この画面の間は替える
  }
  applyPref();
  draw();
}

// ===== 描く =====

function draw() {
  const st = store.get();
  const offlineMs = S.offlineAt === null ? 0 : Date.now() - S.offlineAt;
  render(
    html`<${Shell}
      route=${S.route}
      base=${baseOf(S.next || S.route, S.under)}
      leaving=${S.next !== null}
      band=${bandOf({ conn: st.conn, status: st.status, offlineMs })}
      gate=${st.conn === "auth"}
      pref=${S.pref}
      badges=${null}
      on=${on}
    />`,
    box,
  );
}

// ===== 経路 =====

/** 表に無い経路: 同じ hash を付けて今の入口へ（描かない） */
function toLegacy() {
  location.replace("/" + location.hash);
}

/** 焦点を戻す（開く前の要素。無ければ今のタブ） */
function restoreFocus() {
  const el = S.focusBack;
  S.focusBack = null;
  const target = el && el.isConnected ? el : document.querySelector('.n-tab[aria-current="page"]');
  if (target) target.focus();
}

/** 出の動きを終える（onGone か保険のタイマーの早い方。2 回目は何もしない） */
function finishLeave() {
  if (S.next === null) return;
  clearTimeout(leaveTimer);
  leaveTimer = null;
  S.route = S.next;
  S.next = null;
  S.under = null;
  draw();
  restoreFocus();
}

/** 経路を移る。押して入る画面からタブへは出の動きを挟む */
function moveTo(next) {
  // 戻ると popstate と hashchange が両方来る（2 つ目は、出の最中の行き先と同じなら何もしない）
  if (S.next !== null) {
    if (sameRoute(next, S.next)) return;
    finishLeave();
  }
  if (sameRoute(next, S.route)) return;
  if (pushed() && next.kind === "tab") {
    S.next = next;
    draw();
    leaveTimer = setTimeout(finishLeave, PUSH_LEAVE_MS);
    return;
  }
  if (next.kind === "push") S.under = marked() && history.state.under ? history.state.under : null;
  S.route = next;
  draw();
}

/** location.hash を読み直す（戻る・進む・hash を打ち替えた） */
function reread() {
  const next = parseRoute(location.hash);
  if (next.kind === "legacy") {
    toLegacy();
    return;
  }
  moveTo(next);
}

/** 押して入る画面を閉じる（この入口から開いたなら戻る、直に開いたなら下のタブへ置き換える） */
function closePush() {
  if (!pushed() || S.next !== null) return;
  if (marked()) {
    history.back();
    return;
  }
  const base = baseOf(S.route, S.under);
  history.replaceState(null, "", hashOf(base) || location.pathname);
  moveTo(base);
}

function openPush(name) {
  if (pushed()) return;
  const under = S.route;
  const next = { kind: "push", name, id: null };
  S.focusBack = document.activeElement;
  history.pushState({ n: 1, under }, "", hashOf(next));
  S.under = under;
  S.route = next;
  draw();
  const back = document.querySelector(".n-push .n-back");
  if (back) back.focus();
}

const on = {
  tab(id) {
    if (pushed() || (S.route.kind === "tab" && S.route.tab === id)) return;
    // 会話は id 無し（最後に見た会話を開くのは会話を読む段）
    const next = { kind: "tab", tab: id, id: null };
    if (hashOf(next) === "" && id !== "talk") return;
    history.replaceState(null, "", hashOf(next) || location.pathname);
    S.route = next;
    draw();
  },
  look: () => openPush("look"),
  back: closePush,
  gone: finishLeave,
  theme: (id) => setPref(THEME_KEY, id),
  color: (id) => setPref(COLOR_KEY, id),
  reopen: () => location.assign("/"),
};

// ===== 起動 =====

if (S.route.kind === "legacy") toLegacy();
else {
  if (S.route.kind === "push" && marked()) S.under = history.state.under || null;
  paintMeta();
  draw();

  addEventListener("popstate", reread);
  addEventListener("hashchange", reread);
  addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !pushed()) return;
    event.preventDefault();
    closePush();
  });
  addEventListener("storage", (event) => {
    if (event.key !== null && event.key !== THEME_KEY && event.key !== COLOR_KEY) return;
    S.pref = readPref();
    applyPref();
    draw();
  });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", paintMeta);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") store.wake();
  });

  // 帯: つながらない状態が BAND_HOLD_MS 続いたら 1 回描き直す（戻ったら消す）
  store.subscribe("conn", () => {
    const conn = store.get().conn;
    if (conn === "offline") {
      if (S.offlineAt === null) {
        S.offlineAt = Date.now();
        bandTimer = setTimeout(draw, BAND_HOLD_MS);
      }
    } else {
      S.offlineAt = null;
      clearTimeout(bandTimer);
      bandTimer = null;
    }
    draw();
  });
  store.subscribe("status", draw);
  store.need(["status"]);
}
