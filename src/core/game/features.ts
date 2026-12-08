/**
 * サウンドノベルの機能フラグ。
 *
 * まだ出さない機能を、**データの形は残したまま**（Cue の欄・目録の kind・プレイヤーの解釈・投稿契約）
 * 画面・MCP・書き出しから外すための 1 箇所。出すときはここを true に戻すだけで、
 * 保存済みの演出譜はそのまま読み書きできる（欄を消さない・必須化しない＝後方互換の規約どおり）。
 */
export interface GameFeatures {
  /**
   * 効果音（組み込みの合成 SE と、運営テンプレの音声ファイル）。
   */
  readonly se: boolean
  /**
   * BGM（運営テンプレの楽曲・ループ管理・Web Audio 再生）。
   * ビジュアルノベル化（背景＋話者特化）により false で画面・MCP・書き出しから外す。
   * 保存済みの `Cue.bgm` は消さず、書き出しでは黙って読み飛ばす。
   */
  readonly bgm: boolean
  /**
   * 立ち絵（席ごとの人物・表情管理、図鑑の立ち絵欄、立ち絵持ち込み）。
   * ビジュアルノベル化により false で画面・MCP・書き出しから外す。
   * 保存済みの `Cue.sprites` / `appear` / `expression` / `hideSprite` は消さず、書き出しでは黙って読み飛ばす。
   */
  readonly sprite: boolean
}

export const GAME_FEATURES: GameFeatures = { se: false, bgm: false, sprite: false }
