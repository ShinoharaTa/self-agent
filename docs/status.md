# 段の進み具合（今の状態）

各設計の段がどこまで main に入ったかの記録。**段を進めた PR でここを直す。`CLAUDE.md` には足さない**（`CLAUDE.md` は毎回すべて読み込まれる）。

- 何の設計がどの文書かの一覧は `CLAUDE.md` の「設計書」の表
- 段の中身と理由は各設計書（`docs/plan/*.md`）。ファイルごとの役割は `docs/directory-structure.md`
- 必要な節だけ grep して読む（例: `grep -n "^## " docs/status.md`）

## 人格（#114）

- 人格（1 プロセスに複数の Bot・共有 DB・codex）の設計: `docs/plan/personas.md`（#114）。今は 2 体目以降も Claude で動く（入口 #<NAME>・/new の persona・#<NAME> の session_open まで）。codex のエンジンはまだ無い

## 定型チャンネル（#119）

- 定型チャンネル（領収書・予定など）・#inbox からの引き渡し・画像の受け取り・スキルの設計: `docs/plan/routines.md`（#119。今は DB の表とストア（PR-R1）と画像の受け取り（PR-R2）まで。定型チャンネルの振る舞いはまだ無い）

## GitHub の通知（#122）

- GitHub の通知を #github に流し、Claude Code のセッションに渡す設計: `docs/plan/github-notifications.md`（#122。段 1（ポーリングと #github。PR-G2）まで。［対応］は PR・Issue ごとの話題（プロジェクトのセッション）を作る（H5。SELF_AGENT_CC=1 と unify-setup が要る）。端末のセッションへ送る古い経路はコードに残るが、配線していない）

## シェル（Bash）

- シェル（Bash）を使えるようにする設計: `docs/plan/shell.md`。`SELF_AGENT_SHELL=1` のときだけ、セッションのチャンネルのプロジェクトの中で SDK の sandbox（bwrap）付きの Bash を使える（自己診断が通らなければ止める）。受け入れの実機確認は `npm run shell-check`

## 作業ジョブ（#129。保留）

- サーバー上で動く作業ジョブ（Discord から頼むとリポジトリを実装して draft PR を返す）の設計: `docs/plan/coding-jobs.md`（#129。保留（2026-11-01）。PR-J4 は畳む（docs/plan/unify.md §8 の 5）。今あるのは設定・DB の表・状態の遷移と #jobs の文面（PR-J1）、host 側の git と gh の包み（PR-J2）、ジョブの進行・#jobs・`/job`・ボタンと偽 Runner の dry-run（PR-J3）まで。ジョブ用の runner（PR-J4）は作らないので `SELF_AGENT_JOBS=1` は設定エラーのまま）

## ゲスト利用の簡易モード（#147）

- 他の Discord サーバーで、オーナー以外の人にツールなし・Opus 5.5 low で答える「ゲスト利用の簡易モード」の設計: `docs/plan/guest-mode.md`（#147。v3。ゲスト専用の Bot・API キー認証・サーバーの許可（メインサーバーの `/guests invite` で発行する認証コードを、ゲストのサーバーの管理者が定型文への返信で貼る。DB `guest_guilds`）と `/guest on` の二段構え。今は GU4b まで（運用の手順と接続の知らせは GU3）。`SELF_AGENT_GUEST_GUILD_IDS` は廃止で、残っていれば設定エラー）

## 配布と Web UI（#157）

- 配布（npm）・入口の統一・Mac 対応の設計: `docs/plan/distribution.md`（#157）。Web UI（tailnet の中のブラウザから使う VS Code 風の Web アプリ。別ポート・`Tailscale-User-Login` 必須）の設計: `docs/plan/web-ui.md`（#157。v2。段 W1〜W8 は #162〜#173。今は W7 まで実装済み（ジョブの画面 W8 は、作業ジョブを保留して PR-J4 を畳んだので作らない）。右腕のツール（M6）: #inbox から場所を選んで話題を始める・一覧・場所を変える確認）。入口は入れ替え済み（M8。`/` が新しい殻（`docs/plan/web-ui-v3.md`）。古い殻は `/static/classic.html` で M8b で消す。設定の「画面」から行き来）

## 端末の Claude Code のセッション（#191・#265・#236）

- この機械の Claude Code（CLI）の対話セッションを一覧・送信・起動し、許可の要求に Web・Discord から答える設計: `docs/plan/claude-code-sessions.md`（#191。設計は確定。Claude Code の質問（AskUserQuestion）を Discord・Web の選択肢で答え、セッションの知らせを #system に出さず要ったときにチャンネルを作る設計: `docs/plan/claude-code-questions.md`（#265。段 Q5・Q1〜Q4。
Q5 と Q1〜Q4 はすべて済み。Q4 は許可の要求・質問・判断待ちを #system に出さず、そのセッションの Claude Code のチャンネルに出す。無ければ ensureFor で作る（tmux の外も）。作れなければ log だけ。DB の cc_channels.origin に question・waiting（v39））まで。Q3・Q5 は別 PR）

CC9〜CC14 すべて済み（CC9〜CC14 は docs/plan/claude-code-channels.md。CC1 の状態の収集: claude agents --json の周期の読み取り・DB の cc_sessions・hook の受け口・`npm run cc-dry-run`・`npm run cc-setup -- --print`。CC2 の Web UI の一覧と画面の写し: `/api/cc/sessions`・`/api/cc/sessions/<id>`・一覧（CC9 から会話のサイドバーの群「Claude Code」）。CC3 の Web からの送信（複数行）: DB の cc_sends と待ち行列・`/api/cc/sessions/<id>/send`・`/api/cc/sends/<id>/cancel`・セッションのタブの入力欄。CC4 の起動: `SELF_AGENT_WORKSPACE_DIR` の直下に tmux の新しいセッションで claude を起動する `/api/cc/projects`・`POST /api/cc/sessions` と起動のダイアログ、最初の指示（cc_sends のペイン宛て）、DB の cc_sessions の started_by など（v29）。CC5a の許可の要求の保留と Web からの [許可]・[拒否]: DB の cc_permissions（v30）・cc/permission-hold.ts・`/api/cc/permissions`・セッションのタブの許可のカード。CC5b の「このセッションでは常に許可」: cc/permissions.ts の線引き・cc_permissions.always_rules（v31）・`/always`・カードのボタン。CC5c の Discord: #system の許可の要求の 1 通とボタン `cc:perm:allow|always|deny:<id>`（app/commands/cc.ts）・判断待ちの知らせ・self-agent が起動したセッションの終了（Q4 で #system をやめ、文面は cc/notice-text.ts）・DB の cc_permissions.message_id・cc_sessions.notified_at（v32）・`SELF_AGENT_CC_NOTIFY`）。CC6 の GitHub の通知の [対応]: app/github-handoff.ts・`gh:` のボタン・`/api/github/<id>/act`・`/start`、DB の cc_sends.notification_id（v33）。CC7 の SDK のツール: cc_list・cc_send・cc_start と、頼んだチャンネルへの確認の投稿と [送る]・[起動する]・[やめる]（`cc:`。振り分けは app/commands/cc.ts。10 分で失効）・DB の cc_starts と cc_sends・cc_sessions の channel_id など（v34）。CC8 の返事を Discord に戻す（追いかけ）: cc/replies.ts・Stop の last_assistant_message・[追いかけをやめる]（`cc:unfollow:`）・`POST /api/cc/sessions/<id>/unfollow`・DB の cc_replies と cc_sessions の follow の列・cc_sends の reply_state（v35）。段 CC1〜CC8（CC5 は a〜c に分ける）。作業ジョブの PR-J4 は畳んだ（保留））。会話欄への統合とセッションごとの Discord のチャンネルの設計: `docs/plan/claude-code-channels.md`（#236。段 CC9〜CC14。設計は確定。
CC9 は済（Web の会話のサイドバーの群「Claude Code」。アクティビティ「Claude Code」は消した）。CC10 も済（DB の cc_channels と guild_settings.cc_category_id（v36）・/setup のカテゴリ「Claude Code」・cc/channels.ts・手動の口（Web のセッションのタブの [Discord のチャンネルを作る] と `POST /api/cc/sessions/<id>/channel`・`/cc open`）・再同期・一覧から消えたら完了へ移し、同じ session_id が戻れば開き直す。CC11 も済（DB の cc_sends の origin に discord（v37。表の作り直し）・関わったら自動で作る（Web からの送信・起動の結びつけ・許可の応答・cc_send の [送る]・cc_start の [起動する]・[対応]。作れなくても元の処理は止めない）・チャンネルの発言を確認なしで cc_sends（origin discord。同じセッションに 5 件まで・1 pass で同じセッションに 1 件）に積んで届ける・外からの送信の写し・リアクションの印・返事はチャンネル優先（[追いかけをやめる] 無し・1 日 200 通）・`/cc cancel`）。CC12 も済（許可の要求・判断待ちはチャンネルがあればそこへ（#system には出さない。cc/channel-posts.ts と permission-hold.ts の複数の受け手）・端末・RC から打った指示の写し「（端末か RC から HH:MM）」（先頭 1,000 字。self-agent が届けたものは写さない）・SELF_AGENT_CC_NOTIFY=0 でもチャンネルには出す）。CC13 も済（終わったチャンネルの発言は、セッションが一覧にあれば（/cc close で閉じただけ）開き直して積み、無ければ積まずに [起動して続ける][やめる]（`cc:resume:`。ended → resuming の compare-and-set・そのセッションの cwd（直下だけ）で starter.launch・結びついたら session_id を付け替えて open・topic の書き換え（Gateway の setChannelTopic）・起動の失敗・結びつけられなければ ended に戻す・再起動で resuming は ended に）・`/cc close`（届け待ちも取り消す）・終わってから SELF_AGENT_DELETE_AFTER_DAYS 日の削除の確認（open に戻すと確認を外す）（#system の `cc:del:`・`cc:del:keep:`）・終了の文を §3.6 の文に）。CC14 も済（Web の会話のタブ: history にチャンネルの行（オーナーの発言・写しは owner、返事は agent、許可の要求とその結果・判断待ち・届かなかった・終わった・戻った・閉じたは notice、[起動して続ける] は divider）・`/api/channels` の kind cc・`/turns`・`POST /messages` は /send と同じ経路で積む（cc/channels.ts の submitWeb）・`POST /api/cc/channels/<id>/close`・群「Claude Code」のチャンネルのある行は会話のタブ（ch:<id>）・未読の点）。会話のサイドバーの群「Claude Code」（アクティビティは消す）、オーナーが関わった（Web から送った・起動した・許可に答えた・[送る]/[起動する]・[対応]）ときに自動で作るカテゴリ「Claude Code」の `cc-<名前>` のチャンネル、そこへの発言を確認なしで cc_sends（origin discord。5 件まで）に積みリアクションで印、返事・許可・判断待ち・終了はそのチャンネルへ、外からの送信と端末・RC の指示の写し、終わったら完了カテゴリへ移して削除の確認、戻れば開き直し、終わったチャンネルの発言は [起動して続ける]、`/cc open|cancel|close`、Web の会話のタブ（history）。DB は v36〜v37）

## Web UI の見た目の決まりと磨き（#225・#248）

- Web UI の見た目の決まり（色・型・間隔・部品・動き・言葉・a11y・AI っぽさの禁止。性格は A「夜勤の計器盤」）: `docs/design/WEB-UI-GUIDELINES.md`（#225）。今の画面との差と段 UI-1〜UI-6（順は UI-6 → UI-1 → UI-2 → UI-3 → UI-4 → UI-5）: `docs/plan/web-ui-polish.md`。PWA は `docs/plan/web-ui.md` §11（#224。https の tailscale serve だけが対象）。UI-1〜UI-6 はすべて済み。スマホの第 2 回（#248。fix・UI-7〜UI-12）は同じファイルの §5 で、すべて済み（実機での確認は polish.md §5 の「実機で確かめること」）

## 流れの列（Deck 風。#463）

- Web UI を流れの列（あなたの番・タスク・通知）と横のスレッドに差し替える設計（Deck 風）: `docs/plan/web-ui-deck.md`（#463。段 D0〜D10。今は D4 まで: 640px 以上が 上の帯 + 流れの 3 列 + 席（`c-deck`・`flows.js`）、一覧は「探す」の板、列の中の操作（タスクの完了 +［取り消す］・GitHub の［対応］・リマインドの［次を飛ばす］［止める］（#472 の PR-1））。スマホは 3 列の横送りと下のバー（D2。入口の下のバーの口が無ければ今の形）。D3 = 線をやめて面で区切る（台 = 地 `--bg`（2026-11-23 に地の色ごと変えた。`--bench` は消した）・席は板・カードは番の面 + 左 3px・板は枠なしで幕で区切る・一覧の群と行の間は余白・入力の欄の地は `--muted`）。D4 = 会話の行を吹き出しでなくす（返事は地なしの文・自分の発言は `--muted` の面で左寄せ・コードは `--muted` の面。右腕も同じ。`c-talk.css` だけ）。D5 は PR-1（席が開く動き）まで。D6 の丸・枠・［広げる］は #514 で消した）

## ピン留めの列（#507）

- 話題をピン留めして、会話ごとの列として流れの列の右に並べる設計（帯ごと横に送る。スマホは あなたの番 の節「ピン留め」だけ）: `docs/plan/web-ui-pins.md`（#507。段 P0〜P5。今は P5 まで（段は全部済み。サーバー: DB の `topic_pins`（v48）と口。画面: 「…」の板の行と節「ピン留め」。スマホの形はここまで。部品と幅の算数（`stripFit`・`stripSeen`・見出しのピンのボタン・口 `SA.pin`）。640px 以上で留めた話題が帯（`#v3-deck`）の中の会話の列になる（`pins.js`・`#v3-pins`・`#v3` の `data-pins`。帯ごと横に送る・見えている列だけ既読・留めた話題は席に開かずその列へ送る・席と列の見出しのピンのボタン）。番の列を送って隠すと上の帯に「あなたの番 n」、上限の時は席のピンのボタンが押せず理由を出し、新しく留めた列だけ右から出る（P5）））

## 右腕の行（#514）

- 右腕を あなたの番 の列の一番上の固定の行にする設計: `docs/plan/web-ui-hand-row.md`（#514。段 R0〜R7 は全部済み。入口は あなたの番 の列と「探す」の板の一番上の行で、ほかの話題と同じに席（スマホは全画面）に開く。丸・枠・［広げる］は無い。右腕は上限の外で留められ、会話の列の先頭に出る）

## 部品での作り直し（#349）

- 新しい殻を部品（Preact + htm をビルドなしで同梱）で作り直す設計: `docs/plan/web-ui-components.md`（#349。段 K0〜K9。今は K6 まで: 画面写し `npm run ui-shots`（K0）と、同梱 `npm run vendor-web`・見本のページ `/static/gallery.html`（K1）、寸法のトークン `--c-*`（tokens.css の末尾）・小さい部品 `c-atoms`・板と確認と知らせ `c-sheet`・見張りのテスト `test/web-components.test.ts`（K2）、一覧と下のバーの部品 `c-list`・`c-shell`（K3a）。新しい殻の一覧の列（あなたの番・群・行・下のバー）は部品が描く（入口 `c-app.js`）。会話の見出しの部品 `c-shell` の TopBar（広い幅の compact も）と見本の節（K4）。本番の列 2 の見出しも TopBar（入口の `SA.top`。#398）。会話の部品 `c-talk` と見本の節（K4）。本番の新しい殻の会話の行も部品が描く（入口の `SA.talk`。#399）。入力欄は部品（`c-composer`。口 `SA.composer`。#406）。［続ける］は会話の行の一番下（K5b）。話題・プロジェクトのセッション・Claude Code のチャンネルのカード・待ちの行・状態の行・文は部品（`c-cards`。口 `SA.cards`。#406。Claude Code のチャンネルの送った本文の帯は入力欄の部品）。知らせ・確認は部品（`c-sheet` の Toast・Confirm。口 `SA.notice`・`SA.ask`。橋は `ui.js`）。右腕の中も部品（会話・入力欄・カードは列 2 と同じ口、札 `Refs`。#422。見出し `c-hand`・口 `SA.hand` は #514 で消し、見出しは TopBar）。端末のセッションの札は部品（`c-term`。口 `SA.term`。つなぎ `takeover.js`）。`cc:` のタブと一覧の上の見出しは古い描き方）

## 入口の統一（#277）

- 入口によらず同じエージェントにする（self-agent と Claude Code の統合）設計: `docs/plan/unify.md`（#277）。今は U1 と U2 の質問まで（プロジェクトのセッション: `/new project:<名前>` か Web の「新しいセッション」のプロジェクトで、`SELF_AGENT_WORKSPACE_DIR` の直下のプロジェクトを cwd に Claude Code と同じ装備（preset のシステムプロンプト・CLAUDE.md・skills・Bash）で動くセッションを作る。許可は canUseTool → そのチャンネルと Web の許可のカードで答え、待つ間はターンの打ち切りを止める。`SELF_AGENT_CC=1` と `npm run unify-setup -- --print` の link が要る。質問（AskUserQuestion）は Discord の選択肢のボタンと Web の質問のカードで答える。/mode まで（default・acceptEdits・plan。次の発言から））

## リモコンからの移行（#428）

- 端末の Claude Code のセッションの管理（リモコン。CC1〜CC14・Q1〜Q5）をやめ、取り込み（#341）とプロジェクトのセッションを本線にする移行の設計: `docs/plan/terminal-handover.md`（#428。段 H0〜H5 と使う期間、消す段 X1〜X5。今は H3 まで（Discord の `/cc take` と、新しい殻の端末の行の札の［取り込む］で取り込める）と H4a（プロジェクトのセッションの質問）と H4b のモード（取り込みでの許可のモードの引き継ぎも）。H5 も済（GitHub の［対応］の宛先を話題に。DB の github_topics（v46））。リモコンには手をかけない（［端末］のタブは部品にしない）。消すのは使う期間の後）

## 取り込み（#341）

- 取り込み（端末の Claude Code の会話を、プロジェクトのセッションが新しいチャンネルで引き継ぐ）の設計: `docs/plan/takeover.md`（#341。v3。段 H1a〜H1c・H2・H3。今は H3 まで（Discord の `/cc take` と、新しい殻の端末の行の札の［取り込む］で取り込める）: DB の cc_takeovers（v45）・ストア・判定の純関数・記録の写し・本体（cc/takeover.ts）・送信の守り）

## 話題のモデル（#451）

- 話題を始めるときにモデルを選ぶ設計: `docs/plan/models.md`（#451。段 PR-0〜PR-5。今は PR-2 まで: 一覧 `src/agent/models.ts`・DB v47（sessions.model・place_settings・usage_log.model）・配線と入口（`/new` の `model`・右腕 `session_open` の `model`・`POST /api/topics` の `model`。［対応］・取り込み・ホームパネルは場所の既定だけ）。場所の既定を書く口は PR-4 まで無い）
- 2026-12-02: PR-3 のサーバー側（#528 の V4）: `GET /api/models`（一覧・全体の既定の字・場所の既定。`web/routes/models.ts`）。画面はまだ。ツールの定義・システムプロンプト・DB は変えていない（キャッシュは外れない）。再起動で効く

## 右腕の統括（#457）

- 右腕が統括として働く設計: `docs/plan/lead.md`（#457。段 L0〜L7。今は L2 まで: 話題の一覧のデータに順番待ち・止まった・終わり方・かかった時間、新しい殻の一覧の行の語、話題のターンの終わりの #inbox のまとめ（`app/lead.ts`・`SELF_AGENT_LEAD_*`）と Web の右腕の未読（`last.lead`）・右腕の会話でまとめの `<#ID>` を話題の名前で出す。上限・失敗で止まった話題は あなたの番 に数える（L1c の PR-3））
- 2026-12-01: L3 済み（#577）: 予約した依頼のターンでも `topic_list` が一覧を返す（`agent/tools.ts` の `createTopicToolHandlers`。`session_open`・`topic_move` は今のまま not_available）。ツールの定義・システムプロンプト・DB は変えていない（キャッシュは外れない）。再起動で効く

## Web UI の作り直しの準備（#528）

- 2026-11-27: オーナーが、今の Web UI の組み立て・見た目の質・操作感を考え直すと決めた（「情報が多い」は不満に入らない）。フロントエンドは大きく作り直す前提。サーバー側は対象外
- 2026-11-28: オーナーが方向（案 D）・進め方（B = 別の入口に作り、揃ったら入れ替える）・スマホを先・「ほか」は古い画面へ送る・いちばん古い殻（`classic.html`）を先に消す、などを決めた（`docs/plan/web-ui-rebuild.md` §7）。明暗に加えて色の組を切り替えられるようにする（#539）。統括が `docs/plan/web-ui-home.md` §6.2 の 19 個を決めた。オーナーに訊く事は同じ文書の §6.1 の 8 つ
- 2026-11-28: §6.1 の問い 1 = a（いちばん古い殻をこのまま消す）。P1 = #542。残る問いは 7 つ
- 2026-11-28: P1 済み（#544。#542）: `classic.html`・`sidebar.js`・`workbench.js` を消し、`views.js` の殻の見分けと設定の「画面」の行、`api.js` の古い既読の鍵の読み書きを外した。`shell.js` が起動で localStorage の `self-agent-web:seen`・`self-agent-web:seen-sent` を消す。静的ファイル・検査・文書だけで、再起動は要らない。`app.css` の古い殻だけの規則は残した（Z）
- 2026-11-28: P2a 済み（#549。#548）: `n-calc.js`（新しい入口の計算。`api.js`・`topics.js`・`c-deck.js`・`c-list.js` から写した純粋な関数と、既読の判定・サーバーの既読の取り込み・3 つのタブの分け方と数の印・ピンの 1 段）と `test/web-n-calc.test.ts`。どの html からも読まないので今の画面は変わらず、再起動は要らない
- 2026-11-29: P2b 済み（#551。#550）: `n-text.js`（新しい入口の文の解釈。`c-talk.js` の `parseBlocks`・`parseInline`・`splitLinks` と `shell.js` の `cardIds` を写し、引用・表・行の中の札（番号だけ。題名は N3 の入口が引く）を足した。木を返し、html の字は作らない）と `test/web-n-text.test.ts`。どの html からも読まないので今の画面は変わらず、再起動は要らない
- 2026-11-29: P3 済み（#553。#552）: `n-store.js`（新しい入口のデータ層。通信・時計・タイマー・表に出ているかを引数で受け、状態を持ち、変わった種類の購読者だけを呼ぶ。読み直しは need に在る種類だけ・種類ごとの間隔・失敗は倍々で 60 秒まで・隠れている間は読まない。401 で auth、503 は `stopping` の時だけ再起動中。書く操作は押した印・先に手元を変えてだめなら戻す・通った後にすぐ読む。種類に `today`・`tasks:done` を足し、`topics` の「何か動いている」は今と同じ 10 秒で入れた）と `test/web-n-store.test.ts`。どの html からも読まないので今の画面は変わらず、再起動は要らない
- 2026-11-29: N0a（#554）: 新しい入口 `/static/next.html`（地と題だけ）と `n-boot.js`（保存した明るさ・色を最初の描画の前に根に付ける）・`n-tokens.css`（明暗 × 色の組 4 つ = 藍・若竹・柿・鼠。ライトの `--stop`・`--live` は印の 3:1 を満たすよう見本より少し深い）・`n-base.css`・`n-app.js`・`n-app.css`、見張り `test/web-next.test.ts` と道具の写し `test/helpers/css.ts`、`ui-shots` に 1 枚（`phone-dark-next-home`）と実ブラウザで `n-calc.js`・`n-text.js`・`n-store.js` が module として読める検査。今の画面のファイルは変えていないので、今の画面は変わらず、再起動は要らない
- 2026-11-29: N0b（#556）: 新しい入口の骨。経路（`n-route.js`。`#/ch/<id>`・`#/topics`・`#/turn`・`#/tasks`・`#/notices`・`#/new`・`#/look`・`#/ch/<id>/place`。ほかは同じ hash を付けて `/` へ送る）・明るさ 3 つと色の組 4 つ（`n-pref.js`）・線のアイコン（`n-icons.svg`・`n-icon.js`）・下のタブ 5 つ（履歴を置き換える）・押して入る画面（履歴に積む。戻る・Esc で閉じる）・設定（`#/look`。選ぶと根の属性・localStorage・`theme-color` が替わり、OS の明暗が替わった時も `theme-color` を直す）・状態の帯（再起動中・5 秒続いたつながらない・Discord が切れている）・401 のつなぎ直しの面・入口 `n-app.js`（`n-store.js` を読むのはここだけ）・試し用の manifest（`manifest-next.webmanifest`。ホーム画面の名前は「self-agent next」）。タブの中身は「準備中」の仮の面で、タブの数の印はまだ出さない。検査 `test/web-n-shell.test.ts` と、`ui-shots` は合わせて 6 枚（`--only next`）と時間を測らない検査。今の画面のファイルは変えていないので、今の画面は変わらず、再起動は要らない。本番の画面に出るのは、本体の checkout を pull した後
- 2026-11-29: N1a-1（#558）: 新しい入口のデータ層の直し（`n-store.js`）。つながらない状態（`offline`）に入るのは、通信そのものの失敗と `status` の 5xx だけにした（ほかの口の 5xx はその種類の倍々だけ。1 つの口が落ちても帯が行き来しない）。`status` の 5xx で入った `offline` は `status` の 2xx でだけ戻す。`offline` の間の `status` は倍々にせず 3 秒おき（`status` が 1 回落ちると帯が約 20 秒残っていたのが、3 秒後の読みで戻る）で、戻った時に need のほかの種類をすぐ読む。need から外れた会話の行は、外れたのが新しい順に 3 つ（`n-calc.js` の `TURNS_KEEP`。行の無い会話は席を取らない）だけ残し、消した会話に遅れて届いた応答では作り直さない。開けなかった会話（404 の `missing`）は need から外れたらすぐ消し、表に戻った時（`wake`）は読み直す。外した購読者の種類は空の集まりを残さない。画面は変わらず、再起動は要らない
- 2026-11-29: N1a-2（#560）: 新しい入口の配線（状態・描き・経路・帯・出の最中）を `n-app.js` から `n-run.js` の `createApp(env)` に出した。画面・時計・履歴・保存・データ層は `env` の口で受け、`n-app.js` は本物の口を組んでイベント 6 つをつなぐだけ。`test/web-n-run.test.ts` が本物のデータ層と偽の通信・時計・履歴・保存・画面（`test/helpers/n-env.ts`）の上で動かし、401 のつなぎ直しの面・帯の 5 秒・表に戻った時の読み直し・ほかの窓の明るさと色・出の最中の 2 つ目の知らせを見る。新しい入口は `?query` を使わない（hash が空になる時（会話のタブ・会話へ閉じる）に落ちる。落ちて良いと決めた。保つ仕掛けは作らない）。振る舞いは変えず、画面も変わらない（`ui-shots --only next` の 6 枚が前と同じ絵）。再起動は要らない
- 2026-11-29: N1a-3（#561）: 新しい入口の文の木を描く部品 `n-md.js`（`Md({ blocks, names })`。`n-text.js` の木を 段落・見出し（`h3`）・コード（横に送れる面）・箇条書き（入れ子 1 段・番号の `start`）・引用・表（見出しのセルに `scope`、中のセルに見出しの字 `data-l`。1024px 未満は行の積み）で描き、行の中は 太字（中の URL もリンク）・行の中のコード・リンク（新しい窓・`rel="noopener noreferrer"`）・札（引けたら「題」、引けなければ元の字。押せない字）。壊れた木でも投げない）と `n-md.css`、時刻の字 `n-time.js`（`zoned`・`hm`・`dayText`・`stamp`。純粋で今の時刻を読まない。無効なタイムゾーンはブラウザの既定）、`n-tokens.css` に `--lh-read`、`test/web-n-md.test.ts`。どの画面からもまだ呼ばないので画面は変わらず、再起動は要らない
- 2026-11-29: N1a-4（#564）: 新しい入口の会話のタブに会話が出る（読むだけ）。`#/ch/<id>` はその会話、空の経路は右腕（一覧が届いてから決め、右腕の id は URL に書かない）、ほかのタブから会話のタブへ戻るとこの画面で最後に開いていた会話（覚えるのは画面を開いている間だけ。消えた話題の面を描いた会話は覚えない。開き直すと右腕）。会話のタブが下に在る間だけその会話の行を読み（`turns:<id>`。ほかのタブの間は読まない）、その会話の変化だけで描く。面の形は `n-talk.js` の `talkView`（純粋。読み込み中・消えた話題・空、題、頭（右腕は名前と 1 文・話題は 人格 · 場所 · 始めた日 と題。前の行が残っていない時だけ）、行（自分の行は解析しない・返事は文の木・知らせ・区切り）、終わり方の 1 行（今の画面と同じ字。知らない終わり方は「終わりました」。止まった印は `failed`・`max_turns`）、札（本文の `<#番号>` を出た順に 5 つまで、一覧で引けた物だけ。右腕の会話に限らない））を `n-run.js` が使い回し、`n-conv.js` の `Conv` が描く（手順は `details`、札を押すと履歴に積んで開く、消えた話題に［右腕を開く］）。会話を替えたら面の題へ焦点（`page.focusTitle`）。`n-tokens.css` に `--h-ref`、`n-shell.css` の骨の列は画面の幅まで（中の字の幅で広げない）、箇条書きの印は `n-md.css` が決める（置き場によらず黒丸・入れ子は白丸）。`ui-shots --only next` は 13 枚（8 通り（明暗 × 色の組）は右腕の会話の行を足し替えた 1 面・文の種類・PC。`phone-*-next-home` は `phone-*-next-talk-ai` に名前が替わった）。開いた時は一番上が見える（下端へ付くのは N1a-5）ので、本番の checkout へは N1a-5 と一緒に引く。再起動は要らない
- 2026-11-29: N1a-5（#566）: 新しい入口で会話を読む動き。開いた時・会話が替わった時は下端へ送り、下端の近く（48px）に居れば新しい行で下端へ付く（読み返している所は動かさない。行が届いた時は描く直前に測った箱で決めるので、手順を開いた・枠が縮んだ時のように scroll が来ないまま下端から離れても、既読を進めず「↓ 新しい返事」を出す）。上端から 64px 未満まで送るか［前の会話を読む］で前の 50 行を読み足し（会話ごとに同時に 1 つ。読んでいる間は同じボタンが「読み込み中」で押せない（焦点は保つ）。失敗したらボタンに戻る）、描く直前と描いた後に箱を測って見ていた行の位置を保つ（`n-calc.js` の `keepTop`・`OLDER_PX`。`.n-view-body` は `overflow-anchor: none`）。ほかのタブから帰ると、読み返していた所（下端に居たなら下端。離れている間に前の行が足されていたら、その分だけ直した所）へ戻る。既読は設計書 §3.2 の案 A: 表に出ていて・会話のタブで・押して入る画面とつなぎ直しの面が重ならず・下端の近くに居る時だけ最後の行まで送る（N1a で起きる 3 つの場合。残り 2 つは N5）。上を読み返している間に返事が届くと「↓ 新しい返事」（影付き。押すとすぐ下端へ行って既読が進み、消える）。会話の頭は、場所の無い話題では場所を出さない（人格 · 始めた日）。scroll のたびには描かない（下端の近さが替わった時と読み足しを始めた時だけ）。`View` に `onScroll`・`over`、`n-app.js` に `page.talkBox`・`page.talkTo`。`ui-shots --only next` は 15 枚（読み足した後の上端・「↓ 新しい返事」）。本番の checkout へは N1a-4 と一緒に引く。再起動は要らない
- 2026-11-29: N1b-1（#568）: 新しい入口で送るための下ごしらえ。送るための純粋な関数と字 `n-send.js`（字数は残り 200 を切ってから「1,850 / 1,900」の形・送れるかは 送っている → 空 → 超えた → 良い の順・Enter で送るのはタッチが主でない時だけで変換中は送らない・送れなかった文は打ち足した字の前に戻す・失敗の字は code ごとで 401 は出さない・下書きは今の画面と同じ鍵 `self-agent-web:drafts` と形で、書く時はほかの会話の分を保つ・入力欄の形（読めた会話だけ。Claude Code のチャンネルは今の殻への 1 行））、入力欄の部品 `n-compose.js`・`n-compose.css`（textarea は制御しない。伸びは `data-v` の写しで、書くのは後の段の `n-app.js`）、`send` のアイコン、`n-tokens.css` に `--h-in-max`・`--py-in`（`--surface-3` の注記を実際に合わせた）、`View` に `foot` と、箱と `over` の包み `.n-view-main`。会話の面の形（`talkView`）は下端の近さ・見た行を受け取らず（チャンネルの種類 `chan` を足した）、「↓ 新しい返事」は配線が描くたびに足すので、既読が進んでも・近さが替わっても行の形を作り直さず箱も測らない。入力欄はまだどの面にも置かないので画面は変わらない（`ui-shots --only next` の 15 枚が前と同じ絵）。再起動は要らない
- 2026-11-29: N1b-2（#570）: 新しい入口の会話から送れる。読めた会話の面の下（箱の外）に入力欄（右腕は「右腕に頼む」・話題は「この話題に送る」・ほかは「ここに送る」。読み込み中・消えた話題には出さず、Claude Code のチャンネルは今の殻への 1 行）。下書きは会話ごとで、今の画面と同じ鍵 `self-agent-web:drafts` に、ほかの会話の分を保って書く（ほかの窓が替えた分は、今 欄が出ている会話のほかだけ取り込む）。送る本文は画面から読まず配線の下書きから取り、押した瞬間に欄を空にして「送っています」の仮の行を出し、読み返している最中でも下端へ送る。202 で仮の行は普通の「あなた」の行になり、読み直しでサーバーの行に置き換わる。送れなかったら文を欄に戻し（送っている間に打った字はその後ろ）、入力欄の上に理由を 1 行（401 は出さない）。同じ会話へは同時に 1 つ、画面に出ている会話と今読んでいる会話が同じ時だけ送る。PC は Enter で送り、タッチが主の端末と変換中は送らない（変換中の Esc で設定を閉じない）。1,900 字を超えると［送る］が押せない。欄は制御せず、字と伸びの写し（`data-v`）を書くのは `n-app.js` の `page.draft`・`page.grow` だけ。［送る］を押した時は少し縮み、箱の焦点の輪は欄に焦点が在る時だけ。`ui-shots --only next` は 18 枚（伸びた下書き・送っている最中・送れなかった を足した。8 通りの右腕の会話は、入力欄の分 箱が縮んだので返事の文を短くした）。再起動は要らない
- 2026-11-29: N1b-3（#572）: 新しい入口の入力欄で枠の高さが替わる時の下端・下のタブ・焦点。箱の高さが scroll 無しに替わった時（入力欄が伸び縮みした・送れなかった文と知らせが出た・下のタブが隠れた／戻った・窓の大きさが替わった）は、替わる前に下端の近くに居たなら下端へ付け直し、上を読み返していたなら動かさずに測り直すだけ（箱が広がって下端に届いたら既読が進み「↓ 新しい返事」が消える）。タッチが主の端末で入力欄に焦点が在る間は下のタブを隠し（入力欄の帯が下の安全域を持つ）、焦点が出ると 1 拍 置いて戻す（［送る］を押して欄に戻っていれば戻さない。入力欄が無くなった・ほかのタブ・押して入る画面・つなぎ直しの面では終える）。PC は隠さない。焦点が失われた時だけ行き先を決める: 「↓ 新しい返事」の後は PC は入力欄・タッチが主の端末と入力欄の無い会話は題、［前の会話を読む］を押して前が尽きた時は題（scroll で読み足した時は動かさない）、［送る］を押した後は PC だけ欄へ（タッチが主の端末では配線から入力欄へ焦点を送らない）。`ui-shots --only next` は 18 枚のまま（伸びた下書きで最後の行が見え、送れなかった後に下端へ付くので 2 枚が替わった。打っている間の下のタブ・6 行 打った時の下端・PC の［送る］の後の焦点を検査で足した）。再起動は要らない
- 2026-11-29: N1b-4（#575）: 新しい入口を、ソフトキーボードが出ている間も見えている所に合わせる（今の画面の `fitViewport` と `.v3.is-keyboard` と同じ形）。タッチが主の端末では、いつも根に `visualViewport` の高さ（`--vvh`）と上のずれ（`--vvt`）を書き、ずらされたページを毎回 上へ戻す。高さが幅ごとの最大の見えている高さより 100 を超えて低い間はキーボードとみて、箱 `#n-root` に `data-kb` を付け、見えている所に fixed で置き、下の安全域を足さない。書く物が替わる前に下端の近くに居たなら下端へ付け直す。ピンチで広げている最中（scale が 1 から 0.01 を超えて離れる）は書かず、最大にも入れず、広げている間は 250ms ごとに見直す。タッチが主でなくなった・`visualViewport` が無い時は書いた物を全部 外す（PC では何も書かない）。今の画面と違うのは、スマホの幅でなくタッチが主かで見る事と、キーボードの印を根でなく箱に付ける事。見張りは `n-app.js` が `--vvh`・`--vvt` を書く・外す 4 つの文だけ `.style` を許した。`ui-shots --only next` は 18 枚のまま（`band` のほか前と同じ絵。スマホの形で根に今の高さが書かれる事・窓を 200 縮めるとキーボードとみて箱が fixed で縮めた高さになる事・PC の形で何も書かない事を検査に足した）。本物のソフトキーボードは headless では出ないので、実機ではまだ見ていない。再起動は要らない
- 2026-12-02: V1（#416）: `GET /api/topics` の `turn` に、その場で答える物（`permission`・`closeDraft`・`moveProposal`）を足した（今の 4 つの項目は変えない。`docs/plan/web-ui-v3.md` §3.1）。再起動から効く
- 2026-12-02: N1c（#584）: 新しい入口の会話で「動いている」が見える。会話のタブで会話が決まっている間は `running` も読み、会話の尾に「動いている」行（印・いま（許可待ち・直近の手順）· 経過（m:ss。受け取った後の時間を足し、動いているターンが在る間は 1 秒ごとに描き直す）· 手順の数・［止める］）、一覧で queued の会話に「順番待ち。前の話題が終わると始まります。」、手順の上限で止まった最後の返事に［続ける］（今の画面の continuable と同じ条件）。［止める］はそのターンが消えるまで「止めています」で押せず、［続ける］は返るまで押せない。通らなかった時の理由は入力欄の上に 1 行。面の頭の題の右に「動いている N · 待ち N」（押すと頭の下に一覧。行で会話へ、動いている行に［止める］）。純粋な関数は `n-live.js`、`View` に `tools`・`drop`、`down` のアイコン、`n-tokens.css` に `--live-mk`・`--live-bd`・`--live-bd-q`・`--live-pulse`。`ui-shots --only next` は 23 枚（動いている・順番待ちと一覧・止めている最中・止めた後・［続ける］を足した）。再起動は要らない
- 2026-12-02: N4a（#586）: 新しい入口のタスクのタブ（`#/tasks` の準備中の面を置き換えた）。期限切れ・今日・そのあと・完了（閉じた新しい方から 10 件、［もっと見る］で 50 件ずつ）・リマインド（次の時刻の順）。印で完了・戻す、繰り返しだけ［飛ばす］、［止める］はその行に確かめ（今の画面と同じ文。焦点は［やめる］）を出してから。今の口（`/api/tasks/<id>/complete`・`/reopen`・`/api/reminders/<id>/skip`・`/cancel`）、押している間は disabled。結果（今の画面のトーストと同じ文。完了には［戻す］。4 秒か次の操作で消える）と失敗（404・409 は「古くなっています」。次の操作で消える）は押した行の下に 1 行（行が消えたら元の位置に 1 行だけの行）、終わった後の焦点は押した行の次の操作できる物。下のタブの数 = 期限切れ + 今日（そのために開いているタスクと日付はいつも読み、完了とリマインドはタスクのタブの間だけ読む）。面の形 `n-task.js`・面 `n-tasks.js`・`n-tasks.css`、`page.focusSel`。`ui-shots --only next` にタスクの 5 枚（各節・結果の 1 行・確かめ・0 件・明るい柿）。再起動は要らない
- 2026-12-02: N4b（#595）: 新しい入口の通知のタブ（`#/notices` の準備中の面を置き換えた）。GitHub（自分宛ては丸・［対応］は今の口 `/api/github/<id>/act`、押している間と押せない通知は disabled。結果はサーバーの文をその行の下に 1 行と［開く］で会話へ、失敗は理由を 1 行）・知らせ（#system。danger は丸）・右腕のまとめ（右腕の last.lead。［読む］で右腕の会話）を時刻の新しい順に 1 つの流れで。番ではないが返事が来ている話題は混ぜない（§6.1 の問い 5 の a）。鳴ったリマインドは口が無いので出していない。下のタブの数 = 見た印（端末ごと。`self-agent-web:notices-seen`）より新しい物で、タブが表に出ていると消える（初めての端末は今までの物を数えない）。そのために知らせと GitHub はいつも読む。面の形 `n-notice.js`・面 `n-notices.js`・`n-notices.css`。`ui-shots --only next` に通知の 5 枚（下のタブの数・各種・［対応］の結果・0 件・明るい）。再起動は要らない
- 2026-12-02: N1d（#596）: 新しい入口の会話の中のカード。行と尾の間に、締めの確認（候補を選ぶ・［全部登録］［選んだものを登録］［登録しない］。締めを頼んで待っている間は出さない）→ 付け替えの提案（［替える］［このまま］）→ 許可（［許可］［いつも許可］［断る］。［いつも許可］はルールが在る時だけ）・質問（問ごとの選択肢と「その他」・［答える］［やめる］）。止まったターンは今の画面と同じくカードにしない（終わり方の行と［続ける］だけ）。出す条件・送る口と本文（`requestHash`・`answers`・`selected`）は今の画面と同じ。問い 6 = c で［元に戻す］は無く押したらすぐ送り、返るまで押せない。受け付けたカードは読みから消えるまで出さず、通らなかった理由は入力欄の上に 1 行。保留の残りは 1 秒ごとに進む（表に戻った時も掛け直す）。一番上のカードだけ強い色。押せないボタンは地 `--surface-2`・字 `--mute`。純粋な関数は `n-ask.js`、部品は `n-card.js`・`n-card.css`、`n-tokens.css` に `--card-mk`。`ui-shots --only next` にカード 4 種と止まったターンの明暗 10 枚。再起動は要らない
- 2026-12-02: N2a（#599）: 新しい入口の話題のタブ（`#/topics` の準備中の面を置き換えた）。頭の下に探す欄（題・場所・人格で絞る。今の画面と同じ決まり）、右腕の札（押すと右腕の会話）・入口の会話（#tasks など）・待機（番・作業中・順番待ちでない話題を、未読が先・新しい順に 5 件。絞っている間は出さない）・場所ごとの群・群の足元の済み（開いた 1 つの群だけ `?done=` で読む。50 件を超える群は「新しい 50 件」）・ほかのプロジェクト（今の画面と同じ位置・数。開閉は今の画面と同じ鍵）・足元の「ほか」（［設定］と、記憶・ナレッジ・使用量・状態・会話ログ（dev の時）・今までの画面へのリンク）。行の印は 番・止まった番・動いている・順番待ち・未読・済み、添え字は状態の語か時刻・人格・端末、右に「右腕から」と留めている印。行を押すと会話のタブで開いて履歴に積む（`cc:` は古い画面へ）。右腕の札は話題のタブの間 running も読んで作業中の印。古い画面への道は `n-route.js` の `OLD_SHELL`・`oldHref` の 1 か所から組む。データ層に `topicsDone`、`n-tokens.css` に `--tp-mk`・`--tp-av`、アイコン `search`・`pin`。`ui-shots --only next` に話題の 4 枚（多い・絞った・済みを開いた・明るい）。話題を始める（N2b）・`⋯`（N2c）・取り込み（N2d）はまだ。再起動は要らない
- 2026-12-02: N3a（#602）: 新しい入口のあなたの番のタブ（`#/turn` の準備中の面を置き換え、準備中の面のタブは無くなった。［設定］は話題のタブの足元から）。頭に番の数、番のカード（種類 · 場所 · 待ち始め・題・1 行の要約・［開く］→ その会話。一番上だけ強い色。止まった番は --stop の丸。右腕の番もカード、右腕の行は置かない = 問い 4 の a。`cc:` は今の殻へのリンク）、その下に「返事が来ている」の節（問い 5 の a。番が 0 件ならこれが主役）。下のタブの数 = 番の数。読む物は増やしていない。面の形 `n-turn.js`・面 `n-turns.js`・`n-turns.css`。`ui-shots --only next` にあなたの番の 5 枚（各種・返事の節・0 件・どちらも無し・明るい）。その場で答える（N3b）はまだ。再起動は要らない
- 今は N1b-4 まで（N1a-1〜N1a-5・N1b-1〜N1b-4）。`/static/next.html` の会話のタブで会話が読めて、送れる（前を読み足す・下端に付く・既読・「↓ 新しい返事」・下書き・仮の行・失敗で文を戻す・入力欄が伸びた時の下端・タッチで打つ間に下のタブを隠す・焦点の行き先・ソフトキーボードの間の見えている高さまで。動いている行・カードはまだ。ほかの 4 つのタブは準備中の面）。段は P0〜P3・N0〜N6・S・Z と、サーバー側の V1〜V4（`web-ui-home.md` §4）。次は N1b-5（今の殻の設定に「新しい画面を試す」の行）
- 今の画面には段を足さない。止めていた段の扱い（解ける・吸う・閉じる・止めたまま）は `web-ui-rebuild.md` §8。上の各節に残る段の予定より、この節が勝つ

## Bot を持たない人格と Antigravity のエンジン（#530）

- Discord の Bot を持たない人格（Web だけ）と、話題を始めるときのモデルの一覧から選ぶ Antigravity（`agy`）のモデルの設計: `docs/plan/personas-web-antigravity.md`（#530。場所の線 WP0〜WP7・エンジンの線 AG0〜AG8）。Antigravity の人格は立てない（エンジンは話題ごと）。今は WP5 まで（門も入った）。WP6・WP6b・WP7・AG0〜AG8 はまだ
- WP1 は main に入った（コードの DB は v49: `sessions.place`・`persona_channels.place`（`discord` / `local`。今ある行は `discord`）・連番の表 `local_ids`。store `src/store/local-places.ts` の `LocalIdStore` がローカルの番号（先頭が `1` の数字 21 桁）を作る。再同期はローカルの話題を飛ばす）。ローカルの行を作る道はまだ無い（WP3 から）。効くのは再起動の後
- WP1 は v49 で起動した後は戻さない（DB が v49。`migrate` はコードより新しい版の DB を開かない）。戻すなら、起動のときに取った移行の前の控え（`self-agent.db.v48.bak`）から戻すか、v49 の移行を残してほかを戻す
- WP2 は main に入った（ローカルの Gateway `src/discord/local-gateway.ts` の `LocalGateway`。`sendMessage` は番号を返し、`send`・編集・ピン・リアクション・入力中は何もしない。`messageExists`・`channelExists` は true。管理の操作は投げる。`PersonaRouter` は `localGateway` を渡されたときだけ、`place = 'local'` の場所の `gatewayFor` にそれを返す）。`main.ts` はまだ渡さないので、誰も通らない道（WP5 の 1 つ目で必ず渡す形にした）。再起動は要らない
- WP3 の 1 つ目（今在る操作の関所）: 移す（`ChannelOpsQueue.enqueueMove` は `place = 'local'` の話題を列に積まない）・消す（［削除する］はローカルの話題で `deleteChannel` を呼ばず、DB の片付けだけ）・削除の確認（`listDeleteDue` がローカルの話題を外す。§3.3 の 2 を WP4 から前倒し）。ローカルの行を作る道はまだ無いので動きは変わらない（本体の変更なので、効くのは再起動の後）。作る道と `/setup` は WP3 の 2 つ目
- WP3 の 2 つ目（作る道と `/setup`）: deps の `localPlaces`（型 `LocalPersonaPlaces`。述語 `isLocalPersona` と番号）の述語が true の足した人格の話題は、`createTopicSession` が Discord を呼ばずにローカルの番号で `place = 'local'`・`category_id = 'local'` の行を作り、最初の投稿をしない。既定の人格の話題はローカルにしない。`/setup` は述語が true か入口の行が `place = 'local'` の人格の `#<NAME>` を飛ばす。`main.ts` の述語は常に false なので動きは変わらない（本体の変更なので、効くのは再起動の後）。config の `_SURFACE` につなぐのは WP5
- WP4 の 1 つ目（まとめと一覧の場所の書き方）: `src/app/place-refs.ts`（`channelPlaceOf`・`createPlaceRefs` の `isLocal`・`refOf`。WP5 の 1 つ目からは `PersonaRouter` はこれを呼ばず、持ち主と場所を 1 回で引く）。統括のまとめは Discord に投げる文だけローカルの話題を `「題名」（Web）` と書き、履歴の行は `<#ID>` のまま。`/sessions`・ホームパネルのローカルの話題の行は `題名（人格・Web・最終 …）`、`/reminders`・`/projects` の行のローカルの場所は `refOf` の字。ローカルの行を作る道はまだ通らないので、Discord に出る文は変わらない（本体の変更なので、効くのは再起動の後）。記憶の知らせ・`kb_delete`・`cc_send`／`cc_start` は WP4 の 2 つ目、リマインドは 3 つ目
- WP4 の 2 つ目（道具の側）: ローカルの場所では、記憶の変更の知らせを送らずにその場所の履歴に notice の行で書き（［取り消す］無し）、`kb_delete` は確認を送らずに固定の文で投げ（項目は消えない）、`cc_send`・`cc_start` は確認を出さず行も作らずに `not_available` を返す。`main.ts` は 3 つに PR-1 の `placeRefs` を渡す（任意の deps）。ツールの定義・システムプロンプトは変えない（変わるのはローカルの場所でのツールの結果だけなので、キャッシュは外れない）。1 ターンの間にローカルの Gateway に来て履歴に対応の行が無い送信（入力中・途中経過・途中経過の書き換え）と、待ち・Web から閉じる・入口の切り替えの今の動きをテストで固定した。ローカルの行を作る道はまだ通らないので動きは変わらない（本体の変更なので、効くのは再起動の後）
- WP4 の 3 つ目（リマインド）: ローカルの場所で頼んだ知らせのリマインドは、頼んだ場所に出さず既定の人格の Bot で #tasks（無ければ #inbox）に注記 `頼んだ場所: 「題名」（Web）` を付けて出し（`channel_id` は変えない。`ownerConnected` に頼らない）、頼んだ場所の履歴に notice を 1 行（諦めた回も 1 行）書く。場所を引けなかった回は投稿の失敗と同じく次の tick でやり直す。`reminder_set` の結果に、ローカルの場所の知らせの型だけ `note` を足す。`main.ts` は ReminderScheduler と reminder_set に PR-1 の `placeRefs` を渡す（任意の deps）。ツールの定義・システムプロンプトは変えない（キャッシュは外れない）。依頼の型はその入口で今のまま動く。今在るリマインド（全部 Discord の場所）の文と動きは変わらない。ローカルの行を作る道はまだ通らないので動きは変わらない（本体の変更なので、効くのは再起動の後）。これで WP4 は終わり
- WP5 の 1 つ目（振り分けの土台。門は閉じたまま）: `PersonaRouter` は持ち主と場所を 1 回で引き（入口は `entryChannel`、無ければ store の新しい細い読み `TopicSessionStore.ownerPlaceOf`。読みの回数は WP2 より前と同じ）、場所が `local` なら `gatewayFor` はローカルの Gateway、`ownerConnected` は真（Web の発言の関所 `handler.ts` が、設定に無い人格のローカルの話題を既定の Bot の接続で断らない）。`localGateway` は必須の deps で、`main.ts` は `LocalIdStore` を 1 つ作って `PersonaRouter` と `localPlaces` に渡す。まとめは Discord に投げる文が 2000 字を超えるときだけ行を減らして作り直す（2000 字以内なら今と 1 字も変わらない）。述語は常に false のままで、今在る行は全部 Discord なので動きは変わらない（本体の変更なので、効くのは再起動の後）。**ローカルの行ができた後は戻さない**（戻すとローカルの番号が本物の Discord に行く）
- WP5 の 2 つ目（起動のとき。門は閉じたまま）: `src/app/local-entries.ts`。`main.ts` は store の直後（Discord・Web の待ち受けより前）に `checkPersonaPlaces`（述語と、設定に在る足した人格の入口（番号の在る行）・削除済みでない話題（store の `TopicSessionStore.hasPlaceOtherThan`）の場所が食い違えば、両向きとも人格ごとに 1 文を出して exit 1。人格の場所は id に付き、後から変えられない）→ `ensureLocalEntries`（`/setup` 済みの許可サーバーごとに、述語が true の人格の入口が無ければローカルの番号で `place = 'local'` の行を作り、log に 1 行）。`/setup` の応答は変えない。述語は常に false のままで、今在る行は全部 Discord なので、検査は通り入口は作らない（動きも log も変わらない。効くのは再起動の後）。門（PR-3）と対で入れる（門の後、食い違った行を守るのはこの検査だけ）
- WP5 の 3 つ目（門）: `SELF_AGENT_PERSONA_<ID>_SURFACE`（`discord` 既定 / `web`）を読む（`PersonaConfig.surface`。`web` はトークン不要で、書くと設定エラー。知らない値・`SELF_AGENT_PERSONA_DEFAULT_SURFACE` も設定エラー。`web` の人格が在るのに Web が無効でも設定エラー）。`main.ts` は Discord の Bot を `surface` が `discord` の人格だけに作り（Client・#system の接続の知らせ・終わるときに止める Bot の一覧から外れる）、Web だけの人格の runtime はローカルの Gateway（振り分けと同じ 1 つ）で接続はいつも真（`personaBot`）、述語 `isLocalPersona` は設定の `surface` から答える（`webPersonaPredicate`）。`/new` の `persona` の選択肢と作るときの検査は Discord の人格だけ。`/api/status`・`GET /api/channels` は変えない（Web だけの人格も「接続中の Bot」と出る。WP6 で `surface`）。`_SURFACE` を書かない設定では何も変わらない。効くのは再起動の後（v49 への最初の移行も同じ再起動）。#530 で戻して良いのはこの PR だけ（設計書 §3.4 の 2）
- 門のコードを戻す（PR-3 の revert）前に、Web だけの人格を `SELF_AGENT_PERSONAS` から外す。ローカルの入口が在る人格を Discord の人格として起動すると、起動の検査が断る
- WP6b（どの会話でも `<#番号>` を題名に替える）・WP7（画面で人格を選ぶ）と AG8（画面のモデルの一覧に Antigravity を出す）は、#528 の新しい画面の段に吸う（`docs/plan/web-ui-rebuild.md` §8）
- AG0（この機械での実測。サブスクの枠を使う）は、オーナーが `agy` を入れてサインインした後に、回して良いかを訊いてから

## 利用枠の上限のやり直し（#483）

- 利用枠の上限で止まったターンを、解けたら自動でやり直す設計: `docs/plan/rate-limit-retry.md`（#483。段 PR-0〜PR-4。今は PR-0（仕様）だけ）

## プロンプトキャッシュが外れた変更の記録

規則は `CLAUDE.md` の「プロンプトキャッシュの規則」。ここは、どの変更でどのセッションのキャッシュが 1 回外れたか（外れる見込みか）の記録。

- CC7（cc_list・cc_send・cc_start のツールとシステムプロンプトの 1 行）を入れた再起動の後は、全セッションの次のターンで 1 回キャッシュが外れる（SELF_AGENT_CC が無効でも同じ。ツールは無効でも定義するため）
- M6（session_open の project・text、topic_list・topic_move のツールと、システムプロンプトの数行。docs/plan/web-ui-v3.md §4）を入れた再起動の後は、全セッションの次のターンで 1 回キャッシュが外れる（Web UI・SELF_AGENT_CC が無効でも同じ。ツールは無効でも定義するため）。プロジェクトのセッションの PROJECT_APPEND の変更は、新しい会話から効く
- #451 の PR-0（session_open の引数 model）を入れた再起動の後は、全セッションの次のターンで 1 回キャッシュが外れる（軽いモードもプロジェクトのセッションも。自前のツールは両方に付くため）。引数の describe の文は後で変えない
- H4a（プロジェクトのセッションの通常のターンで AskUserQuestion を使えるようにした）を入れた再起動の後は、今あるプロジェクトのセッションの次のターンで 1 回キャッシュが外れる見込み（ツールの集合が変わるため。軽いモードは変わらない）
- H4b（/mode）は軽いモードにもプロジェクトのセッションのツール・システムプロンプトにも触らない。許可のモードを変えたセッションの次のターンの外れ方は実機で確かめる
- #448（右腕の口調・但し書き・訊き返しの文）を入れた再起動の後は、軽いモードの全セッションの次のターンで 1 回キャッシュが外れる（プロジェクトのセッションは外れない。`PROJECT_APPEND` は変えていない）
