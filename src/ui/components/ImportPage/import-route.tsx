import { useEffect, useState } from 'react'
import type { WorkFormat } from '@/core/schema'
import { takeNotationHandoff } from '@/ui/_utils/notation-handoff'
import type { LocalBackupService } from '@/ui/backup/backup-service'
import { useToast } from '@/ui/components/Toast/toast'
import { useEditorStore } from '@/ui/hooks/use-editor-store'
import type { EditorStore } from '@/ui/store/editorStore'
import { ImportPage, type ImportTab } from './import-page'

export interface ImportRouteProps {
  store: EditorStore
  localBackup: LocalBackupService
  tab: ImportTab
  defaultFormat: WorkFormat
  onSelectTab: (tab: ImportTab) => void
  onBackToLibrary: () => void
  onOpenEditor: (workId: string) => Promise<void>
}

export function ImportRoute({
  store,
  localBackup,
  tab,
  defaultFormat,
  onSelectTab,
  onBackToLibrary,
  onOpenEditor,
}: ImportRouteProps) {
  const state = useEditorStore(store)
  const { show } = useToast()
  const [handoff, setHandoff] = useState<Awaited<ReturnType<typeof takeNotationHandoff>>>()

  useEffect(() => {
    let cancelled = false
    void takeNotationHandoff()
      .then((value) => {
        if (!cancelled && value) {
          setHandoff(value)
          if (tab !== 'manuscript') onSelectTab('manuscript')
        }
      })
      .catch(() => {
        if (!cancelled) show('原稿を引き継げませんでした')
      })
    return () => {
      cancelled = true
    }
  }, [show, tab, onSelectTab])

  return (
    <ImportPage
      tab={tab}
      onSelectTab={onSelectTab}
      onBack={onBackToLibrary}
      store={store}
      works={state.workList}
      defaultAuthor={state.profile.penName ?? ''}
      defaultFormat={defaultFormat}
      initial={handoff}
      onSaved={(workId) => {
        void onOpenEditor(workId).catch(() => {
          show('作品を開けませんでした。マイライブラリから開き直してください。')
          onBackToLibrary()
        })
      }}
      onImportBundle={(works) => store.importWorks(works)}
      onRestoreAll={(json) => localBackup.restorePlaintext(json)}
      onRestoreFile={localBackup.restoreFile}
    />
  )
}
