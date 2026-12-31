import { ProfileRepository } from '@/core/profile'
import { ActivityRepository } from '@/core/storage/activityRepository'
import { GameAssetRepository } from '@/core/storage/gameAssetRepository'
import { IdbStore } from '@/core/storage/idbStore'
import { IdeaRepository } from '@/core/storage/ideaRepository'
import { NameDismissalRepository } from '@/core/storage/nameDismissalRepository'
import { PlotRepository } from '@/core/storage/plotRepository'
import { ProofreadRepository } from '@/core/storage/proofreadRepository'
import { ProofreadRulesRepository } from '@/core/storage/proofreadRulesRepository'
import { StagingRepository } from '@/core/storage/stagingRepository'
import { StructureRepository } from '@/core/storage/structureRepository'
import { WorkRepository } from '@/core/storage/workRepository'
import { SyncBaseRepository } from '@/core/sync/syncBaseRepository'
import { withSyncSuspended } from '@/ui/sync/sync-gate'
import { workspaceDb } from '@/ui/workspace-db'
import type { BackupDeps } from './backup-service'

/**
 * 課金に依存しないローカル I/O（gather＝全状態収集 / replaceAll＝全置換）。
 * IndexedDB('novel-studio') 上の Repository を束ねる。ローカル・クラウド双方の土台。
 */
export function createLocalBackupIO(): Pick<BackupDeps, 'gather' | 'replaceAll'> {
  const store = new IdbStore(workspaceDb())
  const repo = new WorkRepository(store)
  const profileRepo = new ProfileRepository(store)
  const activityRepo = new ActivityRepository(store)
  const ideaRepo = new IdeaRepository(store)
  const structureRepo = new StructureRepository(store)
  const plotRepo = new PlotRepository(store)
  const stagingRepo = new StagingRepository(store)
  const proofreadRepo = new ProofreadRepository(store)
  const nameDismissalRepo = new NameDismissalRepository(store)
  const proofreadRulesRepo = new ProofreadRulesRepository(store)
  const gameAssetRepo = new GameAssetRepository(store)
  const syncBases = new SyncBaseRepository(store)
  return {
    gather: async () => {
      const [
        works,
        trash,
        profile,
        activity,
        ideas,
        structures,
        plots,
        stagings,
        proofreads,
        nameDismissals,
        proofreadRules,
        gameAssets,
      ] = await Promise.all([
        repo.listWorksFull(),
        repo.listTrashFull(),
        profileRepo.get(),
        activityRepo.list(),
        ideaRepo.list(),
        structureRepo.list(),
        plotRepo.list(),
        stagingRepo.list(),
        proofreadRepo.list(),
        nameDismissalRepo.list(),
        proofreadRulesRepo.list(),
        gameAssetRepo.list(),
      ])
      return {
        works,
        trash,
        profile,
        activity,
        ideas,
        structures,
        plots,
        stagings,
        proofreads,
        nameDismissals,
        proofreadRules,
        gameAssets,
      }
    },
    // 全置換は自動同期と**排他**で行う（sync-gate）。同期は 5〜10 秒おきに走るので、
    // 置換の最中に走っている reconcile が base を書き戻すと、base 全消しの意味が消えて
    // 次の同期が「base はあるのにローカルに無い」＝削除済みと誤認し、サーバから purge
    // してしまう（AI の変更の取り込み・クラウド復元・ファイル取り込みに共通の事故）。
    replaceAll: (state) =>
      withSyncSuspended(async () => {
        await repo.replaceAll(state.works, state.trash)
        await profileRepo.save(state.profile)
        await activityRepo.replaceAll(state.activity)
        await ideaRepo.replaceAll(state.ideas)
        await structureRepo.replaceAll(state.structures)
        await plotRepo.replaceAll(state.plots)
        await stagingRepo.replaceAll(state.stagings)
        await proofreadRepo.replaceAll(state.proofreads)
        await nameDismissalRepo.replaceAll(state.nameDismissals)
        await proofreadRulesRepo.replaceAll(state.proofreadRules)
        await gameAssetRepo.replaceAll(state.gameAssets)
        // 同期 base（最後に同期した点の記録）は復元後の実態と食い違うため全消しする。
        // 消すとこの端末は「新品」として三方向差分に入り、復元で消えた作品を誤って
        // リモート purge する事故（base 残留→ケース6誤爆）を防げる。
        await syncBases.clearAll()
      }),
  }
}
