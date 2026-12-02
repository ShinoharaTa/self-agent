import { test } from "node:test";
import assert from "node:assert/strict";
import {
  toButtonInteraction,
  toCommandData,
  toCommandInteraction,
  toComponents,
  toDisplayName,
  toMentionInfo,
  toModal,
  toModalInteraction,
  toPayload,
  toReplyPayload,
  toSelectInteraction,
} from "../src/discord/convert.ts";

const NOW = new Date("2026-10-02T00:12:00Z");

/** discord.js の interaction のうち、変換が読む部分 */
const SOURCE = { guildId: "guild-1", channelId: "channel-1", user: { id: "owner-1" }, createdAt: NOW };
const BASE = { guildId: "guild-1", channelId: "channel-1", userId: "owner-1", createdAt: NOW };

/** Discord に送る形（undefined のキーは送られない） */
function json(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value));
}

test("toCommandInteraction: コマンド名と値のあるオプションだけを取り出す。DM（guildId が null）もそのまま渡す", () => {
  const interaction = toCommandInteraction({
    ...SOURCE,
    commandName: "new",
    options: {
      data: [
        { name: "title", value: "旅行の計画" },
        { name: "count", value: 3 },
        { name: "public", value: false },
        // サブコマンドなど値の無いもの
        { name: "group" },
      ],
    },
  }, null);
  assert.deepEqual(interaction, {
    ...BASE,
    memberCanManageGuild: false,
    kind: "command",
    name: "new",
    options: { title: "旅行の計画", count: 3, public: false },
  });

  // DM（guildId が null）もそのまま渡す（弾くのは受付判定）
  const dm = toCommandInteraction({ ...SOURCE, guildId: null, channelId: null, commandName: "help", options: { data: [] } }, null);
  assert.deepEqual(dm, {
    ...BASE,
    guildId: null,
    channelId: null,
    memberCanManageGuild: false,
    kind: "command",
    name: "help",
    options: {},
  });
});

test("toCommandInteraction: サブコマンドが選ばれていれば subcommand に名前を、その中の値のあるオプションを options に入れる", () => {
  const interaction = toCommandInteraction({
    ...SOURCE,
    commandName: "job",
    options: { data: [{ name: "run", options: [{ name: "repo", value: "example/repo" }, { name: "issue", value: 3 }] }] },
  }, false);
  assert.deepEqual(interaction, {
    ...BASE,
    memberCanManageGuild: false,
    kind: "command",
    name: "job",
    subcommand: "run",
    options: { repo: "example/repo", issue: 3 },
  });
});

test("toCommandInteraction: memberCanManageGuild は渡された権限（Manage Server）。権限が付いていない（null・DM）は false", () => {
  const source = { ...SOURCE, commandName: "guest", options: { data: [] } };
  assert.equal(toCommandInteraction(source, true).memberCanManageGuild, true);
  assert.equal(toCommandInteraction(source, false).memberCanManageGuild, false);
  assert.equal(toCommandInteraction(source, null).memberCanManageGuild, false);
});

test("toButtonInteraction・toSelectInteraction: custom_id と選んだ値（配列は写す）、付いていたメッセージの ID", () => {
  assert.deepEqual(toButtonInteraction({ ...SOURCE, customId: "close:all:topic-1", message: { id: "message-1" } }), {
    ...BASE,
    kind: "button",
    customId: "close:all:topic-1",
    messageId: "message-1",
  });

  const values = ["1", "3"];
  const select = toSelectInteraction({ ...SOURCE, customId: "close:sel:topic-1", values, message: { id: "message-2" } });
  assert.deepEqual(select, {
    ...BASE,
    kind: "select",
    customId: "close:sel:topic-1",
    values: ["1", "3"],
    messageId: "message-2",
  });
  assert.ok(select.kind === "select");
  assert.notEqual(select.values, values);
});

test("toModalInteraction: テキスト入力（type 4）の値だけを customId → 値で取り出す", () => {
  const interaction = toModalInteraction({
    ...SOURCE,
    customId: "edit:title:topic-1",
    fields: {
      fields: new Map<string, { type: number; value?: unknown; values?: string[] }>([
        ["title", { type: 4, value: "新しい題名" }],
        ["memo", { type: 4, value: "" }],
        // セレクト（type 3）とチェックボックス（type 23）は入れない
        ["kind", { type: 3, values: ["a"] }],
        ["agree", { type: 23, value: true }],
      ]),
    },
  });
  assert.deepEqual(interaction, {
    ...BASE,
    kind: "modal",
    customId: "edit:title:topic-1",
    fields: { title: "新しい題名", memo: "" },
  });
});

test("toComponents: ボタンの行（style の既定は secondary、disabled の既定は false）とセレクトの行", () => {
  const rows = toComponents([
    {
      kind: "buttons",
      buttons: [
        { customId: "close:all:topic-1", label: "すべて登録", style: "primary" },
        { customId: "close:pick:topic-1", label: "選んで登録" },
        { customId: "close:none:topic-1", label: "登録しない", style: "danger", disabled: true },
        { customId: "x:ok", label: "OK", style: "success" },
      ],
    },
    {
      kind: "select",
      select: {
        customId: "close:sel:topic-1",
        placeholder: "登録するものを選ぶ",
        minValues: 0,
        maxValues: 2,
        options: [
          { label: "買い物", value: "0" },
          { label: "予約", value: "1", description: "金曜まで" },
        ],
      },
    },
  ]);
  assert.deepEqual(json(rows), [
    {
      type: 1,
      components: [
        { type: 2, customId: "close:all:topic-1", label: "すべて登録", style: 1, disabled: false },
        { type: 2, customId: "close:pick:topic-1", label: "選んで登録", style: 2, disabled: false },
        { type: 2, customId: "close:none:topic-1", label: "登録しない", style: 4, disabled: true },
        { type: 2, customId: "x:ok", label: "OK", style: 3, disabled: false },
      ],
    },
    {
      type: 1,
      components: [
        {
          type: 3,
          customId: "close:sel:topic-1",
          placeholder: "登録するものを選ぶ",
          minValues: 0,
          maxValues: 2,
          options: [
            { label: "買い物", value: "0" },
            { label: "予約", value: "1", description: "金曜まで" },
          ],
        },
      ],
    },
  ]);
});

test("toPayload: 通知は返信先だけ。components を省略したらキーごと送らず、[] なら取り除く", () => {
  assert.deepEqual(json(toPayload({ text: "了解" })), {
    content: "了解",
    allowedMentions: { parse: [], repliedUser: true },
  });
  assert.equal("components" in toPayload({ text: "了解" }), false);
  assert.deepEqual(json(toPayload({ text: "閉じました", components: [], ephemeral: true })), {
    content: "閉じました",
    allowedMentions: { parse: [], repliedUser: true },
    components: [],
  });
  assert.deepEqual(json(toPayload({ text: "x", components: [{ kind: "buttons", buttons: [{ customId: "a:b", label: "B" }] }] })), {
    content: "x",
    allowedMentions: { parse: [], repliedUser: true },
    components: [{ type: 1, components: [{ type: 2, customId: "a:b", label: "B", style: 2, disabled: false }] }],
  });
});

test("toReplyPayload: 返信先が消えていても投稿する。返信先の人は pingReply のときだけ鳴らす（失敗の返事は今までの send の返信と同じく鳴らす）", () => {
  assert.deepEqual(json(toReplyPayload({ text: "確認", replyToId: "m-1" })), {
    content: "確認",
    allowedMentions: { parse: [], repliedUser: false },
    reply: { messageReference: "m-1", failIfNotExists: false },
  });
  assert.deepEqual(json(toReplyPayload({ text: "失敗", replyToId: "m-1", pingReply: true, components: [] })), {
    content: "失敗",
    allowedMentions: { parse: [], repliedUser: true },
    components: [],
    reply: { messageReference: "m-1", failIfNotExists: false },
  });
});

test("toPayload: mentionUserId があれば本文の先頭にメンションを付け、そのユーザーだけを鳴らす（parse は空のまま）", () => {
  assert.deepEqual(json(toPayload({ text: "リマインド: 薬を飲む @everyone", components: [], mentionUserId: "owner-1" })), {
    content: "<@owner-1> リマインド: 薬を飲む @everyone",
    allowedMentions: { parse: [], users: ["owner-1"], repliedUser: true },
    components: [],
  });
});

test("toModal: テキスト入力は Label（type 18）で包む。style の既定は short、required の既定は true", () => {
  const modal = toModal({
    customId: "edit:title:topic-1",
    title: "題名を変える",
    fields: [
      { customId: "title", label: "題名", maxLength: 100, value: "旅行の計画" },
      { customId: "memo", label: "メモ", style: "paragraph", required: false, placeholder: "任意" },
    ],
  });
  assert.deepEqual(json(modal), {
    custom_id: "edit:title:topic-1",
    title: "題名を変える",
    components: [
      {
        type: 18,
        label: "題名",
        component: { type: 4, custom_id: "title", style: 1, required: true, max_length: 100, value: "旅行の計画" },
      },
      {
        type: 18,
        label: "メモ",
        component: { type: 4, custom_id: "memo", style: 2, required: false, placeholder: "任意" },
      },
    ],
  });
});

test("toCommandData: オプションの型（string 3・integer 4・boolean 5）と、required の既定は false", () => {
  const data = toCommandData({
    name: "new",
    description: "セッション用のチャンネルを作ります",
    options: [
      { type: "string", name: "title", description: "題名", required: true, minLength: 1, maxLength: 100 },
      { type: "integer", name: "count", description: "件数" },
      { type: "boolean", name: "public", description: "公開", required: false },
    ],
  });
  assert.deepEqual(json(data), {
    name: "new",
    description: "セッション用のチャンネルを作ります",
    options: [
      { name: "title", description: "題名", required: true, type: 3, minLength: 1, maxLength: 100 },
      { name: "count", description: "件数", required: false, type: 4 },
      { name: "public", description: "公開", required: false, type: 5 },
    ],
  });
  assert.deepEqual(
    json(
      toCommandData({
        name: "job",
        description: "作業",
        subcommands: [
          {
            name: "run",
            description: "既存",
            options: [
              { type: "string", name: "repo", description: "リポジトリ", required: true },
              { type: "integer", name: "issue", description: "番号", minValue: 1 },
            ],
          },
          { name: "new", description: "新規" },
        ],
      }),
    ),
    {
      name: "job",
      description: "作業",
      options: [
        {
          type: 1,
          name: "run",
          description: "既存",
          options: [
            { name: "repo", description: "リポジトリ", required: true, type: 3 },
            { name: "issue", description: "番号", required: false, type: 4, minValue: 1 },
          ],
        },
        { type: 1, name: "new", description: "新規", options: [] },
      ],
    },
  );
  assert.deepEqual(json(toCommandData({ name: "help", description: "使い方" })), {
    name: "help",
    description: "使い方",
    options: [],
  });
});

test("toMentionInfo: この Bot のユーザーがメンションされたかと、発言と一緒に届いた返信先の author の ID", () => {
  const users = (ids: string[]) => new Map(ids.map((id) => [id, {}]));
  // メンションあり・返信なし
  assert.deepEqual(toMentionInfo({ mentions: { users: users(["bot-1"]), repliedUser: null }, reference: null }, "bot-1"), {
    mentionsMe: true,
  });
  // 他のユーザーだけのメンション（@everyone・ロールは mentions.users に入らない）
  assert.deepEqual(toMentionInfo({ mentions: { users: users(["user-2"]), repliedUser: null }, reference: null }, "bot-1"), {
    mentionsMe: false,
  });
  // ログイン前（自分の ID が分からない）
  assert.deepEqual(toMentionInfo({ mentions: { users: users(["bot-1"]), repliedUser: null }, reference: null }, undefined), {
    mentionsMe: false,
  });
  // 返信: reference があり、返信先の author が届いている
  assert.deepEqual(
    toMentionInfo({ mentions: { users: users([]), repliedUser: { id: "bot-1" } }, reference: { messageId: "m-1" } }, "bot-1"),
    { mentionsMe: false, replyToAuthorId: "bot-1", replyToMessageId: "m-1" },
  );
  // 返信だが返信先の author が届いていない（消えた発言など）なら入れない
  assert.deepEqual(
    toMentionInfo({ mentions: { users: users([]), repliedUser: null }, reference: { messageId: "m-1" } }, "bot-1"),
    { mentionsMe: false, replyToMessageId: "m-1" },
  );
  // reference が無ければ repliedUser があっても返信とみなさない
  assert.deepEqual(toMentionInfo({ mentions: { users: users([]), repliedUser: { id: "bot-1" } }, reference: null }, "bot-1"), {
    mentionsMe: false,
  });
});

test("toMentionInfo: 返信先のメッセージの ID は reference に messageId があり、転送（type 1）でないときだけ（type 0・undefined は入る）", () => {
  const mentions = { users: new Map<string, unknown>(), repliedUser: null };
  assert.equal(toMentionInfo({ mentions, reference: { messageId: "m-1", type: 0 } }, "bot-1").replyToMessageId, "m-1");
  assert.equal(toMentionInfo({ mentions, reference: { messageId: "m-1", type: undefined } }, "bot-1").replyToMessageId, "m-1");
  assert.equal(toMentionInfo({ mentions, reference: { messageId: "m-1" } }, "bot-1").replyToMessageId, "m-1");
  // 転送（Forward）・reference なし・messageId なしは入らない
  assert.ok(!("replyToMessageId" in toMentionInfo({ mentions, reference: { messageId: "m-1", type: 1 } }, "bot-1")));
  assert.ok(!("replyToMessageId" in toMentionInfo({ mentions, reference: null }, "bot-1")));
  assert.ok(!("replyToMessageId" in toMentionInfo({ mentions, reference: { type: 0 } }, "bot-1")));
});

test("toMentionInfo: authorCanManageGuild は渡された値をそのまま（true・false・member なしの undefined は入らない）", () => {
  const source = { mentions: { users: new Map<string, unknown>(), repliedUser: null }, reference: null };
  assert.deepEqual(toMentionInfo(source, "bot-1", true), { mentionsMe: false, authorCanManageGuild: true });
  assert.deepEqual(toMentionInfo(source, "bot-1", false), { mentionsMe: false, authorCanManageGuild: false });
  assert.deepEqual(toMentionInfo(source, "bot-1", undefined), { mentionsMe: false });
  assert.deepEqual(toMentionInfo(source, "bot-1"), { mentionsMe: false });
});

test("toDisplayName: サーバーのニックネーム → グローバル名 → ユーザー名の順に、空でない最初のもの", () => {
  const author = { globalName: "グローバル", username: "user_name" };
  assert.equal(toDisplayName({ member: { nickname: "ニック" }, author }), "ニック");
  assert.equal(toDisplayName({ member: { nickname: null }, author }), "グローバル");
  assert.equal(toDisplayName({ member: { nickname: "" }, author }), "グローバル");
  assert.equal(toDisplayName({ member: null, author }), "グローバル");
  assert.equal(toDisplayName({ member: null, author: { globalName: null, username: "user_name" } }), "user_name");
  assert.equal(toDisplayName({ member: null, author: { globalName: "", username: "user_name" } }), "user_name");
});

test("toComponents: リンクのボタンの行は style 5 と url（custom_id なし）", () => {
  const rows = toComponents([{ kind: "links", links: [{ label: "RC で開く", url: "https://claude.ai/code/session_x" }] }]);
  assert.deepEqual(json(rows), [{ type: 1, components: [{ type: 2, style: 5, label: "RC で開く", url: "https://claude.ai/code/session_x" }] }]);
});

test("toButtonInteraction: 付いていたメッセージの本文があれば messageText に。toPayload: suppressEmbeds で埋め込みを出さない flags（返信先は sendMessage だけが読む）", () => {
  assert.equal(
    (toButtonInteraction({ ...SOURCE, customId: "cc:unfollow:1", message: { id: "message-1", content: "本文" } }) as { messageText?: string }).messageText,
    "本文",
  );
  assert.deepEqual(json(toPayload({ text: "x", suppressEmbeds: true, replyToId: "message-1" })), {
    content: "x",
    allowedMentions: { parse: [], repliedUser: true },
    flags: 4,
  });
});
