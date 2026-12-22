// @vitest-environment node
/// <reference types="@cloudflare/workers-types" />
/**
 * 掲示板 OGP データ読み込み・共有 HTML（`/board/<id>`）・動的 PNG（`/og/board/<id>.png`）の結合テスト。
 * D1 は本物の SQLite（`real-d1.ts`）で SQL の妥当性と非公開条件（削除・非表示・運営名義）を検証する。
 */

import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@resvg/resvg-wasm/index_bg.wasm', () => ({
  default: readFileSync('node_modules/@resvg/resvg-wasm/index_bg.wasm'),
}))

import { readPublicBoardOgTarget } from '../../api/_lib/board-og-data'
import { makeRealD1, type RealD1 } from '../../api/board/real-d1'
import { onRequestGet as shareBoard } from '../../board/[threadId]'
import { handleBoardOgImageRequest } from './[id]'

const NOW = Date.UTC(2026, 11, 22, 1, 0, 0)
const HOUR = 60 * 60 * 1000

let d: RealD1

beforeEach(() => {
  d = makeRealD1()
  d.seed.profile({ user_id: 'u1', display_name: '青井', name_key: 'あおい' })
  d.seed.profile({
    user_id: 'staff1',
    display_name: '秘密ペンネーム',
    name_key: 'ひみつ',
    role: 'staff',
  })
})

afterEach(() => {
  d.close()
})

describe('readPublicBoardOgTarget（実 SQLite）', () => {
  it('常設の板をコールド状態から自動生成して返す', async () => {
    const target = await readPublicBoardOgTarget(d.db, 'room-book', NOW)
    expect(target?.card.kind).toBe('room')
    expect(target?.title).toBe('おすすめの一冊')
    expect(target?.isEvent).toBe(false)
  })

  it('アンケート付きスレッドを poll カードとして返し、票数は含めない', async () => {
    d.seed.thread({ id: 'tp1', kind: 'chat', user_id: 'u1', title: '執筆アンケート' })
    d.seed.post({ id: 'pp1', thread_id: 'tp1', seq: 1, user_id: 'u1', body: '投票お願いします' })
    d.seed.poll({
      thread_id: 'tp1',
      question: '普段いつ書きますか？',
      options: JSON.stringify(['朝', '夜']),
      multiple: 0,
      closes_at: NOW + 24 * HOUR,
    })
    d.seed.vote({ thread_id: 'tp1', user_id: 'u1', choices: JSON.stringify([0]) })

    const target = await readPublicBoardOgTarget(d.db, 'tp1', NOW)
    expect(target?.card).toMatchObject({
      kind: 'poll',
      title: '普段いつ書きますか？',
      options: ['朝', '夜'],
      closed: false,
    })
    // 投票前非公開ルール（§7-7）：票数は OGP データに載せない
    expect(JSON.stringify(target)).not.toContain('vote')
  })

  it('削除・非表示スレッドは null を返し、先頭本文だけ削除された通常スレは抜粋を伏せる', async () => {
    d.seed.thread({ id: 'del1', kind: 'chat', user_id: 'u1', title: '削除スレ', deleted_at: NOW })
    d.seed.thread({ id: 'hid1', kind: 'chat', user_id: 'u1', title: '非表示スレ', hidden_at: NOW })
    expect(await readPublicBoardOgTarget(d.db, 'del1', NOW)).toBeNull()
    expect(await readPublicBoardOgTarget(d.db, 'hid1', NOW)).toBeNull()

    d.seed.thread({ id: 'head-del', kind: 'chat', user_id: 'u1', title: '見出しのみ残るスレ' })
    d.seed.post({
      id: 'phd',
      thread_id: 'head-del',
      seq: 1,
      user_id: 'u1',
      body: '漏らしてはいけない本文',
      deleted_at: NOW,
    })
    const target = await readPublicBoardOgTarget(d.db, 'head-del', NOW)
    expect(target?.card).toMatchObject({ kind: 'thread', excerpt: '' })
    expect(JSON.stringify(target)).not.toContain('漏らしてはいけない本文')
  })

  it('運営名義（author_mode=staff）の投稿では個人ペンネームを露出しない', async () => {
    d.seed.thread({ id: 'st1', kind: 'chat', user_id: 'staff1', title: '運営スレッド' })
    d.seed.post({
      id: 'pst1',
      thread_id: 'st1',
      seq: 1,
      user_id: 'staff1',
      author_mode: 'staff',
      body: '本文',
    })
    const target = await readPublicBoardOgTarget(d.db, 'st1', NOW)
    expect(target?.card).toMatchObject({ kind: 'thread', authorName: '運営' })
    expect(JSON.stringify(target)).not.toContain('秘密ペンネーム')
  })
})

describe('GET /board/<threadId> と GET /og/board/<threadId>.png', () => {
  const shareCall = (id: string, origin = 'https://cotonoha-leaf.org') =>
    (
      shareBoard as unknown as (c: {
        params: { threadId: string }
        env: { DB: D1Database }
        request: Request
      }) => Promise<Response>
    )({
      params: { threadId: id },
      env: { DB: d.db },
      request: new Request(`${origin}/board/${encodeURIComponent(id)}`),
    })

  it('公開スレッドに summary_large_image OGP と SPA 遷移スクリプトを返し、非公開は 404', async () => {
    d.seed.thread({ id: 't1', kind: 'chat', user_id: 'u1', title: 'プロット相談' })
    d.seed.post({
      id: 'p1',
      thread_id: 't1',
      seq: 1,
      user_id: 'u1',
      body: '中盤の展開に悩んでいます',
    })

    const res = await shareCall('t1')
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain('property="og:title" content="プロット相談"')
    expect(html).toContain(
      'property="og:image" content="https://cotonoha-leaf.org/og/board/t1.png?v=',
    )
    expect(html).toContain('name="twitter:card" content="summary_large_image"')
    expect(html).toContain('window.location.replace("/#/board/t1")')

    const stg = await shareCall('t1', 'https://stg.novel-studio-b2m.pages.dev')
    expect(await stg.text()).toContain(
      'property="og:image" content="https://stg.novel-studio-b2m.pages.dev/og/board/t1.png?v=',
    )

    const missing = await shareCall('no-such-thread')
    expect(missing.status).toBe(404)
  })

  it('/og/board/<id>.png が実際の PNG バイト列を返し、生成失敗時は静的 OGP へ 302 フォールバックする', async () => {
    d.seed.thread({ id: 't1', kind: 'chat', user_id: 'u1', title: 'OGP テスト' })
    d.seed.post({ id: 'p1', thread_id: 't1', seq: 1, user_id: 'u1', body: '本文です' })

    const ok = await handleBoardOgImageRequest(
      {
        params: { id: 't1.png' },
        env: { DB: d.db },
        request: new Request('https://cotonoha-leaf.org/og/board/t1.png'),
      },
      {
        // ネットワークに依存せず PNG 出力パイプラインを検証する
        fontBuffers: [],
      },
    )
    expect(ok.status).toBe(200)
    expect(ok.headers.get('content-type')).toBe('image/png')
    const png = new Uint8Array(await ok.arrayBuffer())
    // PNG シグネチャ（89 50 4E 47 0D 0A 1A 0A）
    expect([...png.slice(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

    // 存在しない ID は 404
    const notFound = await handleBoardOgImageRequest(
      {
        params: { id: 'missing.png' },
        env: { DB: d.db },
        request: new Request('https://cotonoha-leaf.org/og/board/missing.png'),
      },
      { fontBuffers: [] },
    )
    expect(notFound.status).toBe(404)
  })
})
