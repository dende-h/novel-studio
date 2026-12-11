# CODEMAP — novel-studio コード地図

**用途**: コード調査の入口。「何をどこで直すか」をここで当たりをつけてから、必要なファイルだけ開く。
全文検索より先にここを読む。ここに無い＝新しい領域、ということ。

**更新規約**: 実装・修正のあとは `/codemap-update` スキルで本ファイルを追従させる（→ `.claude/skills/codemap-update/`）。

---

## 0. 30秒でわかる全体像

ローカルファーストの小説執筆ツール。原稿は既定で端末内（IndexedDB）にのみ置き、
クラウド同期・バックアップは有料オプトイン（at-rest 暗号化）。書き出し先は EPUB / 投稿サイト別TXT・ZIP / カクヨム互換ZIP / コトノハ-grove-（脚本の作品は体裁を整えたテキスト）。

```
ブラウザ (Vite + React 19 + Tailwind4 + PWA)
  src/ui/   ← React・画面・ストア・同期クライアント
  src/core/ ← 純TS。React を import しない。TDD の主戦場
        │  (fetch)
Cloudflare Pages Functions
  functions/api/ ← 同期・バックアップ・課金・MCP・認証
        │
  D1 (メタ/課金/トークン) + R2 (暗号化ブロブ) + Clerk (認証) + Stripe (課金)
```

**最重要の境界**: `src/core/` は `src/ui/` と React を import してはいけない（03-architecture.md §2）。
状態管理ライブラリ（Redux/Zustand）は不使用 — 自前 `useSyncExternalStore` ストア。

---

## 1. 「◯◯を変えたい」→ 見るべき場所

| やりたいこと | まず開くファイル |
|---|---|
| 本文の記法ボタン・ショートカット | `src/ui/components/EditorPane/notation.ts`（一覧・表示・キー判定を共有。PC/スマホの出し分けは `notationItems(scriptMode, surface)`）、挿入と脚本の Tab 字下げ／Enter 継続は `editor-pane.tsx` |
| 脚本形式（柱・ト書き・セリフ）の判別・原稿用紙の組版・書き出し | 判別 `src/core/script/index.ts`、書式チェック `src/core/script/proofread.ts`、原稿用紙（禁則・頁割り・前付け）`src/core/script/layout.ts`、紙のプレビュー `src/ui/components/ScriptSheet/`、脚本の Word `src/core/exporter/toDocx.ts`・テキスト `src/core/exporter/toScriptText.ts`、形式・梗概（`Work.synopsis`）は `src/ui/components/WorkMetaDialog/`、公開 v7 は `src/ui/_api/publish.ts`。EPUB・なろう・カクヨムは小説専用 |
| **小説の推敲**（推敲画面・指摘ごとの直す／このまま・執筆画面の「直す箇所」・項目のオン／オフ）を変える（COT-40。COT-30 の本文下の推敲チェックを置き換え） | 指摘のルールは `src/core/proofread/rules.ts`（作法・出現ごと・位置つき）と `variants.ts`（表記ゆれ辞書・`variantFindingsForLine`）、入口は `src/core/proofread/index.ts`（`proofreadNovel`＝位置つきの `Finding[]`・辞書と自動の表記ゆれの重なりをまとめる）。判断（直す／このまま）・照合・「直す箇所」の判定と位置決めは `src/core/proofread/decisions.ts`（`decide` `undecide` `classify` `withNth` `occurrencesOf` `openFixes` `locateFix`）、保存は `src/core/storage/proofreadRepository.ts`（`proofread:<workId>:<episodeId>`・同期とバックアップに相乗り）。画面は `src/ui/components/ProofreadView/`（`activeScreen === 'proofread'`・PC＋無料会員以上＋小説）、執筆画面の一覧は `src/ui/components/FixListButton/`、入口と「本文で直す」は `App.tsx`（`enterProofread`・`pendingFix`）。判断の読み書きは `src/ui/hooks/use-proofread-record.ts`、確認する項目（既定は未選択・作者が選ぶ）は `src/ui/hooks/use-proofread-prefs.ts`（localStorage `ns-proofread-on`）と `ProofreadView/rule-toggles.tsx`（ホバーで項目の説明＝core の `NOVEL_RULES[].description`）。脚本の書式チェックは `EditorPane/proofread-panel.tsx` のまま。設計は `docs/specs/COT-40/` |
| **推敲のくわしい確認**（形態素解析：表記ゆれの自動発見・一文の中の同じ助詞・ら抜き言葉・よく使う言葉・文末の偏り）を変える | ルールは `src/core/proofread/morph/`（`token.ts`＝lindera の出力→位置つきトークン・`auto-variant.ts`・`doubled-particle.ts`・`ra-nuki.ts`・`frequent-words.ts`（副詞・形容詞・形容動詞と接続詞）・`sentence-endings.ts`（文末の偏り）。テストは `morph/__fixtures__/samples.json`＝`scripts/gen-morph-fixtures.mjs` で実物から作る）、セリフと地の文は `dialogue-ratio.ts`＋`quotes.ts`、用語集のユーザー辞書は `user-dict.ts`。解析器は `src/ui/proofread/`（`analyzer.worker.ts`＝Worker・`analyzer-engine.ts`＝本体（Node テスト可）・`analyzer-client.ts`＝起動停止と状態・`unzip.ts`・`protocol.ts`）と `src/ui/hooks/use-morph-analyzer.ts`。辞書（IPADIC＋SudachiDict の今の言葉・COT-59）は `scripts/build-dict.mjs`（手で回して作る・足す語の選び方は `src/core/proofread/morph/dict-supplement.ts`）→ GitHub Release → `scripts/fetch-dict.mjs`（URL と SHA-256 を固定・`public/dict/` へ・名前は `scripts/dict-file.mjs`）、ライセンス表記の元は `scripts/dict/`。テストの `morph/__fixtures__/samples.json` は COT-40 の辞書の出力を基準に残す（作り直さない）、名前の候補の例文は `names.json`・`fictional-names.json`。プリキャッシュ除外は `vite.config.ts` と `scripts/check-precache.mjs`。依存の例外は `docs/requirement/03-architecture.md` §3 |
| **用語集に無い名前**（推敲画面の「分析」の候補一覧・用語集に登録・外す／戻す）を変える（COT-59） | 候補づくりは `src/core/proofread/morph/name-candidates.ts`（`findNameCandidates`＝手がかり6種・回数の線・分類と読みの推定・`HONORIFIC_STOP_WORDS`、`inlineSignalsOf`＝ルビと `[[ ]]`）。Worker では `src/ui/proofread/analyzer-engine.ts` の `analyze` が `names` を返す（解析前に全角空白を半角へ＝`forTokenizer`）。欄は `src/ui/components/ProofreadView/name-candidates-section.tsx`（行が消えたときのフォーカス）、絞り込み（いまの用語集・外した語・作り直し中は前回の結果）は `proofread-view.tsx`。登録は `App.tsx` の `quickCreate`／`registerName`（`GlossaryEntryForm` の `onCloseAutoFocus` で閉じた結果を返す）。外した語は `src/core/proofread/name-dismissals.ts`＋`src/core/storage/nameDismissalRepository.ts`（`proofread-names:<workId>`・同期の種類 `proofreadNames`・バックアップの欄 `nameDismissals`）と `src/ui/hooks/use-name-dismissals.ts`。設計は `docs/specs/COT-59/` |
| **推敲の作品の決まり**（例外＝この作品では指摘しない・表記の好み＝◯◯にそろえる・選んだ結果からの提案・決まりの一覧）を変える（COT-62） | 純ロジックは `src/core/proofread/work-rules.ts`（`ProofreadRulesSchema`・`addException` `setPreference` `removeRule` `decline` `undecline`・`applyExceptions`＝`proofreadNovel` の `rules` で例外を外す・`suggestRule`＝直前の判断が線（このまま3回・直す2回）を超えたときだけ・`suggestionText` `ruleRows`）。指摘の手がかりは `Finding.rule`／`Finding.variant`（`types.ts`）で、表記ゆれは `variants.ts`（好み・`variantSpansForLine`＝好みを当てる前の位置で自動との重なりを判定・`variantFormOf`＝判断の文字列を組の書き方に当て直す）と `morph/auto-variant.ts`（`autoGroupKey`・好み）、ら抜き言葉は `morph/ra-nuki.ts`（キーは原形のら抜きの形）、同じ語の連続は `rules.ts`。保存は `src/core/storage/proofreadRulesRepository.ts`（`proofread-rules:<workId>`・同期の種類 `proofreadRules`・バックアップの欄 `proofreadRules`）と `src/ui/hooks/use-proofread-rules.ts`。画面は `proofread-view.tsx`（見出しの「この作品の決まり（N）」・提案はチップと一覧のスクロールの間・全話の判断は `ProofreadRecordRepo.listByWork`）、`finding-list.tsx`（カードの「この作品では指摘しない」と表記ゆれの `DropdownMenu`）、`work-rules-panel.tsx`・`rule-suggestion.tsx`。設計は `docs/specs/COT-62/` |
| 記法（ルビ・傍点・`[[参照]]`）の解釈を変える | `src/core/parser/parseNotation.ts` + `src/core/schema/index.ts` |
| プレビューのマークダウン（見出し・リスト・表・引用）を変える | `src/core/markdown/index.ts`（本文は非対応。効くのはプロット・世界観・用語集の記法つき欄） |
| 書き出し（EPUB/なろう/カクヨム/HTML）の出力を変える | `src/core/exporter/` 配下（形式ごとに1ファイル） |
| 投稿サイト原稿の取込・Web投稿・公開記法変換 | プロファイルは `src/core/sites/portability.ts`、記号のエスケープは `src/core/sites/literal-notation.ts`、取込は `src/core/importer/manuscript.ts`（TXT/ZIP・入力パスと容量集計）・`src/core/importer/site-formats.ts`（目次・話境界）・`src/core/importer/markup.ts`（EPUB/HTML）・`src/ui/_utils/manuscript-pdf.ts`（PDF）。入口は単独ページ `src/ui/components/ImportPage/`（`#/import`・原稿取込とバックアップ復元を統合）・各話への差し替えは `src/ui/components/TextImportDialog/episode-import-dialog.tsx`、ファイル読取の中断は `src/ui/_utils/manuscript-file.ts`、出力は `src/core/exporter/toPostingSite.ts`・`src/core/exporter/posting-files.ts` と単独ページ `src/ui/components/ExportPage/`（`#/export`）、公開ページは `src/ui/notation-converter.tsx` |
| テキスト（.txt／貼り付け）の取り込み＝見出し行・罫線区切りで話に分けて新しい作品にする（COT-31） | 分割・文字コード判別・Work 組み立ては `src/core/importer/`（`splitEpisodes` `decodeTextFile` `buildImportedWork`）と `src/ui/components/TextImportDialog/manuscript-episodes.ts`。画面は単独ページ `src/ui/components/ImportPage/`（`#/import`・原稿取り込み／バックアップ復元タブ）、各話への1話差し替えは `src/ui/components/TextImportDialog/episode-import-dialog.tsx` |
| **朗読制作・MP3書き出し**を変える | 専用ルート `#/narration/<workId>/<episodeId>` は `src/ui/Root.tsx`、画面は `src/ui/components/NarrationPage/narration-page.tsx`（ひとり朗読のみ・一話全体/1ブロック選択・上書き再生成・7日一時保存のみ・1話MP3保存のみ）、共通プレーヤーは `src/ui/components/NarrationPage/narration-player.tsx`、画面から独立した状態・生成・即上書き採用・通信は `src/ui/narration/service.ts`。話別設定・冒頭試聴範囲は `src/core/narration/resolve.ts`、API用テキストは `src/core/narration/provider.ts`、音声結合は `src/ui/narration/audio.ts` と `src/core/narration/mp3.ts`。端末の設定・採用音声キャッシュは `src/core/storage/narrationRepository.ts`（クラウド耐久音声保管 `/api/narration-assets` は廃止・設定JSONのみ同期）。APIは `functions/api/narration.ts`、プランと声の許可リストは `functions/api/_lib/narration.ts`。実行と期限切れ削除は `workers/narration/worker.ts`（同時並列2に抑制） |
| ビジュアルノベル書き出し（ゲーム化・演出譜）を変える | `src/core/game/`（判別・演出譜・テンプレ背景・持ち込み背景・`continuity.ts`）+ `src/core/exporter/toNovelGame.ts`（プレイヤー本体は `novelGamePlayer.ts`）。**機能フラグ `GAME_FEATURES`（`src/core/game/features.ts`）は `{ se: false, bgm: false, sprite: false }`**＝背景・話者・場面の切れ目に特化（旧データのスキーマ欄は optional で後方互換維持）。演出エディタは `src/ui/components/StagingView/`（話者クイックチップ・未設定セリフジャンプ・キーボード上下移動・引き継ぎ背景プレビュー・持ち込み背景管理）、テンプレ配信は `VITE_GAME_TEMPLATES_ORIGIN` 指定で R2 公開 CDN 直配信（未指定時は `functions/game-templates/[[path]].ts`＋Edge Cache）。永続化は `src/core/storage/stagingRepository.ts`（演出譜）と `gameAssetRepository.ts`（持ち込み背景） |
| サウンドノベルの効果音（合成SE＋運営テンプレの音声ファイル）を変える／**出す・しまう** | **いまは画面・MCP・書き出しから外している**（D-GAME-SE-HOLD）。出し入れは `src/core/game/features.ts` の `GAME_FEATURES.se` だけ（演出エディタの欄とレーン・`resolveTemplateSes`・exporter の `se` 読み飛ばし・MCP のスキーマと `setStagingCues`・管理ページのタブが揃って切り替わる。フラグを立てた状態の検証は各 `*.test` が `vi.mock('@/core/game/features')` で、落ちた状態は `*.features.test`）。合成レシピは `src/core/game/sePresets.ts`（`PRESET_SES`＝12 種・`presetSe` `sePeriod`＝環境音のループ周期。レシピの語彙は白/ピンク/ブラウンのノイズ・hp/bp/lp・a/s のエンベロープ・mf/md の揺らぎ・rv の残響。鳴らし方は `Cue.seRepeat`＝1回/2回/ループ・止めるのは予約キー `SE_STOP`）。音声ファイル（目録 kind `se`・mp3/m4a）は `templates.ts` の `mergeSeCatalog` で合成に重なり、exporter がシナリオ `ses[key]` を `{steps}`（合成）か `{src}`（ファイル・zip は `assets/se/<slug>.mp3`・投稿は契約 v6 の `asset:<id>`）で載せる。解釈はプレイヤー（`novelGamePlayer.ts` の `playSe` `startLoopSe`＝`src` は fetch→decodeAudioData）とアプリ試聴 `src/ui/_utils/sePlayer.ts`（`playCatalogSe`）の2箇所——**両方を同時に直す** |
| サウンドノベルの **BGM**（運営のオリジナル曲・D-GAME-BGM）を変える | **組み込みの枠 24 曲**は `src/core/game/bgmPresets.ts`（`PRESET_BGMS`＝slug・曲名・分類 calm/emotion/tense/scene・用途。音の実体は無い・制作プロンプトは `docs/game/bgm-presets.md`）。目録の kind `bgm`（`src/core/game/templates.ts` の `mergeBgmCatalog`＝枠に目録を重ねる・`isBgmReady`＝実体の有無（無ければ「準備中」で選べるが鳴らない・`BGM_PENDING_LABEL` は `template-picker.tsx`）・`catalogBgmKeys`・命名 `bgm-<曲調>-<曲名>.mp3`・ループ区間は `TemplateEntry.loopStart/loopEnd`）。演出は `Cue.bgm`（`preset:bgm/<slug>` か予約キー `BGM_STOP`＝`src/core/game/index.ts`。**次の曲か stop か場面の切れ目（暗転）まで続く**＝`continuity.ts` の bgm レーン・プレイヤーの `bgmAt`・exporter の載せ直し判定の 3 箇所が `sceneBreak` で揃って下ろす）。書き出しは `toNovelGame.ts`（曲が変わるページにだけ `pages[].bgm`・使った曲だけ `bgms[key]`＝zip は `assets/bgm/<slug>.mp3`・投稿は契約 v6 の `asset:tpl-bgm-<slug>`）、プレイヤーは `novelGamePlayer.ts` の `startBgm` `syncBgm`（Web Audio のループ区間・file:// は `<audio loop>` に倒す・メニューの BGM あり/なし）。画面へは `src/ui/game/template-catalog.ts` の `resolveTemplateBgms` `templateBgmKeysOf`（プレビュー・書き出し・投稿の 3 箇所が呼ぶ）、演出エディタの欄は `staging-view.tsx`、試聴は `src/ui/_utils/bgmPlayer.ts`（`toggleCatalogBgm`＝ループ区間ごと・`BgmPreviewButton` は `template-picker.tsx`）。MCP は `set_staging` の `bgm` と `get_staging` の一覧。**プレイヤーとアプリ試聴の 2 箇所を同時に直す** |
| サウンドノベルの grove 公開（契約 v4〜v6）を変える | leaf 側は `src/ui/_api/publish.ts`（`attachEpisodeGames`＝話ごとのプレイヤー同梱・対象は作者が選んだ話だけ＝`novelGameEpisodeOf`・`GAME_FONT_HREF`。**素材の実体は作品ぶん1回**＝`work.gameAssets` と `buildNovelGamePlayer` の `asset:<id>` 参照・契約 v5。音声（BGM・効果音ファイル）を載せるときだけ v6）と公開ページの切り替え（`PublishPage` の話一覧にある行スイッチだけ＝作品ぜんたいの切り替えは無い・`WorkPlatform.novelGameEpisodes`／`novelGame` は前回載せたかの控え）。インライン書き出しは `src/core/exporter/toNovelGame.ts` の `buildNovelGameHtml`。grove 側は novel-platform の `kotonoha-bundle.ts` / `import-work.ts`（契約文書は先方の `novel-platform:docs/architecture/kotonoha-import-contract.md`） |
| 立ち絵（誰をどの席に立たせるか・登録） | **話者とは独立**（D-GAME-SPRITE-FREE）：`Cue.sprites`＝席（l/c/r）ごとの `{ pos, character, expression }`。旧式の `appear`/`expression` は `spriteCuesOf`（`src/core/game/index.ts`）が読み替える。演出エディタ（右の欄の並びは場面の切れ目→背景→切り替え方→BGM→話者→立ち絵→この行から見る→外す・外すのは `ConfirmDialog` 経由・ヘッダに「この話の演出をすべて外す」＝`clearAllCues`）は `src/ui/components/StagingView/staging-view.tsx` の `renderSeatEditor`（左・中央・右の 3 欄＝セリフでも地の文でも同じ。人物を選んでからその席で立ち絵を登録する）。席の選択肢は「変更しない(前の行を引継ぐ)」（既定・空）／「立ち絵なし」（D-GAME-CUE-LABELS）。cue の `hideSprite` はスキーマ・MCP・一覧の印に残るが画面の欄は無い（D-GAME-SPRITE-OFF）。図鑑からは `src/ui/components/GlossaryView/sprite-section.tsx`（人物ページの立ち絵欄）。正本はどちらも `gameAssetRepository.ts`（character/expression で紐づく） |
| 持ち込み素材のクラウド保管（有料・枚数上限）を変える | API は `functions/api/game-assets.ts`、上限と判定は `src/core/game/assets.ts`（`HOSTED_ASSET_LIMIT` `hostedAssetVerdict`）、配線は `src/ui/game/asset-hosting.ts`（下り取り込み）、管理 UI は `src/ui/components/StagingView/asset-manager.tsx` |
| **運営テンプレ（背景・立ち絵・効果音・BGM）の目録・管理ページ・配信**を変える（D-GAME-TEMPLATE-CMS） | 目録と合流は `src/core/game/templates.ts`（`TemplateManifest` `mergeBackgroundCatalog` `mergeSpriteCatalog` `mergeSeCatalog` `mergeBgmCatalog` `parseTemplateFilename`＝**ファイル名がキー**（画像は kind bg/sprite・音声は `bgm-` で始まれば bgm、それ以外は se）・`applyTemplatePatch`・読み方は寛容＝読めない項目を落とす）。画面へ配るのは `src/ui/game/template-catalog.ts`（`useTemplateCatalog` `resolveTemplateBackgrounds`＝書き出し・投稿へ画像を持ち込み素材と同じ経路で渡す・`setTemplateCatalog`）。一覧の部品は `StagingView/template-picker.tsx`。管理ページは `src/ui/components/AdminTemplatesPage/`（`#/admin/templates`・staff だけ・`use-staff.ts`）。サーバは読み口 `functions/game-templates/[[path]].ts` と管理 API `functions/api/admin/templates.ts`、R2 のキーは `functions/api/_lib/templates-store.ts`（`_templates/`）。**stg で入れた素材を本番へ写す**のは `scripts/copy-templates.mjs`（`pnpm templates:copy-to-prod`・バケットが環境で別なため）。組み込み SVG（`presets.ts` `spritePresets.ts`）は画像が入るまでの控え。BGM は枠だけ組み込み（`bgmPresets.ts`・管理ページに「曲なし」の印で並び、同じ名前の mp3 を入れると埋まる） |
| 集中モード・入力行を中央に保つ（COT-45） | `src/ui/hooks/use-writing-mode.ts`（端末設定・Alt+Shift+F で集中／Alt+Shift+G で行を中央に・全画面。集中・行を中央に・本文の縦書きは PC＝lg 以上だけで、スマホは横書き・通常表示に固定）、`use-typewriter-scroll.ts`（textareaの追従と可視領域）、`src/ui/components/WritingModeControls/`（ダッシュの右の入口・終了操作・`focus-toolbar.tsx`＝表示設定）、`EditorPane/notation-buttons.tsx`（共通の記法・ショートカット）、`App.tsx`・`AppShell/`・`EditorPane/`（周辺の表示切替）。仕様・検証は `docs/specs/COT-45/` |
| プレビューのスクロール・入力位置への追従 | `src/ui/components/PreviewPane/preview-pane.tsx`（縦書きホイール・記法を除いたキャレット位置の照合）、`EditorPane/editor-pane.tsx` の `onCaretChange` → `App.tsx` の `previewPosition` |
| エディタの入力・ショートカット・サジェスト | `src/ui/components/EditorPane/` |
| 作品全体の検索・置換・一致への移動 | `src/core/search/workSearch.ts` + `src/ui/components/WorkSearchPanel/` + `src/ui/store/editorStore.ts`（この話の結果/個別置換は `src/ui/components/EditorPane/replace-panel.tsx`） |
| 保存・自動保存・undo・開いている作品の状態 | `src/ui/store/editorStore.ts` |
| データの永続化・スキーマ移行 | `src/core/storage/*Repository.ts` |
| 用語集（`@`参照の解決先・**コトノハ-grove- へ送られる**）の挙動 | `src/core/glossary/index.ts` + `src/ui/components/GlossaryView/` |
| 用語集の**「対話」**（一問一答で項目を育てる・D-DLG-*）を変える：質問セット・公開の既定・進み具合・MCP の `dialog` | 質問の正本と純ロジックは `src/core/glossary/dialog.ts`（`BASE_QUESTIONS` `DEEP_QUESTIONS` `DIALOG_KINDS`・`applyDialogPatch`＝MCP と画面が共用するパッチ規則・`dialogToPlainText` `questionsToPlainText`）、ボットの台本は `dialogSession.ts`（`beginSession` `submitAnswer` `skipQuestion` `pickQuestion` `runChip`）。画面は `GlossaryView/dialog-pane.tsx`（会話ログ＋入力欄・答えるたびに保存）と `dialog-note-section.tsx`（フォーム側の「対話ノート」＝行ごとに直せる・見出しで畳める＝畳んでも先頭の数行とボタンは見え下端を薄くする・畳んだ状態は localStorage `ns-glossary-note-open`）。答えの器は `GlossaryEntry.dialog`（公開バンドルからは落とす＝`publish.ts` の `toBundleGlossary`）。質問を足す・消すときは `DIALOG_VERSION` を上げ、鍵は消さない |
| 世界観設定（作者専用・**公開されない**）の挙動 | `src/core/plot/index.ts`（`WORLD_SLOTS` ほか）+ `src/ui/components/PlotView/world-view.tsx` |
| `@`/`[[` サジェストの挙動 | 判定・候補は `src/core/glossary/index.ts`、見た目は `src/ui/components/EditorPane/ref-suggest.tsx`、本文以外の入力欄は `src/ui/components/NotationField/` |
| プロット（幕×ビート・伏線・秘密） | `src/core/plot/index.ts` + `src/ui/components/PlotView/plot-view.tsx` |
| 執筆中に見る「この話のプロット」パネル（一覧＋ビート詳細の二段ドロワー） | `src/ui/components/PlotPeek/`（`plot-peek.tsx` 一覧 ＋ `beat-detail.tsx` 詳細）+ 表示ヘルパは `src/ui/plot/beat-ui.ts` |
| マインドマップ／相関図／アウトライン | `src/core/structure/` + `src/ui/structure/` + 各 View |
| クラウド同期の競合・差分ロジック | `src/core/sync/plan.ts`（純ロジック）→ `src/ui/sync/sync-service.ts`（配線） |
| 同期 API の挙動 | `functions/api/sync/` |
| 課金・会員判定 | `src/core/billing/` + `functions/api/billing/` + `functions/api/_lib/membership.ts` |
| 無料／有料の線（どの機能をどの状態で出すか） | `src/ui/Root.tsx`（`canUseCreativeTools` ほか）+ `src/ui/auth/derive-status.ts` |
| AI/MCP 連携（外部から原稿を編集・全画面の更新通知） | `src/core/mcp-edit/index.ts` + `functions/api/_lib/mcp-server.ts`。未取り込み更新の全画面通知は `src/ui/hooks/use-mcp-update-context.ts` + `src/ui/components/McpUpdateButton/`（`TopAppBar`/`PageLayout`/`NarrationPage` に共通表示） |
| MCP コネクタの接続（OAuth・**認可サーバーは自前**） | 純ロジックは `functions/api/_lib/oauth-server.ts`、SQL は `oauth-store.ts`（migration 0010）、窓口は `functions/api/oauth/[[path]].ts`、同意画面は `src/ui/components/OAuthConsent/` ＋ `functions/api/oauth/consent.ts`、ディスカバリは `functions/_middleware.ts`。**利用者向けの接続手順**（タブは Claude / ChatGPT・Bearer 直接設定は折りたたみ）は `src/ui/components/McpConnectDialog/mcp-connect-dialog.tsx`、同じ手順のヘルプ掲載は `src/ui/components/HelpPage/help-page.tsx`、公開の案内は `public/lp/ai/index.html` と `public/llms-full.txt`——**文言は 4 か所を揃える**。経緯と決定表は `docs/requirement/10-mcp-oauth.md` |
| **UI 部品・ヘルパを新規に作りたい** | まず §3「共通部品カタログ」で在庫を確認する（重複作成の防止） |
| **掲示板**（記名式スレッド・お知らせ・アンケート・通報）の挙動 | 画面は `src/ui/components/BoardPage/`、判断は `src/core/board/`、SQL は `functions/api/_lib/board-store.ts`、窓口は `functions/api/board/` |
| **掲示板通知・イベント**を変える | 仕様は `docs/specs/board-notifications-and-events.md`、通知の画面状態は `src/ui/board/board-notifications-provider.tsx`、SQL は `functions/api/_lib/board-notification-store.ts` と `functions/api/_lib/board-event-store.ts`、共有ページは `functions/events/[threadId].ts` |
| 掲示板に貼られた外部リンクの OGP（取得可否・画像の許可表） | `src/core/board/link.ts`（判定）+ `functions/api/_lib/board-link-fetch.ts`（取得とキャッシュ） |
| **小説投稿サイトの紹介**（`#/sites`）に載せるサイトを足す・外す・紹介文を直す | 一覧は `src/core/sites/index.ts`（`POSTING_SITES`＝掲載の了承をいただいたサイトだけ・サイト名・URL・紹介文・バナー＝相手の og:image の URL。足すときに相手の OGP を読んで写す）、画面は `src/ui/components/PostingSitesPage/`（バナーは相手のサーバから直接読む・複製しない・切り抜かない）、導線はサイドバーのフッター（`SideNav`）。閲覧者のアクセスが相手に届くことは `public/privacy.html` の 4 章に書いてある＝**読み込み方を変えたらここも直す** |
| **ペンネーム（表示名）**の扱い — ヘッダ・サイドバー・新しい作品の著者・掲示板の表示名は同じ 1 つ | 判定は `src/core/profile/account.ts`、配線は `src/ui/hooks/use-pen-name.ts`、編集は `src/ui/components/ProfileDialog/`（Root が 1 つだけ持つ）、正本はサーバの `board_profiles.display_name` |
| コトノハ-grove- への直接投稿・双方向同期（契約 v9・Pull/Push・409 競合）・表紙デザイン／帯／雰囲気・話ごとの公開状態・2つの約束を変える | 装丁・雰囲気の定義は `src/core/schema/work-presentation.ts`、突合と安全マージは `src/core/grove/index.ts`（`planGroveListSync` `mergePulledWork`）、一覧/Pull API は `src/ui/_api/grove.ts`、Push v9 とバンドルは `src/ui/_api/publish.ts`、自動取り込み・更新バッジは `src/ui/components/Library/library.tsx`、設定・確認・競合解消は `src/ui/components/PublishPage/publish-page.tsx`・`presentation-fields.tsx`・`cover-preview.tsx`・`grove-conflict-dialog.tsx` |
| **コトノハ-grove- （grove）の作者名** — コトノハ-leaf- のペンネームとは**別物**（D-PENNAME-GROVE）。語も分ける（ペンネーム／作者名） | `src/ui/components/PublishPage/publish-page.tsx` の `AuthorNameCard`（投稿前に名前を見せる）＋ `author-register-card.tsx`（登録）。取得は `src/ui/_api/author.ts`。変更の口は コトノハ-grove- の `/settings` |
| **各ページの「はじめ方」**を変える | `src/ui/components/FeatureIntro/feature-intro.tsx`（共通表示・文言）、`src/ui/components/HelpPage/help-page.tsx`（読み返す入口） |
| **朗読制作の初回案内**を変える | `src/ui/components/TopAppBar/top-app-bar.tsx` の `NarrationEntry`（端末内の初回表示フラグ） |
| **更新のお知らせ（リリースノート）**を足す（リリースのたびに 1 件・本番に出た日 JST・利用者に見える変更だけ） | `public/updates.html`（`/updates`・いちばん上へ足す・書き方は先頭のコメントと toc-copy）。導線は静的ページのフッター・`src/ui/components/PageLayout/`・LP のフッター・ヘルプの FAQ・`public/sitemap.xml`・`public/llms.txt` |
| 解約後の復元猶予中の案内（ライブラリ上部・復元／書き出し／再開。アプリは塞がない・復元の前に端末のデータを自動で書き出す） | `src/ui/components/RestoreGrace/` + `src/ui/Root.tsx`（`canRestore`・Library の `notice`・`downloadLocalBackup`）+ `src/ui/components/CloudBackupDialog/`（`beforeRestore`）+ `src/ui/auth/clerk-gate.tsx` |
| 解約して猶予が切れた人のクラウドデータ削除（reaper・ログインと掲示板は残す） | `src/core/billing/reap-policy.ts` + `functions/api/billing/reap.ts` + `functions/api/_lib/purge.ts` |
| 画面遷移・ルート追加 | `src/ui/Root.tsx` + `src/ui/hooks/use-hash-route.ts` |
| DB スキーマ | `migrations/*.sql` + `wrangler.toml` |
| ランディングページ（機能紹介・プラン表・スクリーンショット） | `public/lp/index.html` + `public/lp/shots/`（AI 連携の案内ページは `public/lp/ai/index.html`。FAQ を直したら同じファイルの JSON-LD の FAQPage も直す） |
| **検索・AI 検索向けの案内**（robots・sitemap・llms.txt・JSON-LD・MCP の名刺）。leaf は学習用クローラーも許可（D-AIS-TRAIN） | `public/robots.txt` `public/sitemap.xml` `public/llms.txt` `public/llms-full.txt`、JSON-LD は `index.html` `public/lp/index.html` `public/lp/ai/index.html`、MCP の名刺は `functions/api/_lib/server-card.ts`（Registry 用の `server.json` と揃える）。突き合わせは `functions/static-seo.test.ts`。決定と本番後の手作業は `docs/requirement/12-ai-search.md` |
| ユーザー向け文言（LP・案内・ボタン・エラー等）を書く/直す | `.claude/skills/toc-copy/`（トーン・用語表・マイクロコピーの型） |
| 小説本文の執筆・推敲（MCP/ローカル） | `.claude/skills/novel-writing/`（執筆制約・レビュー観点） |
| 小説原稿の機械検査（textlint）のルール・AI臭辞書 | `tools/novel-textlint/`（アプリ本体とは独立。README 参照） |
| note記事・設計文書・レポートなど仕事の文書を書く/直す | `.claude/skills/natural-japanese/`（coji/natural-japanese の同梱コピー。出自と更新手順は同 `UPSTREAM.md`） |
| Linear の issue を要件定義・設計・UIプロトタイプ・仕様書・実装依頼まで仕上げる | `.claude/skills/linear-spec/`（撮影 `scripts/shoot.mjs`・テンプレ `templates.md`）＋敵対的レビュアー `.claude/agents/spec-adversary.md`。成果物は `docs/specs/<ISSUE>/` |
| リリースの紹介一式（note 記事・記事用スクショ・X 用動画）を作る | `.claude/skills/release-promo/`（撮影用の一時コピー `scripts/setup-env.sh`・撮影と録画の部品 `scripts/promo-lib.mjs`・mp4 化 `scripts/encode.sh`・記事の規則 `references/article-style.md`・台本の雛形 `examples/`） |

---

## 2. `src/core/` — 純TS ドメイン層（React 非依存・テストの主戦場）

各ディレクトリは `index.ts` を持ち、同階層に `*.test.ts` が並ぶ。

### データ定義
| モジュール | 責務 | 主な export |
|---|---|---|
| `script/` | 脚本の行判別（柱・ト書き・セリフ・***場面転換）・話者分割・字下げ除去・原稿用紙の組版 | `classifyScriptBlock` `splitSpeaker` `stripLeadingSpace` `ScriptLine`、`proofread.ts` の `proofreadScript`（書式の確認候補）、`layout.ts` の `layoutScriptBlocks` `paginate` `composeScriptSheet` `normalizeScriptText`（20字×20行などへの流し込み・禁則・頁割り・表紙／登場人物表／梗概） |
| `proofread/` | 小説の推敲（COT-30→COT-40）。作法ルール（`rules.ts`・`checkLine`＝出現ごと・位置つき）・表記ゆれ辞書と集計（`variants.ts`・`VARIANT_GROUPS` `countVariants` `mergeCounts` `variantFindingsForLine`）・入口（`index.ts`・`proofreadNovel`＝`Finding[]` `countVariantsInBlocks` `createVariantCountCache`）・型（`types.ts`・`Finding` `NovelRuleId` `NOVEL_RULES` `MORPH_RULES` `novelRuleLabel` `ProofNotice`）・判断（`decisions.ts`・`ProofreadRecordSchema` `decide` `openFixes` `locateFix` `occurrencesOf`）・品詞ルール（`morph/`）・セリフと地の文（`dialogue-ratio.ts` `quotes.ts`）・ユーザー辞書（`user-dict.ts`）・名前の候補（`morph/name-candidates.ts`・COT-59）・辞書に足す語の選び方（`morph/dict-supplement.ts`・build-dict.mjs が読むので import を持たない）・外した語（`name-dismissals.ts`・`NameDismissalsSchema` `dismissName` `restoreName`）・作品の決まり（`work-rules.ts`・COT-62）。脚本の `script/proofread.ts` とは別 | 純TS・React 非依存・lindera を import しない（トークン列を受け取る）。`tools/novel-textlint/fixtures/` と `morph/__fixtures__/` を回帰に使う |
| `schema/` | **正本 block スキーマ（Zod）**。全データの型の源（`work-presentation.ts`＝コトノハ-grove- の表紙デザイン8種・モチーフ8種・帯・キャッチコピー・2D雰囲気ボードの定義と純ロジック） | `Block` `Inline` `Episode` `Work` `WorkFormat` `WorkFormatSchema`（`Work.synopsis`＝脚本の梗概） `GlossaryEntry`（`authorNote`・`dialog` は公開時に落とす） `DialogAnswer` `WorkPlatform` `WorkPresentation` `PLATFORM_GENRES` |
| `plot/` | プロット（幕/ライン/ビート/伏線/秘密）＋**世界観設定**（`Plot.world`・作者専用） | `PlotSection` `PlotLine` `PlotBeat` `Foreshadow` `Secret` / `beatsInStoryOrder` `sectionOfBeat` `linesOfBeat` `foreshadowsOfBeat` `secretsHiddenAt` / `WorldNote` `WORLD_SLOTS` `WORLD_CUSTOM_SLOT` `worldNoteLabel` `worldNotesInOrder` `setWorldNote` `removeWorldNote` |
| `structure/` | 構造レイヤー（outline/chart/mindmap）のノード・辺 | `StructureNode` `StructureEdge` `StructureKind` `emptyStructure` `addNode` `pickPrimaryStructure` |
| `idea/` | ネタ帳のメモ | `IdeaNote` `normalizeIdeaText` |
| `game/` | サウンドノベル化のドメイン（演出譜＝正本の外・blockId アンカー） | `Staging` `Cue` `SpriteCue`（席ごとの立ち絵・`SPRITE_POSITIONS`・`spriteCuesOf`＝旧式の読み替え） `AssetRef` `MASKED_SPEAKER` `BGM_STOP` / `classifyBlock` `toPages` `applyCues` `findOrphanCues` `suggestSceneBreaks` `suggestSpeaker` / テンプレ背景は `presets.ts`（`PRESET_BACKGROUNDS` `presetBgSvg` `buildGameCredits`・組み込み SVG＝画像が入るまでの控え・`BLACKOUT_BG_KEY`＝予約キー `blackout`「背景なし(ブラックアウト)」`blackoutBgSvg`）／テンプレ立ち絵（シルエット6種）は `spritePresets.ts`（`PRESET_SPRITES` `presetSpriteSvg`）／**運営テンプレの目録**は `templates.ts`（`TemplateManifest` `TemplateEntry` の Zod・`TemplateKind`＝bg/sprite/se/bgm・`mergeBackgroundCatalog` `mergeSpriteCatalog`＝組み込みに目録を重ねる・`mergeBgmCatalog`＝枠 24 曲に目録を重ねる・`isBgmReady`・`catalogBgmKeys`・`parseTemplateFilename` `parseTemplateTsv`・`templateAssetId`＝`tpl-<kind>-<slug>`・`templateUrl`・`applyTemplatePatch`・管理 API の入力 `TemplatePutInputSchema` `TemplatePatchInputSchema`）／持ち込み素材（背景・立ち絵）は `assets.ts`（`UserGameAsset`＝data URL＋tone 3色・キーは `userAssetKey`＝`user:<id>`、テンプレ由来の背景は `gameAssetKey` が `preset` のキーを返す。立ち絵の選定 `pickSprite` `spriteExpressionsOf`、無料枠 `FREE_IMPORT_LIMIT` `importVerdict`、クラウド保管の上限 `HOSTED_ASSET_LIMIT` と判定 `hostedAssetVerdict` もここ）／立ち絵の舞台は `stage.ts`（`resolveStages`＝席 3 つ・話者は明るさだけ・`SPRITE_POSITION_LABELS`）／合成SEレシピは `sePresets.ts`（`PRESET_SES`＝12 種 `presetSe` `seDuration` `sePeriod`・キーは `preset:se/<名>`）／**BGM の枠**は `bgmPresets.ts`（`PRESET_BGMS`＝24 曲・`presetBgm` `presetBgmBySlug` `PRESET_BGM_CATEGORY_LABELS`・実体は持たない）／**機能フラグ**は `features.ts`（`GAME_FEATURES`＝`{ se: false }`。データの形は残したまま画面・MCP・書き出しから外す 1 箇所） |
| `profile/` | 作者プロフィール（ペンネーム・アバター）と、**アカウントとの突き合わせ**（`account.ts`）。どのアカウントの名前かの印は `profile` とは**別キー**（同期・バックアップに乗せない） | `Profile`（`penName` `avatar` `updatedAt`） `ProfileRepository`（+ `getAccountId` `saveAccountId`） / `penNameForAccount` `PenNameSync` |
| `sites/` | 小説投稿サイトの紹介に載せるサイトの一覧（静的データ） | `PostingSite` `POSTING_SITES` `POSTING_SITE_INTRO_MAX` `siteHost` |
| `board/` | **掲示板の共有契約**（Zod）と純ロジック。詳細は下表 | `BOARD_KINDS` `BOARD_LIMITS` `BoardThread` `BoardPost` `PollResult` `LinkCard` `BoardThreadDetail` `ThreadListResponse` `BoardMeResponse` `ModerateInputSchema` ほか（`types.ts`） |

### 変換
| モジュール | 責務 |
|---|---|
| `src/core/parser/parseNotation.ts` | 記法テキスト → 正本 Block。`parseEpisodeBody` `parseInlines`、`plainOffsetMap`（表示文字の位置 → 行の位置・推敲の「直す箇所」の選択に使う） |
| `src/core/importer/site-notation.ts` | 外部のルビ・傍点・挿絵タグの解析（Leafの用語参照とは別の入口） |
| `src/core/zip/read.ts` | 投稿用ZIP・EPUBのパス、展開量、CRCの検証 |
| `src/core/importer/posting-work.ts` | 取込原稿のWork化と保存サイズの検証 |
| `src/core/parser/reconcileBlockIds.ts` | 保存の再パースで振り直された block id を旧 blocks から引き継ぐ（演出譜 Staging のアンカー安定化。editorStore.save と mcp-edit の setEpisode が通す） |
| `src/core/exporter/toEpub.ts` | 正本 → EPUB（`episodeToXhtml` + `zip/`） |
| `src/core/exporter/toHtml.ts` | 正本 → 安全な HTML（プレビュー兼用・全エスケープ済み。`inlinesToHtml` も公開） |
| `src/core/markdown/index.ts` | 生テキスト → プレビュー HTML の軽量マークダウン（`markdownToHtml` `stripMarkdown` `InlineRenderer`。行内は既定で parseInlines へ委譲＝[[用語]]・ルビが生きるが、**第3引数で差し替えられる**＝掲示板はここを使う） |
| `src/core/exporter/toNarou.ts` / `src/core/exporter/toKakuyomu.ts` | 各投稿サイト記法 |
| `src/core/importer/` | .txt／貼り付けの取り込み（書き出しの逆方向）。`text.ts`＝UTF-8→Shift_JIS 復号と制御文字検査・BOM/CRLF 正規化・容量上限（`MAX_IMPORT_BYTES` 生テキスト／`MAX_WORK_JSON_BYTES` 保存 JSON）、`split.ts`＝見出し行／区切り行／ファイル単位の分割と手直し（`splitEpisodes` `applyEdits` `episodeKey`）、`build.ts`＝`buildImportedWork`（→ `Work`・スキーマ変更なし） |
| `src/core/exporter/toNovelGame.ts` | 正本＋演出譜 → サウンドノベル zip の中身（`buildNovelGameFiles`）と grove 同梱用の自己完結HTML（`buildNovelGameHtml`＝素材 data URL 内包・契約 v4）。プレイヤー（index.html の CSS/JS 一式）は `novelGamePlayer.ts`（メニュー＝速度・BGM・効果音・「ここまでを保存」・一文カード・クレジット・はじめから・「タイトルに戻る」。セーブは `saveKey` の 1 席に自動＋明示、終了は `backToTitle`＝親へ `quit`） |
| `src/core/exporter/toPlainText.ts` / `plotToPlainText.ts` / `structureToPlainText.ts` / `stagingToPlainText.ts` | AI 投げ込み用の平文（`glossaryToPlainText`＝作者メモと対話ノートも鍵つきで出す、演出譜の `stagingToPlainText` 含む）。`workToPlainText` の既定は記法を落とす、`{ notation: true }` は本文を記法のまま出す＝MCP `get_work`（set_episode へ書き戻してもルビ・傍点・参照が消えない） |
| `src/core/exporter/blocksToNotation.ts` | 正本 → 記法（往復変換。エディタ・フォルダ連携・MCP `get_work` が使う） |
| `src/core/zip/index.ts` | 依存ゼロの ZIP（store 法）・`crc32` |
| `bundle/` `folder/` | 全作品バンドル JSON / フォルダ形式の入出力 |
| `search/workSearch.ts` | 全話の記法テキスト検索・参照を保護する置換計画（`searchWork` `planReplacement` `SearchSource` `SearchMatch.isReference`） |
| `diff/` | 履歴表示用の行差分（`diffLines` `collapseUnchanged`） |
| `image/` | 画像のリサイズ・切り抜き計算（純関数） |

### 永続化（`storage/`）
`KeyValueStore`（`src/core/storage/types.ts`）を `IdbStore`（本番）と `MemoryStore`（テスト）が実装。
その上に薄いリポジトリ: `WorkRepository`（作品・ゴミ箱・`WorkSummary`）、`StructureRepository`、
`PlotRepository`、`StagingRepository`（演出譜・`staging:<workId>:<episodeId>` の決定的 id）、`ProofreadRepository`（推敲の判断・`proofread:<workId>:<episodeId>`・読むとき Zod を通す・同期の列挙は `listRaw`）、`NameDismissalRepository`（推敲で外した語・`proofread-names:<workId>`・接頭辞を `proofread:` で始めない＝推敲の判断の復元で消えないため）、`ProofreadRulesRepository`（推敲の作品の決まり・`proofread-rules:<workId>`・COT-62）、
`GameAssetRepository`（持ち込み背景・`gameasset:` プレフィクス・同期には載せない）、
`IdeaRepository`、`ActivityRepository`。スナップショットは `snapshot/`。
`src/core/storage/workMutationLock.ts` の `withWorkMutationLock` は作品単位のローカル書き込み排他（Web Locks / 同タブPromiseキュー）。`IdbStore` はtransaction完了を保存成功とする。

> **罠**: IndexedDB からの直読みは Zod を通らないので、スキーマの `.default([])` が効かない
> （効くのはバックアップ・同期など Zod を通る経路だけ）。既存レコードに実体が無い項目を足したら、
> 読み出しの入口で既定値を埋める（先例: `normalizePlot`＝`src/core/plot/index.ts` で定義し、
> `src/core/storage/plotRepository.ts` の `get`/`list` が通す）。

### 同期・バックアップ・課金
| モジュール | 責務 |
|---|---|
| `src/core/sync/plan.ts` | **三方向差分の純ロジック** `planReconcile`（ローカル / リモート manifest / syncbase） |
| `src/core/sync/hash.ts` | 正規化 JSON と `sha256Hex`（CAS の基準） |
| `src/core/sync/types.ts` | `RemoteWorkMeta`（サーバとの共有契約。`functions/api/sync/manifest.ts` と同形） |
| `src/core/sync/syncBaseRepository.ts` | 最後に同期した版の記録 |
| `src/core/sync/syncLostRepository.ts` | 競合で退避した版の保管（`SyncLostEntry`・最大 20 件） |
| `src/core/sync/activityMerge.ts` | 執筆記録の端末間マージ |
| `src/core/grove/index.ts` | コトノハ-grove- 双方向同期（契約 v9）の応答スキーマ・突合計画・安全マージ（`planGroveListSync` `mergePulledWork` `isRemoteNewer` `findLocalWorkForRemote`） |
| `backup/` | クラウド全体バックアップの直列化（`CloudBackup` v1） |
| `src/core/nudge/backup-nudge.ts` | バックアップ促しの判定（節目・クールダウン） |
| `src/core/billing/stripe-event.ts` | Stripe イベント → `StripeAction` 解釈 |
| `src/core/billing/reap-policy.ts` | クラウドデータ削除の判定（`shouldReap`）。**解約後の猶予切れだけ**が対象・ログインは消さない＝無料アカウントに期限は無い |
| `src/core/mcp-edit/index.ts` | **MCP 経由の編集操作の純ロジック**（`createWork` `setEpisode` `upsertGlossaryEntry` `setPlotMeta` `setPlotWorldNote` `deletePlotWorldNote` `setStagingCues`（演出譜） 等）。サーバの MCP ツールはこれを呼ぶ |
| `activity/` | 執筆記録（`localDateKey` `currentStreak` `buildHeatmap`） |
| `stats/` | 文字数カウント |
| `outline/` | アウトラインのメモ木操作（`indentNote` `moveNote` 等） |
| `glossary/` | 参照解決・出現検索・改名・サジェスト・公開情報の結合（`resolveRef` `renameEntry` `suggestRefs` `publicTextOf` `withPublicText`＝公開情報を 1 欄で書く唯一の入口・`PERSON_CATEGORY`）。項目のフィールドパッチは `patch.ts`（`GlossaryFieldPatch` `applyGlossaryFieldPatch`＝store と登録前の下書きが共用。`dialogPatch`＝対話ノートの鍵ごとの差分）。**「対話」**は `dialog.ts`（質問の正本＝付録 A と同内容・`activeQuestionsFor` `nextQuestion` `dialogSummaryOf`（状態と進み具合を 1 回の走査で）`laterQuestionsOf` `emptyBaseQuestions`＝共通の欄の空き（既存の項目でも対話で聞く）・`answerOf`＝旧鍵を今の問いに畳んで読む・`withDialogAnswer`（共通 4 問のスキップは `dialog[key]` の印で残す） `toggleAnswerPublic` `draftSummaryFromDialog` `dialogRecordDiff` `applyDialogPatch` `dialogToPlainText` `questionsToPlainText`）と `dialogSession.ts`（会話ログと待ち状態の純データ・遷移は `{ session, entry }` を返す） |

### 掲示板（`board/`）— 判断はすべてここ。サーバは呼ぶだけ
| ファイル | 責務 | 主な export |
|---|---|---|
| `src/core/board/types.ts` | **サーバ・クライアント共通の契約**（Zod）と上限。種別は request/bug/chat/intro/promo/notice/event（旧 `suggestion` は request へ統合・enum には残す） | `BOARD_KINDS` `BOARD_STATUSES` `BOARD_LIMITS`（本文 1500 字） `KIND_ALIASES` `canonicalKind` `kindsForFilter` `CREATABLE_KINDS` `STAFF_ONLY_KINDS` `KINDS_WITH_STATUS` `boardKindLabel` `boardKindHint` `BoardThread` `BoardPost` `PollResult` `LinkCard` `BoardThreadDetail` `ThreadListResponse` `BoardMeResponse` `ModerateInputSchema` |
| `src/core/board/events.ts` | イベントの日時、状態、公開作品 URL、共有 URL の契約 | `eventStatusOf` `eventPeriod` `parseJstInput` `BoardEventDetailSchema` |
| `src/core/board/notifications.ts` | 通知対象と通知 API の共有契約 | `NotificationScopeSchema` `BoardNotificationResponseSchema` `BOARD_SILENT_MS` |
| `src/core/board/name.ts` | 表示名の正規化・予約語。**見た目が同じ文字を畳んでから**重複判定（なりすまし防止） | `normalizeDisplayName` `nameKeyOf` `RESERVED_NAME_KEYS` `validateDisplayName` |
| `src/core/board/link.ts` | **URL を取りに行ってよいかの判定（SSRF）**と OGP の抽出。og:image はホストの許可表を通す | `extractUrls` `normalizeUrl` `urlKeyOf` `canFetchUrl` `parseOgp` `OGP_IMAGE_HOSTS` `isAllowedImageHost` `resolveImageUrl` |
| `src/core/board/render.ts` | 掲示板本文の描画。**`markdownToHtml` は本文向けで使えない**（数字に縦中横、`[[用語]]` 素通し、URL がリンクにならない）ためブロック層だけ再利用 | `escapeHtml` `boardInlineHtml` `boardBodyToHtml` `boardBodyToPlain` |
| `src/core/board/poll.ts` | アンケートの検証・集計と**開示判定**（未投票かつ締切前は票数を返さない） | `validatePollInput` `tallyVotes` `pollResultFor` `canVote` `normalizeChoices` |
| `src/core/board/permission.ts` | 誰が何をできるか。理由を HTTP ステータスへ写す表つき。種別の表は `types.ts` から import | `canPost` `canCreateThread`（notice は staff のみ） `isStaffOnlyKind` `canDeletePost` `canDeleteThread` `threadDeleteMode` `canModerate` `canSetStatus` `canLike`（**投稿 1 件ごと**・種別は問わない） `visiblePost` `STATUS_OF_REASON` |

---

## 3. `src/ui/` — React 層

### 骨格
| ファイル | 責務 |
|---|---|
| `src/ui/main.tsx` | フォント読込・`createRoot`・Provider 積み上げ |
| `src/ui/notation-converter.tsx` | Viteの独立入口 `/notation-converter/`。ブラウザ内で原稿を変換し、任意で取り込みページ（`#/import`）に引き継ぐ |
| `src/ui/Root.tsx` | **ハッシュルーティングの分岐点**（下表）。リポジトリ生成と会員判定の配線 |
| `src/ui/App.tsx` | 執筆画面本体（`#/write`）。エディタ・プレビュー・用語集・履歴パネル・推敲画面への入口と「直す箇所」の統括。**約1,200行 / 最も密度が高い** |
| `src/ui/store/editorStore.ts` | 自前ストア。`getSnapshot`/`subscribe`/`subscribePersist`（永続化を伴う変更だけ通知） + 作品・話・用語集・ゴミ箱・プロフィール、作品操作キュー・`workOperation`・`getSearchSources`・`replaceWorkMatches`・`navigateWorkMatch` |
| `src/ui/store/createDefaultStore.ts` | 本番のリポジトリ配線（`createDefaultProofreadRepository` `createDefaultNameDismissalRepository` `createDefaultProofreadRulesRepository` ほか） |
| `src/ui/hooks/use-editor-store.ts` | `useSyncExternalStore` の薄いラッパ |

### ルート（`src/ui/hooks/use-hash-route.ts`・`location.hash` が唯一の真実）
`/` ライブラリ ・ `/write` 執筆 ・ `/import` 取り込み（原稿・バックアップ復元） ・ `/export` 書き出し ・ `/publish` 公開 ・ `/narration/<workId>/<episodeId>` 朗読制作 ・ `/activity` 執筆の記録 ・ `/ideas` ネタ帳
・ `/settings` ・ `/settings/notifications` 通知設定 ・ `/help` ・ `/sites` 小説投稿サイトの紹介 ・ `/plan` 同期の案内 ・ `/board` 掲示板 ・ `/board/<threadId>` スレ詳細（`?post=` で返信を指定、`?activity=` で通知からイベントを開く、`?action=join` / `?action=reply` でイベントの操作を開く）
・ `/admin/templates` 運営テンプレの管理（**staff だけ描く**・それ以外は通常の入口に倒す・`use-staff.ts`）

### 画面（`components/` — PascalCase ディレクトリ + kebab ファイル・1ファイル1コンポーネント）
- **執筆**: `EditorPane/`（textarea + 記法バー + `@` サジェスト + この話の置換・`selectRange`・本文の下は脚本の書式チェックだけ）, `WorkSearchPanel/`（全話検索・1件/全件置換）, `PreviewPane/`, `HistoryPanel/`, `FixListButton/`（ツールバーの「直す箇所 N」と一覧・PC とスマホ）
- **作品管理**: `Library/`（カード/リスト・種別フィルタ・並び替え・作品メニュー）, `TrashDialog/`, `WorkMetaDialog/`, `TitlePromptDialog/`
- **用語集**: `GlossaryView/`（左：一覧（対話の進み具合・「対話の途中」チップ）／右：「フォーム｜対話」の二面。`dialog-pane.tsx`＝対話ペイン・`dialog-note-section.tsx`＝フォームの対話ノート・`pill.tsx`＝丸いチップ・`visibility-label.tsx`＝「読者に見せる／作者だけ」の印・「＋ 新しく登録」は名前の無い項目を対話で開き、名前を答えた時点で登録（「登録」ボタンは無い）。会話は登録された項目へ引き継ぐ（`markSaved`・`initialSession`・一度使ったら捨てる）。名前の前に書いた内容を捨てるときだけ確認。対話ノートはフォームからも直せる（行を押すと入力欄・旧鍵は `answerOf` で今の問いに畳んで表示））, `GlossaryEntryForm/`（本文からのクイック作成・パネル編集用モーダル。`formValuesToFieldPatch`＝フォーム値→パッチの写像・`GLOSSARY_CATEGORIES`＝core の `DIALOG_CATEGORIES`）, `GlossaryPeek/`
- **構想の道具（無料アカウント登録で解禁・遅延ロード）**: `MindmapView/`, `CorrelationChartView/`, `OutlineView/`, `PlotView/`（`plot-view.tsx` ＋ 世界観設定タブ `world-view.tsx`）, `StructureCanvas/`, `ProofreadView/`（推敲画面・PC 専用・小説だけ：読むだけの本文＋指摘の一覧（未判断／直す／このまま）＋分析（よく使う言葉・文末の偏り・セリフと地の文）・`proofread-text.tsx` `finding-list.tsx` `analysis-panel.tsx` `rule-toggles.tsx`）, `StagingView/`（サウンドノベルの演出エディタ：行一覧＋話者/表情/背景/BGM/効果音/場面の切れ目・背景と立ち絵の持ち込み・素材の管理 `asset-manager.tsx`＝一覧/削除/クラウド保管・テンプレの一覧 `template-picker.tsx`＝分類タブ＋サムネイル・書き出しと図鑑でも共用）
- **執筆画面の右パネル（遅延ロードしない）**: `PlotPeek/`（この話のビート一覧 `plot-peek.tsx` ＋ 読み取り専用のビート詳細 `beat-detail.tsx`）
- **入出力**: `ImportPage/`（`#/import` 単独ページ：原稿取り込み・バックアップ復元 `backup-import-panel.tsx`・`import-route.tsx`）, `ExportPage/`（`#/export` 単独ページ：投稿先のページ内プレビュー・ファイル書き出し・`export-route.tsx`）, `ExportDialog/`, `ImportDialog/`（JSON バックアップ）, `TextImportDialog/`（1話差し替え `episode-import-dialog.tsx`・見出し分割 `manuscript-episodes.ts`・プレビュー `import-preview.tsx`）, `BackupDialog/`, `CloudBackupDialog/`, `AiPullDialog/`
- **同期/課金**: `SyncOnboarding/`, `SyncLostDialog/`, `RestoreGrace/`, `McpConnectDialog/`, `SaveStateIndicator/`, `BackupNudgeDialog/`
- **掲示板（遅延ロード・未ログインでも読める）**: `BoardPage/`（`board-page.tsx` 一覧 ／ `thread-view.tsx` スレ詳細 ／ `thread-list.tsx` `board-body.tsx` `link-card.tsx` `poll-card.tsx` `name-dialog.tsx` `new-thread-dialog.tsx` `report-dialog.tsx` `staff-controls.tsx` `event-view.tsx` `event-form-dialog.tsx`）、通知ベル・一覧・サイドバーは `src/ui/components/BoardNotifications/`
- **その他**: `ActivityPage/`, `IdeaboxPage/`, `PublishPage/`, `SettingsPage/`（テーマ・サイドバー表示・本文サイズ・通知・ガイド再表示・staff には管理ページの入口）, `HelpPage/`, `PostingSitesPage/`（小説投稿サイトの紹介・`PageLayout` の一枚もの）, `ProfileDialog/`, `FirstRunDialog/`, `UiOnboardingDialog/`（UI/UX 改善点の 5 ステップ操作ガイド・サイドバー 3 スタイルのライブ切替付き）
- **運営だけ（遅延ロード）**: `AdminTemplatesPage/`（テンプレ素材の管理：背景・立ち絵・BGM のタブ（効果音は `GAME_FEATURES.se` が立つと出る）。ドロップで一括投入＝ファイル名からキー・画像はブラウザで WebP/サムネ/tone・音声はそのまま長さだけ測る・表示名/分類/時間帯/非表示・BGM のループ区間（秒）・TSV の一括取り込み・音は試聴）
- **共通**: `AppShell/`, `PageLayout/`, `SideNav/`（作品モードは設定の `sidebarLayout` で標準・コンパクト・タブの 3 方式を切替・単一スクロール）, `TopAppBar/`, `ResizeHandle/`（ペイン境界のドラッグ幅調整ハンドル）, `McpUpdateButton/`（全画面ヘッダ共通の AI/MCP 未取り込み更新バッジ）, `SaveStatus/`（執筆中の保存状態）、`WritingModeControls/`（集中・追従・全画面）、`Toast/`, `ConfirmDialog/`, `ErrorBoundary/`
- `components/ui/` = shadcn/ui コピー品（**biome の lint 対象外**・手を入れない）→ 中身は次節のカタログ参照

### 共通部品カタログ — **新しく作る前に必ずここを見る**

同じものを二度作らないための在庫表。ここに載っているものは import して使う。
足りない場合も、まず既存を拡張できないか検討してから新規作成する。

**プリミティブ `src/ui/components/ui/`**（shadcn/ui コピー品・biome 対象外・手を入れない）

| ファイル | export |
|---|---|
| `button.tsx` | `Button` `buttonVariants` |
| `input.tsx` / `textarea.tsx` / `label.tsx` | `Input` / `Textarea` / `Label` |
| `dialog.tsx` | `Dialog` `DialogTrigger` `DialogContent` `DialogHeader` `DialogTitle` `DialogDescription` `DialogBody` `DialogFooter` `DialogClose` `DialogOverlay` `DialogPortal` |
| `dropdown-menu.tsx` | `DropdownMenu` `DropdownMenuTrigger` `DropdownMenuContent` `DropdownMenuItem` `DropdownMenuCheckboxItem` `DropdownMenuRadioGroup` `DropdownMenuRadioItem` `DropdownMenuLabel` `DropdownMenuSeparator` `DropdownMenuShortcut` `DropdownMenuSub` ほか |
| `card.tsx` | `Card` `CardHeader` `CardTitle` `CardDescription` `CardAction` `CardContent` `CardFooter` |
| `badge.tsx` | `Badge` `badgeVariants` |
| `switch.tsx` / `progress.tsx` / `separator.tsx` | `Switch` / `Progress` / `Separator` |
| `scroll-area.tsx` | `ScrollArea` `ScrollBar` |
| `tooltip.tsx` | `Tooltip` `TooltipProvider` `TooltipTrigger` `TooltipContent` |
| `zoomable-image.tsx` | `ZoomableImage`（自前・shadcn 由来ではない） |

**アプリ共通コンポーネント** — ブラウザ標準 API の代わりにこちらを使う

| 用途 | 使うもの | 素で書かない |
|---|---|---|
| 画面の骨格（トップバー＋サイドバー＋本文） | `AppShell`（`src/ui/components/AppShell/app-shell.tsx`） | — |
| 設定・ヘルプ等の一枚ものページ | `PageLayout`（`src/ui/components/PageLayout/page-layout.tsx`） | — |
| 一時通知 | `useToast()`（`src/ui/components/Toast/toast.tsx`） | `alert()` |
| 破壊操作の確認 | `ConfirmDialog`（`src/ui/components/ConfirmDialog/confirm-dialog.tsx`） | `window.confirm()` |
| 文字列の入力を求める | `TitlePromptDialog`（`src/ui/components/TitlePromptDialog/title-prompt-dialog.tsx`、children で追加欄。作品作成時は形式選択。`maxLength` で文字数の上限と残りを出す＝話タイトルは `EPISODE_TITLE_MAX`（50・`core/schema`、スキーマには掛けない）） | `window.prompt()` |
| 描画例外の受け止め | `ErrorBoundary`（`src/ui/components/ErrorBoundary/error-boundary.tsx`） | — |
| `@`/`[[` の用語集サジェスト付き入力欄（blur 確定。`onSubmit` を渡すと Enter で決定＝対話の答え・`suggestAbove` で候補を上に開く） | `CommitTextarea`（`src/ui/components/NotationField/commit-textarea.tsx`） | 生の `<textarea>` ＋ 自前サジェスト |
| 記法つき入力（書く／プレビュー切替・マークダウン描画・`[[用語]]` クリック委譲） | `NotationField`（`src/ui/components/NotationField/notation-field.tsx`） | 画面ごとのプレビュー自作 |
| 記法つきテキストの読み取り専用表示（マークダウン描画・`[[用語]]` クリック委譲） | `NotationText`（`src/ui/components/NotationField/notation-text.tsx`） | 画面ごとに `markdownToHtml()` を直に描く自前配線 |
| **入力欄の説明（ラベル横のⓘ＋ダイアログ）** | `FieldHelp`（`src/ui/components/FieldHelp/field-help.tsx`） | 欄の下に説明文を並べる（画面が説明で埋まる） |
| 記法つき欄の「使える記法」説明 | `NotationHelpButton`（`src/ui/components/NotationField/notation-help.tsx`・器は `FieldHelp`） | 画面ごとの説明文自作 |
| 用語 1 項目のチラ見（読み取り専用の詳細表示） | `GlossaryEntryDetail`（`src/ui/components/GlossaryPeek/entry-detail.tsx`） | 画面ごとの項目詳細の自作 |
| 執筆中の保存状態 | `SaveStatus`（`src/ui/components/SaveStatus/save-status.tsx`、`SaveState`。集中時は `alwaysLabel` で狭幅でも文字を表示） | — |
| 作品/話のナビゲーション | `SideNav` / `TopAppBar` | — |
| AI/MCP 未取り込み更新の全画面通知ボタン | `McpUpdateButton`（`src/ui/components/McpUpdateButton/mcp-update-button.tsx`） | ページごとの個別実装 |
| ペイン境界のドラッグ幅調整ハンドル | `ResizeHandle`（`src/ui/components/ResizeHandle/resize-handle.tsx`） | ペインごとの自前ポインタ処理 |
| 軽量なケバブメニュー（Radix 不使用の作例） | `ProjectMenu`（`src/ui/components/Library/project-menu.tsx`） | — |

**フック `src/ui/hooks/`**（React ライフサイクル依存のものだけを置く）

`useEditorStore` / `useAutosave` / `useAutoSync` / `useAutoBackup` / `useLiveSnapshot` / `useSyncStatus`
/ `useHashRoute` / `useIsNarrow`（+ `NARROW_MAX_PX` `NARROW_QUERY`） / `useKeyboardInset`
/ `useWritingMode`（端末設定 `ns-writing-focus` / `ns-writing-typewriter`・表示設定 `ns-writing-shortcuts` / `ns-writing-hide-controls`・縦書き `ns-writing-vertical`・キー・全画面） / `useTypewriterScroll`（キャレット行の追従、IME・選択中は抑止）
/ `useLocalFlag`（localStorage 永続の真偽フラグ） / `usePreferences`（+ `setTheme` `setReadingSize`）
/ `useProofreadPrefs`（+ `toggleProofreadRule` `reloadProofreadPrefs`・推敲画面で選んだ確認項目（既定は未選択）・localStorage `ns-proofread-on`）
/ `useProofreadRecord`（`use-proofread-record.ts`・1 話ぶんの推敲の判断の読み書き・sync-applied で読み直し） / `useNameDismissals`（`use-name-dismissals.ts`・推敲で外した語の読み書き・sync-applied で読み直し） / `useProofreadRules`（`use-proofread-rules.ts`・推敲の作品の決まりの読み書き・sync-applied で読み直し） / `useMorphAnalyzer`（`use-morph-analyzer.ts`・推敲画面の解析 Worker の起動停止と状態）
/ `usePenName` `useOpenProfile` `useAccountPenNameSync` `useSaveProfile`（+ `PenNameContext` `ProfileEditContext`・`use-pen-name.ts`）
/ `useMcpUpdate`（+ `McpUpdateContext`・`use-mcp-update-context.ts`）
/ `useSidebarWidth` `useAsideWidth` `useEditorRatio`（`use-pane-sizes.ts`・左サイドバー幅 `ns-sidebar-width`・右パネル幅 `ns-aside-width`・本文比率 `ns-editor-ratio` の永続化）
/ `useBackupMarks`（+ `markLocalBackup` `markCloudBackup` `readBackupMarks`） / `readNudgeAck` `acknowledgeNudge`
/ `useSerialSave`（`use-serial-save.ts`・最新値へ fn を積み保存を直列化する変更経路。描画時点の値へ当てて保存しない＝プロット画面が使用）

**純関数 `src/ui/_utils/`**（React 非依存のヘルパ。ここに無いものだけ新規作成する）

| ファイル | export |
|---|---|
| `format.ts` | `formatRelative`（相対時刻） `formatCount` |
| `download.ts` | `triggerDownload` `readFileText` |
| `clipboard.ts` | `copyText` |
| `exporters.ts` | `episodeNarouExport` `episodeKakuyomuExport` `episodeNovelGameExport` `workEpubExport` `workFolderZipExport` `worksBundleExport`（`ExportFile` を返す・core/exporter への配線） |
| `game-font.ts` | `loadGameFont`（サウンドノベル zip 同梱用の明朝 woff2＋OFL 全文を fetch） |
| `sePlayer.ts` | `playPresetSe`（合成SEのアプリ内試聴。レシピ解釈はプレイヤー側 `novelGamePlayer.ts` と揃える契約） |
| `imageResizer.ts` | `coverToDataUrl` `thumbnailToDataUrl` `gameBgToDataUrl`（持ち込み背景＝長辺1280 WebP＋tone 3色） `gameSpriteToDataUrl`（立ち絵＝長辺1080・透過保持） |
| `caretCoordinates.ts` | `getCaretCoordinates`（単発のキャレット座標） / `createCaretMeasurer`（横書きは段落DOM再利用、縦書きは右端基準の列座標・`measure`/`dispose`） |
| `focus-when-ready.ts` | `focusWhenReady`（見えてフォーカスを得るまで rAF で数フレーム focus() を試し直す・取り消し関数を返す。React Flow の未計測ノード＝visibility:hidden 向け。マインドマップが使用） |
| `cover-tone.ts` | `coverTone` `COVER_TONES` |

**クラス名の結合**: `cn()`（`src/lib/utils.ts` = clsx + tailwind-merge）。自前で文字列連結しない。


### 補助
| ディレクトリ | 責務 |
|---|---|
| `_api/` | サーバ呼び出しの薄いクライアント（`sync` `backup` `billing` `publish` `grove` `author` `mcp` `board` `game-assets` `game-templates`＝目録/実体の取得と staff の管理 API） |
| `_utils/` | 純関数（`caretCoordinates` `focus-when-ready` `imageResizer` `exporters` `download` `format` `clipboard` `cover-tone` `audioMeta`＝音声ファイルの data URL 化と長さ計測・`sePlayer`＝効果音の試聴・`bgmPlayer`＝BGM の試聴（Web Audio・ループ区間つき・トグルで 1 曲だけ）） |
| `hooks/` | React ライフサイクル依存のみ（`use-autosave` `use-auto-sync` `use-auto-backup` `use-live-snapshot` `use-preferences` `use-proofread-prefs` `use-proofread-record` `use-name-dismissals` `use-proofread-rules` `use-morph-analyzer` `use-narrow` `use-keyboard-inset` `use-pen-name` `use-mcp-update-context` `use-pane-sizes` `use-staff`＝運営か・`enabled` のときだけ `/api/board/me` を見る 等） |
| `sync/` | 同期クライアント。`src/ui/sync/sync-service.ts` が本体（約1,200行・rawハッシュキャッシュ＋上限付き並列実行）・`sync-gate` `sync-status` `sync-touch` |
| `src/ui/backup/backup-service.ts` | クラウド全体バックアップの実行 |
| `game/` | 持ち込み素材のクラウド保管の配線（`asset-hosting.ts`＝API 結線と下り取り込み `pullHostedAssets`。ローカルが正・上りは追加時と明示操作のみ）／運営テンプレの目録を画面へ配る `template-catalog.ts`（`useTemplateCatalog`＝アプリで1つの `useSyncExternalStore`・localStorage に控え、`templateBgSrc` `templateSpriteSrc`、`resolveTemplateBackgrounds` `resolveTemplateSes` `resolveTemplateBgms`＝演出譜が指す目録の実体を素材の形にして書き出し・投稿へ、`templateSpriteDataUrl`） |
| `plot/` | プロットの表示ヘルパ（React 非依存・`beat-ui.ts` に `STATUS_UI` `LINE_PALETTE` `lineColorOf` `beatStripeColor` `plainOf` `fmtCount`）。プロット画面と執筆画面のパネルで色・表記を揃える |
| `board/` | 掲示板の表示ヘルパ（React 非依存・`board-ui.ts` に `KIND_UI`／`STATUS_UI` の色・`kindOrder`・`creatableKindOrder(role)`・抜粋。`src/ui/board/board-notifications-provider.tsx` に通知の購読とアカウント単位の未読状態） |
| `structure/` | React Flow アダプタ（`flow-adapter` `tree-layout` `use-structure-flow` `ensure-structure`） |
| `proofread/` | 推敲の解析 Worker と窓口（`analyzer.worker.ts` `analyzer-engine.ts` `analyzer-client.ts` `unzip.ts` `protocol.ts`）。`lindera-wasm` を import するのはここの Worker だけ |
| `auth/` | Clerk 配線（`auth-provider` `clerk-gate` `derive-status` `cloud-pricing`） |

---

## 4. `functions/` — Cloudflare Pages Functions

**認可サーバーはコトノハ自身**（2026-09 Phase 2）。`functions/_middleware.ts` が
`/.well-known/oauth-protected-resource`（RFC 9728）と `/.well-known/oauth-authorization-server`
（RFC 8414・openid-configuration も同じ内容）を配り、どちらも issuer に自オリジンを書く。
実体は `/api/oauth/*`——**名乗る issuer と、認可応答の `iss` を書く主体が同じ**であることが要
（食い違う中間形にして ChatGPT が繋がらなくなった。経緯は `docs/requirement/10-mcp-oauth.md` §2-A）。
**上流（Clerk）の値をメタデータに混ぜない。** Clerk は同意画面が使う身元確認だけに退く。
同じミドルウェアが `/.well-known/ai-catalog.json`（SEP-2127 の AI Catalog＝MCP の名刺 `/api/mcp/server-card` を指す）も返し、
`/api/` の応答にはどのホストでも `X-Robots-Tag: noindex`（`isPrivatePath`）を付ける。

`client_id` が `cid_` で始まらない要求は**従来どおり Clerk へ中継**する（ファサード時代に
Clerk へ登録済みのクライアントの互換。消すとトークン更新が黙って切れる）。
窓口が `/oauth/*` でなく **`/api/oauth/*`** なのは、Service Worker のナビゲーションフォールバックが
`/api/` だけを除外しているから（`vite.config.ts`）。移すと認可画面がアプリの画面に差し替わる。

| エンドポイント | 責務 |
|---|---|
| `GET /api/sync/manifest` | 同期メタ一覧（本文なし・軽量）。`RemoteWorkMeta[]` |
| `GET /api/sync/version` | 同期世代番号（ポーリング用・超軽量） |
| `/api/sync/work` | Work 1件の同期本体。GET=pull / PUT=CAS push / PATCH=ゴミ箱伝播 / DELETE=purge |
| `POST /api/sync/activity` | 執筆記録の同期 |
| `/api/backup` | クラウド全体バックアップ（セッション非依存） |
| `/api/game-assets` | 持ち込みゲーム素材のクラウド保管（会員のみ・枚数/サイズ上限・暗号化）。GET=一覧/1件 / PUT / DELETE |
| `/game-templates/*` | **運営テンプレの公開読み口**（認証なし・`/api/` の外＝SW がキャッシュする）。`manifest.json`（目録・max-age=300）／`<kind>/<slug>[.thumb].<ext>`（ext は MIME から＝webp/png/jpg/mp3/m4a・`?v=<hash>`・immutable）。実装は `functions/game-templates/[[path]].ts` |
| `/api/admin/templates` | 運営テンプレの管理（**staff だけ・それ以外は 404**）。GET=目録 / PUT=`?kind=&slug=` 投入・置き換え（kind bg/sprite は画像 1.5MB＋サムネ、se は mp3/m4a 2MB＋長さ、bgm は mp3/m4a 8MB＋長さ＋ループ区間） / PATCH=表示名・分類・時間帯・並び・非表示・BGM のループ区間・分類の表示名 / DELETE=非表示 |
| `/api/narration` | GET=プラン・ジョブ状態／本人の音声取得、POST=冪等な生成予約、PATCH=未着手分のキャンセル。開発中はstaff限定。通常はS2.1 Pro Free、NARRATION_STAFF_TEST_PLANで有料プラン検証。日本語の声目録は `scripts/refresh-narration-voices.mjs` で更新し、NARRATION_JAPANESE_CATALOGで有効化。非公開スナップショットは暗号化R2、実行はDurable Object |
| `/api/narration-assets` | 会員本人の耐久音声：GET=容量/復号取得、HEAD=保管済み確認、PUT=内容ハッシュで重複を避ける暗号化保存。5GiB/人、8MiB/音声、解約猶予は取得のみ |
| `POST /api/hit` | 訪問者集計（Cookie なし） |
| `/api/billing/{checkout,portal,status,reap}` | Stripe Checkout（GETで追加朗読プランの公開状態、POSTで決済） / Portal / 会員状態 / 猶予切れのクラウドデータ削除ジョブ |
| `POST /api/webhooks/stripe` | Stripe webhook → D1 `subscriptions` にミラー |
| `GET /api/board/threads` | 掲示板の一覧（`?kind=` `?cursor=`）。**未ログインでも読める** |
| `POST /api/board/threads` | スレ立て（本文＋任意でアンケート）。リンクカードの取得もここ |
| `/api/board/thread` | スレ1本（`?id=`）。GET=詳細 / PATCH=ステータス・ピン・ロック（staff）/ DELETE=自分のスレ |
| `/api/board/posts` | POST=返信（`?thread=`）/ DELETE=自分の投稿（`?id=`） |
| `/api/board/events` | GET=公開参加者（ページ単位） / PATCH=主催者による編集・中止（運営は中止可） |
| `/api/board/events/participation` | PUT=参加・作品 URL の更新／削除 / DELETE=参加取り消し |
| `/api/board/notifications` | GET=アカウント単位の未読スレッド・通知一覧（`?summary=1` で概要） |
| `/api/board/notifications/read` | POST=署名済みの表示範囲まで既読にする |
| `/api/board/notifications/settings` ・ `/api/board/notifications/silent` | PUT=通知対象、停止は PUT=24 時間 / DELETE=解除 |
| `GET /events/<threadId>` | 未ログインで読めるイベント共有ページと SNS カード |
| `POST /api/webhooks/clerk` | 署名済み `user.deleted` で掲示板表示名を伏せ、通知・参加データを削除 |
| `POST /api/board/like` | 👍 のトグル（`?post=`・**投稿 1 件ごと**。古い `?thread=` はスレ本文への 👍 に写す） |
| `POST /api/board/vote` | アンケートの投票（`?thread=`・1アカウント1票） |
| `POST /api/board/reports` | 通報（作業キューに積むだけ・自動非表示はしない） |
| `/api/board/me` | GET=自分の表示名と投稿 / PUT=表示名の設定・変更（**アカウントのペンネームの正本**） |
| `POST /api/board/moderate` | 運営の措置（非表示・投稿禁止・カードやイベント参加リンクの停止）。**staff のみ** |
| `/api/mcp` | リモート MCP（Streamable HTTP・JSON-RPC 2.0） |
| `/api/mcp/token` | MCP アクセストークン発行（会員のみ） |
| `/api/mcp/oauth-protected-resource` | RFC 9728 メタデータ |
| `GET /api/mcp/server-card` | MCP Server Card（SEP-2127・認証なし・名前／説明／版／接続先だけ・ETag で 304） |
| `/api/oauth/authorize` | 認可の入口。検査して同意画面（`#/connect`）へ 302。`cid_` 以外は Clerk へ中継 |
| `/api/oauth/token` | 認可コード／更新トークンの交換（PKCE 検証・更新は回転）。自前のもの以外は Clerk へ中継 |
| `/api/oauth/register` | 動的クライアント登録（RFC 7591・公開クライアントのみ） |
| `/api/oauth/revoke` | 失効（RFC 7009） |
| `/api/oauth/consent` | 同意画面の裏側（GET=表示内容 / POST=許可・拒否 → 飛び先 URL）。Clerk JWT 認証・会員のみ許可 |

`api/_lib/`: `auth`（Clerk 検証・`verifyMember`）, `membership`（**会員判定の単一の真実 = D1 `subscriptions`**）,
`crypto`（at-rest 暗号化）, `mcp-server`（MCP プロトコル核・約1,200行。用語集の対話は `get_glossary_questions`＝作品に依らない読み口と `upsert_glossary_entry` の `dialog`＝`dialogPatchOf` で形を検め core の `applyDialogPatch` へ）, `mcp-auth`, `mcp-token`,
`oauth-metadata`（PRM）, `oauth-server`（**認可サーバーの純ロジック**）, `oauth-store`（同 SQL）, `oauth-upstream`（中継先 Clerk の取得）, `stripe`, `rate-limit`, `purge`, `visitor`,
`board-store`（スレッド・投稿の SQL と変換）、`functions/api/_lib/board-notification-store.ts`（通知の集計と既読）、`functions/api/_lib/board-event-store.ts`（イベントと参加）、`functions/api/_lib/board-event-visibility.ts`（公開イベントのSQL条件）、`functions/api/_lib/board-read-token.ts`（表示範囲の署名）、 `board-link-fetch`（OGP の取得とキャッシュ）,
`staff`（`verifyStaff`＝運営の判定・`board_profiles.role`）, `templates-store`（運営テンプレの R2 キー `_templates/` と目録の読み書き）, `server-card`（MCP の名刺と AI Catalog・版は `mcp-server` の `SERVER_INFO` に連動）。

掲示板の共通部品は `functions/api/board/board-endpoint.ts`（`boardJson`＝`private, no-store` 付きの応答、
`rateLimitedResponse`＝分あたりの安全弁、`postQuotaExceeded`＝10件/時、`createPostRetrying`、`conflictResponse`）。
**新しいエンドポイントを足すときはここから使う**（片方だけ緩むと誰も気づけない）。
テスト用の D1 フェイクは `functions/api/board/board-test-util.ts`（`makeBoardDb` `makeBoardEnv` `clerkAuthMock`）。
**SQL そのものを確かめるのは `functions/api/board/real-d1.ts`**（`migrations/` の掲示板 DDL（0008・0009・0016・0017 と依存スキーマ）を順に流した実 SQLite＝`node:sqlite`。フェイクは SQL を解釈しないので構文エラー・曖昧な列名を拾えない。**マイグレーションを足したらここにも足す**）。

**バインディング**（`wrangler.toml`）: `DB` = D1 `novel-studio`、`MEDIA` = R2 `novel-studio-media`
（preview 環境は `-stg` サフィックス）。

**マイグレーション**（`migrations/`）: `0001_init` → `0002_sync_works` → `0003_trash_sync` →
`0004_mcp_tokens` → `0005_subscriptions` → `0006_activity_sync` → `0007_visitor_days` → `0008_board`（掲示板9テーブル）
→ `0009_board_post_likes`（👍 を投稿単位へ。`board_post_likes` ＋ `board_posts.like_count`・旧 `board_likes` は残す）
→ `0010_oauth`（自前の認可サーバー）→ 0011〜0015（朗読）
→ `migrations/0016_board_notifications_events.sql`（新着・通知設定・既読・イベント・参加・通報対象）
→ `migrations/0017_board_event_link_moderation.sql`（参加者・作品URLごとの非表示）。マイグレーションを適用してから Pages をデプロイする。

---

モデル選択・共通枠は `src/core/narration/types.ts`、`functions/api/_lib/narration.ts`（運営個別枠は `NARRATION_OPERATOR_USER_ID` と掲示板の運営権限）、月間単位の予約・確定は `migrations/0013_narration_shared_quota.sql`。朗読音声の容量台帳は `0012_narration_assets.sql`（Pages配備前に適用）。朗読の生成台帳は `0011_narration.sql`（jobs/takes/budgets/daily/lock、予約・確定のトリガー）。stgの実行担当は `workers/narration/wrangler.toml` で独立デプロイする。Pagesの `NARRATION_DISPATCH_URL` から接続する。

## 5. 開発コマンド・規約

```bash
pnpm dev            # Vite 開発サーバ (localhost:5173)。predev で推敲の辞書を取得（取れなくても続行）
pnpm test           # Vitest（ユニット・約200ファイル）。pretest で推敲の辞書を取得（取れなくても続行）
pnpm typecheck      # ブラウザ＋朗読API/Worker（tsconfig.narration-edge.json）の型検査
pnpm lint           # biome check .
pnpm format         # biome format --write .
pnpm build          # tsc -b && vite build。prebuild で推敲の辞書を取得（取れなければ失敗）、postbuild で scripts/check-precache.mjs（.wasm と dict/ がプリキャッシュに無いか）
pnpm test:e2e       # Playwright（e2e/smoke.spec.ts, e2e/mobile.spec.ts, e2e/board-events.spec.ts, e2e/work-search*.spec.ts, e2e/text-import.spec.ts）
pnpm d1:migrate:local / :remote
node scripts/gen-morph-fixtures.mjs --names   # 名前の候補のテスト用フィクスチャ（names.json）をいまの辞書で作り直す（手で回す。samples.json は --dict <COT-40 の辞書> のときだけ）
node scripts/build-dict.mjs   # 推敲の解析辞書（IPADIC＋SudachiDict）を固定した元データから作り直す（手で回す。できた zip は GitHub Release へ）
pnpm templates:copy-to-prod [--dry-run]   # 運営テンプレ素材を R2 の stg バケット → 本番へ写す（scripts/copy-templates.mjs・要 wrangler 認証）
pnpm --dir tools/novel-textlint lint:novel <file>   # 小説原稿の textlint（CI 対象外）
uv run .claude/skills/natural-japanese/scripts/lint.py <file>   # 仕事の文書の AI 臭 lint（要 uv・CI 対象外）
```

- CI（`.github/workflows/ci.yml`）は main / stg への push・PR で lint → typecheck → test → build → e2e。E2EのランナーはPlaywright 1.60が対応する `ubuntu-24.04` に固定。推敲の辞書（`public/dict/`）は `actions/cache` に載せる（キーは `scripts/fetch-dict.mjs` のハッシュ）。
- 朗読Workerの配備は `pnpm exec wrangler deploy --config workers/narration/wrangler.toml`（stg・Pagesより先に手動実行。GitHubのPages用トークンには権限なし）。本番の実行設定は `workers/narration/wrangler.production.toml`。手順は `docs/narration-implementation.md`。
- Node 22 / pnpm 10.29.3（`mise.toml` で固定）。環境別は `mise.staging.toml` / `mise.production.toml`。
- インポートエイリアス `@/` → `src/`。
- Biome: シングルクォート・セミコロンなし・幅100・スペース2。

---

## 6. 詳細ドキュメント（必要になったときだけ開く）

| ファイル | 中身 |
|---|---|
| `docs/requirement/00-overview.md` | プロダクトの狙い・設計哲学 |
| `docs/requirement/01-mvp-scope.md` | MVP の含む/含まない |
| `docs/requirement/02-notation-and-format.md` | **記法仕様と正本 block スキーマ**（parser/exporter を触るなら必読） |
| `docs/requirement/03-architecture.md` | **core/ui 境界・依存ポリシー・component 規約** |
| `docs/requirement/04-glossary.md` | 用語集・`@` 参照の仕様 |
| `docs/requirement/08-worldbuilding.md` | 世界観設定（作者専用スロット）の仕様 |
| `docs/requirement/05-sync.md` / `docs/requirement/05-sync-setup.md` | 同期の設計と構築手順 |
| `docs/requirement/06-release-prep.md` | リリース準備 |
| `docs/requirement/07-analytics.md` | アクセス解析 |
| `docs/requirement/07-novel-game.md` | **サウンドノベル書き出し（ゲーム化）の設計**（演出譜・素材・課金の線・G0〜G3） |
| `docs/game/bgm-presets.md` | 組み込み BGM 24 曲のファイル名・用途と Suno 用の制作プロンプト（管理ページへ入れる手順つき） |
| `docs/specs/board-notifications-and-events.md` | 掲示板通知とイベントの仕様・受け入れ条件 |
| `docs/requirement/09-board.md` | 掲示板（記名式スレッド・お知らせ・アンケート・外部リンクの OGP）の設計と決定表 |
| `docs/requirement/10-mcp-oauth.md` | MCP の OAuth（ChatGPT で繋がらなかった原因の実測と診断・Phase 1 の撤去・自前 認可サーバーの設計と、2026-09 の ChatGPT 実地確認） |
| `docs/requirement/11-glossary-dialog.md` | 用語集の「対話」（一問一答で項目を育てる）の決定表・`GlossaryEntry.dialog` の形・MCP 契約（`get_glossary` の出力、`upsert_glossary_entry` の `dialog` パッチ、`get_glossary_questions`）・質問の正本（付録 A） |
| `docs/specs/COT-45/` | 集中表示とタイプライタースクロールの仕様・プロトタイプ・実装メモ・PC/スマホ画面 |
| `docs/specs/COT-40/` | 推敲画面（直す／このまま・「直す箇所」・形態素解析）の要件・設計・実装メモ・プロトタイプ |
| `docs/specs/COT-59/` | 用語集に無い名前の候補と辞書の最新化（SudachiDict）の要件・設計・実装メモ・プロトタイプ |
| `docs/specs/COT-62/` | 推敲の作品の決まり（例外・表記の好み・提案）の要件・設計・実装メモ・プロトタイプ |
| `docs/requirement/12-ai-search.md` | 検索・AI 検索からの流入（COT-22〜28 の leaf 側）の決定表・置いたものと見張り・本番後の手作業（MCP Registry・Cloudflare・Bing） |
| `public/updates.html` | 更新のお知らせ（`/updates` で公開・リリースのたびにいちばん上へ 1 件足す） |
| `public/board-guidelines.html` | 掲示板ガイドライン（`/board-guidelines` で公開・通報や上限の文言はここと揃える） |
| `docs/requirement/99-open-questions.md` | 未決事項 |
| `docs/specs/<ISSUE>/` | linear-spec の成果物（要件・設計・プロトタイプ・仕様書・実装依頼）。`COT-6` 脚本・`COT-29` 検索置換・`COT-30`／`COT-40` 推敲・`COT-31` テキストの取り込み・`COT-59` 用語集に無い名前・`COT-62` 推敲の作品の決まり |
| `design/stitch/*/index.html` | 画面のデザインカンプ（+ スクリーンショット） |
