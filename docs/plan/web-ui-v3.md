# Web UI の組み直し（メッセンジャー型・プロジェクトの担当・右腕）設計（#349）

> 注記（2026-11-28。#528）: 今の殻の設計。新しい入口は `docs/plan/web-ui-home.md`（`docs/archive/` へ動かすのは入れ替えの後の Z）。残りの段の扱いは `docs/plan/web-ui-rebuild.md` §8。

v1（2026-11-14）。前提: `docs/plan/web-ui.md`（W1〜W7）、`web-ui-polish.md`、`unify.md`（U1）、`claude-code-channels.md`（CC9〜CC14）、`docs/design/WEB-UI-GUIDELINES.md`。未マージの取り込み（#342〜#348）と進行状況（#338）の上には載せない（当たる所は §13）。

> 言葉: **確認（コード）** = main 85e173f のコードで確かめたこと。**確認（SDK・probe）** = SDK 0.3.286 の型の説明と、取り込みの設計（takeover.md §1.2）の probe で確かめられていること。**推測** = そう読めるが動かしていないこと。**未確認** = 動かさないと分からないこと（確かめ方は §6.4）。この設計のために利用枠を使う実測はしていない。

## 0. 目的と結論

**何のために**: 今の Web UI は VS Code 風（アクティビティ・サイドバー・タブ・パネル）で、オーナーは「PC でもスマホでも使い慣れた気がしない」。種類（セッション・Claude Code）を選ばされ、自分の番（許可・質問）を探している。使い慣れたメッセンジャーの形にし、**開いた瞬間に「自分の番」が分かり、頼む相手は 2 人（話題の担当・右腕）だけ**にする。

**結論**
- 画面は 3 列: 列 1「あなたの番 / プロジェクト > 話題 / General」、列 2 選んだ話題の会話、列 3 右腕（PC は常駐・畳める。スマホは下のボタンと話題の見出しから）。
- 一覧は **`GET /api/topics` 1 本**にまとめる（セッション・プロジェクトのセッション・Claude Code を同じ行の形に）。「あなたの番」は **答えないと止まるものだけ**を数える。
- **右腕 = 既定の人格の #inbox**（軽いモードのまま）。足すのは `session_open` の `project`・`text`、新しいツール `topic_list`・`topic_move`、システムプロンプトの数行。**1 つの PR・1 回の再起動にまとめる**（全セッションで 1 回キャッシュが外れる）。
- **General = `SELF_AGENT_WORKSPACE_DIR` の直下のディレクトリ 1 つ**（既定の名前 `General`）。右腕と Web から始める「場所を決めていない話題」は General のプロジェクトのセッションにする。軽いモードは畳まない。
- **付け替えは「要点を引き継いで、新しい場所の新しい会話で続ける」**（/renew の仕組みの流用）。画面の履歴とチャンネルは同じまま。記録を写して逐語で続ける形は未確認が多いので後（§6）。
- Discord 側は組み直さない（1 チャンネル = 1 セッションのまま。`/move` と topic の書き換えだけ足す）。
- 新しい殻は **別の入口のファイルを並べて置き、最後の段で入れ替える**（env の旗は作らない）。段は M0〜M9（§11）。外部サービスは足さない（運用コスト 0 円。増えるのは General の話題のトークン。§5）。

## 1. 確認した事実

### 1.1 確認（コード。main 85e173f）

| # | 事実 | 場所 |
|---|---|---|
| F1 | 会話の記録は `<CLAUDE_CONFIG_DIR>/projects/<名前>/<session_id>.jsonl`。プロジェクトのセッションの `<名前>` は cwd から決まり、軽いモードは環境変数 `CLAUDE_CODE_PROJECT_DIR_NAME` で workDir の名前に固定している | `agent/query-options.ts`（`projectDirName`・`childEnv`）、`agent/project-profile.ts`（`projectChildEnv` が変数を消す） |
| F2 | 軽いモードは custom のシステムプロンプト（`snapshot: false`）・`settingSources: []`・固定のツール。プロジェクトのセッションは preset + `PROJECT_APPEND`（`snapshot: true`）・`settingSources` 3 つ・CLI の既定のツール。どちらで動くかは `sessions.project_dir`（v40）の有無で決まる | `agent/query-options.ts`、`agent/project-profile.ts`、`app/turn.ts` |
| F3 | resume が `No conversation found` で失敗すると、ターンは SDK セッションを捨て、seed（/renew の要約 → /close の要約 → 題名）で**黙って**始め直す（3 回まで） | `app/turn.ts`（`RESUME_FAILURE_PATTERN`） |
| F4 | /renew は「要約のターン → 要約の先頭 1,200 字を保存 → SDK セッションを捨てる → 次のターンに seed（`RENEWED_SEED_HEADER`。システムプロンプトがこの見出しを説明している）」 | `app/session-renew.ts`、`agent/system-prompt.ts` |
| F5 | ツールは task_*・session_report・session_open・kb_*・memory_*・project_open・project_files・reminder_*・cc_list・cc_send・cc_start。**セッションを一覧するツールは無い**。`session_open` は `{title, context}` だけで、#inbox・人格の入口からだけ・同じ題名は既存を返す・1 日の上限と 15 分の間隔・**作るだけで最初のターンは始めない** | `agent/tools.ts`、`app/session-open.ts` |
| F6 | `cc_send`・`cc_start` は、頼んだチャンネルに確認（[送る]・[起動する]・[やめる]。10 分で失効）を出すだけ | `app/cc-tools.ts`、`store/cc-starts.ts` |
| F7 | Web の発言は `handler.submitText({guildId, channelId, content, at, source:"web"})` で Discord と同じ経路の 1 ターンになる。`POST /api/sessions` は題名・人格・`projectDir` を受け、最初の一言は受けない | `app/handler.ts`、`web/routes/sessions.ts` |
| F8 | 一覧の元は 2 本。`/api/channels`（kind inbox・tasks・session・cc。`projectDir`・SDK の許可 `permission` を返している）と `/api/cc/sessions`（state needs_input・running・idle、`cwdLabel`、許可、`channel`）。`GET /api/cc/permissions` は origin hook だけ | `web/routes/channels.ts`、`web/routes/cc.ts` |
| F9 | プロジェクトの名前の検査は `projectDir()`（workspace の直下・symlink でない・守るディレクトリと重ならない）と `listProjects()`（500 件まで）。Claude Code のセッションの cwd から「どのプロジェクトか」を決める関数は無い（`cwdLabel` は表示用の相対パス） | `cc/starter.ts`、`cc/labels.ts` |
| F10 | 静的ファイルはフレームワークなし。殻は `workbench.js` の `SA.app`（約 30 の関数）で、`api.js`・`chat.js`・`views.js`・`sound.js`・`ui.js`・`sidebar.js` が呼ぶ。`/static/<名前>.(html\|css\|js\|…)` は名前の形だけで配るので、入口の html をもう 1 つ置ける。更新は polling（一覧 60 秒・会話 5 秒・実行中 2 秒・Claude Code 10 秒）。既読は localStorage | `web/static/*`、`web/static.ts` |
| F11 | Gateway にチャンネルの topic の書き換えはある。名前の変更は無い | `discord/gateway.ts`（`setChannelTopic`） |
| F12 | DB の最後のマイグレーションは v41 | `store/db.ts` |

### 1.2 確認（SDK・probe）

- `cwd`・`resume`・`forkSession` は別々の Options。`getSessionMessages`・`forkSession()` は `dir` を省くと全プロジェクトの記録を探す（SDK の型の説明）。
- `snapshot: true` の会話は、resume のたびに**記録した**システムプロンプト（始めたときの cwd・git の節を含む）をそのまま送る。変わるのは圧縮か新しい会話のときだけ（SDK の型の説明・takeover P6）。
- 記録を Bot 側の同じ名前の場所へ写せば、同じ session_id で resume できる（takeover P3）。記録が無ければ `No conversation found`（P2）。

### 1.3 推測・未確認

- **推測**: `sessions.project_dir` だけを書き換えると、次のターンは別の場所の記録を探して F3 に落ちる（会話は黙って題名だけから始め直しになる）。だから付け替えは明示の手順にする。
- **未確認**（§6.4）: 別の cwd の名前の場所へ記録を写して resume できるか／軽いモードの記録をプロジェクトのセッションとして resume できるか（プロンプトの型・ツールの集合が違う）／resume の後のシステムプロンプトに残る古い cwd がどう働くか／General の話題の 1 ターンのトークン。

## 2. 画面

PC（1,280px〜。列 3 は畳める。幅が足りなければ列 3 → 列 1 の順に引っ込める）:

```
+------------------------+----------------------------------------------+------------------------+
| self-agent        [探] | fix-login            場所 self-agent v   [..] | 右腕             [畳む] |
| [ あなたの番        2 ] | [会話] [端末]                                 |                        |
| プロジェクト            |----------------------------------------------| いま動いてるのは?       |
| self-agent  許可 1  [+]| -- 右腕が self-agent の担当に渡しました 11:41 -- | 3 件です。2 件はあなた  |
|  * fix-login           | 担当  直ったか確かめるために、テストを回します    | の返事を待っています    |
|    取り込みのレビュー    | +- あなたの番: 許可 ------------ 残り 4:12 -+  | [ fix-login            |
| blog-site  作業中 1 [+]| | npm test                                 |  |   self-agent・許可待ち  |
|  o 記事の移行           | | [許可] [拒否]                            |  |                  開く ] |
| ほかのプロジェクト (3)   | +------------------------------------------+  |                        |
| General             [+]|                                              |                        |
|  . 日程の取得が遅い      |                                              |                        |
|    #tasks              | [ fix-login の担当に送る            ] [送る]  | [右腕に頼む・訊く] [送る]|
| タスク  予定  ほか       |                                              |                        |
+------------------------+----------------------------------------------+------------------------+
```

スマホ（〜767px。左 = 一覧、右 = 話題を開いたところ。右腕は下のボタンか見出しの [右腕] からシートで出す）:

```
+----------------------------+   +----------------------------+
| self-agent            [探] |   | <  fix-login       [右腕]  |
| あなたの番 2                |   | 場所 self-agent v          |
|  * fix-login   許可・1 分   |   | [会話] [端末]               |
|  * 日程の取得…  質問・5 分  |   | 担当  テストを回します      |
| プロジェクト                |   | あなたの番: 許可  残り 4:12  |
| self-agent  許可 1      [+]|   |  npm test                  |
|  * fix-login               |   |  [許可] [拒否]              |
| General                 [+]|   |                            |
| [一覧 2] [右腕に頼む・訊く] [ほか] | | [fix-login の担当に送る] [送る]|
+----------------------------+   +----------------------------+
```

- **印**（色だけに頼らない。必ず文字か形を添える）: あなたの番 = warning の塗りの点（図の `*`）+ 文字（許可・質問）／動いている = accent の輪（`o`）+「作業中」／未読 = accent の塗りの点（`.`）。優先は あなたの番 > 作業中 > 未読。
- **行の右の語**（#457 の L1b。新しい殻）: あなたの番の種類（warning）> 作業中（accent）> 順番待ち（`queued`。muted）> 止まった（`stopped`。終わり方で 上限で停止・失敗は warning、中断・ほかの値の停止は muted）の順で 1 つ。どれでもなければ時刻。印（未読の点も）は変えない
- **入力欄は 2 つだけ**: 列 2「<話題> の担当に送る」と、右腕「右腕に頼む・訊く」。種類を選ぶダイアログ（新しいセッション / Claude Code を起動）は出さない。
- **言葉**: 話題（セッション・Claude Code のセッションをまとめて）／場所（プロジェクトか General）／担当（その話題のエージェント）／右腕（#inbox のエージェント）。Claude Code の端末のセッションは、行の題名の後ろに「端末」と小さく出す（種類は選ばせないが、隠さない）。
- 群の見出しの [+] は、右腕を通さずその場所で話題を始める口（題名と最初の一言。§5.3）。「ほか」はタスク・予定・ナレッジ・記憶・GitHub・利用量・設定（今の views.js の画面をそのまま開く）。
- 右腕が渡した話題は、右腕の会話に **札**（題名・場所・状態・[開く]）で、渡された側の会話には仕切り「右腕が <場所> の担当に渡しました」で出る。

## 3. 話題の一覧と「あなたの番」

### 3.1 `GET /api/topics`

今の 2 本（F8）を、サーバー側で 1 つの形にして返す。判定は純関数 `src/app/topics.ts` に置き、Web（`web/routes/topics.ts`）と右腕のツール `topic_list`（§4）が同じ結果を使う。今の `/api/channels`・`/api/cc/sessions` は消さない（会話のタブ・古い殻が使う）。

```
{ turns: 2,
  groups: [ { key: "p:self-agent", kind: "project" | "general" | "other", name, turns, running, hasTopics } ],
  topics: [ { id: "ch:<channelId>" | "cc:<sessionId>", title, group, place: { dir | null }, origin: "session" | "project" | "cc",
              mark: "turn" | "running" | "unread" | null,
              turn: { kind: "permission" | "question" | "waiting" | "confirm" | "max_turns" | "failed", summary, since, expiresAt } | null,
              state, last: { id, at, kind }, movable: true | { reason }, link } ] }
```

- **利用枠待ち（#483 の PR-3a。docs/plan/rate-limit-retry.md §4.6）**: 話題（`topics[]`）と右腕（`rightHands[]`）に `limited: { until } | null`。`until` はやり直す予定の時刻（`limit_retries.due_at` の ISO）。完了・行が無ければ null。行の在る間は `stopped` にせず、上限・失敗の番（`max_turns`・`failed`）を作らない（許可などほかの番は今までどおり）。`topic_list` の行は `state: "limit_wait"`（止まったの後・作業中の前に並ぶ。`counts` は変えない）
- **その場で答える物（#416 の V1。docs/plan/web-ui-home.md §4.8）**: `turn` に、今の 4 つ（`kind`・`summary`・`since`・`expiresAt`）を変えずに次を足す。どれも会話の中のカードの口と同じ形・同じ範囲。`permission`（`kind` が `permission`・`question`。`web/routes/cc.ts` の `permissionJson` = `id`・`sessionId`・`state`・`via`・`toolName`・`summary`・`alwaysRule`・`alwaysNote`・`requestHash`・`permissionMode`・`createdAt`・`expiresAt`・`resolvedAt`・`question`（質問なら `{ questions, answers }`。選択肢は `questions[].options`））。答えはプロジェクトのセッションも端末の hook も `POST /api/cc/permissions/<id>`・`/answer`（今のカードと同じ）。許可の要求は `SELF_AGENT_CC` が動くときだけ在るので、切なら出ない。`closeDraft`（/close の確認。`{ summary, tasks: [{ title, due? }] }` = `/turns` の `channel.closeDraft`。答えは `POST /api/sessions/<channelId>/close/confirm`）・`moveProposal`（右腕の場所を変える確認。`{ id, from, to, expiresAt }` = `/turns` の `channel.moveProposal`。答えは `POST /api/topics/moves/<id>/accept`・`/keep`）。Claude Code の起動・送る確認と `waiting`・`max_turns`・`failed` には何も足さない。`topic_list` の出力は変えない（`summary` だけを使う）

- **順番待ち・止まった・終わり方（#457 の L1a）**: 話題に `queued`（発言を積んだが、まだ始まっていない（handler が数える。/close・/renew・場所の付け替えの最中や返信の投稿中は入らない）。実行中・完了なら false。枠を取ってから実行中の印が付くまで（画像の取得の間）はどちらでもない）・`stopped`（最後の agent の行が `max_turns`・`failed`・`aborted` で、その後に owner の行も区切り（divider）の行も無く、`running`・`queued`・完了でない）・`ended`（最後の agent の行の outcome か null）・`tookMs`（その行の durationMs か null）・`byRightHand`（`sessions.origin` が `inbox`。#inbox の右腕と、足した人格の入口 #<NAME> の `session_open` で始めた話題）を足す。入口・Claude Code の行はどれも false・null。L1a では `mark`・並び・群の数は変えなかった。#457 の L1c の PR-3 から、`stopped` が真で最後の agent の行が `max_turns`・`failed` の active の話題は `turn`（`kind` はその終わり方・`summary` は空・`since` はその行の時刻・`expiresAt` は null）を持ち、`mark` が `turn` になる（§3.2。ほかの番と重なれば、ほかの番が勝つ）。`stopped`・`ended`・`tookMs` の意味は変えない。

- **id**: Discord のチャンネルがあれば `ch:`、無い Claude Code のセッションは `cc:`。Claude Code のチャンネルは今も Web では `ch:` で開く（CC14）ので、取り込み（#341。チャンネルがその場でプロジェクトのセッションに変わる）の後も id は変わらない。（#428: 取り込むと `cc:` の行は消え、新しい話題の `ch:` の行ができる。H3 で直す）`cc:` の話題は、新しい殻では既定で札（列 2 のタブの名前は `term:<sessionId>`。`S.active` と hash は `cc:` のまま）
- **場所の決め方**: セッションは `project_dir`（General の名前なら群 general）／軽いセッション（`project_dir` なし）は `place.dir = null` で群 general／Claude Code は cwd が workspace の直下の名前かその下ならそのプロジェクト（新しい純関数 `projectOf(cwd, workspace)` を `cc/labels.ts` に足す）、外なら群 other「ほかの場所」。#tasks と人格の入口は群 general の末尾に固定（`movable` は理由つきの不可）。右腕（#inbox）は一覧に出さない。
- **並び**: 群はプロジェクト（話題のあるものを上、名前順）→ General → ほかの場所。話題の無いプロジェクトは「ほかのプロジェクト（n）」に畳む。群の中は あなたの番 → 作業中 → 最後の活動の新しい順。完了は群ごとに「完了（n）」に畳み、開くまで返さない（`?done=<group>`）。
- 足した人格のセッションも同じ群に出し、行に人格の名前を添える（今の一覧のバッジと同じ。行に `persona` を持たせる）。
- **mark の unread**: `"unread"` は型にだけあり、返さない（M7）。未読は画面が応答の `reads`（§3.3）と `last` から決める。

### 3.2 「あなたの番」の数え方

**オーナーが答えるまで先へ進まないもの**だけ。数は「あなたの番のある話題の数」1 つ（列 1 の先頭・スマホの下のボタン・ホーム画面のバッジが同じ数）。

| 数える | 元 |
|---|---|
| 許可の要求（保留中） | `cc_permissions` の pending（origin hook・sdk の両方） |
| 質問（AskUserQuestion） | 同じ表の `question_input` のある行（U2 が SDK の質問をここに入れれば、そのまま数に入る） |
| 判断待ち（上の行が無い Claude Code の needs_input） | `cc_sessions.state` |
| 確認の札（/close の確認・付け替えの確認・右腕の cc_send / cc_start の確認） | `sessions.state`・`topic_moves`（§6）・`cc_starts`・`cc_sends` の awaiting_confirm |
| 上限・失敗で止まった話題（state が active。#457 の L1c） | `history` の最後の agent の行（`max_turns`・`failed`。後に owner の行も区切りの行も無い） |

数えない: 返事が来た（未読の点）／待ち・完了の話題／GitHub の赤（「ほか」の数）／リマインダー／中断で止まった話題・待ちに移った止まった話題・区切り（/renew・場所の付け替え）の後の話題（どれも一覧の行の語は残る）／入口・右腕（#inbox）・Claude Code の行の上限・失敗。並びは期限（`expiresAt`）の近い順、無ければ古い順。確認の札で右腕のチャンネルに出ているものは、行の題名を「右腕」として列 1 の「あなたの番」に出す（押すと右腕が開く）。

### 3.3 既読

**サーバーに持つ**（M7 まではブラウザの localStorage で、スマホで読んでも PC で未読のままだった）。M7（#378）の実装の形:

- 表 `topic_reads(channel_id, last_read_id, updated_at)`（v44）。鍵は話題の id から `ch:` を外したチャンネルの ID（`topic_moves` と同じ）。`cc:` の話題は履歴が無いので既読も無い。
- 口は `POST /api/topics/ch:<channelId>/read {lastId}`。大きい方だけを採り、その会話の最新の `history.id` で頭打ちにする（断らない）。履歴が 1 行も無い会話には書かない。対象は Web で開ける会話（`webChannelLookup`）で、ほかは 404。`lastId` が 1 以上の整数でなければ 400。下げる口は無い。
- 画面へは `GET /api/topics` と `GET /api/channels` の応答の先頭の階層に `reads: { [channelId]: lastReadId }`（その応答に出ている会話のうち、行のある物だけ）。ほかの端末の既読は polling で届く（SSE は足さない）。
- 未読 = 最後の行が**返事（agent）**で `last.id > reads[channelId]`（画面の `store.isUnread`。知らせ・区切り・オーナーの発言では付かない）。点は画面が決める（`mark` に unread は出さない）。
- 既読を付けるのは、読んでいる会話（殻の `SA.app.readingChannelIds()`）が描かれたとき・画面が見えるようになったとき・隠れていた列が見えたとき。新しい殻では、スマホで一覧を出している間の列 2 の会話と、重ねた右腕の下の会話は入れない（`shownChannelIds`（polling・音）はそのまま）。
- Discord で読んだことは分からない。Discord に送った発言の行でもサーバーは既読を進めない（未読は最後の行だけで決まるので、結果は同じ）。
- 移行: 画面は、旗 `self-agent-web:seen-sent` が無い間だけ古い鍵 `self-agent-web:seen` を始めの値として読み、サーバーより大きい分を送る。`/api/channels` の一覧に出ている会話の分が全部サーバーに入ったら旗 `"1"` を書き、以後は古い鍵を読まない。古い鍵は消さない（M7b を revert すると移した時点の既読に戻る。消すのは M8b）。M7 の後、画面は localStorage に既読を書かない。

### 3.4 描き方（不具合 1 の根）

一覧は行を key（topic の id）で差し替え、入れ物を作り直さない。スクロール位置・開いた群・フォーカスを保つ。polling は今の間隔のまま（あなたの番があるときだけ 10 秒）。SSE は足さない。

K3 から一覧は部品が描く（`topics.js` は状態を持って入口 `c-app.js` に渡すだけ。DOM を作るのは Preact）。`docs/plan/web-ui-components.md` を見る。

## 4. 右腕

**実体**: 既定の人格の #inbox（軽いモード・今の入れ替えの仕組み・今のツール）。新しい会話の型・プロセス・モデルは足さない。

**「サブエージェントは使わない」に当たらない理由**: 右腕が渡す先は別のチャンネルの別のセッションで、履歴が見え、オーナーが直接話せる。右腕は結果を待たない・受け取らない（知るのは `topic_list` の状態だけ）。右腕の文脈に担当の作業は流れ込まない。今の `session_open` と同じ線の上にある。

| 足すもの | 中身 |
|---|---|
| `session_open` に `project`（任意）と `text`（任意） | `project` が workspace の一覧にあればそのプロジェクトのセッション、無い・省略なら General（§5）。`text` があれば作った後に `submitText` と同じ経路で最初の 1 ターンを始める（発言の出どころは「右腕から」と仕切りに残す）。返す値にチャンネルの ID を含め、右腕は返事に `<#ID>` を書く → Web が札に描く |
| `topic_list` | §3.1 と同じ結果を短い行で（30 件まで。あなたの番 → 作業中 → 新しい順）。「いま動いてるのは？」に答える元 |
| `topic_move` | `{topic, place}`。**確認の札 [変える][このまま] を出すだけ**（§6）。#inbox からは任意の話題、セッションの中からは自分の話題だけ |
| システムプロンプトの数行 | 「頼まれごとは、場所が分かればそのプロジェクトの担当に、分からなければ General に渡す。迷ったら訊かずに General で始め、後で場所を変えられると添える。一覧を訊かれたら topic_list」 |

- **キャッシュの規則**: ツールの集合は全セッション共通のまま（場面で使えないときは今と同じく処理側が `not_available` を返す）。ツールの定義 3 つとシステムプロンプトの変更は **段 M6 のうち 1 PR（M6f）・1 回の再起動**に入れる（全セッションの次のターンで 1 回外れる。CLAUDE.md の規則に 1 行足す）。プロジェクトのセッションも同じ MCP サーバーのツールを持つ（確認: `agent/project-profile.ts` の `allowedTools`）ので、足した定義はそこにも見える。`session_open` は今と同じく #inbox・人格の入口の外では `not_available`、`topic_move` は自分の話題だけ。
- **歯止め**: `session_open` の「15 分の間隔」をやめ、「1 ターンに 1 件・1 日の上限（今の `autoSessionPerDay`）」にする（続けて 2 つ頼むのは普通の使い方）。予約した依頼からは今と同じく不可。
- **確認のボタン（推薦）**: 新しい話題を始めるのは**確認なし**（戻せる。中の危ない作業は担当の許可のカードが止める）。`cc_send`・`cc_start` は**確認を残す**（端末のペインに貼るので取り消せない）。付け替えは確認の札。既にある話題への代筆（右腕が別の話題に送る）は作らない: 右腕は札で案内し、オーナーがそこに打つ。
- **Web の右腕の枠**: 列 3 は #inbox の会話そのもの（今の `chat.js`）。見ている話題があるとき、右腕への発言の先頭に「（いま見ている話題: <題名>）」を 1 行添える（Web だけ。履歴にもその形で残る）。
- **実装で足した所（#369 の M6）**:
  - `topic_move` の確認の札 [変える][このまま] は、**場所が変わる話題のチャンネル**に出す（右腕の #inbox ではない）。Web では、その話題の会話のタブの末尾に同じ確認のカードを出す（`/api/channels/<id>/turns` の `channel.moveProposal` だけを見る。`/api/topics` の `turn` は同じ話題に別の確認があると古い方 1 つだけなので使わない。周期の読み直しで `moveProposal` が変われば、行が増えなくても描き直す）。答えは `POST /api/topics/moves/<id>/accept`・`/keep`（Discord のボタンと同じ処理。M6g）。
  - `topic_list` の行の中身（`app/topics.ts` の `topicListRows`）: 対象は、入口でなく完了でない話題 + 入口（#tasks・#<NAME>）のうち あなたの番・作業中 の物 + あなたの番のある #inbox。行は `kind`（`session`・`claude_code`）・題名・場所・状態・あなたの番の要約・時刻・`channel_id` だけ（最後の発言の本文・sessionId・cwd・link は入れない）。並びは あなたの番 → 作業中 → 残り、同じ中は新しい順で 30 件まで（切った残りの数は `more`）。`counts.your_turn` は `/api/topics` の `turns` から上限・失敗で止まった番の話題（`topic_list` では `stopped` の行。#457 の L1c）の数を引いた数、`counts.running` は群の running の和と同じ。`counts.total` は対象の数（30 件に切る前）。Web UI が無効なら `disabled`。
  - #457 の L1a: `state` に `stopped`・`queued` を足す（決め方は あなたの番 → 作業中 → 順番待ち → 止まった → 待ち・進行中。並びは あなたの番 → 止まった → 作業中 → 順番待ち → 残り）。`queued` は 発言を積んだが、まだ始まっていない（handler が数える。/close・/renew・場所の付け替えの最中や返信の投稿中は入らない）。実行中・完了なら false。行に `ended`（最後のターンの outcome）・`took_min`（分。1 以上に丸める）・`by_right_hand: true` を値が在るときだけ足し（`ended`・`took_min` は作業中・順番待ちの行には付けない。前のターンの値なので）、`counts` に `queued`・`stopped` を足す。ツールの名前・説明の文・入力の形は変えない（説明の文の「オーナーの番 → 作業中 → 新しい順」は古いまま。文を合わせるのは、ツールとシステムプロンプトをまとめて変える段 L4）。
  - 人格の入口（#<NAME>）から始める話題は、今までどおりその人格の**軽いセッション**（プロジェクトのセッションは既定の人格だけ。`project` は見ない）。
  - #inbox で「ページを作って」と頼まれたら、右腕は **`/new` を案内する**（右腕は軽いセッションを作らない。オーナーが決めた）。
  - 1 日の上限（`SELF_AGENT_AUTO_SESSION_PER_DAY`）の既定は 3 のまま（オーナーが決めた）。

## 5. General

### 5.1 置き場所

`SELF_AGENT_WORKSPACE_DIR` の直下に 1 つ。名前は新しい変数 `SELF_AGENT_GENERAL_DIR`（既定 `General`）。無ければ起動時に作る（workspace が無い・`SELF_AGENT_CC` が無効なら作らない）。理由: `projectDir()` の検査と秘密の守り（F9）を 1 行も変えずに使える・端末の Claude Code からも同じ場所として開ける・付け替えの相手として他のプロジェクトと同じ扱いになる。`listProjects()` の一覧からは除き、群 general として出す。

### 5.2 軽いモードとの関係

| 案 | 中身 | 決定 6 | 当たる所 | 実装 | 評価 |
|---|---|---|---|---|---|
| G1 | 場所なしを全部 General のプロジェクトのセッションにし、軽いモードを畳む | ◎ | unify の決定 4（軽いモードは残す）に反する。ページ作り（project_open）・人格・予約した依頼が動かなくなる | L | ✗ |
| G2 | 画面で「General」の群に並べるだけ（中身は軽いモードのまま） | △（General ディレクトリで進めていない） | なし | S | △ |
| **G3** | **右腕と Web の [+] から始める場所なしの話題だけ General のプロジェクトのセッション。軽いモードは畳まない** | ○ | なし（決定 4 を保つ） | M | **◎** |

**決定: G3。** #inbox（右腕）・#tasks・人格の入口・予約した依頼・Discord の `/new`（project 省略）は軽いモードのまま。既にある軽いセッションは群 general に同じ行の形で並び、見出しは「場所 なし」。General にも他のプロジェクトにも付け替えられる。`SELF_AGENT_CC` が無効・`unify-setup` の link が無いときは、今までどおり軽いセッションを作る（General は「場所 なし」と同じ見え方）。

### 5.3 始める口

`session-ops.ts` に `startTopic({title, place, text, by})`（`createTopicSession` → 仕切り → 最初のターン）を足し、右腕の `session_open` と `POST /api/topics {title, place, text, model?}`（群の [+]。知らない model は 400 `invalid_model`）が同じ本体を呼ぶ。題名は省けば `text` の先頭から作る。

実装で決めた所（M4。#360）:

- 場所の書き方は群の key と同じ（`"general"` か `"p:<名前>"`）。`general` という名前のプロジェクトと取り違えないため。`"p:<General の名前>"` は `"general"` と同じに読む
- General を作るのは、起動時（`SELF_AGENT_CC=1` で共有の link が済んでいるときだけ。§5.1 は link を条件にしていないが、使えないうちはワークスペースに物を作らない）と、`startTopic` が General で始めるたび。ターンのたびには確かめない
- 選べるモデルの一覧は `GET /api/models`（#451 の PR-3 のサーバー側。`web/routes/models.ts`）: `{ models: [{ key, label, engine: "claude" }], defaultLabel, places: { [place]: key } }`。`models` は `agent/models.ts` の一覧の順、`key` を `POST /api/topics` の `model` に渡す。`defaultLabel` は全体の既定（`SELF_AGENT_MODEL`）の画面の字（一覧に無い ID は ID のまま）。`places` は場所（群の key と同じ形）→ place_settings の既定の key で、一覧の key が置かれた場所だけ（無い場所は全体の既定）。`engine` は #530 の AG7 で `antigravity` の行が増える
- 場所の担当（#451 の PR-4。`web/routes/place-settings.ts`）: `GET /api/places/<place>/settings` → `{ place, label, model, updatedAt }`（`label` は担当の表示名・`model` は一覧の key。無ければどちらも `null`、行が無ければ `updatedAt` も `null`）。`PUT` は body `{ label: string | null, model: string | null }`（両方要る）で place_settings を置き換え、同じ形で返す。`place` は群の key と同じ形（`other` は 404、`p:<General の名前>` は `general`）。表示名は制御文字を空白にして前後を除き、空なら `null`、20 字（コードポイント）を超えたら 400 `label_too_long`。`model` は一覧の key だけ（知らない key・空文字は 400 `invalid_model`、`null` は全体の既定）。形が違えば 400 `bad_request`。PUT は POST と同じ CSRF の 3 条件と停止中の 503。既定は次に始めた話題から効く（進行中の `sessions.model` は変えない）。表示名は `GET /api/topics` の行の `assignee`（既定の人格の話題で、その群に表示名が在る時だけ。ほかは `null`）
- 話題のモデルを変えるのは `POST /api/topics/ch:<id>/model`（#451 の PR-5。`web/routes/sessions.ts`。`/renew model:` と同じ `renewChannel`）: body `{ model: key }`（文字列でなければ 400 `bad_request`、一覧に無ければ 400 `invalid_model`）。受け付けたら 202 `{ accepted: true, model: key }` で、要約の後に区切りの行と、結果の文を持ち主の Bot で Discord に出す。断るのは 404（無い・Claude Code のチャンネル）・409 `closed`・`not_session`（#inbox・#tasks・#<NAME>）・`persona`（足した人格の話題）・`same_model`（今と同じモデル）・`busy`（実行中・順番待ち）。要約に失敗した時の知らせと Discord への文は「要約に失敗しました。モデルは変えていません。もう一度押してください」。今のモデルは `GET /api/channels/<id>/turns` の `channel.model`（セッションだけ。`{ key, label }`、key は一覧に無い ID なら null。全体の既定に従うなら null）
- 群の [+] は General とプロジェクトの群の見出しに常に出す（`SELF_AGENT_CC` が無効でも隠さない）。使えないことはダイアログの 1 行で知らせ、判定はサーバーがする

### 5.4 費用

外部サービスなし（0 円）。General の話題は preset のシステムプロンプトと CLI の既定のツールで動くので、軽いセッションより 1 ターンの入力が増える（**未確認**。unify の U0 では CLAUDE.md の大きいリポジトリで約 250k。General は CLAUDE.md を置かないので小さいはず = 推測）。M4 の受け入れで `npm run usage` の値を 2 ターン分だけ見る（利用枠を使うのでオーナーの許可で）。

## 6. プロジェクトの付け替え

### 6.1 何が難しいか

F1・F2 と §1.2 のとおり、場所を変えると (a) 記録を探す場所が変わる、(b) `snapshot: true` の会話は古い場所を書いたシステムプロンプトを送り続ける、(c) 軽い ↔ プロジェクトはプロンプトの型とツールの集合ごと変わる。何もしなければ F3 で会話が黙って消える。

### 6.2 案の比較

| 案 | 中身 | 会話の中身 | 確かさ | 新しい場所の正しさ | 実装 / 運用 | 評価 |
|---|---|---|---|---|---|---|
| A | 記録を新しい場所の名前へ写し、同じ session_id で resume | ◎ 逐語 | △ 未確認が 3 つ（§1.3）。軽い ↔ プロジェクトは別の手当てが要る | ✗ 記録したシステムプロンプトに古い cwd が残り、前の場所を触る恐れ | M / 記録が 2 か所に残る | △ |
| **B** | **要点の書き付けを作り、新しい場所の新しい SDK セッションで続ける（/renew の流用）** | ○ 要点（画面の履歴は全部残る） | ◎ 今ある仕組み（F4）だけ | ◎ 新しい場所の CLAUDE.md・skills・cwd で始まる。どの向きも同じ手順 | S〜M / 要約の 1 ターン分のトークン | **◎** |
| C | `forkSession` で分けて新しい場所へ | ◎ | △ A と同じ未確認 | ✗ A と同じ | M / 記録が 2 つ | ✗ |

**決定（推薦）: B で始める。** A は §6.4 の probe で確かめられたら、同じ入口の裏で「逐語で続ける」に差し替えられる（画面・API は変わらない）。モックの文「ここまでの会話を持ったまま、作業する場所だけが変わります」は、B では言い過ぎなので「**会話の記録はこのまま残り、担当には要点を引き継ぎます。あとで戻せます**」にする（未決 1）。

### 6.3 手順（B）

1. 入口: 見出しの「場所 ∨」（`POST /api/topics/<id>/place {place}`）・Discord の `/move place:<名前>`・右腕か担当の `topic_move`（確認の札 → [変える]）。選べるのは General とプロジェクトの一覧だけ（「場所 なし」に戻す口は作らない）。
2. 断るとき（理由の文を出す）: 実行中・許可待ち・/close の途中／足した人格のセッション／端末の Claude Code のセッション（「取り込んでから変えられます」。#341 の後）／同じ場所／一覧に無い名前。
3. そのチャンネルの待ち行列で直列に: **今の場所の runner で要約のターン**（/renew と同じ制限 = 書く・動かすツールを外す。書き付けは 4,000 字まで。「決めたこと・途中の作業・触ったファイル・次にすること」）→ `sessions.project_dir` を更新し `permission_mode` を default に戻す → SDK セッションを捨てる → seed を置く（見出しは今の `RENEWED_SEED_HEADER` のまま。本文の先頭に「作業する場所は <新> に変わりました（前は <旧>）」の 1 行。**システムプロンプトは変えない**）→ 履歴に仕切り「場所を <旧> から <新> に変えました」→ Discord の topic を書き換える（F11）。
4. 要約のターンが失敗したら何も変えない（場所も会話も元のまま。知らせを 1 行）。場所を変える書き込み（`project_dir`・SDK セッション・seed・要約・`topic_moves` の done）は 1 つのトランザクションにし、半端な状態を作らない。途中で落ちて `running` の行が残っていれば、それは「変える前に落ちた」だけなので、起動時に `failed` にして履歴に「場所の付け替えが途中で止まりました。場所は変わっていません。もう一度試してください」を 1 行書く。流し直しはしない（要点のターンを勝手にもう一度走らせない）（#364。初めの「取り消し・流し直し」から変えた）。
5. 戻す: 同じ手順をもう一度（直前の場所を `topic_moves` に持ち、札に [戻す]）。前の SDK セッションへは戻らない。
6. ファイルは動かさない（前の場所で作ったブランチ・変更はそこに残る。仕切りの下に 1 行で知らせる）。軽いセッションが project_open で作ったページも元の置き場に残る。

DB: `topic_moves(id, channel_id, from_dir, to_dir, state: proposed | running | done | cancelled | failed, by, note, created_at, done_at)`。番号はマージのときの空きで決める（§13）。

実装で足した・違えた所（#364）:

- 会話の記録がもう無い（`No conversation found`）ときは、断らずに要点なしで進める。SDK セッションを捨て、seed は resume の復旧と同じ seed（前の /renew の要約 → /close の要約 → 題名）の末尾に空行を挟んで場所の 2 行（断ると、その話題は二度と付け替えられない）
- seed の形: 1 行目は `RENEWED_SEED_HEADER`、2〜3 行目が場所の 2 行「作業する場所は <新> に変わりました（前は <旧>）。」「ファイルは動かしていません。前の場所のファイルは前の場所にあります。」、4 行目から要点（空なら「題名: <題名>」）。上の 3 の「本文の先頭に 1 行」は「見出しの直後」と読む（見出しを先頭にしないとシステムプロンプトの説明と合わない）
- `topic_moves` の `by` は `web`・`discord`・`right_hand`。`state` の `proposed`・`cancelled` と `by` の `right_hand` は M5 では使わないが、最初から CHECK に入れる（SQLite は CHECK を後から変えられず、M6 で表を作り直さないため）
- 確認の文の「あとで戻せます」は、今の場所が「なし」のときは「場所なしには戻せません」にする（なしに戻す口が無いため）
- 今の場所のディレクトリがもう使えない（消えた・改名された・直下でなくなった）ときは、要点のターンを走らせず、記録が無いときと同じく要点なしで進める（走らせても必ず失敗し、その話題は二度と付け替えられない）
- 上の 2 の「実行中」は、実行中のターンに加えて、同じチャンネルの発言が枠待ち・前のジョブ待ちでキューにいる間も含める（`KeyedSerialQueue.has`）。付け替えがもうキューにいれば、busy より先に「場所を変えています」（moving）で断る。行き先が General で今もう General なら、General のディレクトリを作る前に同じ場所で断る
- 受け付けたら、最初の await の前にキューへ積んでから受け付けの知らせ（Web の応答・Discord の defer）を待つ。その間に届いた発言は付け替えの後に走る。知らせが失敗しても付け替えは続ける（積んだものは取り消せない）

右腕の確認（#369 の M6c〜M6g）:

- v43: `topic_moves` に `message_id`（確認の札の投稿）と、`state = 'proposed'` の部分一意索引（1 つの話題に答えていない確認は 1 つ。あるうちにもう 1 度頼まれたら `already_proposed`）。
- proposed の流れ: `topic_move` → `checkMovable` → proposed の行（`by` は `right_hand`）→ その話題のチャンネルに札（[変える][このまま]）→ `message_id`。[変える]（Discord・Web）で `moveTopic` の `proposalId`（proposed → running → done / failed）。[このまま]・10 分の期限・待っても通らない断り（`same_place`・`closed`・`not_session`・`invalid_project`・`persona`）で cancelled、待てば通る断り（`busy`・`moving`・`closing`・`cc_disabled`・`unify_not_ready`）は proposed のまま札を残す。出すときは実行中かを見ない（押したときに見る）。60 秒ごとと起動のときに期限切れを片付け、札を「期限が切れました」に書き換える。proposed の行は再起動で消さない（10 分の中なら再起動の後も押せる）。
- 上の 5 の [戻す] の専用のボタンは作らない。戻すのは同じ口（`/move`・Web の「場所 ∨」・「戻して」と頼む → `topic_move`）で行う。

### 6.4 未確認の確かめ方（A に進むとき。利用枠を使うのでオーナーの許可で 1 回だけ）

取り込みの probe と同じやり方: 一時の `CLAUDE_CONFIG_DIR` と一時のディレクトリ 2 つ（P・Q）で、(1) P で 1 ターン → 記録を Q の名前の場所へ写して cwd Q で resume できるか、(2) そのとき「今の作業ディレクトリは？」に何と答え、Write がどちらに書くか、(3) 軽いモードの形（custom・`snapshot: false`）で始めた記録を preset・`snapshot: true` で resume できるか。3 つとも通り、(2) が新しい場所なら A を足す。

## 7. Discord 側

**Web だけ組み直す。** Discord は 1 チャンネル = 1 セッション・状態のカテゴリ（進行中・待ち・完了・Claude Code）のまま。足すのは `/move`（§6.3）、確認の札のボタン、topic の書き換えだけ。

困ること（受け入れる）: (1) 地図が 2 つになる（Web はプロジェクトで束ね、Discord は状態で束ねる）。topic に場所を書くので、Discord でも場所は分かる。(2) Discord には「あなたの番」の一覧が無い（今と同じ。許可・質問はそのチャンネルに出て通知で気づく）。(3) Discord の右腕は #inbox そのもの（札は `<#ID>` のリンク）。(4) Discord の `/new`（project 省略）は軽いモードのまま（未決 2）。プロジェクトごとのカテゴリへの組み替えは、チャンネルの移動が多く、状態のカテゴリ（/wait・/close）と両立しないので行わない。

## 8. 見る物（列 2 の切り替え）

- **今ある物で始める（M2）**: 会話／端末（Claude Code のセッションの画面の写し。あるときだけ）（#428: 端末の行は札が既定になり（H3）、［端末］は X2 で消す）。会話の中の手順・許可と質問のカード・/close の下書き・GitHub の通知の札は今の描画のまま。
- **後の段（M9）**: 「変更 n」の切り替えと、会話の中の変更の札（`src/login.ts +12 −3` → [変更を見る]）。モックにはあるが、最初の段には入れない（図からも外した）。
- M9 で要る API: `GET /api/topics/<id>/changes`（`git status --porcelain` と `diff --numstat`）と `GET /api/topics/<id>/diff?path=`（1 ファイル。上限つき）。対象はプロジェクトのセッションと、cwd がプロジェクトの中の Claude Code のセッション。
- 危ない点と守り: 秘密のファイル（`agent/project-profile.ts` の秘密の守りと同じ線。`.env*` などは名前だけ出して中身は出さない）／パスは git の出した一覧にあるものだけ・symlink をたどらない／git の設定からの実行（fsmonitor・ext-diff・textconv・pager を引数と環境で切る。シェルを通さず固定の引数）／大きさ（1 ファイル 200 KB・一覧 500 件で切る）／読み取りだけ（index も書かない: `GIT_OPTIONAL_LOCKS=0`）。

## 9. 不具合 4 件

| # | 症状 | 場所（確認。main） | 直す段 |
|---|---|---|---|
| 1 | 一覧が更新のたびに先頭へ戻る | `sidebar.js` が `.sb-body` を毎回作り直す（スクロール位置を持っていない） | M0（位置を保つ）。根は M2（§3.4） |
| 2 | プロジェクトのセッションの許可待ちが一覧に出ない・数に入らない | `sidebar.js` の行が `ch.permission` を見ない。数は `api.js` の `ccNeedsInputCount`（Claude Code だけ） | M0（行の印と数）。根は M1（§3.2） |
| 3 | 実行中のとき、対応待ちの数が隠れる | `app.css` の `.act-btn.is-running .act-count`。GUIDELINES §4 の決まりどおりの動き | M0（決まりごと変える。数は常に出し、実行中は輪を添える） |
| 4 | Claude Code のチャンネルで送った直後に何も出ない | `chat.js` が kind cc では仮の行も実行中の行も出さない | M0（積んだ・届けた・動いているの 3 つの行） |

M0 は今の画面のまま直す 1 PR（同じ「待ちの見え方」の論点）。新しい殻を待たせない。

## 10. 決まりの変更（どの節をどう変えるか）

| 文書・節 | 変えること |
|---|---|
| GUIDELINES §1・§11 の決定 1 | 手本を「VS Code 風の密度」から「メッセンジャー」へ。性格 A「夜勤の計器盤」・色・型・署名の仕草は残す |
| GUIDELINES §4 | 幅の段の中身（3 列 = 一覧・会話・右腕。引っ込める順）／下のタブ固定 4 つ → 「一覧・右腕に頼む・ほか」／「実行中は数の位置にスピナー」をやめる（§9 の 3） |
| GUIDELINES §5 | 一覧の行に 2 行の形（あなたの番の行: 題名 + 種類・経った時間）を足す／札 = 1 行の帯（題名・場所・状態・[開く]）／「タブの中のタブ」の禁止に、列 2 の「会話・端末・変更」の切り替えを例外として書く／バッジは「あなたの番」の数 1 種類 |
| GUIDELINES §7（言葉） | 「待つ」の言い分けを 3 つに（あなたの番・作業中・それ以外）。話題・場所・担当・右腕を足す。「セッション」「Claude Code を起動」は画面の言葉から外す |
| GUIDELINES §11 の決定 8 | 殻の形（アクティビティ・サイドバー・タブ・パネル）の決定を置き換える |
| web-ui.md §0・§3.1・§3.2 | 構成と殻（タブ・Alt+1〜9・localStorage の tabs・パネル）を新しい殻の説明に。探す（今のパレット）は残す |
| web-ui.md §3.4・§4.4・§11 | API の表に `/api/topics` 系／既読はサーバー／manifest の `start_url` は変えない（`/` のまま） |
| web-ui-polish.md §5 | 「描画の 2 系統は作らない」に、M2〜M8 の間だけ入口が 2 つある例外を書く |
| unify.md §6（U5） | 「session_open の project」を M6 に前倒ししたと書く。決定 4（軽いモードは残す）は変えない（M6f で済み） |
| CLAUDE.md・environment.md・directory-structure.md | 概要に 1 行・キャッシュの規則に M6 の 1 行／`SELF_AGENT_GENERAL_DIR`／新しいファイル |

文書の書き換えは、決まりが実際に変わる段（M0 は §4 の 1 行、ほかは M8）の PR に入れる。

## 11. 段階分け（1 段 = 1 PR。上から順）

| 段 | 内容 | 大きさ | 使えるようになること | 戻し方 |
|---|---|---|---|---|
| M0 | 不具合 4 件（§9） | S | 今の画面で、許可待ちが見え、一覧が飛ばない | revert |
| M1 | データの口 `GET /api/topics`（§3.1・§3.2。サーバーだけ） | M | なし（curl で見える） | revert |
| M2 | 新しい殻を並べて置く（列 1・列 2。スマホは一覧 → 会話） | L | `/static/v3.html` で新しい画面。`/` は今のまま | ファイルを消すだけ |
| M3 | 右腕の枠（列 3・スマホのシート・札の描画） | M〜L | 右腕が常に横にいる（中身は今の #inbox） | revert |
| M4（済） | General と始める口（§5。`startTopic`・`POST /api/topics`・[+]） | M | 場所を決めずに始められる | revert（作った話題は残る） |
| M5（済） | 付け替え（§6。本体・`topic_moves`・API・「場所 ∨」・`/move`） | M | 場所を変えられる | revert（表は残してよい） |
| M6（済。M6a〜M6g） | 右腕のツール（§4。3 つ + システムプロンプト。定義とシステムプロンプトは 1 PR（M6f）。**キャッシュが 1 回外れる**）と確認の札（Discord のボタン・Web のカード） | M | 右腕が渡す・一覧に答える・付け替えを持ちかける | revert（もう 1 回外れる） |
| M7（済。M7a・M7b） | 既読をサーバーに（§3.3） | S | スマホと PC で未読が揃う | M7b は revert。M7a は戻さない（DB が v44） |
| M8-0（済） | 新しい殻の直し 3 つ（popstate の順・スマホのナレッジ・設定のキーの表。#381） | S | 切り替えの前に新しい殻のスマホで困らない | revert |
| M8（済） | 切り替え（`/` を新しい殻に。古い殻は `/static/classic.html` に 1 段残す）と文書（§10） | S | 新しい画面が既定 | html の入れ替えを戻す |
| M8b（済。#542・#544。使わなくなった CSS は残した: `web-ui-home.md` の Z） | 古い殻を消す（`classic.html`・`sidebar.js`・`workbench.js`・使わなくなった CSS・localStorage の `self-agent-web:seen`・`seen-sent`、`views.js` の `isV3Shell` の分岐と設定の `shellLink`。§15 の M8 の「M8b の前に決める物」を先に片付ける） | M | なし | revert |
| M9 | 見る物「変更」（§8） | L | 会話の横で変更を読める | revert |

**切り替え方の推薦**: env の旗（サーバーで出し分け）ではなく、**入口の html を並べて置く**（F10。`/static/v3.html`）。再起動も設定も要らず、オーナーがスマホと PC で両方を見比べられ、各段を単独で戻せる。一気に替えるのは、M2〜M7 が 1 つの大きい PR になりレビューできないので採らない。

各段の見当（実装の担当にそのまま渡す粒度は、段ごとの issue に書く）:

- **M0**: `web/static/sidebar.js`・`api.js`・`chat.js`・`app.css`、GUIDELINES §4 の 1 行。テスト: 今ある `test/web-*.test.ts` に、数え方（SDK の許可を含む）と行の印。実機: スマホで一覧を下まで送ってから 60 秒待つ・プロジェクトのセッションで許可を出させる・Claude Code のチャンネルで送る。
- **M1**: `src/app/topics.ts`（純関数: 行の形・場所・印・数・並び）、`src/cc/labels.ts`（`projectOf`）、`src/web/routes/topics.ts`、`web/server.ts` の配線。テスト: 3 種類が 1 つの形になる／あなたの番の表の各行／workspace の外の cwd／人格／500 件。実機: `curl` で数と今の画面が合う。
- **M2**: `web/static/v3.html`・`shell.js`（`SA.app` と同じ名前の関数を持つ新しい殻。`chat.js`・`views.js` は変えずに載せる）・`topics.js`（列 1）・`shell.css`（色・型のトークンは `app.css` から分けて共有）。テスト: 一覧の差し替えで位置が動かない／印の優先／キーボードの移動。実機（スマホ・PC）: 一覧 → 会話 → 戻る・許可に答える・PWA のホーム画面から開く・ライトとダーク。
- **M3**: `chat.js` を 1 画面に 2 つ描けるようにする（今は 1 つの前提 = **この段のリスク**。入れ物と状態を引数に取る形へ）、`shell.js`、札（返事の中の `<#ID>` を `/api/topics` の行で描く）。実機: 列 2 で担当が動いている間に右腕へ訊く・スマホのシートを開いたまま回転。
- **M4**: `config.ts`（変数）、起動時の作成、`session-ops.ts`（`startTopic`）、`web/routes/topics.ts`（POST）、`cc/starter.ts`（一覧から General を除く）。テスト: 名前の検査・無いときの作成・link が無いときの軽いモードへのフォールバック。実機: [+] から始めて 2 ターン・`npm run usage` で重さを見る。
- **M5**: `src/app/topic-move.ts`（本体）、`store/topic-moves.ts` と `db.ts`、`web/routes/topics.ts`、`app/commands/`（`/move`）、`session-ops.ts`（topic）。テスト（偽 Runner）: 軽い → プロジェクト・プロジェクト → プロジェクト・戻す／断る理由の各行／要約の失敗で何も変わらない／途中で落ちた後の起動。実機: 付け替えた後に「今の作業ディレクトリは？」・前の場所のファイルが変わっていない。
- **M6**: `agent/tools.ts`・`app/session-open.ts`・`agent/system-prompt.ts`・CLAUDE.md。テスト: project の取り違え（一覧に無い名前 → General）・1 ターン 1 件・1 日の上限・予約した依頼から不可・`topic_move` は札だけ。実機: 「self-agent でログインの不具合を見て」→ 札 → 開く。再起動の後に `npm run usage` でキャッシュが 1 回だけ外れたことを見る。
- **M7**: `store/topic-reads.ts`・`db.ts`・`web/routes/topics.ts`・`api.js`。テスト: 大きい方だけ採る・オーナーの発言で未読にならない。実機: スマホで読む → PC で点が消える。
- **M8・M8b**: `index.html` の入れ替え・`manifest.webmanifest`・文書（§10）／古いファイルの削除と、消したファイルを指すテストの整理。実機: ホーム画面の PWA が新しい殻で開く・古い殻の URL が開ける（M8）。
- **M9**: `src/app/git-view.ts`（固定の引数の git）、`web/routes/topics.ts`、`views.js` か新しい `changes.js`。テスト: §8 の守りの各行（秘密・symlink・設定からの実行・上限）。

## 12. 受け入れ条件（全体）

- 開いて 1 画面目に、あなたの番の数と、その話題の題名・種類・経った時間が出る（PC・スマホ）。数は、Claude Code の許可・プロジェクトのセッションの許可・質問・確認の札を同じに数える。
- 一覧は polling で更新されてもスクロール位置・開いた群が変わらない。
- 話題を始める・送るまでに、種類（セッション / Claude Code）を選ぶ画面が 1 つも出ない。
- 右腕に「<プロジェクト> で <用件>」と頼むと、そのプロジェクトの話題ができ、最初のターンが始まり、右腕の会話に札が出る。場所が分からない用件は General で始まる。
- 右腕に「いま動いてるのは？」と訊くと、`/api/topics` と同じ件数を答える。
- 付け替えの後、次のターンは新しい場所の cwd で動き、会話の画面には前の履歴と仕切りが残る。要約に失敗したときは場所も会話も変わらない。実行中・許可待ちの話題は付け替えを断る。
- 軽いモード（#inbox・#tasks・今までのセッション）の Options は変わらない。キャッシュが外れるのは M6 の再起動の 1 回だけ（`npm run usage` で見る）。
- `npm run check`・`npm test` が通る。新しい変数は `docs/environment.md` にある。設計・コード・ログに ID・パス・本文が出ない。

## 13. 既存の設計・進行中の PR と当たる所

| 相手 | 当たる所 | 扱い |
|---|---|---|
| unify（U2〜U5） | U5 の「session_open の project」を M6 が先に行う／§5.2 の「#inbox の判断でディレクトリを開くのは名前の取り違えがある」 | 取り違えは「一覧に無ければ General」「後から付け替え」で受ける。決定 4（軽いモードは残す）は保つ。U2 の質問は `cc_permissions` に入れば M1 がそのまま数える。U3（projects の link）は §6 の A を考えるときの前提になる |
| 取り込み #342〜#348（未マージ） | DB v42／Web の [取り込む] は `chat.js`・`views.js` 側／cc のチャンネルがプロジェクトのセッションに変わる | 行の id（`ch:`）は変わらないので合う。[取り込む] は殻を替えても残る。（#428: 取り込み先は新しいチャンネルになり、`cc:` の行が消えて `ch:` の行ができる。古い殻に作った [取り込む] は運ばず、新しい殻で作り直す。`docs/plan/terminal-handover.md` §3.4）付け替えの「端末のセッションは不可」は、取り込みの後は「取り込んでから」の案内にする。M5・M7 の番号は、マージのときの空きで決める |
| 進行状況 #338（未マージ） | DB v42（取り込みと同じ番号）／アクティビティ「進行状況」は古い殻の部品／「オーナーの対応待ち」という言葉 | 画面は M8 で「ほか」へ移す。`/api/board` はプロジェクトの群の見出しの補足に使える。「オーナーの対応待ち」（プロジェクトの単位）と「あなたの番」（話題の単位・止まっているものだけ）は意味が違うので、#338 側の言葉を変えるか担当と決める |
| web-ui-polish §5 | 「殻は 1 つ」 | M2〜M8 の間だけ 2 つ（§10） |
| 音（sound.js） | `SA.app` を呼ぶ | 新しい殻が同じ名前の関数を持つので変えない |
| 終わった Claude Code を Web から続ける | 取り込み T5 と同じ場所 | この設計の範囲外（#341 の後） |

## 14. リスク

1. **M3 の `chat.js`（1 画面に会話 1 つの前提）**: 直す量が読めない。M3 の最初に前提の数を数え、大きければ「列 3 は右腕専用の小さい描画」に倒す（その判断は実装の担当がレビューに出す）。
2. **B の要約の質**: 長い作業の途中で付け替えると細部が落ちる。画面の履歴は残るが、読めるのはオーナーだけで、新しい担当は読めない。書き付けの上限 4,000 字と、付け替えの札の注意の 1 行で受ける。足りなければ §6.4 の A。
3. **右腕の取り違え**: 違うプロジェクトで始める。確認なしにした代わり、札に場所を必ず出し、付け替えを 2 タップにする。
4. **General の重さ**: §5.4。重ければ、General だけ `settingSources` を絞る（別の段）。
5. **入口が 2 つある期間**: M2〜M8 の間、直しを両方に入れる手間。期間を短くする（M2 から M8 までを続けて積む）。

## 15. 決定事項と未決

**決定（オーナー。#349）**: メッセンジャー型にする／種類を選ばせない／自分の番を一目で／プロジェクトの担当と右腕（画面では 1 人）／場所なしは General・付け替えは自由／不具合 4 件は一緒に直す／画面は案 D。

**決定（この設計）**: 一覧は `/api/topics` 1 本／あなたの番は止まるものだけ／既読はサーバー／右腕 = #inbox／General は G3／付け替えは B から／Discord は組み直さない／並べて置いて M8 で入れ替え／見る物の「変更」は M9。

**未決の扱い（2026-11-14）**: オーナーは 5 件を 1 つずつは決めておらず、「よさそうなら実装を進めて」と任せた。下の表は**推薦どおりで進める**。異論が出たら、その段の前に変える（1・3・4 は M4〜M6 まで、2 は M4 の値を見てから、5 の利用枠を使う確かめは行う前にもう一度訊く）。

| # | 未決 | 推薦 | 決める人 |
|---|---|---|---|
| 1 | 付け替えを B（要点を引き継いで新しい会話）で始め、モックの文を「会話の記録はこのまま残り、担当には要点を引き継ぎます」に直してよいか | よい。確実で、どの向きも同じ手順。逐語（A）は probe の後に裏で差し替えられる | オーナー |
| 2 | Discord の `/new`（project 省略）も General にするか | 今はしない。ページ作り（project_open）が軽いモードにしか無く、General の重さも測っていない。M4 の値を見てから | オーナー |
| 3 | 右腕が話題を始めるときの確認 | 確認なし（1 ターン 1 件・1 日の上限）。端末に貼る cc_send・cc_start は確認を残す | オーナー |
| 4 | General のディレクトリの名前（workspace の直下に Bot が作る） | `General`（オーナーの言葉のまま。変数で変えられる） | オーナー |
| 5 | 利用枠を使う確かめ（M4 の General の 2 ターン・§6.4 の probe 3 ターン）をしてよいか | M4 の 2 ターンは行う。§6.4 は B で困ってから | オーナー |

**M6 の実装で決めたこと（#369。「違」は設計と違える所、「補」は設計が決めていない所）**:

- 補: `session_open` の結果から `cooldown` を消し、`created` に `place`（"General"・プロジェクトの名前・"なし"）・`turn`（started・none・failed）・`note`（任意）を足す。`existing` のときは `text` を送らない。
- 補: `created` に `model`（任意）、`bad_model`（#451）。
- 補: `topic_list` は引数なしで、短い行だけ（§4 の「実装で足した所」）。30 件まで。件数は切る前の数を別に返す。
- 補: `topic_move` の `topic` は `topic_list` の `channel_id`（数字・`<#数字>`・`ch:数字`）。`place` は "General"（大文字小文字を見ない）かプロジェクトの名前で、一覧に無い名前は断る（General に落とさない）。
- 補: `topic_move` も 1 回の発言に 1 件。
- 補: `topic_list` はどのチャンネルでもオーナーの発言のターンなら使える。Web UI が無効なら `disabled`。
- 違: `session_open` の 15 分の間隔（cooldown）をやめる（§4 のとおり）。`TopicSessionStore.lastCreatedAt` は残す（別の PR で消す）。
- 補: 同じ題名の確かめ（`existing`）と作成の間は 1 つのキューに入らない。別々のチャンネルの run が同時に同じ題名で頼むと 2 つできうるが受け入れる。
- 補: `project` の解決は「ちょうど同じ名前 → 大文字小文字を見ないで 1 つに決まる名前 → どちらでもなければ General」。General に落としたら `note` に書く。
- 補: 人格の入口から始める話題は、その人格の軽いセッション（`project` は見ず、渡されたら `note` に書く）。`text` は送る。
- 違（小）: 右腕が始めた話題の履歴の `source` は `web` のまま（DB の CHECK に right_hand が無く、表を作り直さない）。出どころは仕切り（「右腕が <場所> で始めました」）と Discord の写しの先頭（「（右腕から）」）で残す。
- 補: 右腕が書いた `text` の中の URL は、担当の最初のターンで WebFetch の許可に入れない（オーナーがそのチャンネルで貼れば読める）。
- 補: seed（`#inbox からの続き:` + context）は今までどおり入れ、`text` があれば最初のターンのプロンプトは「seed → text」。
- 補: 1 つの話題に答えていない確認は 1 つ（v43 の索引）。期限が切れていれば先に片付けてから出す。
- 補: 確認を出すときは実行中かを見ない（押したときに `moveTopic` の検査で見る）。
- 補: 押したときの断りのうち、待てば通るものは札を残してその人だけに文を出し、待っても通らないものは確認を取り消して札を断りの文に書き換える。
- 補: `topic_moves.by` は、ツールから出した確認はすべて `right_hand`（担当が自分の話題について出したものも）。
- 補: Web の確認のカードは `/api/channels/<id>/turns` の `channel.moveProposal` だけを見て出す（M6g）。

**M7 の実装で決めたこと（#378。「違」は設計と違える所、「補」は設計が決めていない所）**:

- 違: 未読の条件は今のまま「最後の行が返事（agent）」。設計の文（オーナーの発言でない）にすると、#inbox の毎日の切り替えの区切りで右腕が毎日未読になり、オーナーが自分で行った /close・付け替えの区切りや知らせでも点が付く。「オーナーの発言で未読にならない」は満たす。
- 違: `/api/topics` の `mark` に `"unread"` は出さない。サーバーは `reads` を返し、画面が決める（読んだ瞬間に点が消え、2 つの殻の 5 か所の点がそのまま動く）。
- 違（小）: 「Discord に送った発言の行で既読を進める」は、サーバーで書かない。未読は最後の行だけで決まり、結果が同じ。
- 補: 表の鍵は `channel_id`（`ch:` を外す）。表の名前は `topic_reads`。
- 補: 口は `POST /api/topics/ch:<channelId>/read`（`cc:` は口が無く 404）。対象は `webChannelLookup` が通す会話。
- 補: `lastId` はその会話の最新の `history.id` で頭打ち（断らない）。履歴の無い会話には書かない。
- 補: 画面への届け方は `GET /api/topics`・`GET /api/channels` の応答の `reads`。`Topic`・`WebChannel` の型は変えない。
- 補: Discord で読んだことは分からない。Discord で読んだ返事は、Web で開くまで未読の点が残る。
- 補: 移行は古い鍵を起動時の値として読み、サーバーより大きい分だけを送る。一覧の分が全部入ったら旗 `self-agent-web:seen-sent` を書く。古い鍵は消さない（消すのは M8b）。一覧に出ない古い完了の話題の分は送らない。
- 補: M7b の後、画面は localStorage に既読を書かず、`storage` イベントも受けない。同じブラウザの別のタブへは次の polling（60 秒以内）で届く。
- 補: 送れなかった既読は、次に一覧を読んだとき（`syncReads`）に送り直す。400・404 はそのページでは送り直さない。トーストは出さない。
- 補: ほかの端末の既読は polling で届く（`/api/topics` 10〜60 秒・`/api/channels` 60 秒・タブに戻った直後はすぐ）。SSE は足さない。
- 補: 既読を付ける会話は `SA.app.readingChannelIds()` で決める。新しい殻では、スマホで一覧を出している間の列 2 の会話と重ねた右腕の下の会話を除く（M2a からのずれの直し）。今の画面では `shownChannelIds` と同じ。`shownChannelIds`（polling・音）は変えない。
- 補: 列が見えるようになったとき（一覧 → 会話、重ねた右腕を畳んだとき）に既読を付け直す。
- 補: 既読を戻す（未読にする）口は作らない。`topic_reads` の掃除はしない。
- 補: `docs/plan/web-ui.md` §4.4 に M7 で 1 行足す（今の画面の決まりが M7 で実際に変わるため）。節の書き換えは M8 のまま。

**M8 の前に直したこと: 安全域（#384。新しい殻だけ。`/` は変わらない）**:

- 上の安全域は `.v3` の `padding-top: env(safe-area-inset-top)` の 1 か所で持つ（高さは border-box のまま）。列・見出し・絞り込み・「ほか」の画面はその下から始まる。重ねた右腕だけは絶対配置なので `top` に同じ値を足す（スマホは安全域の下に 48px）。
- ライト（`data-theme="light"`・システム + OS がライト）でホーム画面から開いたときは、その帯だけ `--primary` にする（古い殻の `.wb-titlebar` と同じ決定。`docs/plan/web-ui.md` §11.2）。`shell.css` のセレクタは `.v3` で始めるので `.v3:is(:root[data-theme="light"] *)` の形で書く。ダークは地（`--bg`）のまま。
- ≤639px の会話の列（`.v3-main`）は下の安全域を持つ（`app.css` の `.composer-wrap` は持たない。古い殻は下タブが持っていた）。キーボードが出ている間は 0。
- 補: 左右の安全域（横向き）・640px 以上の下の安全域・`<dialog>` とトーストの位置は変えていない（古い殻と同じ共通の規則のまま）。実機での見え方は未確認。

**M8-0 で直したこと（#381。新しい殻だけ。`/` は変わらない）**:

- popstate は右腕の状態を先に変数だけ変え、`setView()` の後で `applyHand()` を当てる。スマホで [一覧]・[会話]・[右腕] から 2 つ一度に戻ったとき、これから隠れる会話を既読にしない（M7b の残り）。
- ≤639px のナレッジは、`shell.css` が `app.css` の古い殻の規則を打ち消し、一覧（上）と中身（下）を `2fr / 3fr` で縦に並べ、見出しの検索も出す。`views.js` の DOM と古い殻の見た目は変えない。
- 設定のキーの表は共通の 2 行 + 殻ごとの行（新しい殻は Ctrl+K / ⌘+K・↑ / ↓ / Home / End・Esc）。殻は描くときに `#v3` の有無で見分ける（`isV3Shell`。M8b で分岐ごと消す）。

**M8 の実装で決めたこと（#381。「違」は設計と違える所、「補」は設計が決めていない所）**:

- 補: 入れ替えはファイルの名前で行う（`index.html` → `classic.html`、`v3.html` → `index.html`。`classic.html` は中身を変えない。`index.html` は head の試し用の 2 行（manifest の link と `apple-mobile-web-app-title`）だけを古い殻と同じ値に戻す）。試し用の `manifest-v3.webmanifest` は消す（docs/plan/web-ui.md §11.1）。`manifest.webmanifest`・`static.ts`・`server.ts` は変えない。再起動は要らない。
- 補: `/static/v3.html`・`/static/manifest-v3.webmanifest` は消す（404）。`/` へ飛ばす html は置かない。
- 補: 行き来のリンクは設定の「この画面の表示」に 1 行（「画面」）。新しい殻では「前の画面を開く」（`/static/classic.html`）、古い殻では「新しい画面を開く」（`/`）。同じ窓で素の URL を開き、ハッシュは引き継がない。M8b で消す。
- 補: 共有の部品（`views.js`）は描くときに `#v3` の有無で殻を見分ける（`isV3Shell`）。使うのは設定のキーの表とリンクと、新しい殻の一覧の読み直し（`SA.topics.load`）の 3 か所。`SA.app` には足さない。M8b で分岐ごと消す。
- 違: §10 の「探す（今のパレット）は残す」はやらない。新しい殻の「探す」は題名の絞り込み（Ctrl+K）だけ。足りなければ M9 で。
- 補: 古い殻（`/static/classic.html`）は M8b まで直さない。新しい決まり（語彙・配置）に合わせる変更はせず、壊れたときだけ直す。
- 補: 文書は新しい殻の決まりを本文にし、古い殻だけの決まりは各節の末尾の小節「古い殻（`/static/classic.html`）だけの決まり（M8b で消す）」に寄せる。
- 補: ホーム画面のバッジ（`setAppBadge`）は実装していない（§3.2 との差）。数を出すのは `document.title` の `(n) self-agent` だけで、新しい殻では「あなたの番」の数（`topics.js` の `data.turns`）。
- 補: M8b の前に決める物: 会話ログの過去の日付・プロジェクト（ページ）のファイルの一覧（W7）への入口・Claude Code の群の細かい行（trust の確認待ち・届け待ち・tmux の外）。どれも古い殻（`/static/classic.html`）と CLI では見られる。
