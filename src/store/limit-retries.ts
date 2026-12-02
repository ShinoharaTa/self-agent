import type { DatabaseSync } from "node:sqlite";
import { rollbackIfOpen } from "./db.ts";

/**
 * 利用枠待ちの 1 件（limit_retries の 1 行。v50。#483。docs/plan/rate-limit-retry.md §4.3）。
 * stoppedAt は最初に止まった時刻（順番の元）、resetsAt は解ける時刻、dueAt はやり直す予定の時刻、attempts は放った回数（0〜2）
 */
export type LimitRetry = {
  channelId: string;
  guildId: string;
  stoppedAt: Date;
  resetsAt: Date;
  limitType?: string;
  dueAt: Date;
  attempts: number;
  requestText: string;
};

function toLimitRetry(row: Record<string, unknown>): LimitRetry {
  const limitType = row.limit_type;
  return {
    channelId: String(row.channel_id),
    guildId: String(row.guild_id),
    stoppedAt: new Date(String(row.stopped_at)),
    resetsAt: new Date(String(row.resets_at)),
    ...(limitType === null || limitType === undefined ? {} : { limitType: String(limitType) }),
    dueAt: new Date(String(row.due_at)),
    attempts: Number(row.attempts),
    requestText: String(row.request_text),
  };
}

const COLUMNS = "channel_id, guild_id, stopped_at, resets_at, limit_type, due_at, attempts, request_text";

/**
 * 利用枠の上限で止まった会話の予約（limit_retries。v50。#483）。1 チャンネル 1 行で、待っている行だけを置く。
 * 線引き（自動にするか・due_at・回数）は app/limit-retry.ts の純関数が決め、ここは覚えるだけ。まだどこからも呼ばない（PR-2b で配線する）
 */
export class LimitRetryStore {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  /** 積む。同じチャンネルの行が在れば全部の列を置き換える（まとめる時の依頼・回数は呼ぶ側が決める） */
  put(retry: LimitRetry): void {
    this.db
      .prepare(
        `INSERT INTO limit_retries (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ` +
          "ON CONFLICT(channel_id) DO UPDATE SET guild_id = excluded.guild_id, stopped_at = excluded.stopped_at, " +
          "resets_at = excluded.resets_at, limit_type = excluded.limit_type, due_at = excluded.due_at, " +
          "attempts = excluded.attempts, request_text = excluded.request_text",
      )
      .run(
        retry.channelId,
        retry.guildId,
        retry.stoppedAt.toISOString(),
        retry.resetsAt.toISOString(),
        retry.limitType ?? null,
        retry.dueAt.toISOString(),
        retry.attempts,
        retry.requestText,
      );
  }

  /** そのチャンネルの行。無ければ undefined */
  get(channelId: string): LimitRetry | undefined {
    const row = this.db.prepare(`SELECT ${COLUMNS} FROM limit_retries WHERE channel_id = ?`).get(channelId);
    return row === undefined ? undefined : toLimitRetry(row);
  }

  /** 待っている行の全部。stopped_at の古い順（同じなら channel_id の順） */
  all(): LimitRetry[] {
    return this.db
      .prepare(`SELECT ${COLUMNS} FROM limit_retries ORDER BY stopped_at, channel_id`)
      .all()
      .map(toLimitRetry);
  }

  /** due_at が now 以前の行。stopped_at の古い順（同じなら channel_id の順） */
  due(now: Date): LimitRetry[] {
    return this.db
      .prepare(`SELECT ${COLUMNS} FROM limit_retries WHERE due_at <= ? ORDER BY stopped_at, channel_id`)
      .all(now.toISOString())
      .map(toLimitRetry);
  }

  /**
   * 放つ行を取る。1 つのトランザクションでその行を消し、ほかの行の due_at が floor より前なら floor に動かす（§4.4）。
   * 行が無ければ何も変えずに undefined
   */
  take(channelId: string, floor: Date): LimitRetry | undefined {
    this.db.exec("BEGIN");
    try {
      const taken = this.get(channelId);
      if (taken !== undefined) {
        this.db.prepare("DELETE FROM limit_retries WHERE channel_id = ?").run(channelId);
        this.deferAll(floor);
      }
      this.db.exec("COMMIT");
      return taken;
    } catch (error) {
      rollbackIfOpen(this.db);
      throw error;
    }
  }

  /** 全部の行の due_at を floor より前にならないよう後ろへ動かす（放ったターンが終わった時。§4.4） */
  deferAll(floor: Date): void {
    const at = floor.toISOString();
    this.db.prepare("UPDATE limit_retries SET due_at = ? WHERE due_at < ?").run(at, at);
  }

  /** 消す（取り消し・済み）。消した行が在れば true */
  remove(channelId: string): boolean {
    return Number(this.db.prepare("DELETE FROM limit_retries WHERE channel_id = ?").run(channelId).changes) > 0;
  }
}
