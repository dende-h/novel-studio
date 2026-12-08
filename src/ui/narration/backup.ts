import {
  audioHash,
  type NarrationBackup,
  NarrationBackupSchema,
  NarrationRecordSchema,
} from '@/core/narration/backup'
import type { NarrationRecord } from '@/core/narration/types'
import { IdbStore } from '@/core/storage/idbStore'
import { NarrationRepository } from '@/core/storage/narrationRepository'
import type { KeyValueStore } from '@/core/storage/types'
import { setNarrationTransfer } from './transfer-status'

export class NarrationBackupIO {
  readonly repository: NarrationRepository
  constructor(
    readonly owner = 'local',
    private getToken?: () => Promise<string | null>,
    private store: KeyValueStore = new IdbStore('novel-studio'),
  ) {
    this.repository = new NarrationRepository(store, owner)
  }
  private async request(path: string, init?: RequestInit) {
    const token = await this.getToken?.()
    if (!token && this.owner === 'local') return fetch(path, init)
    if (!token)
      throw new Error('音声を取得できませんでした。サインインして、もう一度お試しください。')
    const payload = JSON.parse(atob(token.split('.')[1]!.replace(/-/g, '+').replace(/_/g, '/')))
    if (payload.sub !== this.owner)
      throw new Error('アカウントが変わりました。画面を開き直してください。')
    return fetch(path, { ...init, headers: { ...init?.headers, authorization: 'Bearer ' + token } })
  }
  async audio(takeId: string): Promise<Blob> {
    const local = await this.repository.audio(takeId)
    if (local) return local
    const response = await this.request(
      '/api/narration?action=audio&take=' + encodeURIComponent(takeId),
    )
    if (!response.ok)
      throw new Error(
        response.status === 410
          ? '音声の保管期限（7日間）を過ぎました。必要な場合は再生成してください。'
          : '音声が見つかりません。7日間の保管期限を過ぎたか、削除された可能性があります。',
      )
    const blob = await response.blob()
    await this.repository.saveAudio(takeId, blob)
    return blob
  }
  async gather(record: NarrationRecord): Promise<NarrationBackup> {
    // 朗読音声のクラウド耐久保管・同期は廃止（7日間の一時保存のみ）。
    // 同期・バックアップには設定とメタデータのみ載せ、audio マップは空にする。
    const parsed: NarrationBackup = {
      record: NarrationRecordSchema.parse(record),
      audio: {},
      owner: this.owner,
    }
    parsed.pending = await this.repository.pending(record.settings.workId)
    return NarrationBackupSchema.parse(parsed)
  }
  async gatherAll(): Promise<NarrationBackup[]> {
    const out: NarrationBackup[] = []
    for (const record of await this.repository.list()) out.push(await this.gather(record))
    return out
  }
  async usage(): Promise<void> {
    setNarrationTransfer(this.owner, { used: 0, limit: 0, busy: false, error: '' })
  }
  async upload(_entries: NarrationBackup[]): Promise<void> {
    // 音声のクラウド保管は廃止のためアップロードしない。
  }
  /** ローカル ZIP バックアップ（旧形式の音声同梱 ZIP 含む）の復元時だけ音声を展開する。 */
  async prepare(entries: NarrationBackup[], files?: Map<string, Uint8Array>): Promise<void> {
    for (const raw of entries) {
      const entry = NarrationBackupSchema.parse(raw)
      if (!files) continue
      for (const [id, hash] of Object.entries(entry.audio)) {
        const local = await this.repository.audio(id)
        if (local && (await audioHash(new Uint8Array(await local.arrayBuffer()))) === hash) continue
        const bytes = files.get(hash + '.mp3')
        if (!bytes) continue
        if ((await audioHash(bytes)) !== hash)
          throw new Error('バックアップの音声が破損しています。別のバックアップを選んでください。')
        await this.repository.saveAudio(id, new Blob([bytes as BlobPart], { type: 'audio/mpeg' }))
      }
    }
  }
  async apply(entries: NarrationBackup[]): Promise<void> {
    for (const entry of entries) {
      for (const [id, hash] of Object.entries(entry.audio))
        await this.store.set('narration-audio-hash:' + this.owner + ':' + id, hash)
      await this.repository.save(entry.record)
      await this.repository.restorePending(
        entry.record.settings.workId,
        !entry.owner || entry.owner === this.owner ? entry.pending : undefined,
      )
    }
  }
}
