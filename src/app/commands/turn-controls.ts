// 実行中のターンの [中断] と、手順の上限で止まったターンの [続ける]、失敗で止まったターンの [もう一度送る]（名前空間 `turn:`）。どれもセッションのチャンネルの発言のターンにだけ付く。
// 利用枠の上限で止まって自動で待つターンの［やり直さない］（#483）も同じ名前空間で、#inbox・#tasks にも付く
import type { ButtonDef } from "../../discord/gateway.ts";
import { LIMIT_RETRY_DROPPED_TEXT } from "../limit-retry.ts";
import { FAILURE_REPLY } from "../turn-replies.ts";
import type { ResolveChannel } from "../access.ts";
import type { Handler } from "../handler.ts";
import type { ComponentHandler } from "../interactions.ts";

/** 1 ターンのツール呼び出しの上限（maxTurns）で止まったときの返信。会話は残っているので、もう一度送れば（[続ける] でも）続きから進む */
export const MAX_TURNS_REPLY = "途中までで止めました（手順が多すぎました）。続ける場合はもう一度送ってください。";
// 失敗で止まったターンの返信（利用枠の上限を含む）は turn-replies.ts。[もう一度送る] を押したらボタンを外してこの文に戻す
export { FAILURE_REPLY };
/**
 * [中断] でそのチャンネルに実行中のターンが無い・実行中のターンの番号と違う（前のターンのボタン）、
 * [続ける] でそのチャンネルが受け付けるセッションでなくなっていた、
 * [もう一度送る] で最後のターンが失敗でなくなっていた（別のターンを入れた・再起動した）・実行中のターンがあるときの応答（本人にだけ）
 */
export const STALE_TURN_REPLY = "この操作は古くなっています";

/** ボタンの custom_id の名前空間（`turn:abort:<channelId>:<turnSeq>`・`turn:continue:<channelId>`・`turn:resend:<channelId>`・`turn:noretry:<channelId>`） */
const NAMESPACE = "turn";

export type TurnControlsDeps = {
  /** [続ける] のチャンネルが今も受け付けるセッションか */
  resolveChannel: ResolveChannel;
  /** 実行中のターンの中断と、[続ける]・[もう一度送る] のターンの投入（handler.ts） */
  turns: Pick<Handler, "abortTurn" | "continueTurn" | "resendTurn" | "dropLimitRetry">;
  log: (message: string) => void;
};

/** 途中経過のメッセージに付ける [中断]（`turn:abort:<channelId>:<turnSeq>`。turnSeq は handler がターンごとに振る番号） */
export function abortTurnButton(channelId: string, turnSeq: number): ButtonDef {
  return { customId: `${NAMESPACE}:abort:${channelId}:${turnSeq}`, label: "中断", style: "danger" };
}

/** 手順の上限で止まった返信に付ける [続ける]（`turn:continue:<channelId>`） */
export function continueTurnButton(channelId: string): ButtonDef {
  return { customId: `${NAMESPACE}:continue:${channelId}`, label: "続ける" };
}

/** 失敗で止まった返信に付ける [もう一度送る]（`turn:resend:<channelId>`。#622） */
export function resendTurnButton(channelId: string): ButtonDef {
  return { customId: `${NAMESPACE}:resend:${channelId}`, label: "もう一度送る" };
}

/** 利用枠の上限で止まって自動で待つ返信に付ける［やり直さない］（`turn:noretry:<channelId>`。#483） */
export function noRetryButton(channelId: string): ButtonDef {
  return { customId: `${NAMESPACE}:noretry:${channelId}`, label: "やり直さない", style: "secondary" };
}

/**
 * [中断]（`turn:abort:<channelId>:<turnSeq>`）: そのチャンネルで実行中のターンが turnSeq のものなら abort して deferUpdate する（表示はターンの終わりに handler が書き換える）。
 * [続ける]（`turn:continue:<channelId>`）: ボタンを外し、そのチャンネルに「続けてください」をオーナーの発言と同じ経路で 1 ターン入れる。
 * [もう一度送る]（`turn:resend:<channelId>`）: 最後のターンが失敗なら、その依頼を同じ会話へもう一度入れ、ボタンを外す（handler.ts の resendTurn）。
 * ［やり直さない］（`turn:noretry:<channelId>`）: 利用枠待ちの予約を消し、待つ間の文を書き換えてボタンを外す（handler.ts の dropLimitRetry）。
 * どれも古ければ（実行中のターンが無い・番号が違う・番号が無い・受け付けるセッションでない）本人にだけ「この操作は古くなっています」と返す
 */
export function createTurnControlsComponent(deps: TurnControlsDeps): ComponentHandler {
  const { resolveChannel, turns, log } = deps;
  return {
    namespace: NAMESPACE,
    async handle(interaction, responder) {
      const [, action, channelId, turnSeqText] = interaction.customId.split(":");
      if (channelId === undefined || channelId === "") throw new Error("turn の custom_id にチャンネルがありません");
      if (interaction.kind !== "button" || (action !== "abort" && action !== "continue" && action !== "resend" && action !== "noretry")) {
        throw new Error(`turn の不明な操作です（${interaction.kind} ${action ?? ""}）`);
      }
      // 許可サーバー以外（DM を含む）は interactions.ts で弾いている
      const guildId = interaction.guildId;
      if (guildId === null) throw new Error("サーバー外で turn のボタンが押されました");
      if (action === "abort") {
        // 番号の無い・数字でない custom_id は、どのターンの番号とも一致しないので古いものとして扱う
        const turnSeq = turnSeqText !== undefined && /^\d+$/.test(turnSeqText) ? Number(turnSeqText) : undefined;
        if (turnSeq === undefined || !turns.abortTurn(channelId, turnSeq)) {
          await responder.reply({ text: STALE_TURN_REPLY, ephemeral: true });
          return;
        }
        log(`[中断] でターンを中断しました（guild=${guildId}）`);
        await responder.deferUpdate();
        return;
      }
      if (action === "noretry") {
        // 予約がもう無い（放った・取り消した・諦めた）なら古い
        if (!turns.dropLimitRetry(guildId, channelId)) {
          await responder.reply({ text: STALE_TURN_REPLY, ephemeral: true });
          return;
        }
        await responder.update({ text: LIMIT_RETRY_DROPPED_TEXT, components: [] });
        log(`［やり直さない］で利用枠待ちの依頼を取り消しました（guild=${guildId}）`);
        return;
      }
      if (action === "resend") {
        // 日時ヘッダは押した時刻
        const resent = turns.resendTurn(guildId, channelId, interaction.createdAt);
        if (resent.result !== "accepted") {
          await responder.reply({ text: STALE_TURN_REPLY, ephemeral: true });
          return;
        }
        await responder.update({ text: FAILURE_REPLY, components: [] });
        log(`[もう一度送る] でターンを送り直します（guild=${guildId}）`);
        // 返信まで待つ（reject しない）
        await resent.done;
        return;
      }
      if (resolveChannel(guildId, channelId) !== "session") {
        await responder.reply({ text: STALE_TURN_REPLY, ephemeral: true });
        return;
      }
      await responder.update({ text: MAX_TURNS_REPLY, components: [] });
      log(`[続ける] でターンを続けます（guild=${guildId}）`);
      // 日時ヘッダは押した時刻。返信まで待つ（reject しない）
      await turns.continueTurn(guildId, channelId, interaction.createdAt);
    },
  };
}
