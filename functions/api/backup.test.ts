// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { encryptPart, importKey } from './_lib/crypto'
import { onRequestGet, onRequestPut, rejectsLiveOverwrite } from './backup'

vi.mock('./_lib/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./_lib/auth')>()),
  verifyMember: async () => ({ userId: 'member', isMember: true }),
  verifyBackupAccess: async () => ({ userId: 'member', isMember: true, canRestore: true }),
}))

/**
 * ライブスナップショットの上書き保護。AI が書いた未取り込みの編集を、
 * ブラウザの自動 push（編集のたびに走る）が黙って消さないための判定。
 */
describe('rejectsLiveOverwrite', () => {
  it('未取り込みの AI 編集があれば拒否し、その時刻を返す', () => {
    expect(rejectsLiveOverwrite('1750000000000', false)).toBe(1750000000000)
  })

  it('目印が無ければ通す（通常の自動 push）', () => {
    expect(rejectsLiveOverwrite(undefined, false)).toBeNull()
  })

  it('force のときは目印があっても通す（取り込み直後のリセット）', () => {
    expect(rejectsLiveOverwrite('1750000000000', true)).toBeNull()
  })

  it('壊れた目印は通す（保護のために push を永久停止させない）', () => {
    expect(rejectsLiveOverwrite('not-a-number', false)).toBeNull()
  })
})

it('prevents acknowledging a snapshot that MCP updated after the download', async () => {
  const put = vi.fn(async (_key, _blob, options: { onlyIf?: Headers }) => {
    expect(options.onlyIf?.get('if-match')).toBe('"downloaded"')
    return null
  })
  const request = new Request('https://example.test/api/backup?force=1', {
    method: 'PUT',
    body: '{}',
    headers: { 'if-match': '"downloaded"' },
  })
  const response = await onRequestPut({
    request,
    env: { ENCRYPTION_KEY: Buffer.alloc(32).toString('base64'), MEDIA: { put } },
  } as unknown as Parameters<typeof onRequestPut>[0])
  expect(response.status).toBe(412)
  expect(await response.json()).toEqual({ error: 'live_version_changed' })
})

it('returns the R2 snapshot version separately from the cache ETag', async () => {
  const encryptionKey = Buffer.alloc(32).toString('base64')
  const plaintext = '{"works":[]}'
  const blob = await encryptPart(plaintext, await importKey(encryptionKey), 'member:live')
  const get = vi.fn(async () => ({
    arrayBuffer: async () => blob,
    httpEtag: '"original"',
  }))
  const request = new Request('https://example.test/api/backup?live=1')
  const response = await onRequestGet({
    request,
    env: { ENCRYPTION_KEY: encryptionKey, MEDIA: { get } },
  } as unknown as Parameters<typeof onRequestGet>[0])

  expect(get).toHaveBeenCalledWith('member/live')
  expect(await response.text()).toBe(plaintext)
  expect(response.headers.get('etag')).toBe('"original"')
  expect(response.headers.get('x-leaf-live-version')).toBe('"original"')
})
