import { describe, expect, it } from 'vitest'
import {
  boardOgImageUrl,
  boardShareUrl,
  buildBoardOgSvg,
  OG_HEIGHT,
  OG_WIDTH,
  truncateOgText,
  wrapOgLines,
  xIntentUrl,
} from './og-card'

describe('boardShareUrl / boardOgImageUrl / xIntentUrl', () => {
  it('本番と STG でオリジンを出し分け、イベントは /events/・その他は /board/ に向ける', () => {
    expect(boardShareUrl('t 1', 'https://cotonoha-leaf.org')).toBe(
      'https://cotonoha-leaf.org/board/t%201',
    )
    expect(boardShareUrl('ev1', 'https://stg.novel-studio-b2m.pages.dev', true)).toBe(
      'https://stg.novel-studio-b2m.pages.dev/events/ev1',
    )
    expect(boardShareUrl('t1', 'http://localhost:5173')).toBe('https://cotonoha-leaf.org/board/t1')
  })

  it('OGP 画像 URL は robots.txt 許可領域 /og/board/<id>.png を指し、版クエリを付けられる', () => {
    expect(boardOgImageUrl('room-book', 'https://cotonoha-leaf.org', 'r-3')).toBe(
      'https://cotonoha-leaf.org/og/board/room-book.png?v=r-3',
    )
    expect(boardOgImageUrl('ev1', 'https://stg.novel-studio-b2m.pages.dev')).toBe(
      'https://stg.novel-studio-b2m.pages.dev/og/board/ev1.png',
    )
  })

  it('X 投稿 Intent URL を正しくエンコードする', () => {
    const url = xIntentUrl('【アンケート】執筆時間帯は？', 'https://cotonoha-leaf.org/board/t1')
    const parsed = new URL(url)
    expect(parsed.origin + parsed.pathname).toBe('https://x.com/intent/tweet')
    expect(parsed.searchParams.get('text')).toBe('【アンケート】執筆時間帯は？')
    expect(parsed.searchParams.get('url')).toBe('https://cotonoha-leaf.org/board/t1')
  })
})

describe('wrapOgLines / truncateOgText', () => {
  it('指定行数に折り返し、あふれた末尾には … を付ける', () => {
    const lines = wrapOgLines('あいうえおかきくけこさしすせそ', 6, 2)
    expect(lines).toHaveLength(2)
    expect(lines[1]).toMatch(/…$/)
  })

  it('サロゲートペア（絵文字等）を途中で割らない', () => {
    const out = truncateOgText('🌱🌱🌱🌱🌱', 3)
    expect(out).toBe('🌱🌱…')
    expect([...out].every((ch) => ch.length > 0)).toBe(true)
  })
})

describe('buildBoardOgSvg', () => {
  it('アンケートカードを 1200x630 SVG で組み立て、選択肢と締切を含める（5件以上はほかN件を出す）', () => {
    const built = buildBoardOgSvg({
      kind: 'poll',
      title: '普段いちばん執筆がはかどる時間帯は？',
      options: ['早朝', '昼〜夕方', '夜', '深夜', '不定期', '休日の午後'],
      multiple: false,
      closed: false,
      closesAtLabel: '12/28 まで',
    })
    expect(built.svg).toContain(`width="${OG_WIDTH}" height="${OG_HEIGHT}"`)
    expect(built.svg).toContain('アンケート')
    expect(built.svg).toContain('受付中 ・ 12/28 まで')
    expect(built.svg).toContain('早朝')
    expect(built.svg).toContain('深夜')
    expect(built.svg).toContain('ほか 2 件の選択肢')
    expect(built.svg).toContain('投票に参加する →')
    expect(built.serifText).toContain('普段いちばん執筆がはかどる時間帯は？')
    expect(built.sansText).toContain('早朝')
  })

  it('イベントカードは開催状態・期間・主催・参加人数を含み、HTML 特殊文字をエスケープする', () => {
    const built = buildBoardOgSvg({
      kind: 'event',
      title: '週末の <短編> 企画',
      statusLabel: '開催中',
      statusTone: 'active',
      period: '2026/12/20 00:00 〜 12/27 23:59（JST）',
      excerpt: '<script>alert(1)</script>持ち寄り企画です',
      hostName: 'Dende',
      participantCount: 12,
    })
    expect(built.svg).toContain('週末の &lt;短編&gt; 企画')
    expect(built.svg).not.toContain('<script>')
    expect(built.svg).toContain('開催中')
    expect(built.svg).toContain('2026/12/20 00:00')
    expect(built.svg).toContain('主催：Dende ・ 参加 12名')
  })

  it('常設の板・通常スレッドそれぞれ専用のバッジと導線を出す', () => {
    const room = buildBoardOgSvg({
      kind: 'room',
      title: 'おすすめの一冊',
      guide: '最近読んで面白かった本を紹介する板です。',
      replyCount: 5,
    })
    expect(room.svg).toContain('常設の板')
    expect(room.svg).toContain('おすすめの一冊')
    expect(room.svg).toContain('書き込み 5件')

    const thread = buildBoardOgSvg({
      kind: 'thread',
      title: 'プロットが詰まったとき',
      excerpt: '中盤で迷子になったときの立て直し方を聞きたいです。',
      authorName: '青井',
      replyCount: 3,
    })
    expect(thread.svg).toContain('掲示板スレッド')
    expect(thread.svg).toContain('青井 ・ 返信 3件')
  })
})
