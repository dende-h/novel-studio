import { afterEach, expect, it, vi } from 'vitest'
import { getLiveBackup, putLiveBackup } from './backup'

const getToken = async () => 'test-token'
afterEach(() => vi.unstubAllGlobals())

it.each([
  'W/"original"',
  null,
])('acknowledges the downloaded version even if the CDN changes the HTTP ETag to %s', async (httpEtag) => {
  const plaintext = '{"works":[]}'
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(plaintext, {
        headers: {
          'x-leaf-live-version': '"original"',
          ...(httpEtag ? { etag: httpEtag } : {}),
        },
      }),
    )
    .mockResolvedValueOnce(new Response('{}'))
  vi.stubGlobal('fetch', fetch)

  const downloaded = await getLiveBackup(getToken)
  expect(downloaded).toEqual({ plaintext, etag: '"original"' })
  expect(
    await putLiveBackup(getToken, downloaded?.plaintext ?? '', {
      force: true,
      etag: downloaded?.etag ?? undefined,
    }),
  ).toBe('ok')
  expect(fetch).toHaveBeenLastCalledWith('/api/backup?force=1', {
    method: 'PUT',
    body: plaintext,
    headers: expect.objectContaining({ 'if-match': '"original"' }),
  })
})

it('accepts the HTTP ETag from a server that predates the dedicated header', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(new Response('{}', { headers: { etag: '"legacy"' } })),
  )
  expect(await getLiveBackup(getToken)).toEqual({ plaintext: '{}', etag: '"legacy"' })
})
