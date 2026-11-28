import { createContext, type ReactNode, useContext, useState } from 'react'
import type { BoardRole } from '@/core/board/types'
import { Button } from '@/ui/components/ui/button'

const BoardModeContext = createContext<readonly [BoardRole, (mode: BoardRole) => void]>([
  'member',
  () => {},
])

export function BoardModeProvider({ children }: { children: ReactNode }) {
  const mode = useState<BoardRole>('member')
  return <BoardModeContext value={mode}>{children}</BoardModeContext>
}

export function useBoardMode(): BoardRole {
  const [mode] = useContext(BoardModeContext)
  return mode
}

const modeLabels = { member: '通常モード', staff: '運営モード' } as const

export function BoardModePicker() {
  const [selected, setMode] = useContext(BoardModeContext)
  return (
    <fieldset className="inline-flex w-fit gap-0.5 rounded-lg border border-outline-variant/40 bg-surface-container-low p-0.5">
      <legend className="sr-only">掲示板の利用モード</legend>
      {(['member', 'staff'] as const).map((mode) => (
        <Button
          key={mode}
          type="button"
          size="sm"
          variant={selected === mode ? 'default' : 'ghost'}
          aria-pressed={selected === mode}
          onClick={() => setMode(mode)}
        >
          {modeLabels[mode]}
        </Button>
      ))}
    </fieldset>
  )
}
