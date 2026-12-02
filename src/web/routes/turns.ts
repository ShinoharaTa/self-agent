// Web から送る・実行中のターン・[中断]・[続ける]・[もう一度送る]・［やり直さない］（docs/plan/web-ui.md §5.2。[もう一度送る] は #622、［やり直さない］は #483）。送った発言は handler の submitText で、Discord の発言と同じ経路で 1 ターン入る。
// [中断]・[続ける]・[もう一度送る]・［やり直さない］は Discord のボタン（turn-controls.ts）と同じ handler の関数を呼ぶ。log に本文・チャンネル ID は出さない。
// Claude Code のチャンネル（kind cc。docs/plan/claude-code-channels.md §5.2。CC14）への送信はターンにせず、/api/cc/sessions/<id>/send と同じ経路で
// そのセッションに積む（cc/channels.ts の submitWeb）。SDK のターンが無いので /abort・/continue は 404
import type { Handler } from "../../app/handler.ts";
import type { CcChannels } from "../../cc/channels.ts";
import type { CcChannelStore } from "../../store/cc-channels.ts";
import { SUBMIT_STATUS } from "./cc.ts";
import type { Route, RouteResult } from "../server.ts";
import { type ChannelRouteDeps, webChannelLookup } from "./channels.ts";

/** Web から送る本文の上限（字）。接頭辞（「（Web から）」と改行）を足して Discord の 2,000 字に収める */
export const WEB_MESSAGE_MAX_LENGTH = 1900;
/** 同じチャンネルに同じ本文がこれより短い間に来たら、2 回目は送らずに 1 回目の結果を返す（二重送信） */
export const WEB_DUPLICATE_WINDOW_MS = 5000;

export type TurnRouteDeps = Pick<ChannelRouteDeps, "cfg" | "guildSettings" | "topicSessions" | "resolveChannel"> & {
  handler: Pick<Handler, "submitText" | "runningTurns" | "abortTurn" | "continueTurn" | "resendTurn" | "dropLimitRetry">;
  /** Claude Code のチャンネル（SELF_AGENT_CC が動くときだけ。無ければ cc のチャンネルは受け付けない） */
  cc?: { store: Pick<CcChannelStore, "get">; channels: Pick<CcChannels, "submitWeb">; registry?: { touch(): void } };
  now: () => Date;
  log: (message: string) => void;
};

const NOT_FOUND: RouteResult = { status: 404, json: { error: "not_found" } };

function messageLink(guildId: string, channelId: string, messageId: string): string {
  return `https://discord.com/channels/${guildId}/${channelId}/${messageId}`;
}

export function turnRoutes(deps: TurnRouteDeps): Route[] {
  const { handler, now, log } = deps;
  const lookup = webChannelLookup({ ...deps, ...(deps.cc === undefined ? {} : { ccChannels: deps.cc.store }) });
  /**
   * チャンネルごとの直近の送信（二重送信の判定）。結果は Promise で持ち、同時に来た 2 回目も 1 回目の結果を待って同じものを返す。
   * 受け付けなかった（202 以外）ものは消して、やり直せるようにする
   */
  const recent = new Map<string, { text: string; at: number; response: Promise<RouteResult> }>();

  /** Claude Code のチャンネル: そのセッションに積む（写し「（Web から）」と owner の行は submitWeb が付ける）。link は写しの投稿（無ければチャンネル） */
  const sendCc = async (guildId: string, channelId: string, text: string): Promise<RouteResult> => {
    if (deps.cc === undefined) return NOT_FOUND;
    // 見ている間は一覧を設定の周期で読む（/api/cc/* と同じ）
    deps.cc.registry?.touch();
    const result = await deps.cc.channels.submitWeb(channelId, text);
    if (!result.ok) {
      if (result.reason === "not_channel") return NOT_FOUND;
      if (result.reason === "ended" || result.reason === "resuming") return { status: 409, json: { error: result.reason } };
      if (result.reason === "empty" || result.reason === "too_long" || result.reason === "invalid_text") return { status: 400, json: { error: result.reason } };
      return { status: SUBMIT_STATUS[result.reason] ?? 503, json: { error: result.reason === "stopped" ? "stopping" : result.reason } };
    }
    log(`Web から Claude Code のチャンネルに送りました（guild=${guildId}、#${result.sendId}）`);
    const link = result.messageId === null ? `https://discord.com/channels/${guildId}/${channelId}` : messageLink(guildId, channelId, result.messageId);
    return { status: 202, json: { sendId: result.sendId, link } };
  };

  const send = async (guildId: string, channelId: string, kind: string, text: string): Promise<RouteResult> => {
    if (kind === "cc") return sendCc(guildId, channelId, text);
    const result = await handler.submitText({ guildId, channelId, content: text, at: now(), source: "web" });
    switch (result.result) {
      case "not_accepted":
        return NOT_FOUND;
      case "bot_disconnected":
        return { status: 503, json: { error: "bot_disconnected" } };
      case "echo_failed":
        return { status: 502, json: { error: "echo_failed" } };
      case "stopping":
        return { status: 503, json: { error: "stopping" } };
      case "accepted":
        log(`Web から ${kind} に送りました（guild=${guildId}）`);
        return { status: 202, json: { turnId: result.turnId, link: messageLink(guildId, channelId, result.messageId) } };
    }
  };

  return [
    {
      method: "POST",
      pattern: /^\/api\/channels\/(\d{1,25})\/messages$/,
      handle: async ({ params, body }) => {
        const raw = body?.text;
        if (typeof raw !== "string" || raw.trim() === "") return { status: 400, json: { error: "empty" } };
        const text = raw.trim();
        if (text.length > WEB_MESSAGE_MAX_LENGTH) return { status: 400, json: { error: "too_long" } };
        const channelId = params[0] ?? "";
        const found = lookup(channelId);
        if (found === undefined) return NOT_FOUND;
        const at = now().getTime();
        const last = recent.get(channelId);
        if (last !== undefined && last.text === text && at - last.at < WEB_DUPLICATE_WINDOW_MS) return last.response;
        const response = send(found.guildId, channelId, found.kind, text);
        const entry = { text, at, response };
        recent.set(channelId, entry);
        const done = await response.catch((error: unknown) => {
          if (recent.get(channelId) === entry) recent.delete(channelId);
          throw error;
        });
        if (done.status !== 202 && recent.get(channelId) === entry) recent.delete(channelId);
        return done;
      },
    },
    {
      method: "GET",
      pattern: /^\/api\/running$/,
      handle: async () => {
        const at = now().getTime();
        const turns = handler.runningTurns().map((turn) => ({ ...turn, elapsedMs: Math.max(0, at - Date.parse(turn.startedAt)) }));
        return { status: 200, json: { turns } };
      },
    },
    {
      method: "POST",
      pattern: /^\/api\/channels\/(\d{1,25})\/turns\/(\d{1,16})\/abort$/,
      handle: async ({ params }) => {
        const channelId = params[0] ?? "";
        const found = lookup(channelId);
        // Claude Code のチャンネルには SDK のターンが無い
        if (found === undefined || found.kind === "cc") return NOT_FOUND;
        const aborted = handler.abortTurn(channelId, Number(params[1]));
        return aborted ? { status: 200, json: { aborted: true } } : { status: 409, json: { error: "stale" } };
      },
    },
    {
      method: "POST",
      pattern: /^\/api\/channels\/(\d{1,25})\/continue$/,
      handle: async ({ params }) => {
        const channelId = params[0] ?? "";
        const found = lookup(channelId);
        if (found === undefined || found.kind !== "session") return NOT_FOUND;
        if (handler.runningTurns().some((turn) => turn.channelId === channelId)) return { status: 409, json: { error: "running" } };
        // 返信まで待たない（Discord の [続ける] と同じ handler の関数）
        void handler.continueTurn(found.guildId, channelId, now());
        return { status: 202, json: { accepted: true } };
      },
    },
    {
      method: "POST",
      pattern: /^\/api\/channels\/(\d{1,25})\/resend$/,
      handle: async ({ params }) => {
        const channelId = params[0] ?? "";
        const found = lookup(channelId);
        if (found === undefined || found.kind !== "session") return NOT_FOUND;
        // 返信まで待たない（Discord の [もう一度送る] と同じ handler の関数）。最後のターンが失敗でなければ 409 not_failed
        const resent = handler.resendTurn(found.guildId, channelId, now());
        if (resent.result !== "accepted") return { status: 409, json: { error: resent.result } };
        return { status: 202, json: { accepted: true } };
      },
    },
    {
      method: "POST",
      pattern: /^\/api\/channels\/(\d{1,25})\/noretry$/,
      handle: async ({ params }) => {
        const channelId = params[0] ?? "";
        const found = lookup(channelId);
        // 利用枠待ちは #inbox・#tasks・セッションのチャンネル（Claude Code のチャンネルには SDK のターンが無い）
        if (found === undefined || found.kind === "cc") return NOT_FOUND;
        // Discord の［やり直さない］と同じ handler の関数。予約がもう無い（放った・取り消した・諦めた）なら 409 stale
        if (!handler.dropLimitRetry(found.guildId, channelId)) return { status: 409, json: { error: "stale" } };
        log(`Web の［やり直さない］で利用枠待ちの依頼を取り消しました（guild=${found.guildId}）`);
        return { status: 200, json: { dropped: true } };
      },
    },
  ];
}
