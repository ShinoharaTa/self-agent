import { FAILURE_REPLY } from "./turn-replies.ts";

// 利用枠の上限で止まったターンを、解けたら自動でやり直す（docs/plan/rate-limit-retry.md。#483）。
// ここは PR-2a の線引きの純関数と文面だけ。予約係（tick・放つ・取り消し）は PR-2b で足す。まだどこからも呼ばない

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
