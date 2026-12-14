// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest'
import { onRequestPost } from './checkout'

const { createSession, readSubscription, listSubscriptions } = vi.hoisted(() => ({
  createSession: vi.fn(async (_options: unknown) => ({
    url: 'https://checkout.stripe.test/session',
  })),
  readSubscription: vi.fn(),
  listSubscriptions: vi.fn(),
}))
vi.mock('../_lib/auth', () => ({
  verifyUserId: async () => 'author',
  json: (data: unknown, status = 200) => Response.json(data, { status }),
}))
vi.mock('../_lib/membership', () => ({
  hasBillingHistory: (existing: unknown) => existing !== null,
  readSubscription,
}))
vi.mock('../_lib/stripe', () => ({
  makeStripe: () => ({
    subscriptions: { list: listSubscriptions },
    checkout: { sessions: { create: createSession } },
  }),
  getOrCreateCustomerId: async () => 'cus_test',
}))

function context(plan: string) {
  return {
    env: {
      STRIPE_PRICE_MONTHLY: 'price_monthly',
      STRIPE_PRICE_YEARLY: 'price_yearly',
    },
    request: new Request('https://leaf.example/api/billing/checkout', {
      method: 'POST',
      body: JSON.stringify({ plan }),
    }),
  } as Parameters<typeof onRequestPost>[0]
}

beforeEach(() => {
  vi.clearAllMocks()
  readSubscription.mockResolvedValue(null)
  listSubscriptions.mockReturnValue([])
})

it('月額・年額プランはそれぞれの価格IDを使い、初回契約に30日トライアルを付ける', async () => {
  expect((await onRequestPost(context('monthly'))).status).toBe(200)
  expect(createSession).toHaveBeenLastCalledWith(
    expect.objectContaining({
      line_items: [{ price: 'price_monthly', quantity: 1 }],
      subscription_data: expect.objectContaining({ trial_period_days: 30 }),
    }),
  )
  expect((await onRequestPost(context('yearly'))).status).toBe(200)
  expect(createSession).toHaveBeenLastCalledWith(
    expect.objectContaining({
      line_items: [{ price: 'price_yearly', quantity: 1 }],
      subscription_data: expect.objectContaining({ trial_period_days: 30 }),
    }),
  )
})

it('再契約（解約履歴あり）にはトライアルを付けない', async () => {
  listSubscriptions.mockReturnValue([{ status: 'canceled' }])
  expect((await onRequestPost(context('monthly'))).status).toBe(200)
  expect(createSession).toHaveBeenLastCalledWith(
    expect.objectContaining({
      line_items: [{ price: 'price_monthly', quantity: 1 }],
      subscription_data: { metadata: { clerk_user_id: 'author' } },
    }),
  )
})

it('Stripeに更新可能な既存契約があれば、新しいCheckoutを作らない', async () => {
  listSubscriptions.mockReturnValue([{ status: 'past_due' }])
  expect((await onRequestPost(context('monthly'))).status).toBe(409)
  expect(createSession).not.toHaveBeenCalled()
})

it('廃止されたプラン名や任意の価格IDではCheckoutを作らない', async () => {
  for (const plan of ['standard', 'plus', 'premium', 'price_from_browser']) {
    expect((await onRequestPost(context(plan))).status).toBe(400)
  }
  expect(createSession).not.toHaveBeenCalled()
})
