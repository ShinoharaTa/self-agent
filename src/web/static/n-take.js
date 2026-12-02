// 新しい入口の取り込み（docs/plan/web-ui-home.md §4.6 の N2d。docs/plan/takeover.md §3.5）: 端末の Claude Code の会話を、プロジェクトのセッションが引き継ぐ。
// 今の殻の takeover.js（つなぎ）と c-term.js（札の形）を写した物。入口・判定・確かめ・引き継ぐ口・失敗の字・終わったら出来た話題の会話を開く、を同じにする。
// 違う所は 2 つ: 確かめは重ねる枠ではなく画面の中の 1 枚（［取り込む］［やめる］。画面を離れたら、やめたのと同じ）、「端末を見る」は今の殻の同じ札へのリンク（画面の写しは今の殻だけ）。
// createTake がセッションごとの状態（判定・押した段・失敗の文・結果が分からない間の読み直し）を持ち、takeView が画面の形を作る。画面には触らない（時計は env の clock だけ）。
// 判定は開いた時・一覧の行の状態が変わった時・［確かめ直す］と、結果が分からない時の決めた読み直しだけ読む（時間では読まない）
import { dayText, hm } from "./n-time.js";

/** 決めた文（c-term.js の TERM_TEXT・takeover.js の文と同じ） */
export const TAKE_TEXT = Object.freeze({
  label: "端末のセッション",
  place: "場所",
  state: "状態",
  activity: "最後の活動",
  endedAt: "終わった時刻",
  noPlace: "不明",
  idle: "待機",
  running: "実行中",
  waiting: "判断待ち",
  ended: "終わりました",
  unknown: "不明",
  lead: "取り込むと、端末の Claude Code を終わらせて、続きを新しい話題で引き継ぎます。",
  leadEnded: "端末の Claude Code は終わっています。取り込むと、続きを新しい話題で引き継ぎます。",
  checking: "取り込めるか確かめています…",
  checkFailed: "取り込めるか確かめられませんでした。",
  taking: "取り込んでいます…",
  lost: "結果を確かめられませんでした。取り込みは続いているかもしれません。",
  blocked: "今は取り込めません",
  take: "取り込む",
  recheck: "確かめ直す",
  pane: "端末を見る（今までの画面）",
  rc: "RC で開く",
  confirmTitle: "取り込みますか",
  confirmOk: "取り込む",
  confirmNo: "やめる",
});
export const NOT_SET_UP_TEXT = "先に Discord で /setup を実行してください";
export const FAILED_TEXT = "取り込めませんでした。";
export const NOT_STARTED_TEXT = "取り込みは始まっていません。もう一度試せます。";
export const FALLBACK_TEXT = "操作に失敗しました。もう一度試してください";
/** 結果が分からない時に判定を読み直す間（ms） */
export const LOST_RECHECK_MS = Object.freeze([1500, 5000, 15000]);
/** 札の題が無い時 */
export const DEFAULT_TITLE = "Claude Code";
/** RC のリンクは claude.ai/code の https だけ渡す */
const RC_HEAD = "https://claude.ai/code/";

/** 確かめの［やめる］の印（出たら焦点を送る先） */
export const TAKE_NO = '[data-k="take-no"]';
/** 「端末を見る」を出す判定の状態（今の殻の takeover.js と同じ） */
const PANE_STATES = ["idle", "running", "waiting"];

/** 済んだ知らせ */
export const takeDoneText = (title) => "「" + title + "」を取り込みました";
/** 画面を離れている間の失敗の知らせ */
export const awayText = (title, error) => "「" + title + "」: " + error;

const text = (v) => (typeof v === "string" && v !== "" ? v : null);
const isObj = (v) => v !== null && typeof v === "object";

/** 一覧の行の状態（cc: の行だけ。Claude Code のチャンネルの行・無い時は null） */
export function rowStateOf(row) {
  if (!isObj(row) || typeof row.id !== "string" || !row.id.startsWith("cc:")) return null;
  if (row.mark === "running") return "running";
  if (row.mark === "turn") return "waiting";
  return "idle";
}

/** 場所の字（今の殻の placeText と同じ。行が無ければ判定の project） */
export function takePlace(row, check) {
  if (isObj(row)) {
    if (row.group === "other") return "ほかの場所" + (text(row.cwdLabel) ? "（" + row.cwdLabel + "）" : "");
    const dir = isObj(row.place) ? text(row.place.dir) : null;
    if (row.group === "general") return dir ? "General" : "なし";
    return dir || "なし";
  }
  return isObj(check) ? text(check.project) : null;
}

/** 失敗の文: 応答の text → /setup 前 → 決めた文 */
export function failureText(err) {
  const data = err && err.data;
  const said = isObj(data) ? text(data.text) : null;
  if (said !== null) return said;
  if (err && err.code === "not_set_up") return NOT_SET_UP_TEXT;
  return FALLBACK_TEXT;
}

/** 状態の言葉の色 */
const STATE_TONE = { running: "accent", waiting: "warning" };
const STATES = ["idle", "running", "waiting", "ended", "unknown"];
const stateOf = (v) => (v === "needs_input" ? "waiting" : STATES.includes(v) ? v : "unknown");

/** kind（先に当たった物）。check は丸めた後の物（読めなかった時は null） */
function kindOf(raw, check) {
  if (raw.phase === "taking") return "taking";
  if (raw.phase === "lost") return "lost";
  if (raw.checking || (check === null && !raw.failed)) return "checking";
  if (check === null) return "blocked";
  if (check.takeable) return "ready";
  if (check.reason === "busy") return "busy";
  if (check.reason === "waiting") return "waiting";
  return "blocked";
}

/** 直前の失敗の文が無い時の下の文 */
function plainNote(kind, check) {
  if (kind === "taking") return { text: TAKE_TEXT.taking, tone: "plain", busy: true };
  if (kind === "lost") return { text: TAKE_TEXT.lost, tone: "error", busy: false };
  if (kind === "checking") return { text: TAKE_TEXT.checking, tone: "plain", busy: true };
  if (check === null) return { text: TAKE_TEXT.checkFailed, tone: "error", busy: false };
  if (kind === "ready") return null;
  return { text: text(check.text) ?? TAKE_TEXT.blocked, tone: "plain", busy: false };
}

/** ［取り込む］の押せる・押せない（理由は今の理由） */
function takeOf(raw, kind, plain) {
  if (kind === "ready") {
    if (raw.phase === "proposing") return { disabled: true, busy: true, reason: null };
    if (raw.phase === "asking") return { disabled: true, busy: false, reason: null };
    return { disabled: false, busy: false, reason: null };
  }
  if (kind === "taking") return { disabled: true, busy: true, reason: TAKE_TEXT.taking };
  return { disabled: true, busy: false, reason: plain ? plain.text : null };
}

/**
 * 生の状態 → 画面の形（c-term.js の termView と同じ決まりに、確かめの 1 枚 confirm と今の殻へのリンク old を足した物）。
 * raw: { title, place, rowState, activity, pane（「端末を見る」を出すか）, check（null か判定の応答）, checking, failed, phase（idle・proposing・asking・taking・lost）, error, ask（確かめの文）, old（今の殻の道） }。
 * 「端末を見る」は今の殻の同じ札へのリンク（old）で、pane の時だけ出し、進めている間は押せない（c-term.js と同じ）
 */
export function takeView(raw) {
  const check = raw.failed === true || !isObj(raw.check) ? null : raw.check;
  const error = text(raw.error);
  const activity = text(raw.activity);
  const s = stateOf(check !== null && !raw.checking ? check.state : (raw.rowState ?? (check ? check.state : "unknown")));
  const kind = kindOf(raw, check);
  const plain = plainNote(kind, check);
  const note = kind === "taking" || kind === "lost" || error === null ? plain : { text: error, tone: "error", busy: false };
  return {
    kind,
    title: raw.title,
    place: raw.place,
    state: { text: TAKE_TEXT[s], tone: STATE_TONE[s] ?? "muted" },
    when: activity === null ? null : { label: s === "ended" ? TAKE_TEXT.endedAt : TAKE_TEXT.activity, text: activity },
    lead: kind === "ready" ? (s === "ended" ? TAKE_TEXT.leadEnded : TAKE_TEXT.lead) : null,
    note,
    take: takeOf(raw, kind, plain),
    confirm: kind === "ready" && raw.phase === "asking" ? { target: raw.title, body: typeof raw.ask === "string" ? raw.ask : "" } : null,
    old: raw.pane === true && text(raw.old) !== null ? { href: raw.old, disabled: kind === "taking", reason: kind === "taking" ? TAKE_TEXT.taking : null } : null,
    rcUrl: check && typeof check.rcUrl === "string" && check.rcUrl.startsWith(RC_HEAD) ? check.rcUrl : null,
    recheck: kind === "blocked" || kind === "lost",
  };
}

/** 時刻の字（今の殻の dateTime と同じ「11/27(金) 14:05」。読めなければ null） */
export function activityText(at, zone) {
  const day = dayText(at, zone);
  return day === "" ? null : day + " " + hm(at, zone);
}

/** confirm の応答の id（ch:<チャンネル>）からチャンネルの id。形が違えば null */
const channelOf = (v) => (typeof v === "string" && /^ch:\d{1,25}$/.test(v) ? v.slice(3) : null);

/**
 * 取り込みのつなぎ。env = { store（takeCheck・takePropose・takeConfirm・takeCancel）, clock: { set, clear }, changed()（描き直す）,
 * shown(sessionId)（その画面が出ていて出の最中でないか）, done(sessionId, channelId, title)（済んだ。channelId は出来た話題か null）, away(text)（画面を離れている間の知らせ） }
 * 返す口: open(id)（画面を開いた）・close(id)（画面を閉じた）・raw(id, row)（描く生の状態。行の状態が前に読んだ時と違えば読み直す）・take(id)・confirm(id)・cancel(id)・recheck(id)
 */
export function createTake(env) {
  const { store, clock } = env;
  /** sessionId → 1 件 */
  const entries = new Map();
  /** 最後に閉じた 1 件（出の動きの間は、これを描き続ける。読み直さない） */
  let closed = null;

  function entryOf(id) {
    let e = entries.get(id);
    if (e) return e;
    e = { id, check: null, checking: false, failed: false, phase: "idle", error: null, seq: 0, takeover: null, ask: "", timers: [], title: DEFAULT_TITLE, rowSig: "none", sig: "none" };
    entries.set(id, e);
    return e;
  }

  /** 1 件を消す（同じ物が残っている時だけ） */
  function forget(e) {
    if (entries.get(e.id) === e) entries.delete(e.id);
  }

  function stopTimers(e) {
    for (const t of e.timers) clock.clear(t);
    e.timers = [];
  }

  // ===== 判定を読む =====
  /** keep: 断られた直後の読み直し。読めても失敗の文は残す（次に読めた時・押し直した時に消す） */
  async function load(e, quiet, keep) {
    e.checking = true;
    const seq = ++e.seq;
    if (!quiet) env.changed();
    let data = null;
    try {
      data = await store.takeCheck(e.id);
    } catch {
      data = null;
    }
    if (seq !== e.seq) return;
    if (isObj(data)) {
      e.check = data;
      e.failed = false;
      if (!keep) e.error = null;
      e.sig = e.rowSig;
    } else {
      e.check = null;
      e.failed = true;
    }
    e.checking = false;
    if (e.phase === "lost" && afterRecheck(e)) return;
    env.changed();
  }

  /** 結果が分からない間の読み直しの後。済んで画面を外したら true */
  function afterRecheck(e) {
    const last = e.check && isObj(e.check.last) ? e.check.last : null;
    if (last === null || typeof last.takeover !== "number") return false;
    // 後から別の取り込みが作られていれば、自分の分はもう終わっている（結果は分からないので、今の判定だけ見せる）
    if (last.takeover > e.takeover) {
      toIdle(e, null);
      return false;
    }
    if (last.takeover !== e.takeover) return false;
    if (last.state === "done") {
      if (text(last.id) !== null) {
        done(e, last.id);
        return true;
      }
      // 済んだが行き先が返らない: 知らせて、今の判定を見せる（一覧は confirm の後にデータ層が読み直している）
      toIdle(e, null);
      env.away(takeDoneText(e.title));
      return false;
    }
    if (last.state === "failed") {
      toIdle(e, null);
      fail(e, FAILED_TEXT);
    } else if (last.state === "awaiting_confirm" || last.state === "cancelled") {
      toIdle(e, null);
      fail(e, NOT_STARTED_TEXT);
    }
    return false;
  }

  function toIdle(e, error) {
    stopTimers(e);
    e.phase = "idle";
    e.takeover = null;
    e.error = error;
  }

  /** 進めた後の失敗の文を画面に置く。画面を離れていれば知らせも出す */
  function fail(e, error) {
    e.error = error;
    if (!env.shown(e.id)) env.away(awayText(e.title, error));
  }

  // ===== 取り込む =====
  /** ［取り込む］: 確かめを作る（約束が返るまで押せない）。通ったら確かめの 1 枚 */
  async function take(e) {
    if (e.phase !== "idle" || !e.check || e.check.takeable !== true) return;
    e.phase = "proposing";
    e.error = null;
    env.changed();
    let res;
    try {
      res = await store.takePropose(e.id);
    } catch (err) {
      e.phase = "idle";
      e.error = failureText(err);
      if (err && err.status === 0) env.changed();
      else load(e, false, true);
      return;
    }
    if (!isObj(res) || typeof res.id !== "number") {
      e.phase = "idle";
      e.error = FALLBACK_TEXT;
      load(e, false, true);
      return;
    }
    // 返る前に画面を離れた: 作った確かめはすぐやめる
    if (!env.shown(e.id)) {
      e.phase = "asking";
      e.takeover = res.id;
      cancel(e);
      forget(e);
      return;
    }
    e.phase = "asking";
    e.takeover = res.id;
    e.ask = typeof res.text === "string" ? res.text : "";
    env.changed();
    if (typeof env.asked === "function") env.asked();
  }

  /** 確かめをやめた（結果は捨てる。失敗しても知らせない。行は 10 分で失効する） */
  function cancel(e) {
    if (e.phase !== "asking") return;
    const id = e.takeover;
    e.phase = "idle";
    e.takeover = null;
    e.ask = "";
    env.changed();
    store.takeCancel(id).catch(() => {});
  }

  /** 確かめで進めた（終わるまで待つので時間切れを付けない） */
  async function confirm(e) {
    if (e.phase !== "asking") return;
    const id = e.takeover;
    e.phase = "taking";
    e.ask = "";
    env.changed();
    let res;
    try {
      res = await store.takeConfirm(id);
    } catch (err) {
      if (err && err.status === 409) {
        toIdle(e, null);
        // もう使えない確かめ（stale）も、今の殻のトーストの代わりに画面の文にする
        fail(e, failureText(err));
        load(e, false, true);
      } else lost(e);
      return;
    }
    if (isObj(res) && res.ok === true && text(res.id) !== null) done(e, res.id);
    else lost(e);
  }

  /** 結果が分からない: 決めた間で判定を読み直す（［確かめ直す］も出る） */
  function lost(e) {
    e.phase = "lost";
    env.changed();
    stopTimers(e);
    e.timers = LOST_RECHECK_MS.map((ms) => clock.set(() => load(e), ms));
  }

  /**
   * 済んだ: 1 件を消し、配線に渡す（画面が出ていれば出来た話題の会話を開き、離れていれば知らせる）。
   * 行き先が ch:<数字> でなければ開けないので、済んだ字を画面の 1 行に置いて（離れていれば知らせて）今の判定を読み直す
   */
  function done(e, tabId) {
    if (channelOf(tabId) === null) {
      toIdle(e, null);
      fail(e, takeDoneText(e.title));
      load(e, false, true);
      return;
    }
    stopTimers(e);
    e.phase = "idle";
    e.takeover = null;
    forget(e);
    env.done(e.id, channelOf(tabId), e.title);
  }

  return {
    /** 画面を開いた（読んでいる最中でなければ判定を読む。離れている間の失敗の文が残っていれば、この読み直しでは消さない） */
    open(id) {
      closed = null;
      const e = entryOf(id);
      if (!e.checking) load(e, false, e.error !== null);
    },
    /** 画面を閉じた（確かめの途中ならやめる。進めている途中・結果が分からない間は残して応答を受ける） */
    close(id) {
      const e = entries.get(id);
      if (!e) return;
      closed = e;
      if (e.phase === "asking") cancel(e);
      if (e.phase === "idle") forget(e);
    },
    /**
     * 描く生の状態（row は一覧の行か null、place は場所の字か null、activity は時刻の字か null）。
     * 行の状態が前に読んだ時と違えば読み直す（描き直さない。この描きが確かめている形になる）
     */
    raw(id, row, place, activity, old) {
      const e = entries.get(id) || (closed !== null && closed.id === id ? closed : entryOf(id));
      const rowState = rowStateOf(row);
      e.rowSig = rowState === null ? "none" : rowState;
      if (entries.get(id) === e && e.check !== null && !e.checking && e.phase === "idle" && e.rowSig !== e.sig) load(e, true);
      const check = e.check;
      e.title = (isObj(row) && text(row.title)) || (check && text(check.title)) || DEFAULT_TITLE;
      return {
        pane: isObj(row) || (check !== null && PANE_STATES.includes(check.state)),
        title: e.title,
        place: place ?? takePlace(null, check),
        rowState,
        activity,
        check,
        checking: e.checking,
        failed: e.failed,
        phase: e.phase,
        error: e.error,
        ask: e.ask,
        old,
      };
    },
    /** 判定の応答の最後の活動の時刻（行に無い時に使う） */
    checkAt(id) {
      const e = entries.get(id);
      return e && e.check ? text(e.check.activityAt) : null;
    },
    take: (id) => take(entryOf(id)),
    confirm: (id) => confirm(entryOf(id)),
    cancel(id) {
      const e = entries.get(id);
      if (e) cancel(e);
    },
    recheck(id) {
      const e = entryOf(id);
      if (!e.checking) load(e);
    },
  };
}
