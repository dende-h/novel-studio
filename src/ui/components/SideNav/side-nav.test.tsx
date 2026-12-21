import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setSidebarLayout } from '@/ui/hooks/use-preferences'
import { SideNav } from './side-nav'

// 作品を開いている（エディタ）状態の基本 props。
// この状態でのみ 戻るリンク／作品カード／本文を書く・用語集／原稿の話リスト が現れる。
const baseProps = {
  active: 'episodes' as const,
  onNavigateCollection: () => {},
  cta: { label: '新しいエピソード', onClick: () => {} },
  workTitle: '作品タイトル',
  workMeta: '2話 ・ 1,200字',
  onNavigateEpisodes: () => {},
  onNavigateGlossary: () => {},
}

describe('SideNav（サイドバー）', () => {
  afterEach(() => {
    localStorage.clear()
    setSidebarLayout('list')
  })

  it('話サブリストを表示し、選択を発火する', () => {
    const onSelectEpisode = vi.fn()
    render(
      <SideNav
        {...baseProps}
        episodes={[{ id: 'e1', title: '第一話' }]}
        currentEpisodeId="e1"
        onSelectEpisode={onSelectEpisode}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '第一話' }))
    expect(onSelectEpisode).toHaveBeenCalledWith('e1')
  })

  it('話リストの見出しは「原稿」で、右の＋から話を追加する（文字のボタンは出さない）', () => {
    const onClick = vi.fn()
    render(
      <SideNav
        {...baseProps}
        cta={{ label: '新しいエピソード', onClick }}
        episodes={[{ id: 'e1', title: '第一話' }]}
        currentEpisodeId="e1"
        onSelectEpisode={() => {}}
      />,
    )
    expect(screen.getByText('原稿')).toBeInTheDocument()
    expect(screen.queryByText('草稿')).toBeNull()
    // 追加口はアイコンだけ（名前は aria-label）。見出しの外に全幅の文字ボタンは残さない。
    expect(screen.queryByText('新しいエピソード')).toBeNull()
    const add = screen.getByRole('button', { name: '新しいエピソード' })
    fireEvent.click(add)
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('話が 0 件でも「原稿」の見出しと＋は出る（最初の話をサイドバーから足せる）', () => {
    render(<SideNav {...baseProps} episodes={[]} />)
    expect(screen.getByText('原稿')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '新しいエピソード' })).not.toBeDisabled()
  })

  it('cta.disabled のとき＋は押せない', () => {
    render(
      <SideNav
        {...baseProps}
        cta={{ label: '新しいエピソード', onClick: () => {}, disabled: true }}
      />,
    )
    expect(screen.getByRole('button', { name: '新しいエピソード' })).toBeDisabled()
  })

  it('話の削除ボタンで onDeleteEpisode を呼ぶ', () => {
    const onDeleteEpisode = vi.fn()
    render(
      <SideNav
        {...baseProps}
        episodes={[{ id: 'e1', title: '第一話' }]}
        currentEpisodeId="e1"
        onSelectEpisode={() => {}}
        onDeleteEpisode={onDeleteEpisode}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '「第一話」を削除' }))
    expect(onDeleteEpisode).toHaveBeenCalledWith('e1')
  })

  it('話のタイトル変更ボタンで onRenameEpisode を呼ぶ', () => {
    const onRenameEpisode = vi.fn()
    render(
      <SideNav
        {...baseProps}
        episodes={[{ id: 'e1', title: '第一話' }]}
        currentEpisodeId="e1"
        onSelectEpisode={() => {}}
        onRenameEpisode={onRenameEpisode}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '「第一話」のタイトルを変更' }))
    expect(onRenameEpisode).toHaveBeenCalledWith('e1')
  })

  it('onRenameEpisode 未指定なら変更ボタンを出さない', () => {
    render(
      <SideNav
        {...baseProps}
        episodes={[{ id: 'e1', title: '第一話' }]}
        currentEpisodeId="e1"
        onSelectEpisode={() => {}}
      />,
    )
    expect(screen.queryByRole('button', { name: '「第一話」のタイトルを変更' })).toBeNull()
  })

  it('onDeleteEpisode 未指定なら削除ボタンを出さない', () => {
    render(
      <SideNav
        {...baseProps}
        episodes={[{ id: 'e1', title: '第一話' }]}
        currentEpisodeId="e1"
        onSelectEpisode={() => {}}
      />,
    )
    expect(screen.queryByRole('button', { name: '「第一話」を削除' })).toBeNull()
  })

  it('作品オープン中は「本文を書く」行が active かつ非 disabled', () => {
    render(<SideNav {...baseProps} active="episodes" />)
    const ep = screen.getByRole('button', { name: '本文を書く' })
    expect(ep).toHaveAttribute('aria-current', 'page')
    expect(ep).not.toBeDisabled()
  })

  it('作品オープン中の「マイライブラリ」は戻るリンクとして onNavigateCollection を発火する', () => {
    const onNavigateCollection = vi.fn()
    render(<SideNav {...baseProps} onNavigateCollection={onNavigateCollection} />)
    const col = screen.getByRole('button', { name: 'マイライブラリ' })
    expect(col).not.toBeDisabled()
    fireEvent.click(col)
    expect(onNavigateCollection).toHaveBeenCalledTimes(1)
  })

  it('用語集行: active=glossary で aria-current・押下で onNavigateGlossary を発火する', () => {
    const onNavigateGlossary = vi.fn()
    render(<SideNav {...baseProps} active="glossary" onNavigateGlossary={onNavigateGlossary} />)
    const g = screen.getByRole('button', { name: '用語集' })
    expect(g).toHaveAttribute('aria-current', 'page')
    expect(g).not.toBeDisabled()
    fireEvent.click(g)
    expect(onNavigateGlossary).toHaveBeenCalledTimes(1)
  })

  it('作品カードに作品名とメタ情報を表示する', () => {
    render(<SideNav {...baseProps} workTitle="月と剣の物語" workMeta="3話 ・ 9,000字" />)
    expect(screen.getByText('月と剣の物語')).toBeInTheDocument()
    expect(screen.getByText('3話 ・ 9,000字')).toBeInTheDocument()
    expect(screen.queryByText('脚本')).toBeNull()
  })

  it('脚本の作品はカードに「脚本」バッジを出す', () => {
    render(
      <SideNav {...baseProps} workTitle="月と剣の物語" workMeta="1話 ・ 0字" workFormat="script" />,
    )
    expect(screen.getByText('脚本')).toBeInTheDocument()
  })

  it('ライブラリ状態（workTitle 未指定）は本文を書く/用語集を出さず、マイライブラリが active', () => {
    render(
      <SideNav
        active="collection"
        onNavigateCollection={() => {}}
        cta={{ label: '新しい作品', onClick: () => {} }}
      />,
    )
    expect(screen.queryByRole('button', { name: '本文を書く' })).toBeNull()
    expect(screen.queryByRole('button', { name: '用語集' })).toBeNull()
    expect(screen.getByRole('button', { name: 'マイライブラリ' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  it('プロフィール（ライブラリ状態）はペンネームを表示し、押下で onEditProfile を呼ぶ', () => {
    const onEditProfile = vi.fn()
    render(
      <SideNav
        active="collection"
        onNavigateCollection={() => {}}
        profile={{ penName: 'ぺんた' }}
        onEditProfile={onEditProfile}
      />,
    )
    const card = screen.getByRole('button', { name: 'プロフィールを編集' })
    expect(card).toHaveTextContent('ぺんた')
    fireEvent.click(card)
    expect(onEditProfile).toHaveBeenCalledTimes(1)
  })

  it('アバター設定時：アバターは拡大表示、編集は別ボタン（両者が独立して動く）', () => {
    const onEditProfile = vi.fn()
    render(
      <SideNav
        active="collection"
        onNavigateCollection={() => {}}
        profile={{ penName: 'ぺんた', avatar: 'data:image/jpeg;base64,SGk=' }}
        onEditProfile={onEditProfile}
      />,
    )
    // 編集ボタンは残る（押下で編集）
    fireEvent.click(screen.getByRole('button', { name: 'プロフィールを編集' }))
    expect(onEditProfile).toHaveBeenCalledTimes(1)
    // アバターは拡大表示トリガ（クリックで編集は発火しない）
    fireEvent.click(screen.getByRole('button', { name: 'ぺんたのアバターを拡大表示' }))
    expect(onEditProfile).toHaveBeenCalledTimes(1)
  })

  it('掲示板行: onNavigateBoard 指定時に出て、押下で発火する（ライブラリ状態）', () => {
    const onNavigateBoard = vi.fn()
    render(
      <SideNav active="board" onNavigateCollection={() => {}} onNavigateBoard={onNavigateBoard} />,
    )
    const b = screen.getByRole('button', { name: '掲示板' })
    expect(b).toHaveAttribute('aria-current', 'page')
    fireEvent.click(b)
    expect(onNavigateBoard).toHaveBeenCalledTimes(1)
  })

  it('onNavigateBoard 未指定なら掲示板行を出さない（指定時のみ表示）', () => {
    render(<SideNav active="collection" onNavigateCollection={() => {}} />)
    expect(screen.queryByRole('button', { name: '掲示板' })).toBeNull()
  })

  it('作品モード（workTitle 指定）では掲示板行を出さない', () => {
    render(<SideNav {...baseProps} onNavigateBoard={() => {}} />)
    expect(screen.queryByRole('button', { name: '掲示板' })).toBeNull()
  })

  it('設定・ヘルプは disabled で押せない', () => {
    render(<SideNav active="collection" onNavigateCollection={() => {}} />)
    expect(screen.getByRole('button', { name: '設定' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'ヘルプ' })).toBeDisabled()
  })

  it('platformHref 指定時は grove への外部リンクを新しいタブで出す（両モード共通のフッター）', () => {
    render(<SideNav {...baseProps} platformHref="https://grove.example" />)
    const link = screen.getByRole('link', { name: 'コトノハ-grove-' })
    expect(link).toHaveAttribute('href', 'https://grove.example')
    expect(link).toHaveAttribute('target', '_blank')
  })

  it('小説投稿サイトの紹介への導線をフッターに出す（ライブラリ・作品の両モード）', () => {
    const { unmount } = render(<SideNav active="collection" onNavigateCollection={() => {}} />)
    expect(screen.getByRole('link', { name: '小説投稿サイト' })).toHaveAttribute('href', '#/sites')
    unmount()
    render(<SideNav {...baseProps} />)
    expect(screen.getByRole('link', { name: '小説投稿サイト' })).toHaveAttribute('href', '#/sites')
  })

  it('Web小説ニュースへの外部リンクを新しいタブで出す（ライブラリ・作品の両モード）', () => {
    const { unmount } = render(<SideNav active="collection" onNavigateCollection={() => {}} />)
    const libraryLink = screen.getByRole('link', { name: 'Web小説ニュース' })
    expect(libraryLink).toHaveAttribute('href', 'https://novel-news.pages.dev/')
    expect(libraryLink).toHaveAttribute('target', '_blank')
    expect(libraryLink).toHaveAttribute('rel', 'noopener noreferrer')
    unmount()
    render(<SideNav {...baseProps} />)
    const workLink = screen.getByRole('link', { name: 'Web小説ニュース' })
    expect(workLink).toHaveAttribute('href', 'https://novel-news.pages.dev/')
    expect(workLink).toHaveAttribute('target', '_blank')
    expect(workLink).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('投稿先未設定のビルド（platformHref なし）では grove リンクを出さない', () => {
    render(<SideNav active="collection" onNavigateCollection={() => {}} />)
    expect(screen.queryByRole('link', { name: 'コトノハ-grove-' })).toBeNull()
  })

  it('標準レイアウト（list）で「設定・構想」を折りたたむと項目を隠し、状態が保存される', () => {
    render(
      <SideNav
        {...baseProps}
        onNavigatePlot={() => {}}
        onNavigateOutline={() => {}}
        episodes={[{ id: 'e1', title: '第一話' }]}
      />,
    )
    expect(screen.getByRole('button', { name: '用語集' })).toBeInTheDocument()
    const toggle = screen.getByRole('button', { name: /設定・構想/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'true')

    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('button', { name: '用語集' })).toBeNull()
    expect(localStorage.getItem('ns-nav-planning-open')).toBe('0')
  })

  it('コンパクトレイアウト（compact）は道具を上部に並べて原稿を専用スクロール領域に出す', () => {
    setSidebarLayout('compact')
    const onNavigateGlossary = vi.fn()
    render(
      <SideNav
        {...baseProps}
        onNavigateGlossary={onNavigateGlossary}
        onNavigatePlot={() => {}}
        episodes={[{ id: 'e1', title: '第一話' }]}
      />,
    )
    const nav = screen.getByRole('navigation', { name: 'メインメニュー' })
    expect(nav).toHaveAttribute('data-sidebar-layout', 'compact')
    expect(screen.getByText('原稿')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '第一話' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '用語集' }))
    expect(onNavigateGlossary).toHaveBeenCalledTimes(1)
  })

  it('タブレイアウト（tabs）は「原稿」と「道具」をタブで切り替えられる', () => {
    setSidebarLayout('tabs')
    const onNavigateGlossary = vi.fn()
    render(
      <SideNav
        {...baseProps}
        active="episodes"
        onNavigateGlossary={onNavigateGlossary}
        episodes={[{ id: 'e1', title: '第一話' }]}
      />,
    )
    const nav = screen.getByRole('navigation', { name: 'メインメニュー' })
    expect(nav).toHaveAttribute('data-sidebar-layout', 'tabs')
    expect(screen.getByRole('button', { name: '第一話' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '用語集' })).toBeNull()

    fireEvent.click(screen.getByRole('tab', { name: '道具' }))
    expect(screen.getByRole('button', { name: '用語集' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '第一話' })).toBeNull()

    fireEvent.click(screen.getByRole('tab', { name: /原稿/ }))
    expect(screen.getByRole('button', { name: '第一話' })).toBeInTheDocument()
  })
})
