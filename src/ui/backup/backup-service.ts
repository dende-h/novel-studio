import { type BackupState, deserializeBackup, serializeBackup } from '@/core/backup'
import { readBackupArchive } from '@/core/backup/archive'
import {
  createBackup as apiCreate,
  deleteBackup as apiDelete,
  getBackup as apiGet,
  getLiveBackup as apiGetLive,
  getLiveMeta as apiGetLiveMeta,
  listBackups as apiList,
  putLiveBackup as apiPutLive,
  type BackupSummary,
  type LiveMeta,
} from '@/ui/_api/backup'
import { isSyncSuspended, syncEpoch } from '@/ui/sync/sync-gate'
import { prepareLiveSnapshot } from './live-snapshot'
import { createLocalBackupIO } from './local-backup-io'

export type { BackupSummary, LiveMeta }
export { createLocalBackupIO }

/** バックアップ・サービスが必要とする I/O（テスト時に差し替え可能）。 */
export interface BackupDeps {
  gather(): Promise<BackupState>
  /** 表示中だけ全作品の収集・検証・JSON 化を Worker で行う。利用できない場合は null。 */
  prepareLive?(): Promise<Blob | null>
  /** 全置換で現在のローカル状態を上書きする（不可逆・呼び出し前に安全退避済み）。 */
  replaceAll(state: BackupState): Promise<void>
  createRemote(plaintext: string): Promise<{ id: string; createdAt: number } | null>
  /**
   * ライブスナップショットの上書き。未取り込みの AI 編集があると 'ai_edit_pending'
   * （サーバが拒否＝AI の成果を守る）。force は取り込み直後のリセット専用。
   */
  putLiveRemote(
    plaintext: string | Blob,
    opts?: { force?: boolean; etag?: string },
  ): Promise<'ok' | 'ai_edit_pending' | 'failed'>
  /** ライブスナップショット（AI の書き込み反映先）を平文で取得。無ければ null。 */
  getLiveRemote(): Promise<{ plaintext: string; etag: string | null } | null>
  /** ライブスナップショットの軽量メタ（有無・AI 最終編集時刻）。 */
  getLiveMeta(): Promise<LiveMeta | null>
  listRemote(): Promise<BackupSummary[]>
  getRemote(id: string): Promise<string | null>
  deleteRemote(id: string): Promise<boolean>
  now(): number
}

export interface BackupService {
  /** 現在の全状態をクラウドへ手動バックアップ。成功で要約、失敗/未ログインで null。 */
  backupNow(): Promise<BackupSummary | null>
  /** バックアップ一覧（新しい順）。 */
  list(): Promise<BackupSummary[]>
  /**
   * 指定バックアップでローカル全体を置換（復元）。成功で true。
   * `backupCurrent: true` のときだけ、置換前に現在の状態をクラウドへ安全退避する（任意）。
   */
  restore(id: string, opts?: { backupCurrent?: boolean }): Promise<boolean>
  /** バックアップ 1 件を削除。 */
  remove(id: string): Promise<boolean>
  /** ライブスナップショットへ push。未取り込みの AI 編集があると 'ai_edit_pending'。 */
  pushLive(): Promise<'ok' | 'ai_edit_pending' | 'failed'>
  /** ライブスナップショットの有無・AI 最終編集時刻（取り込み画面の表示用）。 */
  liveInfo(): Promise<LiveMeta | null>
  /**
   * AI がライブスナップショットに書いた変更をローカルへ取り込む（全置換）。live 無し/失敗は false。
   * `backupCurrent: true` のときだけ、置換前に現在の状態をクラウドへ安全退避する（任意）。
   */
  pullLive(opts?: { backupCurrent?: boolean }): Promise<boolean>
}

/** 純ロジック（直列化）と注入 I/O を束ねる。破壊的処理（restore の replaceAll）の単一経路。 */
export function createBackupService(deps: BackupDeps): BackupService {
  return {
    async backupNow() {
      const plaintext = serializeBackup(await deps.gather(), deps.now())
      const res = await deps.createRemote(plaintext)
      return res ? { ...res, size: plaintext.length } : null
    },
    list: () => deps.listRemote(),
    async restore(id, opts = {}) {
      // 任意の安全網：希望時だけ、全置換の前に現在のローカル状態をクラウドへ退避する
      // （常に退避するとバックアップが増え続けるため、ユーザーが選べるようにした）。
      if (opts.backupCurrent) {
        if (!(await deps.createRemote(serializeBackup(await deps.gather(), deps.now()))))
          return false
      }
      const json = await deps.getRemote(id)
      if (!json) return false
      const backup = deserializeBackup(json) // version/スキーマ検証。壊れていれば throw して置換しない。
      await deps.replaceAll({
        works: backup.works,
        trash: backup.trash,
        profile: backup.profile,
        activity: backup.activity,
        ideas: backup.ideas,
        structures: backup.structures,
        plots: backup.plots,
        stagings: backup.stagings,
        proofreads: backup.proofreads,
        nameDismissals: backup.nameDismissals,
        proofreadRules: backup.proofreadRules,
        gameAssets: backup.gameAssets,
      })
      return true
    },
    remove: (id) => deps.deleteRemote(id),
    async pushLive() {
      // 未取り込みの AI 編集があるときはサーバが拒否する（'ai_edit_pending'）。
      // 呼び出し側はそれを見て「AI の変更が待っています」と知らせる。
      try {
        if (isSyncSuspended()) return 'failed'
        const epoch = syncEpoch()
        const prepared = await deps.prepareLive?.()
        // 収集中に復元や AI 変更の取り込みが始まったら、古い版の送信を見送る。
        if (epoch !== syncEpoch()) return 'failed'
        if (prepared) return await deps.putLiveRemote(prepared)
        const snapshot = await deps.gather()
        // 全作品の収集直後に一度イベントループへ譲り、続けて走る JSON.stringify と合わせて
        // 長時間メインスレッドを塞がないようにする。
        if (typeof window !== 'undefined') {
          await new Promise<void>((resolve) => setTimeout(resolve, 0))
        }
        if (epoch !== syncEpoch()) return 'failed'
        return await deps.putLiveRemote(serializeBackup(snapshot, deps.now()))
      } catch {
        return 'failed'
      }
    },
    liveInfo: () => deps.getLiveMeta(),
    async pullLive(opts = {}) {
      // 復元と同じ安全網：希望時だけ、全置換の前に現在のローカル状態をクラウドへ退避する。
      if (opts.backupCurrent) {
        if (!(await deps.createRemote(serializeBackup(await deps.gather(), deps.now()))))
          return false
      }
      const live = await deps.getLiveRemote()
      if (!live) return false
      const backup = deserializeBackup(live.plaintext) // スキーマを確認してから置換する。
      await deps.replaceAll({
        works: backup.works,
        trash: backup.trash,
        profile: backup.profile,
        activity: backup.activity,
        ideas: backup.ideas,
        structures: backup.structures,
        plots: backup.plots,
        stagings: backup.stagings,
        proofreads: backup.proofreads,
        nameDismissals: backup.nameDismissals,
        proofreadRules: backup.proofreadRules,
        gameAssets: backup.gameAssets,
      })
      // 取得した版の目印だけを消す。取り込み中に届いた次の MCP 更新はクラウドに残す。
      // ETag が取れない旧サーバ応答でも、端末への取り込みは成立する。
      if (live.etag) await deps.putLiveRemote(live.plaintext, { force: true, etag: live.etag })
      return true
    },
  }
}

/** 本番用：ローカル I/O と `/api/backup` を結線する（クラウドバックアップ・要ログイン）。 */
export function createDefaultBackupService(getToken: () => Promise<string | null>): BackupService {
  const io = createLocalBackupIO()
  return createBackupService({
    gather: io.gather,
    prepareLive: prepareLiveSnapshot,
    replaceAll: io.replaceAll,
    createRemote: (plaintext) => apiCreate(getToken, plaintext),
    putLiveRemote: (plaintext, opts) => apiPutLive(getToken, plaintext, opts),
    getLiveRemote: () => apiGetLive(getToken),
    getLiveMeta: () => apiGetLiveMeta(getToken),
    listRemote: () => apiList(getToken),
    getRemote: (id) => apiGet(getToken, id),
    deleteRemote: (id) => apiDelete(getToken, id),
    now: () => Date.now(),
  })
}

/** ローカル（ファイル）バックアップ。課金非依存で全状態を平文 JSON 化／全置換で復元する。 */
export interface LocalBackupService {
  /** 現在の全状態を平文 JSON（CloudBackup 形式）で書き出す。 */
  exportPlaintext(): Promise<string>
  /** 旧 ZIP バックアップ形式からの後方互換復元。 */
  restoreFile?(bytes: Uint8Array): Promise<void>
  /** バックアップ JSON でローカル全体を置換（復元）。不可逆。壊れた JSON は throw。 */
  restorePlaintext(json: string): Promise<void>
}

/**
 * 本番用：ローカル I/O だけで完結するファイルバックアップ（誰でも使える）。
 * io/now はテスト時に注入可能。
 */
export function createLocalBackupService(
  io: Pick<BackupDeps, 'gather' | 'replaceAll'> = createLocalBackupIO(),
  now: () => number = () => Date.now(),
): LocalBackupService {
  return {
    exportPlaintext: async () => serializeBackup(await io.gather(), now()),
    restoreFile: async (bytes) => {
      const { json } = readBackupArchive(bytes)
      await io.replaceAll(deserializeBackup(json))
    },
    restorePlaintext: async (json) => {
      await io.replaceAll(deserializeBackup(json))
    },
  }
}
