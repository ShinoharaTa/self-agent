// Discord との境界。discord.js を import しない（実装は discord-gateway.ts、テストでは偽物に差し替える）

/** モデルに渡せる画像の形式 */
export type ImageMediaType = "image/jpeg" | "image/png" | "image/webp" | "image/gif";

/** 発言に付いていた画像の添付（Discord の情報だけ。取得は app 側で行う） */
export type IncomingImage = {
  /** 原本の URL */
  url: string;
  /** Discord の media proxy の URL（`?width=&height=` で縮めたものを取れる） */
  proxyUrl: string;
  contentType: ImageMediaType;
  /** バイト数 */
  size: number;
  /** 幅・高さ（Discord が返さなければ null）。参考だけで、縮めるかどうかは取った中身のヘッダから決める */
  width: number | null;
  height: number | null;
};

export type IncomingMessage = {
  id: string;
  channelId: string;
  /** DM では null */
  guildId: string | null;
  authorId: string;
  authorIsBot: boolean;
  isWebhook: boolean;
  content: string;
  createdAt: Date;
  /**
   * 渡せる画像の添付（jpeg・png・webp・gif のうち 1 枚 10 MB 以下のものを、先頭から 4 枚まで。convert.ts の toIncomingAttachments）。
   * 省略は無し
   */
  images?: IncomingImage[];
  /** 渡さない添付の数（unsupported は画像でない形式、overLimit は 5 枚目以降か 10 MB を超える画像）。省略は 0 */
  skippedAttachments?: { unsupported: number; overLimit: number };
  /**
   * 受け取った Bot の人格の id（docs/plan/personas.md）。全部の Bot が同じ発言を受け取るので、持ち主の Bot の分だけを受け付ける。
   * 省略は既定の人格
   */
  persona?: string;
  /**
   * 受け取った Bot のユーザーがメンションされたか（@everyone・ロールは含めない。convert.ts の toMentionInfo）。
   * ゲスト Bot の受付判定（guest/access.ts）だけが読む
   */
  mentionsMe?: boolean;
  /** 返信なら、返信先の発言の author の ID（Discord が発言と一緒に渡したときだけ。取りに行かない）。ゲスト Bot の受付判定だけが読む */
  replyToAuthorId?: string;
  /**
   * 返信なら、返信先のメッセージの ID（reference があり messageId があり、転送（Forward）でないときだけ。convert.ts の toMentionInfo）。
   * ゲスト Bot の定型文への返信の判定（docs/plan/guest-mode.md §3.2.5。guest/index.ts）だけが読む
   */
  replyToMessageId?: string;
  /**
   * 発言者がそのサーバーで Manage Server（サーバー管理）の権限を持つか。発言に member が付いていなければ undefined（分からない）。
   * ゲスト Bot の有効化の返信の検証（guest/activation.ts）だけが読む
   */
  authorCanManageGuild?: boolean;
  /**
   * 発言者の表示名（サーバーのニックネーム → グローバル名 → ユーザー名。convert.ts の toDisplayName）。
   * ゲストのターンの prompt（guest/handler.ts）だけが読む
   */
  authorDisplayName?: string;
};

type InteractionBase = {
  /** DM では null */
  guildId: string | null;
  channelId: string | null;
  userId: string;
  createdAt: Date;
  /** 操作した人がそのサーバーで Manage Server（サーバー管理）の権限を持つか（スラッシュコマンドだけ。DM は false）。ゲストの /guest だけが読む */
  memberCanManageGuild?: boolean;
};

/**
 * スラッシュコマンド・ボタン・セレクト・モーダル送信。custom_id は `<ns>:<action>:<channelId>`（100 字以内）。
 * ボタン・セレクトの messageId は、押された（選ばれた）コンポーネントが付いていたメッセージの ID
 */
export type Interaction =
  /** subcommand はサブコマンドのあるコマンドで選ばれたもの（options はそのサブコマンドのオプション） */
  | (InteractionBase & { kind: "command"; name: string; subcommand?: string; options: Record<string, string | number | boolean> })
  /** messageText は押されたボタンが付いていたメッセージの本文（Discord が渡したときだけ。書き換えで本文を残すときに使う） */
  | (InteractionBase & { kind: "button"; customId: string; messageId?: string; messageText?: string })
  | (InteractionBase & { kind: "select"; customId: string; values: string[]; messageId?: string })
  /** fields はテキスト入力の customId → 入力値 */
  | (InteractionBase & { kind: "modal"; customId: string; fields: Record<string, string> });

export type ButtonDef = {
  customId: string;
  label: string;
  /** 既定 secondary */
  style?: "primary" | "secondary" | "success" | "danger";
  disabled?: boolean;
};

export type SelectDef = {
  customId: string;
  placeholder?: string;
  minValues?: number;
  maxValues?: number;
  /** 25 件まで */
  options: Array<{ label: string; value: string; description?: string }>;
};

/** リンクのボタン（押すとブラウザで url を開く。操作は Bot に届かない）。url は https:// で始まる */
export type LinkButtonDef = { label: string; url: string };

/** メッセージの 1 行。ボタン（リンクのボタンを含む）は 1 行 5 個まで、セレクトは 1 行に 1 つ。1 メッセージ 5 行まで */
export type ComponentRow =
  | { kind: "buttons"; buttons: ButtonDef[] }
  | { kind: "links"; links: LinkButtonDef[] }
  | { kind: "select"; select: SelectDef };

export type OutgoingMessage = {
  /** 2000 字以内（分割しない） */
  text: string;
  /** update で省略すると元のコンポーネントを残す。[] で取り除く */
  components?: ComponentRow[];
  /** reply でだけ効く。defer 後の reply は defer 時の指定に従う */
  ephemeral?: boolean;
  /** このユーザーだけをメンションして鳴らす（本文の先頭に `<@id> ` を付ける。text と合わせて 2000 字以内） */
  mentionUserId?: string;
  /** sendMessage でだけ効く。このメッセージへの返信にする（元のメッセージが消えていても投稿する） */
  replyToId?: string;
  /** sendMessage の返信でだけ効く。返信先の人を鳴らす（既定は鳴らさない。send の返信と同じにしたいときに付ける） */
  pingReply?: boolean;
  /** URL の埋め込み（プレビュー）を出さない（hook から来た本文など） */
  suppressEmbeds?: boolean;
};

export type ModalDef = {
  customId: string;
  title: string;
  /** テキスト入力。5 個まで */
  fields: Array<{
    customId: string;
    label: string;
    /** 既定 short（1 行） */
    style?: "short" | "paragraph";
    /** 既定 true */
    required?: boolean;
    maxLength?: number;
    placeholder?: string;
    value?: string;
  }>;
};

/** コマンド（とサブコマンド）のオプション */
export type CommandOptionDef = {
  type: "string" | "integer" | "boolean";
  name: string;
  description: string;
  required?: boolean;
  /** string のときだけ効く。文字数の下限・上限（Discord 側で検証する） */
  minLength?: number;
  maxLength?: number;
  /** string のときだけ効く。選べる値（name は表示、value は渡る値。25 個まで） */
  choices?: Array<{ name: string; value: string }>;
  /** integer のときだけ効く。値の下限・上限（Discord 側で検証する） */
  minValue?: number;
  maxValue?: number;
};

export type CommandDef = {
  name: string;
  description: string;
  options?: CommandOptionDef[];
  /** サブコマンド（`/job run …` の run）。あれば options は使わない */
  subcommands?: Array<{ name: string; description: string; options?: CommandOptionDef[] }>;
};

export type TextChannelOptions = {
  name: string;
  /** 置くカテゴリ */
  parentId: string;
  topic?: string;
};

/** 1 つの interaction への応答。最初の応答は 3 秒以内（時間のかかる処理は先に defer） */
export interface InteractionResponder {
  /** 応答を保留する（「考え中」表示）。後の reply がその本文になる */
  defer(ephemeral: boolean): Promise<void>;
  /**
   * ボタン・セレクト（とメッセージから開いたモーダル）の応答を、元メッセージを変えずに保留する（「考え中」も出さない）。
   * 後の update が元メッセージの書き換えになり、reply は追加のメッセージになる
   */
  deferUpdate(): Promise<void>;
  /** 新しいメッセージで応答する。defer 後なら保留中の応答の本文、応答済み・deferUpdate 後なら追加のメッセージになる */
  reply(message: OutgoingMessage): Promise<void>;
  /** ボタン・セレクト（とメッセージから開いたモーダル）の元メッセージを書き換えて応答する（deferUpdate 後でも使える） */
  update(message: OutgoingMessage): Promise<void>;
  /** モーダルを開いて応答する（モーダル送信への応答には使えない） */
  showModal(modal: ModalDef): Promise<void>;
}

/** 操作したチャンネルが Discord 上に無い（Unknown Channel）。getParentId・moveChannel が投げる */
export class UnknownChannelError extends Error {
  constructor() {
    super("Unknown Channel");
    this.name = "UnknownChannelError";
  }
}

/** countChannelsIn に渡した ID がカテゴリでない（消えた・別の種類のチャンネル）。カテゴリ「Claude Code」の作成で /setup 前とみなす */
export class NotCategoryError extends Error {
  constructor() {
    super("カテゴリではありません");
    this.name = "NotCategoryError";
  }
}

export type GatewayHandlers = {
  onMessage: (message: IncomingMessage) => void;
  /** 許可外のサーバー・DM のものも含めて渡す（受付判定は app 側） */
  onInteraction: (interaction: Interaction, responder: InteractionResponder) => void;
};

export interface Gateway {
  start(handlers: GatewayHandlers): Promise<void>;
  /**
   * 長い本文は分割して送る。replyToId があれば最初の塊だけその発言への返信にする。
   * mentionUserId があれば本文の先頭に `<@id> ` を付けて分割し、最初の塊だけそのユーザーをメンションして鳴らす
   */
  send(channelId: string, text: string, replyToId?: string, mentionUserId?: string): Promise<void>;
  /** ボタンなどの付いたメッセージを 1 通送り、その ID を返す（分割しない。ephemeral は効かない） */
  sendMessage(channelId: string, message: OutgoingMessage): Promise<string>;
  /** 送ったメッセージを書き換える（分割しない。components を省略すると元のコンポーネントを残し、[] で取り除く。ephemeral は効かない） */
  editMessage(channelId: string, messageId: string, message: OutgoingMessage): Promise<void>;
  /** メッセージをピン留めする */
  pinMessage(channelId: string, messageId: string): Promise<void>;
  /** メッセージにこの Bot のリアクション（Unicode の絵文字）を付ける（既に付いていれば何もしない。Claude Code のチャンネルの印。CC11） */
  addReaction(channelId: string, messageId: string, emoji: string): Promise<void>;
  /** メッセージからこの Bot のリアクションを外す（付いていなければ何もしない） */
  removeOwnReaction(channelId: string, messageId: string, emoji: string): Promise<void>;
  /** メッセージ（とそのチャンネル）がまだ Discord 上にあるか。無い以外の失敗（権限・通信）は投げる */
  messageExists(channelId: string, messageId: string): Promise<boolean>;
  /** 入力中表示を始め、止める関数を返す */
  startTyping(channelId: string): () => void;
  /** Bot がそのサーバーに参加しているか（start 後に使う） */
  isInGuild(guildId: string): boolean;
  /** そのサーバーのコマンドを defs で丸ごと置き換える（bulk overwrite） */
  registerGuildCommands(guildId: string, defs: readonly CommandDef[]): Promise<void>;
  /** カテゴリを作り、その ID を返す。permission overwrite は書かない */
  createCategory(guildId: string, name: string): Promise<string>;
  /** カテゴリの中にテキストチャンネルを作り、その ID を返す。name は作成時にだけ設定し、以後変更しない（topic は setChannelTopic でだけ変える） */
  createTextChannel(guildId: string, options: TextChannelOptions): Promise<string>;
  /** テキストチャンネルの topic を書き換える（Claude Code のチャンネルの付け替え。CC13）。チャンネルが無ければ UnknownChannelError */
  setChannelTopic(channelId: string, topic: string): Promise<void>;
  /** チャンネル（カテゴリを含む）がまだ Discord 上にあるか。無い以外の失敗（権限・通信）は投げる */
  channelExists(channelId: string): Promise<boolean>;
  /** カテゴリの中にあるチャンネルの数（キャッシュではなく Discord 上の実数。手動で置かれた分も数える）。カテゴリでなければ NotCategoryError */
  countChannelsIn(categoryId: string): Promise<number>;
  /**
   * サーバーの全チャンネル（カテゴリを含む。スレッドは含まない）の ID → 今の親カテゴリの ID（カテゴリの外なら null）。
   * キャッシュではなく Discord から 1 回で取り直す
   */
  listChannelParents(guildId: string): Promise<Map<string, string | null>>;
  /** チャンネルを別のカテゴリへ移す。permission overwrite は移動先に合わせない（書き換えない）。チャンネルが無ければ UnknownChannelError */
  moveChannel(channelId: string, parentId: string): Promise<void>;
  /** チャンネルの今の親カテゴリの ID（キャッシュではなく Discord 上の値）。カテゴリの外なら null。チャンネルが無ければ UnknownChannelError */
  getParentId(channelId: string): Promise<string | null>;
  /** チャンネルを削除する。既に無ければ（Unknown Channel）何もしない。それ以外の失敗（権限・通信）は投げる */
  deleteChannel(channelId: string): Promise<void>;
  stop(): Promise<void>;
}
