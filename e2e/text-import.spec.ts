import { expect, type Page, test } from '@playwright/test'

// FirstRunDialog を出さない（smoke.spec.ts と同じ）。
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('ns-onboarded', '1')
      localStorage.setItem('ns-ui-guide-v1', '1')
    } catch {}
  })
})

/** 作品一覧の「原稿を取り込む」から取り込み専用ページ（#/import）を開く。 */
const openImportPage = async (page: Page) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'マイライブラリ' })).toBeVisible()
  await page.getByRole('button', { name: '原稿を取り込む' }).click()
  await expect(page).toHaveURL(/#\/import/)
  await expect(page.getByRole('heading', { name: '原稿を取り込む' })).toBeVisible()
}

test('貼り付けた本文を見出しで分けて作品にし、執筆画面で本文が見える', async ({ page }) => {
  await openImportPage(page)

  await page.getByRole('checkbox', { name: '本文を貼り付けて取り込む' }).check()
  await page
    .getByRole('textbox', { name: '貼り付ける原稿' })
    .fill('第1話　出会い\n　｜吾輩《わがはい》は猫である。\n\n第2話　別れ\n　名前はまだ無い。')
  await page.getByRole('combobox', { name: '話の分け方' }).selectOption('heading')
  await expect(page.getByRole('heading', { name: '取り込む話（2話）' })).toBeVisible()
  await page.getByLabel('作品名', { exact: true }).fill('取り込みの試し')

  await page.getByRole('button', { name: '作品を作る' }).click()
  await expect(page).toHaveURL(/#\/write/)
  // 先頭の話が開き、本文は記法のまま
  await expect(page.getByRole('textbox', { name: '本文' })).toHaveValue(
    '　吾輩《わがはい》は猫である。',
  )
})

test('UTF-8 の .txt を 2 つ渡すと自然順に並び、作品一覧にカードが出る', async ({ page }) => {
  await openImportPage(page)

  await page.getByLabel('原稿ファイル', { exact: true }).setInputFiles([
    { name: '10_終章.txt', mimeType: 'text/plain', buffer: Buffer.from('第3話\n三つ目', 'utf-8') },
    {
      name: '2_序章.txt',
      mimeType: 'text/plain',
      // BOM と CRLF が混ざっていても揃えて読む
      buffer: Buffer.from('\uFEFF第1話\r\n一つ目\r\n\r\n第2話\r\n二つ目', 'utf-8'),
    },
  ])
  await page.getByRole('combobox', { name: '話の分け方' }).selectOption('heading')
  await expect(page.getByRole('heading', { name: '取り込む話（3話）' })).toBeVisible()
  await expect(page.getByLabel('作品名', { exact: true })).toHaveValue('2_序章')
  await expect(page.getByLabel('1話目のタイトル')).toHaveValue('第1話')
  await expect(page.getByLabel('3話目のタイトル')).toHaveValue('第3話')

  await page.getByRole('button', { name: '作品を作る' }).click()
  await expect(page).toHaveURL(/#\/write/)

  await page.goto('/')
  await expect(page.getByRole('heading', { name: '2_序章' })).toBeVisible()
})

test('Shift_JIS の .txt も文字化けせずに読める', async ({ page }) => {
  await openImportPage(page)
  // 「第1話\nあい」の Shift_JIS バイト列
  const sjis = Buffer.from([
    0x91, 0xe6, 0x31, 0x98, 0x62, 0x0d, 0x0a, 0x82, 0xa0, 0x82, 0xa2,
  ])
  await page
    .getByLabel('原稿ファイル', { exact: true })
    .setInputFiles([{ name: 'sjis.txt', mimeType: 'text/plain', buffer: sjis }])
  await page.getByRole('combobox', { name: '話の分け方' }).selectOption('heading')
  await expect(page.getByLabel('1話目のタイトル')).toHaveValue('第1話')
  await expect(page.getByLabel('元の本文')).toHaveValue('あい')
})
