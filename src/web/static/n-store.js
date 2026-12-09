// 新しい入口のデータ層（docs/plan/web-ui-home.md §4.4 の P3）: サーバーとのやりとり・手元の状態・読み直しの予約・書く操作。
// 通信・時計・タイマー・「画面が表に出ているか」は createStore の引数で受ける（画面の物に触らない）。読み込んだだけでは何も起きない。import は n-calc.js だけ。
// 持ち越した決まり: api.js（要求の頭・失敗の形・間隔の倍々・会話の行の読み方・実行中のターンの差・既読の送り方）・topics.js（話題の一覧の確かめ・ピンの世代・既読の取り込み）。
// 画面に出す言葉は持たない（つながりの文・失敗の文は入口が conn と code から作る）
import { TURNS_KEEP, backoff, emptyTurns, mergeReads, mergeTurns, optimisticTurn, realTurns, seenUpTo, topicsBusy, turnsPath } from "./n-calc.js";

/** 読み直しの間隔（ms。設計書 §5.4 の「A. 磨いた後」。TOPICS_BUSY は 1 回の重さを測るまで今と同じ 10 秒） */
export const POLL = Object.freeze({
  STATUS: 10000,
  TODAY: 300000,
  TOPICS_BUSY: 10000,
  TOPICS_IDLE: 30000,
  TOPICS_GAP: 2000,
  RUNNING_OPEN: 1000,
  RUNNING_BUSY: 2000,
  RUNNING_IDLE: 10000,
  TURNS_BUSY: 2000,
  TURNS_IDLE: 5000,
  LISTS: 60000,
  END_RELOAD: 2500,
  RESTART_PROBE: 3000,
});

/** 会話の行を一度に読む数・知らせと GitHub の通知を読む数（api.js の TURNS_PAGE・NOTICES_LAST・GITHUB_LAST と同じ） */
const PAGE = 50;
/** 最後の行より後を、50 件ちょうど返る間に続けて読む回数の上限（api.js と同じ） */
const AFTER_MAX = 4;
/** 道に入れる数字の id（サーバーの道の形の一番長い物） */
const ID_RE = /^\d{1,25}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** 決まった口を持つ種類（ほかは turns:<channelId>） */
const KINDS = Object.freeze(["status", "today", "topics", "running", "tasks", "tasks:done", "reminders", "notices", "github", "fired", "models"]);
const LISTS = Object.freeze(["tasks", "reminders", "notices", "github", "fired"]);
const DECISIONS = Object.freeze(["allow", "always", "deny"]);
const MOVE_ACTIONS = Object.freeze(["accept", "keep"]);

/** 種類が turns:<channelId> なら channelId、でなければ null */
const turnsId = (kind) => (typeof kind === "string" && kind.startsWith("turns:") && kind.length > 6 ? kind.slice(6) : null);
/** 数字の id を道に入れる字に（数は字に直す）。だめなら null */
const idOf = (v) => {
  const s = typeof v === "number" ? String(v) : v;
  return typeof s === "string" && ID_RE.test(s) ? s : null;
};
/** JSON にして同じか（応答が前と同じなら入れ替えない） */
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
/** 配列ならそれ、でなければ空（api.js の読み方と同じ） */
const listOf = (data, key) => (data && Array.isArray(data[key]) ? data[key] : []);

/**
 * 種類ごとの次の読みまでの間隔（ms。予約しない種類は null）。純粋。
 * state は createStore の状態の形（conn・topics・running）、needs は読む種類の配列。再起動中・つながらない間の status は RESTART_PROBE
 */
export function pollMs(kind, state, needs) {
  const s = state !== null && typeof state === "object" ? state : {};
  const list = Array.isArray(needs) ? needs : [];
  const runs = Array.isArray(s.running) ? s.running : [];
  const isRunning = (channelId) => runs.some((r) => r !== null && typeof r === "object" && r.channelId === channelId);
  const channelId = turnsId(kind);
  if (channelId !== null) return isRunning(channelId) ? POLL.TURNS_BUSY : POLL.TURNS_IDLE;
  if (kind === "status") return s.conn === "restarting" || s.conn === "offline" ? POLL.RESTART_PROBE : POLL.STATUS;
  if (kind === "today") return POLL.TODAY;
  if (kind === "topics") return topicsBusy(s.topics && Array.isArray(s.topics.topics) ? s.topics : null) ? POLL.TOPICS_BUSY : POLL.TOPICS_IDLE;
  if (kind === "running") {
    if (list.some((k) => turnsId(k) !== null && isRunning(turnsId(k)))) return POLL.RUNNING_OPEN;
    return runs.length > 0 ? POLL.RUNNING_BUSY : POLL.RUNNING_IDLE;
  }
  if (LISTS.includes(kind)) return POLL.LISTS;
  return null;
}

/**
 * データ層を 1 つ作る。env = { http(path, init) => Promise<{ status, json() }>, now() => ms, timer: { set(fn, ms) => 札, clear(札) }, visible() => 真偽, onError?(err) }。
 * onError は任意: 購読者が投げた時に、その err で呼ぶ（無ければ何もしない）
 * 返す口は get・subscribe・need・refresh・older・wake・stop・markSeen と書く操作（docs/plan/web-ui-home.md §4.4）
 */
export function createStore(env) {
  let state = {
    conn: "ok",
    status: null,
    today: null,
    topics: null,
    topicsDone: null,
    /** GET /api/models の応答（§4.6 の N2b。読み直しは予約せず、need に入った時に 1 回読む。読めなければ null のまま） */
    models: null,
    seen: {},
    running: [],
    turns: {},
    tasks: null,
    taskCounts: null,
    doneTasks: null,
    reminders: null,
    notices: null,
    recent24h: null,
    github: null,
    /** 鳴ったリマインド（GET /api/reminders/fired。口が無い・読めない間は null のまま。通知のタブはその間ほかの物だけで出す） */
    fired: null,
    fails: {},
    pending: {},
    sends: {},
  };
  /** 読む種類（need の最後の値） */
  let needs = [];
  /** stop の後は何もしない */
  let stopped = false;
  /** 種類ごとの予約・読んでいる最中の Promise・最中に頼まれた「もう 1 回」 */
  const timers = new Map();
  const inflight = new Map();
  const again = new Set();
  /** 終わった会話の読み直しの予約（種類の予約とは別） */
  const extras = new Set();
  /** 最後に topics を読み始めた時刻 */
  let topicsAt = -Infinity;
  /** ピンの世代（topics.js と同じ。読んでいる途中に留めた・外した物を、古い応答の pins で戻さない） */
  let pinGen = 0;
  /** 済みを足して読む群（?done=。topicsDone で替える。無ければ null）。読んだ時の値は状態の topicsDone に残す */
  let doneAsk = null;
  /** 押している間の操作の Promise（pending の鍵ごと） */
  const acts = new Map();
  let sendSeq = 0;
  /** 既読: 200 が返った送った値・断られた会話（400・404。この store ではもう送らない）・送っている最中の会話 */
  const acked = {};
  const refused = new Set();
  const reading = new Set();
  /** 前の 50 件を読んでいる最中の会話 */
  const olderReads = new Map();
  const subs = new Map();
  /** need から外れた会話（外れたのが新しい順。TURNS_KEEP を超えた古い方の行は消す） */
  let released = [];
  /** status の読みが 5xx を返した（真の間の offline は、status の 2xx でだけ戻す） */
  let statusDown = false;

  // ===== 状態と購読 =====

  /** 購読者が投げた err を env.onError に渡す（無い・onError が投げても止めない） */
  function reportError(err) {
    if (typeof env.onError !== "function") return;
    try {
      env.onError(err);
    } catch {
      // 知らせる先の失敗も読み直しを止めない
    }
  }

  function notify(kind) {
    const set = subs.get(kind);
    if (!set) return;
    // 呼んでいる最中に外された購読者は、その回から呼ばない
    for (const fn of [...set]) {
      if (!set.has(fn)) continue;
      try {
        fn();
      } catch (err) {
        // 購読者の失敗で読み直しの予約を落とさない（入口が知りたければ onError で受ける）
        reportError(err);
      }
    }
  }

  /** 変わった鍵だけ新しい状態に入れ、1 つでも変われば kinds の購読者を呼ぶ */
  function patch(changes, kinds) {
    // stop の後に届いた応答では状態を変えず、購読者も呼ばない
    if (stopped) return false;
    let next = null;
    for (const [key, value] of Object.entries(changes)) {
      if (same(state[key], value)) continue;
      if (next === null) next = { ...state };
      next[key] = value;
    }
    if (next === null) return false;
    state = next;
    for (const kind of kinds) notify(kind);
    return true;
  }

  /** 1 つの会話の行を入れ替える（同じなら何もしない） */
  function setTurns(channelId, t) {
    if (stopped || same(state.turns[channelId], t)) return;
    state = { ...state, turns: { ...state.turns, [channelId]: t } };
    notify("turns:" + channelId);
  }

  /** 1 つの会話の送っている行を入れ替える（空なら鍵ごと消す） */
  function setSends(channelId, list) {
    const value = list.length > 0 ? list : undefined;
    if (stopped || same(state.sends[channelId], value)) return;
    const next = { ...state.sends };
    if (value === undefined) delete next[channelId];
    else next[channelId] = value;
    state = { ...state, sends: next };
    notify("sends:" + channelId);
  }

  function setFails(kind, n) {
    if (stopped || (state.fails[kind] || 0) === n) return;
    state = { ...state, fails: { ...state.fails, [kind]: n } };
  }

  function setPending(key, on) {
    const next = { ...state.pending };
    if (on) next[key] = true;
    else delete next[key];
    patch({ pending: next }, ["pending"]);
  }

  function setConn(conn) {
    patch({ conn }, ["conn"]);
  }

  /** 会話の行と、その種類の失敗の数を消し、読んでいる最中の前の 50 件を無効にする（購読者には turns:<id> を知らせる） */
  function forget(ids) {
    if (ids.length === 0) return;
    const turns = { ...state.turns };
    const fails = { ...state.fails };
    for (const id of ids) {
      delete turns[id];
      delete fails["turns:" + id];
      // 届いた応答は足さず、入り直した後の older は自分の要求を出す
      olderReads.delete(id);
    }
    patch({ turns, fails }, ids.map((id) => "turns:" + id));
  }

  /** need から外れた会話を並びの頭に置き、TURNS_KEEP を超えた古い方を消す。手元に行の無い会話（未読み込み・空・開けなかった）は席に置かずすぐ消す */
  function release(ids) {
    const gone = [];
    for (const id of ids) {
      released = released.filter((x) => x !== id);
      const t = state.turns[id];
      if (!t || !t.loaded || t.missing || t.turns.length === 0) gone.push(id);
      else released.unshift(id);
    }
    gone.push(...released.slice(TURNS_KEEP));
    released = released.slice(0, TURNS_KEEP);
    forget(gone);
  }

  /** 会話が need に無く、手元にも無い（消した後に届いた応答で作り直さない） */
  function dropped(channelId) {
    return !needs.includes("turns:" + channelId) && !state.turns[channelId];
  }

  // ===== 予約 =====

  /** 画面が表に出ているか（隠れている間は読まない。この判定はここだけ） */
  function shown() {
    return env.visible() === true;
  }

  function clearTimer(kind) {
    if (!timers.has(kind)) return;
    env.timer.clear(timers.get(kind));
    timers.delete(kind);
  }

  function clearAll(keep) {
    for (const kind of [...timers.keys()]) if (kind !== keep) clearTimer(kind);
    for (const t of extras) env.timer.clear(t);
    extras.clear();
    for (const kind of [...again]) if (kind !== keep) again.delete(kind);
  }

  function githubOn() {
    return !!(state.status && state.status.github && state.status.github.enabled === true);
  }

  /**
   * 今その種類を読んで良いか（止めた・auth・need に無い・隠れている・GitHub が無効・開けない会話は false）。
   * 再起動中は status だけ（戻ったと分かるための確かめなので、need に無くても読む）
   */
  function canRead(kind) {
    if (stopped || state.conn === "auth") return false;
    if (state.conn === "restarting") return kind === "status" && shown();
    if (!needs.includes(kind)) return false;
    if (!shown()) return false;
    if (kind === "github" && !githubOn()) return false;
    const channelId = turnsId(kind);
    if (channelId !== null) return !(state.turns[channelId] && state.turns[channelId].missing);
    return KINDS.includes(kind);
  }

  /** 読みが終わった後の予約を 1 つ掛ける（続けて失敗した数で倍々。再起動中と、つながらない間の status は倍にしない） */
  function arm(kind) {
    clearTimer(kind);
    if (!canRead(kind)) return;
    const base = pollMs(kind, state, needs);
    if (base === null) return;
    const ms = state.conn === "restarting" || (state.conn === "offline" && kind === "status") ? base : backoff(base, state.fails[kind] || 0);
    timers.set(
      kind,
      env.timer.set(() => {
        timers.delete(kind);
        read(kind);
      }, ms),
    );
  }

  /** ms 後に 1 回だけ fn（終わった会話の読み直し） */
  function later(ms, fn) {
    const t = env.timer.set(() => {
      extras.delete(t);
      fn();
    }, ms);
    extras.add(t);
  }

  /**
   * その種類を今読む（読んでいる最中なら、終わった後にもう 1 回だけ）。topics は前の読みから TOPICS_GAP 空くまで待つ。
   * 終わったら（成功でも失敗でも）次の予約を掛ける。返す Promise は読み終わりで resolve する（読まない時はすぐ）
   */
  function read(kind) {
    if (!canRead(kind)) return Promise.resolve();
    if (inflight.has(kind)) {
      again.add(kind);
      return inflight.get(kind);
    }
    if (kind === "topics") {
      const wait = topicsAt + POLL.TOPICS_GAP - env.now();
      if (wait > 0) {
        clearTimer(kind);
        timers.set(
          kind,
          env.timer.set(() => {
            timers.delete(kind);
            read(kind);
          }, wait),
        );
        return Promise.resolve();
      }
      topicsAt = env.now();
    }
    clearTimer(kind);
    const p = load(kind).then((ok) => {
      inflight.delete(kind);
      // 読んでいる間に消した会話の失敗は数えない（消した失敗の数を作り直さない）
      const channelId = turnsId(kind);
      if (channelId === null || !dropped(channelId)) setFails(kind, ok ? 0 : (state.fails[kind] || 0) + 1);
      if (again.delete(kind)) read(kind);
      else arm(kind);
    });
    inflight.set(kind, p);
    return p;
  }

  // ===== 通信（api.js の request と同じ頭。失敗は { status, code, data }） =====

  async function request(method, path, body) {
    const init = { method, headers: { "X-Self-Agent": "1" }, credentials: "same-origin", cache: "no-store" };
    if (method === "POST" || method === "PUT") {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body ?? {});
    }
    let res;
    try {
      res = await env.http(path, init);
    } catch {
      throw { status: 0, code: null, data: null };
    }
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (res.status >= 200 && res.status < 300) return data;
    throw { status: res.status, code: data && typeof data.error === "string" ? data.error : null, data };
  }

  /**
   * 2xx が返った（kind は読んだ種類。POST・前の 50 件は null）: つながらない状態から戻し、need のほかの種類をすぐ読む（倍々で先になった予約を待たない）。
   * 読んでいる最中の種類（今成功した種類も）は飛ばす。auth・再起動中からは戻さない。status の 5xx で入った offline は、status の 2xx でだけ戻す
   */
  function reached(kind) {
    if (kind === "status") statusDown = false;
    if (state.conn !== "offline" || statusDown) return;
    setConn("ok");
    for (const k of needs) if (k !== "status" && !inflight.has(k)) read(k);
  }

  /** つながらない: status を倍々にせず RESTART_PROBE おきに（読んでいる最中なら、その終わりの arm が掛ける） */
  function toOffline() {
    if (state.conn !== "ok") return;
    setConn("offline");
    if (needs.includes("status") && !inflight.has("status")) arm("status");
  }

  /** 401: 全部の予約を消し、以後読まない */
  function toAuth() {
    setConn("auth");
    clearAll(null);
  }

  /** 再起動中: status 以外の予約を消し、status だけ RESTART_PROBE おきに */
  function toRestarting() {
    if (state.conn === "auth") return;
    setConn("restarting");
    clearAll("status");
    if (!inflight.has("status")) arm("status");
  }

  /** kind は読む種類（status の 5xx の見分けに使う。前の 50 件は null）。offline に入るのは、通信そのものの失敗（どの種類でも）と status の 5xx だけ（ほかの種類の 5xx は、その種類の倍々だけ） */
  async function get(path, kind) {
    try {
      const data = await request("GET", path);
      reached(kind);
      return data;
    } catch (err) {
      if (err.status === 401) toAuth();
      else if (err.status === 0) toOffline();
      else if (kind === "status" && err.status >= 500) {
        statusDown = true;
        toOffline();
      }
      throw err;
    }
  }

  /** method は POST か PUT（場所の担当だけ PUT） */
  async function post(path, body, method = "POST") {
    try {
      const data = await request(method, path, body);
      reached(null);
      return data;
    } catch (err) {
      if (err.status === 401) toAuth();
      else if (err.status === 503 && err.code === "stopping") toRestarting();
      throw err;
    }
  }

  // ===== 種類ごとの読む口（成功なら true・失敗なら false で resolve する） =====

  const loaders = {
    async status() {
      const data = await get("/api/status", "status");
      patch({ status: data }, ["status"]);
      if (data && data.stopping === true) toRestarting();
      else if (state.conn === "restarting") {
        setConn("ok");
        for (const kind of needs) if (kind !== "status") read(kind);
      }
      // GitHub は有効と分かったらすぐ 1 回（予約も読みも無い時だけ）
      if (githubOn() && !timers.has("github") && !inflight.has("github")) read("github");
      return true;
    },
    async today() {
      const data = await get("/api/usage?last=1", "today");
      const date = data && data.date;
      if (typeof date !== "string" || !DATE_RE.test(date)) return false;
      patch({ today: date }, ["today"]);
      return true;
    },
    async topics() {
      const gen = pinGen;
      const asked = doneAsk;
      const next = await get("/api/topics" + (asked !== null ? "?done=" + encodeURIComponent(asked) : ""), "topics");
      if (!next || !Array.isArray(next.groups) || !Array.isArray(next.topics) || !Array.isArray(next.turnIds) || !Array.isArray(next.rightHands)) return false;
      let data = next;
      // 読んでいる間にピンの操作があれば、古い応答の pins・pinMax・handPins は今の手元の値に置き換える
      if (gen !== pinGen && state.topics) data = { ...next, pins: state.topics.pins, pinMax: state.topics.pinMax, handPins: state.topics.handPins };
      patch({ topics: data, topicsDone: asked }, ["topics"]);
      // 既読: 応答の reads を取り込み、手元の方が進んでいる話題（ch:）と右腕を送る
      const ids = data.topics
        .concat(data.rightHands)
        .map((t) => t && t.id)
        .filter((id) => typeof id === "string" && id.startsWith("ch:"))
        .map((id) => id.slice(3));
      const merged = mergeReads(state.seen, data.reads, ids, acked);
      patch({ seen: merged.seen }, ["seen"]);
      for (const channelId of merged.send) sendRead(channelId);
      return true;
    },
    async running() {
      const data = await get("/api/running", "running");
      const next = listOf(data, "turns")
        .filter((r) => r !== null && typeof r === "object" && typeof r.channelId === "string")
        .map((r) => ({
          ...r,
          steps: Array.isArray(r.steps) ? r.steps : [],
          toolCalls: typeof r.toolCalls === "number" ? r.toolCalls : 0,
          elapsedMs: typeof r.elapsedMs === "number" ? r.elapsedMs : 0,
        }));
      const prev = state.running;
      patch({ running: next }, ["running"]);
      applyRunning(prev, next);
      return true;
    },
    async tasks() {
      const data = await get("/api/tasks", "tasks");
      patch({ tasks: listOf(data, "tasks"), taskCounts: data && data.counts && typeof data.counts === "object" ? data.counts : null }, ["tasks"]);
      return true;
    },
    async "tasks:done"() {
      const data = await get("/api/tasks?status=done", "tasks:done");
      patch({ doneTasks: listOf(data, "tasks") }, ["tasks:done"]);
      return true;
    },
    async reminders() {
      const data = await get("/api/reminders", "reminders");
      patch({ reminders: listOf(data, "reminders") }, ["reminders"]);
      return true;
    },
    async notices() {
      const data = await get("/api/notices?last=" + PAGE, "notices");
      patch({ notices: listOf(data, "notices"), recent24h: data && typeof data.recent24h === "number" ? data.recent24h : 0 }, ["notices"]);
      return true;
    },
    async github() {
      const data = await get("/api/github?last=" + PAGE, "github");
      const github = {
        status: data && data.status && typeof data.status === "object" ? data.status : null,
        notifications: listOf(data, "notifications"),
        handoff: !!(data && data.handoff),
      };
      patch({ github }, ["github"]);
      return true;
    },
    async fired() {
      const data = await get("/api/reminders/fired?last=" + PAGE, "fired");
      patch({ fired: listOf(data, "reminders") }, ["fired"]);
      return true;
    },
    async models() {
      const data = await get("/api/models", "models");
      patch({ models: data && typeof data === "object" ? data : null }, ["models"]);
      return true;
    },
  };

  async function load(kind) {
    try {
      const channelId = turnsId(kind);
      return await (channelId !== null ? loadTurns(channelId) : loaders[kind]());
    } catch {
      return false;
    }
  }

  /**
   * まだ読んでいない・本物の行が 0 なら最新の 50 件、その後は最後の本物の行より後を、50 件ちょうど返る間（最大 4 回）。404 は開けない会話。
   * 読んでいる間に need から外れて消した会話には書かない
   */
  async function loadTurns(channelId) {
    const kind = "turns:" + channelId;
    const first = state.turns[channelId] || emptyTurns();
    try {
      if (!first.loaded || realTurns(first).length === 0) {
        const data = await get(turnsPath(channelId, "limit=" + PAGE), kind);
        if (dropped(channelId)) return true;
        const turns = listOf(data, "turns");
        const cur = state.turns[channelId] || emptyTurns();
        // 最新の取得では hasMore は返らないので、件数で前があるかを決める
        setTurns(channelId, { ...cur, channel: data && data.channel ? data.channel : cur.channel, turns, hasMore: turns.length === PAGE, loaded: true });
        return true;
      }
      for (let i = 0; i < AFTER_MAX; i++) {
        const real = realTurns(state.turns[channelId]);
        const data = await get(turnsPath(channelId, "after=" + real[real.length - 1].id + "&limit=" + PAGE), kind);
        // 消した会話（外れた後か、外れて入り直した後。入り直した方は終わった後の読み直しが最初から読む）には足さない
        if (!state.turns[channelId]) return true;
        const turns = listOf(data, "turns");
        const cur = state.turns[channelId];
        setTurns(channelId, { ...cur, channel: data && data.channel ? data.channel : cur.channel, turns: turns.length > 0 ? mergeTurns(cur.turns, turns) : cur.turns });
        if (turns.length < PAGE) break;
      }
      return true;
    } catch (err) {
      if (err.status !== 404) throw err;
      // need から外れた会話は開けないと覚えない（残した行のまま。開き直すと読み直す）
      if (!needs.includes(kind)) return true;
      setTurns(channelId, { ...(state.turns[channelId] || emptyTurns()), missing: true, loaded: true });
      return true;
    }
  }

  /** 実行中のターンの前回との差: 始まった・終わった会話の行をすぐ読み、終わった会話は END_RELOAD 後にもう 1 回。差が在れば話題の一覧も読む */
  function applyRunning(prev, next) {
    const before = new Map(prev.map((r) => [r.channelId, r]));
    const after = new Map(next.map((r) => [r.channelId, r]));
    const started = [...after.keys()].filter((channelId) => !before.has(channelId) || before.get(channelId).turnSeq !== after.get(channelId).turnSeq);
    const ended = [...before.keys()].filter((channelId) => !after.has(channelId) || after.get(channelId).turnSeq !== before.get(channelId).turnSeq);
    for (const channelId of new Set([...started, ...ended])) read("turns:" + channelId);
    for (const channelId of ended) later(POLL.END_RELOAD, () => read("turns:" + channelId));
    if (started.length > 0 || ended.length > 0) read("topics");
  }

  // ===== 既読（api.js の sendRead と同じ。1 会話に同時に 1 つ） =====

  function sendRead(channelId) {
    // auth の間は送らない（401 は「断られた」に入らないので、送るたびに 401 になる）
    if (state.conn === "auth") return;
    if (!ID_RE.test(channelId) || reading.has(channelId) || refused.has(channelId)) return;
    const lastId = Number(state.seen[channelId]) || 0;
    if (!(lastId >= 1)) return;
    reading.add(channelId);
    // : は % にしない（サーバーはデコード前の道に当てる）
    post("/api/topics/ch:" + channelId + "/read", { lastId }).then(
      (data) => {
        reading.delete(channelId);
        if (lastId > (acked[channelId] || 0)) acked[channelId] = lastId;
        const back = data && typeof data.lastReadId === "number" && Number.isFinite(data.lastReadId) ? data.lastReadId : 0;
        patch({ seen: seenUpTo(state.seen, channelId, back) }, ["seen"]);
        // 送っている間に進んだら、もう 1 度
        if ((Number(state.seen[channelId]) || 0) > Math.max(lastId, back)) sendRead(channelId);
      },
      (err) => {
        reading.delete(channelId);
        if (err.status === 400 || err.status === 404) refused.add(channelId);
      },
    );
  }

  // ===== 書く操作（POST。場所の担当だけ PUT） =====

  const bad = (code) => Promise.reject({ status: 0, code, data: null });

  /**
   * 押した印（pending[key]）を付けて送る。同じ鍵を押している間は送らずに同じ Promise を返す。
   * before は先に手元を変え、だめだった時に戻す関数（err を受ける）を返す。after は通った応答を取り込む。終わった後に（通っても、だめでも）kinds を読む（need に無い種類は読まない）
   */
  function act(key, path, body, kinds, before, after, method = "POST") {
    if (acts.has(key)) return acts.get(key);
    setPending(key, true);
    const undo = before ? before() : null;
    // 鍵と印を先に消す（after・undo が投げても、同じ鍵をまた送れるように）。だめだった時も kinds を読み直す（サーバーでは済んでいる事が在る）
    const p = post(path, body, method).then(
      (data) => {
        acts.delete(key);
        setPending(key, false);
        if (after) after(data);
        for (const kind of kinds) read(kind);
        return data;
      },
      (err) => {
        acts.delete(key);
        setPending(key, false);
        if (undo) undo(err);
        for (const kind of kinds) read(kind);
        throw err;
      },
    );
    acts.set(key, p);
    return p;
  }

  /** 一覧（state[key]）から id の行を先に外す。だめなら、その後に一覧が読み直されていなければ戻す */
  function dropRow(key, id, kind) {
    return () => {
      const list = state[key];
      if (!Array.isArray(list)) return null;
      const next = list.filter((r) => !(r !== null && typeof r === "object" && String(r.id) === id));
      if (next.length === list.length) return null;
      patch({ [key]: next }, [kind]);
      const mine = state[key];
      return () => {
        if (state[key] === mine) patch({ [key]: list }, [kind]);
      };
    };
  }

  /** 留める・外すを先に手元へ（右腕の会話なら handPins、ほかは pins）。だめなら、その後に変わっていなければ戻す */
  function pinBefore(channelId, on) {
    return () => {
      const data = state.topics;
      if (!data) return null;
      const field = data.rightHands.some((h) => h !== null && typeof h === "object" && h.id === "ch:" + channelId) ? "handPins" : "pins";
      const prev = data[field];
      const list = Array.isArray(prev) ? prev : [];
      const next = on ? (list.includes(channelId) ? list : [...list, channelId]) : list.filter((id) => id !== channelId);
      if (same(next, list)) return null;
      pinGen++;
      patch({ topics: { ...data, [field]: next } }, ["topics"]);
      const mine = state.topics[field];
      return () => {
        // 世代は進めない（読んでいる最中の応答がサーバーの値を持って来たら、それを取り込む）
        if (!state.topics || state.topics[field] !== mine) return;
        patch({ topics: { ...state.topics, [field]: prev } }, ["topics"]);
      };
    };
  }

  /** 通った pin の応答の pins・pinMax・handPins（配列・数のとき）を取り込む */
  function pinAfter(res) {
    if (!state.topics || !res || typeof res !== "object") return;
    const next = { ...state.topics };
    if (Array.isArray(res.pins)) next.pins = res.pins;
    if (typeof res.pinMax === "number") next.pinMax = res.pinMax;
    if (Array.isArray(res.handPins)) next.handPins = res.handPins;
    pinGen++;
    patch({ topics: next }, ["topics"]);
  }

  function send(channelId, text) {
    const id = idOf(channelId);
    if (id === null) return bad("bad_id");
    const key = String(++sendSeq);
    const at = new Date(env.now()).toISOString();
    setSends(id, [...(state.sends[id] || []), { key, text, at, state: "sending" }]);
    return act(
      "send:" + key,
      "/api/channels/" + id + "/messages",
      { text },
      ["turns:" + id, "running", "topics"],
      () => (err) => setSends(id, (state.sends[id] || []).map((r) => (r.key === key ? { ...r, state: "failed", code: err.code } : r))),
      (data) => {
        const t = state.turns[id];
        const turnId = data && data.turnId;
        // 会話を読んでいれば、本物の行が来るまでの仮の行を足す
        if (t && t.loaded && !t.missing && typeof turnId === "number" && Number.isInteger(turnId) && turnId >= 1 && !t.turns.some((r) => r.id === turnId)) {
          setTurns(id, { ...t, turns: mergeTurns(t.turns, [optimisticTurn(turnId, text, at)]) });
        }
        setSends(id, (state.sends[id] || []).filter((r) => r.key !== key));
      },
    );
  }

  /** channelId を確かめてから act（道は path(id) で作る） */
  function onChannel(channelId, key, path, body, kinds, before, after) {
    const id = idOf(channelId);
    if (id === null) return bad("bad_id");
    return act(key(id), path(id), body, kinds(id), before ? before(id) : null, after);
  }

  /** 場所の担当の道（place は群の key の形。: は % にしない） */
  const placeSetPath = (place) => (typeof place === "string" && /^(general|p:[A-Za-z0-9_-]{1,64})$/.test(place) ? "/api/places/" + place + "/settings" : null);

  const takePath = (sessionId) => "/api/cc/sessions/" + encodeURIComponent(String(sessionId)) + "/takeover";

  /** 1 つの数字の id（タスク・リマインド・GitHub の通知・取り込み）を確かめてから act */
  function onId(value, key, path, kinds, before) {
    const id = idOf(value);
    if (id === null) return bad("bad_id");
    return act(key + id, path(id), {}, kinds, before ? before(id) : null, null);
  }

  return {
    /** 今の状態（変わった鍵は新しい参照、変わっていない鍵は同じ参照） */
    get: () => state,
    /** その種類が変わったときだけ fn を呼ぶ。返り値は外す関数 */
    subscribe(kind, fn) {
      if (!subs.has(kind)) subs.set(kind, new Set());
      const call = () => fn();
      subs.get(kind).add(call);
      return () => {
        const set = subs.get(kind);
        if (!set) return;
        set.delete(call);
        // 空の集まりを残さない（会話ごとの種類が溜まらない）
        if (set.size === 0) subs.delete(kind);
      };
    },
    /** 読む種類の集まりを入れ替える。新しく入った種類はすぐ 1 回読み、外れた種類は予約を消す。外れた会話の行は TURNS_KEEP だけ残す */
    need(kinds) {
      if (stopped || state.conn === "auth") return;
      const next = Array.isArray(kinds) ? [...new Set(kinds.filter((k) => typeof k === "string"))] : [];
      const added = next.filter((k) => !needs.includes(k));
      const removed = needs.filter((k) => !next.includes(k));
      needs = next;
      for (const kind of removed) {
        // status を読まなくなったら、status の 5xx で入った offline もほかの 2xx で戻す
        if (kind === "status") statusDown = false;
        // 再起動中の status の確かめは need から外しても続ける
        if (kind === "status" && state.conn === "restarting") continue;
        clearTimer(kind);
        again.delete(kind);
      }
      const back = added.map(turnsId).filter((id) => id !== null);
      released = released.filter((id) => !back.includes(id));
      release(removed.map(turnsId).filter((id) => id !== null));
      for (const kind of added) read(kind);
    },
    /** その種類を今すぐ読む（読んでいる最中なら、終わった後にもう 1 回だけ） */
    refresh: (kind) => read(kind),
    /**
     * 済みを足して読む群を替える（key は群の key、null で足さない。topics.js の doneGroup と同じ。開いておけるのは 1 つ）。
     * 群を開いた時は TOPICS_GAP を待たずにすぐ読む（読んでいる最中なら、終わった後にもう 1 回）。閉じた時は読み直さない（次の読みから足さない）
     */
    topicsDone(key) {
      const next = typeof key === "string" && key !== "" ? key : null;
      if (stopped || next === doneAsk) return;
      doneAsk = next;
      if (next === null) return;
      topicsAt = -Infinity;
      read("topics");
    },
    /** 最初の行より前（before）を 50 件足す */
    older(channelId) {
      const id = String(channelId);
      const t = state.turns[id];
      if (stopped || state.conn === "auth" || !shown() || !t || !t.loaded || !t.hasMore || t.turns.length === 0) return Promise.resolve();
      if (olderReads.has(id)) return olderReads.get(id);
      // 種類は渡さない（戻った時に、この会話の普段の読みも「すぐ読む」に入れる）
      const p = get(turnsPath(id, "before=" + t.turns[0].id + "&limit=" + PAGE), null)
        .then(
          (data) => {
            // 読んでいる間に消した会話（入り直した後も）には足さない
            if (olderReads.get(id) !== p) return;
            const cur = state.turns[id];
            setTurns(id, { ...cur, turns: mergeTurns(listOf(data, "turns"), cur.turns), hasMore: !!data && data.hasMore === true });
          },
          () => undefined,
        )
        .finally(() => {
          if (olderReads.get(id) === p) olderReads.delete(id);
        });
      olderReads.set(id, p);
      return p;
    },
    /** 画面が表に戻った: need の全種類を待たずに 1 回読む。開けなかった会話（missing）も最初から読み直す */
    wake() {
      // 再起動中は status だけ（ほかの種類は canRead が止める）
      if (state.conn === "restarting") {
        read("status");
        return;
      }
      // 読まない間（auth・隠れている）は missing を戻さない
      if (state.conn === "auth" || !shown()) return;
      for (const kind of needs) {
        const channelId = turnsId(kind);
        const t = channelId !== null ? state.turns[channelId] : null;
        if (t && t.missing) setTurns(channelId, { ...t, missing: false, loaded: false });
      }
      for (const kind of needs) read(kind);
    },
    /** 予約を全部消し、以後は読まない */
    stop() {
      stopped = true;
      clearAll(null);
    },
    /** id まで見たことにして送る。進んだら true（既読にして良いかは入口が決める） */
    markSeen(channelId, id) {
      if (stopped) return false;
      const key = String(channelId);
      const next = seenUpTo(state.seen, key, id);
      if (next === state.seen) return false;
      patch({ seen: next }, ["seen"]);
      sendRead(key);
      return true;
    },
    send,
    /** 送れなかった自分の行を消す（送らない） */
    dropSend(channelId, key) {
      const id = String(channelId);
      setSends(id, (state.sends[id] || []).filter((r) => r.key !== key));
    },
    abort(channelId, seq) {
      const s = idOf(seq);
      if (s === null) return bad("bad_id");
      return onChannel(channelId, (id) => "abort:" + id, (id) => "/api/channels/" + id + "/turns/" + s + "/abort", {}, (id) => ["running", "turns:" + id]);
    },
    resume: (channelId) => onChannel(channelId, (id) => "resume:" + id, (id) => "/api/channels/" + id + "/continue", {}, (id) => ["running", "turns:" + id, "topics"]),
    /** ［もう一度送る］（#622）: 最後のターンが失敗の話題の、最後の発言を同じ会話へ送り直す */
    resend: (channelId) => onChannel(channelId, (id) => "resend:" + id, (id) => "/api/channels/" + id + "/resend", {}, (id) => ["running", "turns:" + id, "topics"]),
    /** ［やり直さない］（#483）: 利用枠待ちの依頼の自動のやり直しを取り消す（200 dropped・409 stale・404） */
    noretry: (channelId) => onChannel(channelId, (id) => "noretry:" + id, (id) => "/api/channels/" + id + "/noretry", {}, (id) => ["turns:" + id, "topics"]),
    permit(channelId, permissionId, decision, requestHash) {
      const pid = idOf(permissionId);
      if (pid === null) return bad("bad_id");
      if (!DECISIONS.includes(decision)) return bad("bad_arg");
      return onChannel(channelId, () => "permit:" + pid, () => "/api/cc/permissions/" + pid + "/" + decision, { requestHash }, (id) => ["turns:" + id, "running", "topics"]);
    },
    answer(channelId, permissionId, requestHash, answers) {
      const pid = idOf(permissionId);
      if (pid === null) return bad("bad_id");
      return onChannel(channelId, () => "permit:" + pid, () => "/api/cc/permissions/" + pid + "/answer", { requestHash, answers }, (id) => ["turns:" + id, "running", "topics"]);
    },
    moveAnswer(channelId, moveId, action) {
      const mid = idOf(moveId);
      if (mid === null) return bad("bad_id");
      if (!MOVE_ACTIONS.includes(action)) return bad("bad_arg");
      return onChannel(channelId, () => "move:" + mid, () => "/api/topics/moves/" + mid + "/" + action, {}, (id) => ["turns:" + id, "topics"]);
    },
    close: (channelId) => onChannel(channelId, (id) => "close:" + id, (id) => "/api/sessions/" + id + "/close", {}, (id) => ["turns:" + id, "topics"]),
    closeConfirm: (channelId, selected) => onChannel(channelId, (id) => "close:" + id, (id) => "/api/sessions/" + id + "/close/confirm", { selected }, (id) => ["turns:" + id, "topics"]),
    // 待ちの印は会話の読み（channel.state）にも出るので、会話も読み直す（今の画面の reloadAfterOp と同じ）
    wait: (channelId) => onChannel(channelId, (id) => "wait:" + id, (id) => "/api/sessions/" + id + "/wait", {}, (id) => ["turns:" + id, "topics"]),
    renew: (channelId) => onChannel(channelId, (id) => "renew:" + id, (id) => "/api/channels/" + id + "/renew", {}, (id) => ["turns:" + id, "topics"]),
    // : は % にしない（サーバーはデコード前の道に当てる）
    pin(channelId, on) {
      if (typeof on !== "boolean") return bad("bad_arg");
      return onChannel(channelId, (id) => "pin:" + id, (id) => "/api/topics/ch:" + id + "/pin", { on }, () => ["topics"], (id) => pinBefore(id, on), pinAfter);
    },
    place: (channelId, place) => onChannel(channelId, (id) => "place:" + id, (id) => "/api/topics/ch:" + id + "/place", { place }, (id) => ["topics", "turns:" + id]),
    mode: (channelId, mode) => onChannel(channelId, (id) => "mode:" + id, (id) => "/api/topics/ch:" + id + "/mode", { mode }, (id) => ["topics", "turns:" + id]),
    // モデルを変える（/renew model: と同じ。docs/plan/models.md §5）。受け付けたら 202、要約の後に区切りの行が来る
    model(channelId, model) {
      if (typeof model !== "string" || model === "") return bad("bad_arg");
      return onChannel(channelId, (id) => "model:" + id, (id) => "/api/topics/ch:" + id + "/model", { model }, (id) => ["turns:" + id, "topics"]);
    },
    start: (body) => act("start", "/api/topics", body, ["topics"], null, null),
    // 場所の担当の表示名と既定のモデル（#451 の PR-4）。読むのは開いた時だけ（予約しない）。保存の後は場所の既定（models）と見出しの表示名（topics）を読み直す
    placeSetGet(place) {
      const path = placeSetPath(place);
      return path === null ? bad("bad_place") : get(path, null);
    },
    placeSetSave(place, body) {
      const path = placeSetPath(place);
      return path === null ? bad("bad_place") : act("placeSet", path, body, ["models", "topics"], null, null, "PUT");
    },
    taskDone: (id) => onId(id, "task:", (tid) => "/api/tasks/" + tid + "/complete", ["tasks", "reminders", "tasks:done"], (tid) => dropRow("tasks", tid, "tasks")),
    taskReopen: (id) => onId(id, "task:", (tid) => "/api/tasks/" + tid + "/reopen", ["tasks", "tasks:done"], (tid) => dropRow("doneTasks", tid, "tasks:done")),
    reminderSkip: (id) => onId(id, "rem:", (rid) => "/api/reminders/" + rid + "/skip", ["reminders"], null),
    reminderCancel: (id) => onId(id, "rem:", (rid) => "/api/reminders/" + rid + "/cancel", ["reminders"], (rid) => dropRow("reminders", rid, "reminders")),
    githubAct: (id) => onId(id, "gh:", (gid) => "/api/github/" + gid + "/act", ["github", "topics"], null),
    // 取り込み（web-ui-home.md §4.6 の N2d。今の殻の takeover.js と同じ 4 つの口）。判定は手元に置かず返すだけ。session_id の形はつなぎが確かめる
    takeCheck: (sessionId) => get(takePath(sessionId), null),
    takePropose: (sessionId) => act("take:" + sessionId, takePath(sessionId), {}, [], null, null),
    takeConfirm: (id) => onId(id, "take-go:", (n) => "/api/cc/takeovers/" + n + "/confirm", ["topics"], null),
    takeCancel: (id) => onId(id, "take-no:", (n) => "/api/cc/takeovers/" + n + "/cancel", [], null),
  };
}
