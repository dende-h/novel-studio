import { serializeBackup } from '@/core/backup'
import { createLocalBackupIO } from './local-backup-io'

// 原稿をメインスレッドに複製せず、そのまま fetch に渡せる Blob だけを返す。
// 認証とリモートへの送信は従来どおりメインスレッドに限定する。
self.onmessage = async () => {
  try {
    const snapshot = await createLocalBackupIO().gather()
    self.postMessage(
      new Blob([serializeBackup(snapshot, Date.now())], { type: 'application/json' }),
    )
  } catch {
    self.postMessage(null)
  }
}
