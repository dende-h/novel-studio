import { useEffect, useRef, useState } from 'react'
import { AuthContext, GUEST_AUTH_STATE, useAuth } from './auth/auth-context'
import { Button } from './components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './components/ui/dialog'
import { Root } from './Root'
import { createDefaultStore } from './store/createDefaultStore'
import {
  bindWorkspace,
  locateWorkspace,
  openWorkspace,
  rememberWorkspace,
  type WorkspaceLocation,
} from './workspace-db'

export function Workspace() {
  const auth = useAuth()
  const account = auth.isSignedIn ? auth.userId : null
  const [location, setLocation] = useState<WorkspaceLocation>()
  const [error, setError] = useState(false)
  const [wasMember, setWasMember] = useState(false)
  const [later, setLater] = useState<string | null>(null)
  const [store, setStore] = useState<ReturnType<typeof createDefaultStore>>()
  const active = useRef(account)
  active.current = account

  useEffect(() => {
    if (location) return
    let disposed = false
    // 認証がオフラインで止まった場合は、前回の作業場所から再開できる。
    const start = async () => {
      try {
        const selected = await locateWorkspace(account)
        if (disposed) return
        openWorkspace(selected.name)
        setStore(createDefaultStore())
        setLocation(selected)
      } catch {
        if (!disposed) setError(true)
      }
    }
    const timeout = setTimeout(() => void start(), auth.status === 'loading' ? 2500 : 0)
    return () => {
      disposed = true
      clearTimeout(timeout)
    }
  }, [account, auth.status, location])

  const allowed = !!account && location?.owner === account
  useEffect(() => {
    if (allowed && account) {
      if (auth.status === 'member') setWasMember(true)
      void rememberWorkspace(account, auth.status === 'member')
        .then((previous) => {
          if (active.current === account && previous) setWasMember(true)
        })
        .catch(() => setError(true))
    }
    if (!account) setLater(null)
  }, [allowed, account, auth.status])

  if (!location || !store)
    return error ? (
      <p role="alert">この端末の保存先を開けませんでした。再読み込みしてください。</p>
    ) : null

  const change = async () => {
    if (!account) return
    try {
      if (store.getSnapshot().dirty) await store.save()
      if (store.getSnapshot().dirty || store.getSnapshot().workOperation !== 'idle')
        throw new Error('pending')
      if (active.current !== account) return
      const next = await bindWorkspace(account)
      if (active.current !== account) return
      if (next.name !== location.name) {
        if (store.getSnapshot().dirty) throw new Error('pending')
        window.location.reload()
        return
      }
      setLocation(next)
      setError(false)
    } catch {
      setError(true)
    }
  }

  // 未確認のアカウントからは復元・バックアップ・MCP を含めトークンを一切渡さない。
  const blocked = auth.isSignedIn && !allowed
  const value = blocked ? GUEST_AUTH_STATE : auth
  const switching = !!location.owner
  const prompt = !!account && blocked && later !== account
  return (
    <AuthContext.Provider value={value}>
      <Root store={store} />
      {((switching && (!account || (wasMember && auth.status !== 'member'))) || blocked) &&
        !prompt && (
          <div
            role="status"
            className="fixed inset-x-0 bottom-4 z-40 mx-auto flex w-fit max-w-[95vw] items-center gap-2 rounded-xl border bg-background px-4 py-2 text-sm shadow"
          >
            この端末だけに保存します。クラウド同期は停止中です。
            {blocked ? (
              <Button size="sm" onClick={() => setLater(null)}>
                アカウントを確認
              </Button>
            ) : !account && auth.available ? (
              <Button size="sm" onClick={auth.openSignIn}>
                ログイン
              </Button>
            ) : null}
          </div>
        )}
      <Dialog
        open={prompt}
        onOpenChange={(v) => {
          if (!v && !switching) setLater(account)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {switching ? '別のアカウントでログインしました' : 'この端末の原稿を引き継ぎますか？'}
            </DialogTitle>
            <DialogDescription>
              {auth.displayName ?? account} でログインしています。
              {switching
                ? '今の原稿は元の保存先に残ります。切り替えると、このアカウント専用のライブラリを開きます。'
                : '引き継ぐと、この端末の作品と設定がこのアカウントに紐づきます。有料会員の場合はクラウドとの同期が始まります。ご自身の原稿かご確認ください。'}
            </DialogDescription>
          </DialogHeader>
          {error && (
            <p role="alert">
              保存先を確認できませんでした。原稿を保存してからもう一度お試しください。
            </p>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={auth.signOut}>
              ログアウト
            </Button>
            {!switching && (
              <Button variant="outline" onClick={() => setLater(account)}>
                端末だけで続ける
              </Button>
            )}
            <Button onClick={() => void change()}>
              {switching ? '保存して切り替える' : 'このアカウントに引き継ぐ'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AuthContext.Provider>
  )
}
