// The D1 binding can wrap the platform error in Error.cause.
export function d1DailyLimitResponse(error: unknown, now = Date.now()): Response | undefined {
  while (error instanceof Error) {
    if (/exceeded D1's free tier daily row (read|write) limit/i.test(error.message)) break
    if (!error.cause || error.cause === error) return
    error = error.cause
  }
  if (!(error instanceof Error)) return
  const retryAt = (Math.floor(now / 86_400_000) + 1) * 86_400_000
  return Response.json(
    {
      code: 'd1_daily_limit',
      error:
        'データベースが本日の利用上限に達しました。日本時間の午前9時以降に状態を更新してください。',
      retryAt,
    },
    {
      status: 503,
      headers: { 'cache-control': 'no-store', 'retry-after': new Date(retryAt).toUTCString() },
    },
  )
}
