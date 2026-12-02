import type { CcTimers } from "../cc/registry.ts";
import type { OutgoingMessage } from "../discord/gateway.ts";
import type { LimitRetryStore } from "../store/limit-retries.ts";
import type { Handler } from "./handler.ts";
import { FAILURE_REPLY } from "./turn-replies.ts";

// 利用枠の上限で止まったターンを、解けたら自動でやり直す（docs/plan/rate-limit-retry.md。#483）。
// 線引きの純関数と文面（PR-2a）と、予約係（LimitRetryScheduler。PR-2b）と、#inbox の 1 通（LimitNotice。PR-3a）。予約を積む・取り消すのは handler.ts と session-ops.ts・topic-move.ts

const MINUTE_MS = 60_000;

/** 自動でやり直すのは、解ける時刻が今から 24 時間以内の物だけ（決定 1） */
export const LIMIT_RETRY_HORIZON_MS = 24 * 60 * MINUTE_MS;
/** 解ける時刻が今よりこれ以上前なら、壊れた値・単位の読み違いとみて自動にしない（§4.2） */
export const LIMIT_RETRY_STALE_MS = 10 * MINUTE_MS;
/** due_at は解ける時刻のこれだけ後（§4.2） */
export const LIMIT_RETRY_AFTER_RESET_MS = 60_000;
/** due_at は今からこれより前にしない（§4.2） */
export const LIMIT_RETRY_MIN_WAIT_MS = 5 * MINUTE_MS;
/** 1 件ずつ放つ間（前のやり直しのターンが終わってから。決定 2） */
export const LIMIT_RETRY_GAP_MS = 10 * MINUTE_MS;
/** 止まった依頼 1 つにつき、やり直すのはここまで（決定 3） */
export const LIMIT_RETRY_MAX_ATTEMPTS = 3;
/** 表に持つ依頼の本文の長さ（§4.3） */
export const LIMIT_RETRY_REQUEST_MAX_CHARS = 1000;

/** 自動にしない理由。no_reset = 解ける時刻が無い（決定 8）、stale = 今 - 10 分より前（log 1 行）、far = 今 + 24 時間より後（決定 1） */
export type LimitRetryRefusal = "no_reset" | "stale" | "far";

export type LimitRetryPlan = { auto: true; dueAt: Date } | { auto: false; reason: LimitRetryRefusal };

/**
 * 自動でやり直すかの線引き（§4.2）。resetsAt は解ける時刻（epoch の ms。RunResult の rateLimit.resetsAt）、now は止まったターンを片付ける時の今。
 * 今 - 10 分 〜 今 + 24 時間（両端を含む）なら自動で、due_at = max(解ける時刻 + 60 秒, 今 + 5 分)
 */
export function planLimitRetry(resetsAt: number | undefined, now: Date): LimitRetryPlan {
  if (resetsAt === undefined || !Number.isFinite(resetsAt)) return { auto: false, reason: "no_reset" };
  const nowMs = now.getTime();
  if (resetsAt < nowMs - LIMIT_RETRY_STALE_MS) return { auto: false, reason: "stale" };
  if (resetsAt > nowMs + LIMIT_RETRY_HORIZON_MS) return { auto: false, reason: "far" };
  return { auto: true, dueAt: new Date(Math.max(resetsAt + LIMIT_RETRY_AFTER_RESET_MS, nowMs + LIMIT_RETRY_MIN_WAIT_MS)) };
}

/**
 * attempts 回放った後の行を放ち、それもまた上限だった時の次の回数。3 回目のやり直しも上限なら undefined（諦める。決定 3）。
 * 表の attempts は放った回数（0〜2）なので、返す値も 1〜2 に収まる
 */
export function nextLimitRetryAttempts(attempts: number): number | undefined {
  const fired = attempts + 1;
  return fired >= LIMIT_RETRY_MAX_ATTEMPTS ? undefined : fired;
}

/** 放った時・放ったターンが終わった時の、ほかの行の due_at の下限（その時刻 + 10 分。決定 2） */
export function limitRetryFloor(at: Date): Date {
  return new Date(at.getTime() + LIMIT_RETRY_GAP_MS);
}

/** 表に持つ依頼の本文（先頭 1,000 字） */
export function clipLimitRetryRequest(text: string): string {
  return Array.from(text).slice(0, LIMIT_RETRY_REQUEST_MAX_CHARS).join("");
}

/** 待っている会話の依頼をまとめるときに、表の 1 行に持つ依頼の数（新しい方から。§4.5） */
export const LIMIT_RETRY_MERGE_MAX = 3;
/** まとめた依頼の区切り（表の request_text の中） */
export const LIMIT_RETRY_REQUEST_SEPARATOR = "\n\n---\n\n";

/**
 * 待っている行の依頼に、同じ会話で上限で止まった次の依頼を足す（新しい方から 3 件まで。§4.5）。
 * 合わせて 1,000 字を超えるときは古い方から落とし、1 件でも超えるならその先頭 1,000 字
 */
export function mergeLimitRetryRequests(previous: string, next: string): string {
  const parts = [...previous.split(LIMIT_RETRY_REQUEST_SEPARATOR), next].slice(-LIMIT_RETRY_MERGE_MAX);
  while (parts.length > 1 && Array.from(parts.join(LIMIT_RETRY_REQUEST_SEPARATOR)).length > LIMIT_RETRY_REQUEST_MAX_CHARS) parts.shift();
  return clipLimitRetryRequest(parts.join(LIMIT_RETRY_REQUEST_SEPARATOR));
}

/** やり直しで同じ SDK セッションに送る 1 通の頭（§4.4） */
export const LIMIT_RETRY_PROMPT_HEAD =
  "（自動の送信）利用枠の上限で止まっていた依頼の続きです。済んだ手順はやり直さず、残りを進めてください。" +
  "会話に前の経過が無ければ、下の依頼を最初から進めてください。";

/** やり直しで送る 1 通（§4.4 の頭 + 依頼の引用。引用は行ごとに「> 」を付ける） */
export function limitRetryPrompt(requestText: string): string {
  const quote = requestText
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
  return `${LIMIT_RETRY_PROMPT_HEAD}\n\n${quote}`;
}

/** 待っていた会話のターンが上限でなく終わった時、返信の先頭に付ける 1 行（§4.5） */
export const LIMIT_RETRY_CANCELLED_LINE = "（利用枠待ちだった依頼の自動のやり直しは取り消しました）";

/** 時刻の、timeZone での HH:MM */
function clock(at: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("hour")}:${part("minute")}`;
}

/** 自動で待つ間、そのチャンネルに出す文（§4.6。時刻はやり直す予定の時刻 due_at） */
export function limitRetryWaitingText(dueAt: Date, timeZone: string): string {
  return `利用枠の上限で止まりました。${clock(dueAt, timeZone)} ごろ自動でやり直します。`;
}

/** ［やり直さない］を押した後の、待つ間の文の書き換え（ボタンは外す） */
export const LIMIT_RETRY_DROPPED_TEXT = "利用枠の上限で止まりました。自動のやり直しは取り消しました。";

/** 自動にしない・諦めた理由（gave_up = 3 回目のやり直しも上限だった。決定 3） */
export type LimitRetryGiveUp = LimitRetryRefusal | "gave_up";

const GIVE_UP_REASONS: Record<LimitRetryGiveUp, string> = {
  no_reset: "解除の時刻が分かりません",
  stale: "解除の時刻が読めません",
  far: "解除が 24 時間より先です",
  gave_up: `${LIMIT_RETRY_MAX_ATTEMPTS} 回やり直しても上限でした`,
};

/** 自動にしない・諦めた時の返事（§4.6。仮の文: 今の失敗の返事に理由を添える） */
export function limitRetryGiveUpText(reason: LimitRetryGiveUp): string {
  return `${FAILURE_REPLY}（自動ではやり直しません: ${GIVE_UP_REASONS[reason]}）`;
}

/** tick の間（§4.4） */
export const LIMIT_RETRY_TICK_MS = 60_000;

export type LimitRetrySchedulerDeps = {
  store: Pick<LimitRetryStore, "due" | "remove" | "deferAll">;
  /** 放つ口（handler.ts の retryLimited） */
  handler: Pick<Handler, "retryLimited">;
  now: () => Date;
  /** 省略すれば実際のタイマー */
  timers?: CcTimers;
  log: (message: string) => void;
};

const REAL_TIMERS: CcTimers = {
  after: (fn, ms) => {
    const timer = setTimeout(fn, ms);
    timer.unref();
    return () => clearTimeout(timer);
  },
};

/**
 * 予約係（§4.4）。start の直後に 1 回、以後は 60 秒ごとに tick する。tick は due_at を過ぎた行を stopped_at の古い順に見て、1 件だけ放つ
 * （実行中・順番待ちのチャンネルは飛ばし、チャンネルが引けない・話題が完了の行は消す）。放ったターンが終わるまで次は放たず、
 * 終わったら（どの終わり方でも）全部の行の due_at を「終わった今 + 10 分」より後ろへ動かす。夜中も同じに走る（決定 4）
 */
export class LimitRetryScheduler {
  private readonly deps: LimitRetrySchedulerDeps;
  private readonly timers: CcTimers;
  private cancelTimer: (() => void) | undefined;
  private started = false;
  private stopped = false;
  private running: Promise<void> | undefined;
  /** 放って、まだ終わっていないやり直しのターン（返信まで） */
  private fired: Promise<void> | undefined;

  constructor(deps: LimitRetrySchedulerDeps) {
    this.deps = deps;
    this.timers = deps.timers ?? REAL_TIMERS;
  }

  /** 直後に 1 回、以後は LIMIT_RETRY_TICK_MS ごと。stop の後・2 回目は何もしない */
  start(): void {
    if (this.started || this.stopped) return;
    this.started = true;
    this.loop();
  }

  /** tick を止める（放ったターンは発言のターンと同じキューで待つ） */
  stop(): void {
    this.stopped = true;
    this.cancelTimer?.();
    this.cancelTimer = undefined;
  }

  /** 実行中の tick と、放ったターンの後片付け（due_at を動かす）が終わるのを待つ */
  async idle(): Promise<void> {
    await this.running;
    await this.fired;
  }

  private loop(): void {
    if (this.stopped) return;
    void this.tick().then(() => {
      if (this.stopped) return;
      this.cancelTimer = this.timers.after(() => {
        this.cancelTimer = undefined;
        this.loop();
      }, LIMIT_RETRY_TICK_MS);
    });
  }

  /** 1 回見る（テストから直接呼ぶ）。前の回が終わっていなければその回を待つ。reject しない */
  tick(): Promise<void> {
    if (this.running !== undefined) return this.running;
    const running = this.pass().finally(() => {
      this.running = undefined;
    });
    this.running = running;
    return running;
  }

  private async pass(): Promise<void> {
    const { store, handler, now, log } = this.deps;
    if (this.stopped || this.fired !== undefined) return;
    try {
      const at = now();
      for (const row of store.due(at)) {
        const fired = handler.retryLimited(row, at);
        if (fired.result === "busy") continue;
        if (fired.result === "gone") {
          store.remove(row.channelId);
          log(`利用枠待ちの依頼を、話題が閉じた・チャンネルが引けないため消しました（guild=${row.guildId}）`);
          continue;
        }
        log(`利用枠待ちの依頼を自動でやり直します（guild=${row.guildId}、${row.attempts + 1} 回目）`);
        this.fired = this.afterFired(fired.done);
        return;
      }
    } catch (error) {
      log(`利用枠待ちの依頼を確かめられませんでした（${error instanceof Error ? error.name : typeof error}）`);
    }
  }

  /** 放ったターンが終わったら、全部の行の due_at を「終わった今 + 10 分」より後ろへ動かす（決定 2） */
  private async afterFired(done: Promise<void>): Promise<void> {
    try {
      await done;
    } finally {
      try {
        this.deps.store.deferAll(limitRetryFloor(this.deps.now()));
      } catch (error) {
        this.deps.log(`利用枠待ちの依頼の時刻を動かせませんでした（${error instanceof Error ? error.name : typeof error}）`);
      }
      this.fired = undefined;
    }
  }
}

/** handler.ts の retryLimited の結果。busy は今は放たない（実行中・順番待ち・停止中）、gone はチャンネルが引けない・話題が閉じた（行を消す） */
export type LimitRetryFire = { result: "accepted"; done: Promise<void> } | { result: "busy" } | { result: "gone" };


/** #inbox の 1 通に、続けて止まった物をまとめる長さ（その 1 通を出した時刻から。両端を含む。決定 11） */
export const LIMIT_NOTICE_MERGE_MS = 10 * MINUTE_MS;

/** #inbox の 1 通（§4.6。n はそのサーバーの待っている行の数、HH:MM は最も早い due_at） */
export function limitNoticeText(count: number, dueAt: Date, timeZone: string): string {
  return `利用枠待ち ${count} 件・${clock(dueAt, timeZone)} ごろ再開`;
}

export type LimitNoticeDeps = {
  store: Pick<LimitRetryStore, "all">;
  /** そのサーバーの既定の人格の #inbox。無ければ null */
  inboxOf: (guildId: string) => string | null;
  /** 持ち主の Bot で投稿する（メンションは付けない＝鳴らさない）。投稿の ID を返す */
  post: (channelId: string, message: OutgoingMessage) => Promise<string>;
  edit: (channelId: string, messageId: string, message: OutgoingMessage) => Promise<void>;
  now: () => Date;
  timeZone: string;
  log: (message: string) => void;
};

/**
 * 利用枠の上限で止まって予約した時の、#inbox への 1 通（決定 9・11。§4.6）。鳴らさない（メンションを付けない）。
 * 前の 1 通を出してから 10 分以内に止まった物は、その 1 通を書き換えてまとめる（件数と時刻を今の表で数え直す）。
 * やり直しで再開した時・取り消した時は何も出さず、出した 1 通もそのまま。どれを出したかはメモリにだけ持つ（再起動の後は新しい 1 通）。
 * history には書かない（書き換えられないため）。失敗は log だけ
 */
export class LimitNotice {
  private readonly deps: LimitNoticeDeps;
  /** サーバーごとの最後の 1 通 */
  private readonly last = new Map<string, { channelId: string; messageId: string; postedAt: number }>();
  /** サーバーごとに 1 つずつ出す（同時に止まっても 2 通にしない） */
  private readonly chains = new Map<string, Promise<void>>();

  constructor(deps: LimitNoticeDeps) {
    this.deps = deps;
  }

  /** 予約した（handler.ts の onLimitWait）。待たない。reject しない */
  onStopped(guildId: string): void {
    const at = this.deps.now();
    const previous = this.chains.get(guildId) ?? Promise.resolve();
    const next = previous.then(() => this.notify(guildId, at));
    this.chains.set(guildId, next);
    void next.finally(() => {
      if (this.chains.get(guildId) === next) this.chains.delete(guildId);
    });
  }

  /** 出している途中の 1 通を待つ */
  async idle(): Promise<void> {
    await Promise.all([...this.chains.values()]);
  }

  private async notify(guildId: string, at: Date): Promise<void> {
    const { deps } = this;
    try {
      const inbox = deps.inboxOf(guildId);
      if (inbox === null) {
        deps.log(`利用枠待ちの知らせの宛先がありません（guild=${guildId}）`);
        return;
      }
      const rows = deps.store.all().filter((row) => row.guildId === guildId);
      // 出す前に取り消された・放たれた
      if (rows.length === 0) return;
      const earliest = new Date(Math.min(...rows.map((row) => row.dueAt.getTime())));
      const message: OutgoingMessage = { text: limitNoticeText(rows.length, earliest, deps.timeZone) };
      const last = this.last.get(guildId);
      if (last !== undefined && last.channelId === inbox && at.getTime() - last.postedAt <= LIMIT_NOTICE_MERGE_MS) {
        try {
          await deps.edit(inbox, last.messageId, message);
          return;
        } catch (error) {
          // 消された 1 通などは、新しく出す
          deps.log(`利用枠待ちの知らせを書き換えられませんでした（${error instanceof Error ? error.name : typeof error}）`);
        }
      }
      const messageId = await deps.post(inbox, message);
      this.last.set(guildId, { channelId: inbox, messageId, postedAt: at.getTime() });
    } catch (error) {
      deps.log(`利用枠待ちの知らせを出せませんでした（${error instanceof Error ? error.name : typeof error}）`);
    }
  }
}
