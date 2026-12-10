/// <reference types="@cloudflare/workers-types" />
/**
 * /api/narration-assets — 朗読音声のクラウド耐久保管は廃止（7日一時保存のみへ移行）。
 * 旧クライアントからのリクエストで D1/R2 負荷が発生しないよう、認証後に軽量応答を返す。
 */
import { type ClerkEnv, json, verifyBackupAccess } from './_lib/auth'

interface Env extends ClerkEnv {
  DB: D1Database
  MEDIA: R2Bucket
  ENCRYPTION_KEY: string
}

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  const access = await verifyBackupAccess(request, env)
  if (!access) return json({ error: 'unauthorized' }, 401)
  if (request.method === 'PUT' ? !access.isMember : !access.canRestore)
    return json({ error: 'subscription_required' }, 402)
  const hash = new URL(request.url).searchParams.get('hash')
  if (!hash && request.method === 'GET') {
    return json({ used: 0, limit: 0, disabled: true })
  }
  if (request.method === 'HEAD') {
    return new Response(null, { status: 404, headers: { 'cache-control': 'private, no-store' } })
  }
  if (request.method === 'GET' || request.method === 'PUT') {
    return json(
      {
        error: 'narration_cloud_storage_disabled',
        message: '朗読音声のクラウド保存は終了しました。生成後7日以内にMP3で保存してください。',
      },
      410,
    )
  }
  return json({ error: 'method_not_allowed' }, 405)
}
