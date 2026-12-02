// 新しい入口の配線（src/web/static/n-run.js の createApp。docs/plan/web-ui-home.md §4.6 の N1a-2）を Node で動かす偽の env。
// データ層は本物（偽の通信・手で進める時計・表か隠れているかを渡す）。履歴・保存・画面は呼ばれた記録だけを持つ。時間は測らない（時刻は advance で進め、Promise は flush で進める）
import { expand, type Tree } from "./vnode.ts";

// 状態と props は形がまちまちなので any で受ける
type Obj = Record<string, any>;
export type Reply = { status: number; body?: unknown } | "throw";
/** 道の応答。関数は要求のたびに道と本文（POST の本文を解いた物。GET は null）で呼ぶ（約束を返せば、検査が決めるまで応答を遅らせられる） */
export type Route = Reply | ((path: string, body: any) => Reply | Promise<Reply>);
export type Mark = { n: number; under?: unknown } | null;
/** 会話の箱（n-app.js の page.talkBox が返す形） */
export type Box = { scrollTop: number; clientHeight: number; scrollHeight: number };
/** 見えている所（n-app.js の page.view が返す形）と、根に書く物（page.fit が受ける形） */
export type ViewPort = { height: number; width: number; top: number; scale: number };
export type Fit = { h: number; top: number; kb: boolean } | null;
type Job = { id: number; fn: () => void; at: number; ms: number };

// 素の JS で型が無いので、URL を変数にして型の解決を避ける（test/web-vendor.test.ts と同じ）
const storeUrl = new URL("../../src/web/static/n-store.js", import.meta.url).href;
const { createStore } = (await import(storeUrl)) as { createStore(env: Obj): Obj };
const shellUrl = new URL("../../src/web/static/n-shell.js", import.meta.url).href;
const { Shell } = (await import(shellUrl)) as { Shell(props: Obj): unknown };

const T0 = Date.parse("2026-11-29T00:00:00.000Z");

/** 決めていない道の応答（status は成功。ほかは 404） */
function defaults(path: string): Reply {
  if (path === "/api/status") return { status: 200, body: { stopping: false, github: { enabled: false } } };
  // 実行中のターンは無い（§4.6 の N1c から会話のタブで読む）
  if (path === "/api/running") return { status: 200, body: { turns: [] } };
  return { status: 404, body: { error: "not_found" } };
}

/** 溜まった Promise を流す */
export async function flush(): Promise<void> {
  for (let i = 0; i < 300; i++) await Promise.resolve();
}

/** Shell を要素の木にする（vnode.ts の find・textOf で歩き、ボタンの onClick を呼ぶ） */
export const shellOf = (props: Obj): Tree[] => expand(Shell(props));

/**
 * 偽の env をそろえる。hash・mark は起動の時の道と履歴の印、kept は覚えている値、visible は画面が表か。
 * 返す物: env（createApp に渡す）・http（道 → 応答の表と要求の記録）・clock（app = 配線が掛けた予約・store = データ層が掛けた予約）・nav・keep・page・draws（env.draw に渡った props）・log（画面と履歴の口の呼ばれた順）・errors（データ層の onError）・drawFail（次の n 回の描きを投げさせる）・counter（wakes = store.wake の回数）。
 * 会話の箱は page.box（検査が決める。関数なら測るたびに呼ぶ。null なら箱が無い）。page.talkTo は記録し（page.tos）、box が object なら scrollTop を書く（"end" は scrollHeight - clientHeight）。
 * 入力欄（§4.6 の N1b-2）: touch はタッチが主か（page.touching を書き換えられる）。page.draft は欄の字（page.field）と写し（page.mirror）を、page.grow は写しだけを書き、log には字数だけを残す（本文は書かない）。
 * http.calls の各要素の body は POST の本文を解いた物（GET は null）。
 * 焦点（§4.6 の N1b-3）: page.refocus は log に "refocus <to>" を残し、page.lost（焦点が失われているか。書き換えられる）が真なら行き先へ移す（lost を偽に、"input" なら page.inside を真に）。page.inInput は page.inside を返す。
 * 見えている高さ（§4.6 の N1b-4）: page.view は page.vv（検査が決める。null なら visualViewport が無い）の写しを返す。page.fit は log に "fit <h> <top> <kb>"（null なら "fit null"）を残して page.fits に、page.pin は log に "pin" を残して page.pins を数える。
 * 柱（§4.6 の N6a）: wide は 1024px 以上か（page.widening を書き換えられる）、mac は Mac か（o.mac）。page.focusFind は log に "focusFind" を残す
 * 右の柱の札（§4.6 の N6b）: page.liveDraft は札の欄の字（page.lives）を書き、log には会話の id と字数だけを残す
 */
export function fakeEnv(o: { hash?: string; mark?: Mark; kept?: Record<string, string>; visible?: boolean; touch?: boolean; wide?: boolean; mac?: boolean } = {}) {
  // ===== 通信 =====
  const http = {
    routes: new Map<string, Route>(),
    calls: [] as Array<{ method: string; path: string; body: any }>,
    /** その道（? の前）の GET の数 */
    gets(path: string): number {
      return http.calls.filter((c) => c.method === "GET" && (c.path.split("?")[0] ?? c.path) === path).length;
    },
  };
  async function request(path: string, init: { method: string; body?: string }) {
    const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
    http.calls.push({ method: init.method, path, body });
    if (init.method !== "GET") log.push(`${init.method} ${path}`);
    const route = http.routes.get(path) ?? http.routes.get(path.split("?")[0] ?? path);
    const r = route === undefined ? defaults(path) : typeof route === "function" ? await route(path, body) : route;
    if (r === "throw") throw new TypeError("network");
    return {
      status: r.status,
      json: async () => {
        if (r.body === undefined) throw new SyntaxError("no body");
        return JSON.parse(JSON.stringify(r.body));
      },
    };
  }

  // ===== 時計（予約は 1 つの並びで鳴らし、記録は掛けた側で分ける: app = 配線の env.clock・store = データ層に渡した時計） =====
  let now = T0;
  let seq = 0;
  const jobs = new Map<number, Job>();
  /** 掛けた側ごとの口と記録（掛けた予約は消した物・鳴った物も残す。clears は clear に渡った札） */
  function owner() {
    const o = {
      sets: [] as Job[],
      clears: [] as unknown[],
      now: () => now,
      set(fn: () => void, ms: number): number {
        const job = { id: ++seq, fn, at: now + ms, ms };
        jobs.set(job.id, job);
        o.sets.push(job);
        return job.id;
      },
      clear(id: unknown): void {
        o.clears.push(id);
        if (typeof id === "number") jobs.delete(id);
      },
      /** この側がその長さで掛けた最後の予約 */
      lastOf(ms: number): Job | undefined {
        return o.sets.filter((j) => j.ms === ms).at(-1);
      },
    };
    return o;
  }
  const clock = {
    app: owner(),
    store: owner(),
    now: () => now,
    /** 予約が残っているか */
    pending: (id: number): boolean => jobs.has(id),
    /** その予約だけを今鳴らす（時刻は進めない。消えた予約なら何もしない） */
    async ring(id: number): Promise<void> {
      const job = jobs.get(id);
      if (!job) return;
      jobs.delete(id);
      job.fn();
      await flush();
    },
    /** 時刻を ms 進め、その間の予約を順に鳴らす */
    async advance(ms: number): Promise<void> {
      await flush();
      const end = now + ms;
      for (;;) {
        let next: Job | null = null;
        for (const j of jobs.values()) if (j.at <= end && (next === null || j.at < next.at)) next = j;
        if (next === null) break;
        jobs.delete(next.id);
        now = Math.max(now, next.at);
        next.fn();
        await flush();
      }
      now = end;
      await flush();
    },
    /** 予約を鳴らさずに時刻だけ ms 進める（タイマーが遅れて鳴る端末） */
    late(ms: number): void {
      now += ms;
    },
  };

  /** 画面と履歴の口が呼ばれた順（draw・paint・holdFocus・backFocus・focusPush・focusTitle・focusSel・talkBox・talkTo・draft・grow・refocus・fit・pin・push・replace・back・POST の道） */
  const log: string[] = [];

  // ===== 履歴（積んだ物と今の位置。back は 1 つ前に戻して記録するだけで、routeChanged は検査が呼ぶ） =====
  const entries: Array<{ mark: Mark; hash: string }> = [{ mark: o.mark ?? null, hash: o.hash ?? "" }];
  let at = 0;
  const nav = {
    pushes: [] as Array<{ mark: Mark; hash: string }>,
    replaces: [] as Array<{ mark: Mark; hash: string }>,
    backs: 0,
    toOlds: 0,
    reopens: 0,
    hash: (): string => entries[at]?.hash ?? "",
    mark: (): Mark => entries[at]?.mark ?? null,
    push(mark: Mark, hash: string): void {
      log.push("push");
      nav.pushes.push({ mark, hash });
      entries.splice(at + 1, entries.length, { mark, hash });
      at = entries.length - 1;
    },
    replace(mark: Mark, hash: string): void {
      log.push("replace");
      nav.replaces.push({ mark, hash });
      entries[at] = { mark, hash };
    },
    back(): void {
      log.push("back");
      nav.backs++;
      if (at > 0) at--;
    },
    toOld(): void {
      nav.toOlds++;
    },
    reopen(): void {
      nav.reopens++;
    },
    /** 人が hash を打った（印の無い履歴を 1 つ積む。記録には入れない） */
    type(hash: string): void {
      nav.go(hash, null);
    },
    /** 印の在る（か無い）履歴の項へ移る（進む・ほかの項へ。記録には入れない） */
    go(hash: string, mark: Mark): void {
      entries.splice(at + 1, entries.length, { mark, hash });
      at = entries.length - 1;
    },
  };

  // ===== 覚える（fail の間は読めない・書けない。投げない） =====
  const keep = {
    map: new Map<string, string>(Object.entries(o.kept ?? {})),
    fail: false,
    get: (key: string): string | null => (keep.fail ? null : keep.map.get(key) ?? null),
    set(key: string, value: string): void {
      if (!keep.fail) keep.map.set(key, value);
    },
  };

  // ===== 画面 =====
  const page = {
    shown: o.visible ?? true,
    paints: [] as Obj[],
    holds: 0,
    backFocuses: 0,
    focusPushes: 0,
    focusTitles: 0,
    box: { scrollTop: 0, clientHeight: 600, scrollHeight: 600 } as Box | null | (() => Box | null),
    tos: [] as Array<number | "end">,
    touching: o.touch ?? false,
    /** 1024px 以上か（§4.6 の N6a。書き換えてから app.widened を呼ぶ） */
    widening: o.wide ?? false,
    /** 入力欄の字（page.draft だけが書く）と、伸びの写し（draft と grow が書く） */
    field: "",
    mirror: "",
    /** 焦点が失われているか・焦点が入力欄に在るか */
    lost: false,
    inside: false,
    /** 見えている所（null なら visualViewport が無い）・根に書いた物・ページを戻した回数 */
    vv: null as ViewPort | null,
    fits: [] as Fit[],
    pins: 0,
    view(): ViewPort | null {
      return page.vv === null ? null : { ...page.vv };
    },
    fit(f: Fit): void {
      log.push(f === null ? "fit null" : `fit ${f.h} ${f.top} ${String(f.kb)}`);
      page.fits.push(f === null ? null : { ...f });
    },
    pin(): void {
      log.push("pin");
      page.pins++;
    },
    visible: (): boolean => page.shown,
    touch: (): boolean => page.touching,
    wide: (): boolean => page.widening,
    mac: (): boolean => o.mac ?? false,
    focusFind(): void {
      log.push("focusFind");
    },
    draft(text: string): void {
      log.push(`draft ${text.length}`);
      page.field = text;
      page.mirror = text;
    },
    grow(text: string): void {
      log.push(`grow ${text.length}`);
      page.mirror = text;
    },
    /** 右の柱の札の入力欄の字（§4.6 の N6b。会話の id → 字。page.liveDraft だけが書く） */
    lives: new Map<string, string>(),
    liveDraft(id: string, text: string): void {
      log.push(`liveDraft ${id} ${text.length}`);
      page.lives.set(id, text);
    },
    refocus(to: string): void {
      log.push(`refocus ${to}`);
      if (!page.lost) return;
      page.lost = false;
      page.inside = to === "input";
    },
    inInput: (): boolean => page.inside,
    paint(attrs: Obj): void {
      log.push("paint");
      page.paints.push(attrs);
    },
    holdFocus(): void {
      log.push("holdFocus");
      page.holds++;
    },
    backFocus(): void {
      log.push("backFocus");
      page.backFocuses++;
    },
    focusPush(): void {
      log.push("focusPush");
      page.focusPushes++;
    },
    /** 1 段を今の札へ送った回数（順の記録 log には積まない） */
    stripTos: 0,
    stripTo(): void {
      page.stripTos++;
    },
    focusTitle(): void {
      log.push("focusTitle");
      page.focusTitles++;
    },
    focusSel(sel: string, lost?: boolean): void {
      log.push(`focusSel ${sel}${lost === true ? " lost" : ""}`);
      if (lost === true && page.lost) page.lost = false;
    },
    focusPushSel(sel: string, lost?: boolean): void {
      log.push(`focusPushSel ${sel}${lost === true ? " lost" : ""}`);
      if (lost === true && page.lost) page.lost = false;
    },
    talkBox(): Box | null {
      log.push("talkBox");
      const b = typeof page.box === "function" ? page.box() : page.box;
      return b === null ? null : { ...b };
    },
    talkTo(top: number | "end"): void {
      log.push(`talkTo ${top}`);
      page.tos.push(top);
      const b = page.box;
      if (b !== null && typeof b === "object") b.scrollTop = top === "end" ? Math.max(0, b.scrollHeight - b.clientHeight) : top;
    },
  };

  // ===== データ層（本物）と描き =====
  const errors: unknown[] = [];
  const draws: Obj[] = [];
  /** 次の n 回の描きを投げさせる */
  const drawFail = { left: 0 };
  const real = createStore({
    http: request,
    now: clock.now,
    timer: { set: clock.store.set, clear: clock.store.clear },
    visible: page.visible,
    onError: (err: unknown) => errors.push(err),
  });
  const counter = { wakes: 0 };
  // wake の回数だけ数える（ほかの口はそのまま。データ層の口は this を使わない）
  const store = {
    ...real,
    wake(): void {
      counter.wakes++;
      real.wake();
    },
  };
  const env = {
    store,
    draw(props: Obj): void {
      log.push("draw");
      if (drawFail.left > 0) {
        drawFail.left--;
        throw new Error("draw");
      }
      draws.push(props);
    },
    nav,
    keep,
    clock: clock.app,
    page,
  };
  return { env, http, clock, nav, keep, page, draws, log, errors, drawFail, counter, store: real };
}
