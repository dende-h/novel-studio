import { afterEach, describe, expect, it, vi } from 'vitest'
import { putSyncWork } from './sync'

describe('作品の同期リクエスト', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each([
    ['小さな日本語原稿', '雨'.repeat(19_990), true],
    ['文字数が少なくても 64 KiB を超える日本語原稿', '雨'.repeat(23_000), undefined],
    ['同じ文字数の ASCII 原稿', 'a'.repeat(23_000), true],
    ['大きな ASCII 原稿', 'a'.repeat(65_536), undefined],
  ])('%s の keepalive を UTF-8 のバイト数で判定する', async (_, text, keepalive) => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({ docHash: 'hash', syncedAt: 2 }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const body = JSON.stringify({ text })
    const result = await putSyncWork(async () => 'token', 'w', body, {
      baseHash: '',
      updatedAt: 1,
      trashedAt: 0,
    })
    expect(result?.ok).toBe(true)
    const init = fetchMock.mock.calls[0]?.[1]
    expect(init?.keepalive).toBe(keepalive)
    const sent = init?.body
    if (keepalive) expect(sent).toBe(body)
    else {
      expect(sent).toBeInstanceOf(Blob)
      expect(await new Response(sent).text()).toBe(body)
    }
  })
})
