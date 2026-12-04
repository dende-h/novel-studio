/** カード／リスト共通の作品操作ハンドラ。 */
export interface ProjectActionHandlers {
  onWrite: () => void
  onExport?: () => void
  /** 作品メタ（タイトル・著者・あらすじ・表紙）を編集 */
  onEditMeta: () => void
  onDelete: () => void
  /** コトノハ-grove- へ投稿。投稿先が未設定なら undefined＝メニューに出さない。 */
  onPublish?: () => void
}
