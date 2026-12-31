import { workspaceDb } from '@/ui/workspace-db'
import { ProfileRepository } from '../../core/profile'
import { SnapshotRepository } from '../../core/snapshot/snapshotRepository'
import { ActivityRepository } from '../../core/storage/activityRepository'
import { GameAssetRepository } from '../../core/storage/gameAssetRepository'
import { IdbStore } from '../../core/storage/idbStore'
import { IdeaRepository } from '../../core/storage/ideaRepository'
import { NameDismissalRepository } from '../../core/storage/nameDismissalRepository'
import { PlotRepository } from '../../core/storage/plotRepository'
import { ProofreadRepository } from '../../core/storage/proofreadRepository'
import { ProofreadRulesRepository } from '../../core/storage/proofreadRulesRepository'
import { StagingRepository } from '../../core/storage/stagingRepository'
import { StructureRepository } from '../../core/storage/structureRepository'
import { WorkRepository } from '../../core/storage/workRepository'
import { createWorkChecker } from './check-current-work'
import { createEditorStore, type EditorStore } from './editorStore'
import { recordInWorker } from './periodic-snapshot'

/** 変更がある作品の自動復元履歴を15分おきに記録。 */
export const SNAPSHOT_MIN_INTERVAL_MS = 15 * 60_000

/** ゴミ箱の保持期間：捨ててから30日で自動削除。 */
export const TRASH_TTL_MS = 30 * 24 * 60 * 60 * 1000

/** 本番用ストア：IndexedDB 永続化＋crypto.randomUUID の id 採番。会員の同期は Root から接続。 */
export function createDefaultStore(): EditorStore {
  const store = new IdbStore(workspaceDb())
  const repo = new WorkRepository(store)
  const snapshotRepo = new SnapshotRepository(store)
  const profileRepo = new ProfileRepository(store)
  const activityRepo = new ActivityRepository(store)
  return createEditorStore({
    repo,
    snapshotRepo,
    checkCurrentWork: createWorkChecker(),
    recordPeriodic: recordInWorker,
    profileRepo,
    activityRepo,
    // 作品を完全削除したら、その作品の構造レイヤー・プロット・演出譜・推敲の判断・外した語・
    // 推敲の作品の決まりも一緒に消す
    // （残すと見えない孤児レコードが端末に溜まり、同期にも載り続ける）。
    structureRepo: new StructureRepository(store),
    plotRepo: new PlotRepository(store),
    stagingRepo: new StagingRepository(store),
    proofreadRepo: new ProofreadRepository(store),
    nameDismissalRepo: new NameDismissalRepository(store),
    proofreadRulesRepo: new ProofreadRulesRepository(store),
    genId: () => crypto.randomUUID(),
    now: () => Date.now(),
    snapshotMinIntervalMs: SNAPSHOT_MIN_INTERVAL_MS,
    trashTtlMs: TRASH_TTL_MS,
  })
}

/** 執筆活動ページ（読み取り専用）が同じ IndexedDB を参照するためのリポジトリ。 */
export function createDefaultActivityRepository(): ActivityRepository {
  return new ActivityRepository(new IdbStore(workspaceDb()))
}

/** ネタ帳ページが同じ IndexedDB を参照するためのリポジトリ。 */
export function createDefaultIdeaRepository(): IdeaRepository {
  return new IdeaRepository(new IdbStore(workspaceDb()))
}

/** 構造レイヤー（アウトライン／相関図／マインドマップ）用のリポジトリ。 */
export function createDefaultStructureRepository(): StructureRepository {
  return new StructureRepository(new IdbStore(workspaceDb()))
}

/** プロット（幕×ビートの物語設計）用のリポジトリ。 */
export function createDefaultPlotRepository(): PlotRepository {
  return new PlotRepository(new IdbStore(workspaceDb()))
}

/** 演出譜（サウンドノベルの Staging）用のリポジトリ。 */
export function createDefaultStagingRepository(): StagingRepository {
  return new StagingRepository(new IdbStore(workspaceDb()))
}

/** 持ち込みゲーム素材（背景画像）用のリポジトリ。純ローカル（同期に載せない）。 */
export function createDefaultGameAssetRepository(): GameAssetRepository {
  return new GameAssetRepository(new IdbStore(workspaceDb()))
}

/** 推敲の判断（COT-40・直す／このまま）用のリポジトリ。 */
export function createDefaultProofreadRepository(): ProofreadRepository {
  return new ProofreadRepository(new IdbStore(workspaceDb()))
}

/** 推敲画面で候補から外した語（COT-59・作品ごと）用のリポジトリ。 */
export function createDefaultNameDismissalRepository(): NameDismissalRepository {
  return new NameDismissalRepository(new IdbStore(workspaceDb()))
}

/** 推敲の作品の決まり（COT-62・例外・表記の好み・提案しない言葉）用のリポジトリ。 */
export function createDefaultProofreadRulesRepository(): ProofreadRulesRepository {
  return new ProofreadRulesRepository(new IdbStore(workspaceDb()))
}
