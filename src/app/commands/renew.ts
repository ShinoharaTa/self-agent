import { MODEL_CHOICES, resolveModelKey } from "../../agent/models.ts";
import type { GuildSettingsStore } from "../../store/guild-settings.ts";
import type { LimitRetryStore } from "../../store/limit-retries.ts";
import type { InboxRotator } from "../inbox-rotate.ts";
import type { CommandHandler } from "../interactions.ts";
import { type CommandResponse, commandResponse, type PersonaRouter } from "../personas.ts";
import { RENEWED_FRESH_REPLY, renewedText, type SessionRenewDeps } from "../session-renew.ts";
import {
  NO_CONVERSATION_REPLY,
  NOT_RENEWABLE_REPLY,
  RENEW_FAILURE_REPLY,
  RENEW_MODEL_BUSY_REPLY,
  RENEW_MODEL_ENTRY_REPLY,
  RENEW_MODEL_PERSONA_REPLY,
  RENEW_MODEL_SAME_REPLY,
  RENEW_NOT_SET_UP_REPLY as NOT_SET_UP_REPLY,
  renewChannel,
} from "../session-ops.ts";
import { ALREADY_CLOSED_REPLY } from "./close.ts";
import { MODEL_INVALID_REPLY, MODEL_OPTION } from "./new.ts";

// 文面は session-renew.ts・session-ops.ts に置き（履歴の区切りの行と Web も同じ文を使う）、ここから re-export する（循環 import を避ける）
export { NO_CONVERSATION_REPLY, NOT_RENEWABLE_REPLY, NOT_SET_UP_REPLY, RENEW_FAILURE_REPLY, RENEWED_FRESH_REPLY, renewedText };

export type RenewDeps = SessionRenewDeps & {
  /** #inbox・#tasks・#<NAME> のチャンネル（/setup 済みのサーバーの DB のものだけ） */
  guildSettings: Pick<GuildSettingsStore, "get" | "entryChannel">;
  /** #inbox・#tasks・#<NAME> の切り替え（日次の切り替えと同じ処理を今すぐ行う） */
  inboxRotator: Pick<InboxRotator, "rotateNow">;
  /** チャンネルの持ち主の人格。既定の人格以外のチャンネルの結果は、持ち主の Bot がチャンネルに投稿する。無ければすべて既定の人格 */
  personas?: Pick<PersonaRouter, "ownerOf" | "gatewayFor">;
  /** 利用枠待ちの自動のやり直しの予約（#483。docs/plan/rate-limit-retry.md §4.5）。/renew を受け付けたら取り消す。無ければ取り消さない */
  limitRetries?: Pick<LimitRetryStore, "remove">;
  /** 実行中のターン（handler.runningTurns）。`/renew model:` は実行中なら断る（無ければ turnQueue だけ見る） */
  runningTurns?: () => ReadonlyArray<{ channelId: string }>;
};

/**
 * `/renew`: 会話を要約して新しい SDK セッションに切り替える（システムプロンプトなどの変更は新しいセッションから反映される）。
 * セッションのチャンネルでは session-renew.ts、#inbox・#tasks と足した人格の #<NAME>（設定にある人格のものだけ）では日次の切り替えと同じ処理（rotateNow）を行う（session-ops.ts の renewChannel）。
 * 受け付けたら公開で保留し、結果をチャンネルに残す（既定の人格以外のチャンネルでは、持ち主の Bot がチャンネルに投稿する）。
 * 任意の model（選択肢は一覧の key。docs/plan/models.md §5）を付けると、要約の後にその話題のモデルを変える。
 * 一覧に無い値・#inbox・#tasks・#<NAME>・足した人格の話題・今と同じモデル・実行中のターンが在る時は、本人にだけ断る（何も変えない）
 */
export function createRenewCommand(deps: RenewDeps): CommandHandler {
  return {
    def: {
      name: "renew",
      description: "会話を要約して新しくします（長くなった会話を仕切り直します）",
      options: [
        {
          type: "string",
          name: MODEL_OPTION,
          description: "モデルを変える（セッションのチャンネルだけ。要約は今のモデルで作ります）",
          choices: MODEL_CHOICES.map((choice) => ({ name: choice.label, value: choice.key })),
        },
      ],
    },
    async handle(interaction, responder) {
      // 許可サーバー以外（DM を含む）は interactions.ts で弾いている
      const guildId = interaction.guildId;
      if (guildId === null) throw new Error("サーバー外で /renew が呼ばれました");
      const channelId = interaction.channelId;
      if (channelId === null) {
        await responder.reply({ text: NOT_RENEWABLE_REPLY, ephemeral: true });
        return;
      }
      const rawModel = interaction.options[MODEL_OPTION];
      if (rawModel !== undefined && typeof rawModel !== "string") throw new Error("/renew のモデルが不正です");
      const model = rawModel === undefined ? undefined : resolveModelKey(rawModel)?.model;
      if (rawModel !== undefined && model === undefined) {
        await responder.reply({ text: MODEL_INVALID_REPLY, ephemeral: true });
        return;
      }
      // #<NAME> の結果は持ち主の Bot がチャンネルに投稿する（#inbox・#tasks・既定の人格のセッションは今までどおり公開の応答）。
      // 要約のターンは 3 秒を超えるので、受け付けたら保留する
      let response: CommandResponse | undefined;
      const result = await renewChannel(guildId, channelId, deps, () => {
        response = commandResponse(deps.personas, channelId, responder, deps.log);
        return response.defer();
      }, model);
      switch (result.result) {
        case "not_renewable":
          await responder.reply({ text: NOT_RENEWABLE_REPLY, ephemeral: true });
          return;
        case "closed":
          await responder.reply({ text: ALREADY_CLOSED_REPLY, ephemeral: true });
          return;
        case "model_entry":
          await responder.reply({ text: RENEW_MODEL_ENTRY_REPLY, ephemeral: true });
          return;
        case "model_persona":
          await responder.reply({ text: RENEW_MODEL_PERSONA_REPLY, ephemeral: true });
          return;
        case "model_same":
          await responder.reply({ text: RENEW_MODEL_SAME_REPLY, ephemeral: true });
          return;
        case "busy":
          await responder.reply({ text: RENEW_MODEL_BUSY_REPLY, ephemeral: true });
          return;
        case "done":
          if (response === undefined) throw new Error("/renew の結果を保留せずに受け取りました");
          await response.show({ text: result.text });
          return;
      }
    },
  };
}
