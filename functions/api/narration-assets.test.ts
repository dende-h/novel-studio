// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { onRequest } from './narration-assets'

vi.mock('./_lib/auth', () => ({
  json: (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } }),
  verifyBackupAccess: async (request: Request) => {
    const auth = request.headers.get('authorization')
    if (auth === 'Bearer member') return { userId: 'alice', isMember: true, canRestore: true }
    if (auth === 'Bearer grace') return { userId: 'alice', isMember: false, canRestore: true }
    if (auth === 'Bearer free') return { userId: 'alice', isMember: false, canRestore: false }
    return null
  },
}))

const env = {} as Parameters<typeof onRequest>[0]['env']

function call(method: string, path: string, token?: string) {
  return onRequest({
    request: new Request(`https://leaf.test${path}`, {
      method,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    }),
    env,
  } as Parameters<typeof onRequest>[0])
}

describe('/api/narration-assets（クラウド音声耐久保管の廃止後）', () => {
  it('未認証は 401、非会員は 402 を返す', async () => {
    expect((await call('GET', '/api/narration-assets')).status).toBe(401)
    expect((await call('GET', '/api/narration-assets', 'free')).status).toBe(402)
    expect((await call('PUT', '/api/narration-assets?hash=abc', 'grace')).status).toBe(402)
  })

  it('使用量取得は D1 を参照せず 0 / disabled: true を返す', async () => {
    const res = await call('GET', '/api/narration-assets', 'member')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ used: 0, limit: 0, disabled: true })
  })

  it('HEAD は 404、GET/PUT（hash 指定）は 410 Gone を返す', async () => {
    expect((await call('HEAD', '/api/narration-assets?hash=abc', 'member')).status).toBe(404)
    expect((await call('GET', '/api/narration-assets?hash=abc', 'member')).status).toBe(410)
    expect((await call('PUT', '/api/narration-assets?hash=abc', 'member')).status).toBe(410)
  })
})
