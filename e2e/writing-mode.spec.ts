import { expect, type Locator, type Page, test } from '@playwright/test'

test.use({ baseURL: process.env.WRITING_E2E_BASE_URL ?? 'http://localhost:5173' })

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('ns-onboarded', '1')
    localStorage.setItem('ns-ui-guide-v1', '1')
  })
})

async function openWriter(page: Page, mobile = false) {
  await page.goto('/')
  await page.getByRole('button', { name: /新規プロジェクト/ }).click()
  await page.getByLabel('作品タイトル').fill('集中のテスト')
  await page.getByRole('button', { name: '作成', exact: true }).click()
  await page.getByRole('button', { name: '「集中のテスト」を執筆' }).click()
  if (mobile) await page.getByRole('button', { name: 'メニュー', exact: true }).click()
  await page.getByRole('button', { name: '新しいエピソード', exact: true }).click()
  await page.getByLabel('話タイトル').fill('第一話')
  await page.getByRole('button', { name: '追加', exact: true }).click()
  return page.getByRole('textbox', { name: '本文', exact: true })
}

async function caretError(ta: Locator) {
  return ta.evaluate(async (element) => {
    const el = element as HTMLTextAreaElement
    const path = '/src/ui/_utils/caretCoordinates.ts'
    const { getCaretCoordinates } = await import(path)
    const c = getCaretCoordinates(el, el.selectionStart)
    const rect = el.getBoundingClientRect()
    const viewport = window.visualViewport
    const top = Math.max(rect.top, viewport?.offsetTop ?? 0)
    let bottom = Math.min(rect.bottom, (viewport?.offsetTop ?? 0) + (viewport?.height ?? innerHeight))
    const obstruction = el.parentElement?.querySelector('[data-writing-obstruction]')
    if (obstruction) bottom = Math.min(bottom, obstruction.getBoundingClientRect().top)
    if (getComputedStyle(el).writingMode === 'vertical-rl') {
      return Math.abs(c.left + c.width / 2 - el.clientWidth / 2) / c.width
    }
    return Math.abs(rect.top + c.top + c.height / 2 - (top + bottom) / 2) / c.height
  })
}

async function placeCaret(ta: Locator, position: number) {
  await ta.focus()
  await ta.evaluate((el, position) => {
    const input = el as HTMLTextAreaElement
    input.setSelectionRange(position, position)
    input.dispatchEvent(new Event('select', { bubbles: true }))
  }, position)
}

test('集中表示で同じ本文・選択・undoを保ち、IMEとEscapeを奪わない', async ({ page }) => {
  const ta = await openWriter(page)
  await ta.fill('残す本文')
  await ta.press('End')
  await ta.press('x')
  await ta.evaluate((el) => {
    ;(el as HTMLTextAreaElement).setSelectionRange(1, 3)
    ;(window as Window & { originalTextarea?: Element }).originalTextarea = el
  })
  await page.getByRole('button', { name: '集中モード', exact: true }).click()
  await expect(page.getByRole('button', { name: '集中モードを終了' })).toBeVisible()
  expect(await ta.evaluate((el) => el === (window as Window & { originalTextarea?: Element }).originalTextarea)).toBe(true)
  expect(await ta.evaluate((el) => [(el as HTMLTextAreaElement).selectionStart, (el as HTMLTextAreaElement).selectionEnd])).toEqual([1, 3])
  await expect(page.getByRole('button', { name: '用語集', exact: true })).toHaveCount(0)
  await ta.dispatchEvent('compositionstart')
  await ta.press('Alt+Shift+f')
  await expect(page.getByRole('button', { name: '集中モードを終了' })).toBeVisible()
  await ta.dispatchEvent('compositionend')
  await ta.press('Escape')
  await expect(page.getByRole('button', { name: '集中モードを終了' })).toBeVisible()
  await ta.press('Alt+Shift+f')
  await expect(page.getByRole('button', { name: '集中モード', exact: true })).toBeVisible()
  await ta.press('Control+z')
  await expect(ta).toHaveValue('残す本文')
  const typewriter = page.getByRole('button', { name: '入力行を中央に保つ' })
  await ta.press('Alt+Shift+g')
  await expect(typewriter).toHaveAttribute('aria-pressed', 'true')
  await ta.press('Alt+Shift+g')
  await expect(typewriter).toHaveAttribute('aria-pressed', 'false')
  await page.getByRole('button', { name: '集中モード', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '保存済み' })).toBeVisible()
  await page.reload()
  await page.goto('/')
  await page.getByRole('button', { name: '「集中のテスト」を執筆' }).click()
  await expect(page.getByRole('button', { name: '集中モードを終了' })).toBeVisible()
  await expect(page.getByRole('textbox', { name: '本文', exact: true })).toHaveValue('残す本文')
})

test('追従は通常表示でも先頭末尾・折返しを中央へ寄せ、読み返しと選択・IMEを保つ', async ({ page }) => {
  const ta = await openWriter(page)
  await page.getByRole('button', { name: '入力行を中央に保つ' }).click()
  await ta.focus()
  await expect.poll(() => caretError(ta)).toBeLessThanOrEqual(1)
  const text = `${'折り返す文章。'.repeat(60)}\n${'次の行。\n'.repeat(80)}最後の行`
  await ta.fill(text)
  for (const position of [0, 200, text.length]) {
    await placeCaret(ta, position)
    await expect.poll(() => caretError(ta)).toBeLessThanOrEqual(1)
  }
  await ta.evaluate((el) => { el.scrollTop -= 150 })
  const manual = await ta.evaluate((el) => el.scrollTop)
  await page.waitForTimeout(200)
  expect(await ta.evaluate((el) => el.scrollTop)).toBeCloseTo(manual, 0)
  await ta.press('ArrowLeft')
  await expect.poll(() => caretError(ta)).toBeLessThanOrEqual(1)
  await ta.evaluate((el) => { (el as HTMLTextAreaElement).setSelectionRange(0, 100) })
  await page.waitForTimeout(100)
  expect(await ta.evaluate((el) => (el as HTMLTextAreaElement).selectionEnd)).toBe(100)
  await placeCaret(ta, text.length)
  await ta.dispatchEvent('compositionstart')
  await ta.evaluate((el) => { el.scrollTop -= 100 })
  const duringIme = await ta.evaluate((el) => el.scrollTop)
  await ta.dispatchEvent('input')
  await page.waitForTimeout(100)
  expect(await ta.evaluate((el) => el.scrollTop)).toBeCloseTo(duringIme, 0)
  await ta.dispatchEvent('compositionend')
  await expect.poll(() => caretError(ta)).toBeLessThanOrEqual(1)
  await page.setViewportSize({ width: 1100, height: 780 })
  await expect.poll(() => caretError(ta)).toBeLessThanOrEqual(1)
  await ta.evaluate((el) => { el.style.fontSize = '17px' })
  await ta.press('ArrowLeft')
  await expect.poll(() => caretError(ta)).toBeLessThanOrEqual(1)
  await expect(ta).toHaveValue(text)
})

test.describe('393pxでは集中・行を中央に・本文の縦書きを出さない（PC だけの機能）', () => {
  test.use({ viewport: { width: 393, height: 851 }, isMobile: true, hasTouch: true })
  test('PC で設定した値が残っていても、横書き・通常表示のまま書ける', async ({ page }) => {
    await page.addInitScript(() => {
      for (const key of ['ns-writing-focus', 'ns-writing-typewriter', 'ns-writing-vertical']) {
        localStorage.setItem(key, '1')
      }
    })
    const ta = await openWriter(page, true)
    await expect(page.getByRole('button', { name: /^集中モード/ })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '入力行を中央に保つ' })).toHaveCount(0)
    await expect(page.getByRole('group', { name: '本文の組み方向' })).toHaveCount(0)
    expect(await ta.evaluate((el) => getComputedStyle(el).writingMode)).toBe('horizontal-tb')
    await ta.fill('スマホの本文')
    await ta.press('Alt+Shift+f')
    await ta.press('Alt+Shift+g')
    await expect(page.getByRole('button', { name: '集中モードの表示設定' })).toHaveCount(0)
    await expect(ta).toHaveValue('スマホの本文')
    expect(
      await page.evaluate(() => [
        localStorage.getItem('ns-writing-focus'),
        localStorage.getItem('ns-writing-typewriter'),
        localStorage.getItem('ns-writing-vertical'),
      ]),
    ).toEqual(['1', '1', '1'])
  })
})

test('集中モードの全画面は外部終了に追従し、集中終了時にも解除する', async ({ page }) => {
  await openWriter(page)
  await page.getByRole('button', { name: '履歴', exact: true }).click()
  await expect(page.getByRole('button', { name: '履歴を閉じる' })).toBeVisible()
  await page.getByRole('button', { name: '集中モード', exact: true }).click()
  await expect(page.getByRole('button', { name: '履歴を閉じる' })).toHaveCount(0)
  await page.getByRole('button', { name: '全画面にする' }).click()
  await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true)
  await page.evaluate(() => document.exitFullscreen())
  await expect(page.getByRole('button', { name: '集中モードを終了' })).toBeVisible()
  await expect(page.getByRole('button', { name: '全画面にする' })).toBeVisible()
  await page.getByRole('button', { name: '全画面にする' }).click()
  await expect(page.getByRole('button', { name: '全画面を終了' })).toBeVisible()
  await page.getByRole('button', { name: '集中モードを終了' }).click()
  await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(false)
  await expect(page.getByRole('button', { name: '履歴を閉じる' })).toBeVisible()
})


test('集中・追従ボタンはダッシュの右に並び、集中時の表示を個別に記憶する', async ({ page }) => {
  const ta = await openWriter(page)
  const dash = await page.getByRole('button', { name: 'ダッシュ', exact: true }).boundingBox()
  const focus = await page.getByRole('button', { name: '集中モード', exact: true }).boundingBox()
  expect(focus?.x).toBeGreaterThan(dash?.x ?? 0)
  await page.getByRole('button', { name: '集中モード', exact: true }).click()
  await expect(page.getByRole('button', { name: 'ダッシュ', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '集中モードの表示設定' }).click()
  await page.getByRole('menuitemcheckbox', { name: '記法・ショートカットを表示' }).click()
  await expect(page.getByRole('button', { name: 'ダッシュ', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '集中モードの表示設定' }).click()
  await page.getByRole('menuitemcheckbox', { name: '操作ボタンを表示' }).click()
  await expect(page.getByRole('button', { name: '集中モードを終了', exact: true })).toHaveCount(0)
  await expect(ta).toBeVisible()
  await page.reload()
  await page.goto('/')
  await page.getByRole('button', { name: '「集中のテスト」を執筆' }).click()
  await expect(page.getByRole('button', { name: 'ダッシュ', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '集中モードを終了', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '集中モードの表示設定' }).click()
  await page.getByRole('menuitemcheckbox', { name: '操作ボタンを表示' }).click()
  await expect(page.getByRole('button', { name: '集中モードを終了', exact: true })).toBeVisible()
})

test('縦書き入力は同じ本文を保持し、集中時は全幅で列を中央に保つ', async ({ page }) => {
  const ta = await openWriter(page)
  const value = ('夏の風が木々を揺らし、白い雲が流れる。'.repeat(12) + '\n').repeat(12)
  await ta.fill(value)
  await ta.evaluate((el) => { (window as Window & { original?: Element }).original = el; (el as HTMLTextAreaElement).setSelectionRange(1, 3) })
  await page.getByRole('group', { name: '本文の組み方向' }).getByRole('button', { name: '縦書き', exact: true }).click()
  await expect(ta).toHaveCSS('writing-mode', 'vertical-rl')
  expect(await ta.evaluate((el) => el === (window as Window & { original?: Element }).original)).toBe(true)
  expect(await ta.evaluate((el) => [(el as HTMLTextAreaElement).selectionStart, (el as HTMLTextAreaElement).selectionEnd])).toEqual([1, 3])
  await page.getByRole('button', { name: '集中モード', exact: true }).click()
  const box = await ta.boundingBox()
  expect(box?.width).toBeGreaterThan((page.viewportSize()?.width ?? 1280) - 2)
  await expect(ta).toHaveCSS('scrollbar-width', 'thin')
  await page.getByRole('button', { name: '入力行を中央に保つ', exact: true }).click()
  for (const position of [0, 150, value.length]) {
    await placeCaret(ta, position)
    await expect.poll(() => caretError(ta)).toBeLessThanOrEqual(1)
  }
  await placeCaret(ta, 0)
  await expect.poll(() => caretError(ta)).toBeLessThanOrEqual(1)
  await ta.hover()
  await page.mouse.wheel(0, 180)
  await expect.poll(() => ta.evaluate((el) => el.scrollLeft)).toBeLessThan(-50)
  const manual = await ta.evaluate((el) => el.scrollLeft)
  await page.waitForTimeout(150)
  expect(await ta.evaluate((el) => el.scrollLeft)).toBeCloseTo(manual, 0)
  await placeCaret(ta, 150)
  await expect.poll(() => caretError(ta)).toBeLessThanOrEqual(1)
  await ta.dispatchEvent('compositionstart')
  const scroll = await ta.evaluate((el) => el.scrollLeft)
  await ta.dispatchEvent('input')
  await page.waitForTimeout(100)
  expect(await ta.evaluate((el) => el.scrollLeft)).toBeCloseTo(scroll, 0)
  await ta.dispatchEvent('compositionend')
  await page.getByRole('button', { name: '集中モードの表示設定' }).click()
  await page.getByRole('menuitemcheckbox', { name: '本文を縦書きにする' }).click()
  await expect(ta).toHaveCSS('writing-mode', 'horizontal-tb')
  await expect(ta).toHaveValue(value)
  await placeCaret(ta, value.length)
  await expect.poll(() => caretError(ta)).toBeLessThanOrEqual(1)
})

test('縦書きで改行と削除を繰り返しても計測用の段落を再利用し、解除時に破棄する', async ({ page }) => {
  const ta = await openWriter(page)
  const text = Array.from({ length: 300 }, (_, i) => `第${i}段落の本文。`).join('\n')
  await ta.fill(text)
  await page.getByRole('group', { name: '本文の組み方向' }).getByRole('button', { name: '縦書き', exact: true }).click()
  const toggle = page.getByRole('button', { name: '入力行を中央に保つ', exact: true })
  await toggle.click()
  const pos = text.indexOf('第150段落')
  await placeCaret(ta, pos)
  const mirror = page.locator('body > div[aria-hidden="true"]').filter({ hasText: '第299段落' })
  await expect(mirror).toHaveCount(1)
  const tail = await mirror.locator(':scope > div').last().elementHandle()
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Enter')
    await expect(mirror.locator(':scope > div')).toHaveCount(301)
    await page.keyboard.press('Backspace')
    await expect(mirror.locator(':scope > div')).toHaveCount(300)
  }
  await expect(ta).toHaveValue(text)
  expect(await tail.evaluate((el) => el.isConnected && el.textContent)).toBe('第299段落の本文。')
  await placeCaret(ta, text.length)
  await expect.poll(() => ta.evaluate((el) => Math.abs(el.scrollWidth - el.clientWidth + el.scrollLeft))).toBeLessThan(32)
  await toggle.click()
  await expect(mirror).toHaveCount(0)
  expect(await tail.evaluate((el) => el.isConnected)).toBe(false)
})

test('集中中の移動を解除時にプレビューに反映する', async ({ page }) => {
  const ta = await openWriter(page)
  const text = '長い原稿。\n'.repeat(200) + '末尾の段落'
  await ta.fill(text)
  await placeCaret(ta, 0)
  await page.getByRole('button', { name: '集中モード', exact: true }).click()
  await ta.press('Control+End')
  await ta.press('ArrowLeft')
  await ta.press('Alt+Shift+f')
  const preview = page.locator('article.preview')
  await expect(preview).toBeVisible()
  await expect.poll(() => preview.evaluate((el) => el.scrollLeft)).toBeLessThan(-100)
  expect(await ta.evaluate((el) => (el as HTMLTextAreaElement).selectionStart)).toBe(text.length - 1)
})

test('縦書きの補完位置は再表示時に同じ段落で測り、止まったら破棄する', async ({ page }) => {
  const ta = await openWriter(page)
  await page.getByRole('group', { name: '本文の組み方向' }).getByRole('button', { name: '縦書き', exact: true }).click()
  await page.getByRole('button', { name: '集中モード', exact: true }).click()
  await ta.fill('先頭段落\n' + '本文。\n'.repeat(300) + '@あいうえ')
  const list = page.getByRole('listbox')
  await expect(list).toBeVisible()
  const mirror = page.locator('body > div[aria-hidden="true"]').filter({ hasText: '先頭段落' })
  const head = await mirror.locator(':scope > div').first().elementHandle()
  await ta.press('Escape')
  await expect(list).toHaveCount(0)
  await ta.press('ArrowUp')
  await expect(list).toHaveCount(0)
  await ta.press('Control+End')
  await ta.pressSequentially(' @a')
  await expect(list).toBeVisible()
  expect(await head.evaluate((el) => el.isConnected && el.textContent)).toBe('先頭段落')
  await ta.press('Escape')
  await expect(mirror).toHaveCount(0)
})

for (const direction of ['縦書き', '横書き'] as const) {
  test(direction + 'の既存参照を自由に通過し、用語をキーボードで呼び出して変更できる', async ({ page }) => {
    const ta = await openWriter(page)
    await page.getByRole('group', { name: '本文の組み方向' }).getByRole('button', { name: direction, exact: true }).click()
    const list = page.getByRole('listbox', { name: '参照候補' })
    const search = page.getByRole('textbox', { name: '用語を検索' })
    const back = direction === '縦書き' ? 'ArrowUp' : 'ArrowLeft'
    const next = direction === '縦書き' ? 'ArrowDown' : 'ArrowRight'
    const pos = () => ta.evaluate(el => (el as HTMLTextAreaElement).selectionStart)
    await ta.fill('彼は@')
    await expect(page.getByText(/用語名を入力/)).toBeVisible()
    await ta.pressSequentially('王都')
    await ta.press('Tab')
    await expect(ta).toHaveValue('彼は@王都')
    await ta.press('Enter')
    await expect(ta).toHaveValue('彼は[[王都]]')
    await ta.pressSequentially('と＠王城')
    await ta.press('Tab')
    await ta.press('Enter')
    const text = '彼は[[王都]]と[[王城]]'
    await expect(ta).toHaveValue(text)
    await page.getByRole('button', { name: '入力行を中央に保つ', exact: true }).click()
    for (let i = text.length - 1; i >= 0; i--) {
      await ta.press(back)
      expect(await pos()).toBe(i)
      await expect(list).toHaveCount(0)
    }
    await page.getByRole('button', { name: '集中モード', exact: true }).click()
    for (let i = 1; i <= 5; i++) await ta.press(next)
    await expect(list).toHaveCount(0)
    await ta.press('Control+k')
    await expect(search).toHaveValue('王都')
    await search.fill('別名')
    await search.press('Escape')
    await expect(ta).toBeFocused()
    expect(await pos()).toBe(5)
    await expect(ta).toHaveValue(text)
    await ta.press('Control+k')
    await search.fill('王城')
    await search.press('Tab')
    await search.press('Enter')
    await expect(ta).toHaveValue('彼は[[王城]]と[[王城]]')
    expect(await pos()).toBe(8)
    await ta.press('Control+End')
    await ta.pressSequentially('[[')
    await expect(list).toBeVisible()
    await ta.press(back)
    await expect(list).toHaveCount(0)
    await ta.press(next)
    await expect(list).toHaveCount(0)
    await ta.pressSequentially('彼は@')
    await expect(list).toBeVisible()
    await ta.press('Tab')
    await ta.press('ArrowDown')
    await expect(list.getByRole('option').nth(1)).toHaveAttribute('aria-selected', 'true')
    await ta.press('Escape')
    await expect(list).toHaveCount(0)
  })
}

test('横書きで参照を通過中は本文を再取得せず、プレビューの手動スクロール後だけ再追従する', async ({ page }) => {
  const ta = await openWriter(page)
  await page.getByRole('group', { name: '本文の組み方向' }).getByRole('button', { name: '横書き', exact: true }).click()
  const preview = page.locator('article.preview')
  const text = '雨が降っている。\n'.repeat(300) + '城の前で[[試験用の長い王都の門番長]]'
  await ta.fill(text)
  await ta.press('Control+End')
  const left = () => preview.evaluate(el => el.scrollLeft)
  const frame = () => page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
  await expect.poll(left).toBeLessThan(-100)
  await page.evaluate(() => document.fonts.ready.then(() => {}))
  await frame()
  const counts = await ta.evaluateHandle(el => {
    const count = { reads: 0, measurements: 0, starts: 0, ends: 0 }
    for (const [key, counter] of [['selectionStart', 'starts'], ['selectionEnd', 'ends']] as const) {
      const descriptor = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, key)!
      Object.defineProperty(el, key, { ...descriptor, get() {
        count[counter]++
        return descriptor.get!.call(this)
      } })
    }
    const value = Object.getOwnPropertyDescriptor(el, 'value') ?? Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!
    Object.defineProperty(el, 'value', { ...value, get() {
      count.reads++
      return value.get!.call(this)
    } })
    const rect = Range.prototype.getBoundingClientRect
    Range.prototype.getBoundingClientRect = function () {
      if (this.startContainer.parentElement?.closest('article.preview')) count.measurements++
      return rect.call(this)
    }
    return count
  })
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('ArrowLeft')
    await frame()
  }
  const { reads, measurements, starts, ends } = await counts.jsonValue()
  expect(starts).toBe(8)
  expect(ends).toBe(0)
  expect(reads).toBe(0)
  expect(measurements).toBe(0)
  await preview.evaluate(el => { el.scrollLeft = 0 })
  await frame()
  expect(await left()).toBe(0)
  await page.keyboard.press('ArrowLeft')
  await expect.poll(left).toBeLessThan(-100)
  expect((await counts.jsonValue()).measurements).toBeGreaterThan(measurements)
  expect(await ta.evaluate(el => (el as HTMLTextAreaElement).selectionStart)).toBe(text.length - 9)
})

test('ルビの多い段落を前後に移動しても対象の文字へ追従し、段落の探索をやり直さない', async ({ page }) => {
  const ta = await openWriter(page)
  const middle = '｜山道《やまみち》を進む。'.repeat(180)
  const text = '前。\n' + middle + '《《目印》》' + middle + '《《終点》》\n後。'
  await ta.fill(text)
  const preview = page.locator('article.preview')
  const marks = preview.locator('em')
  await expect(marks).toHaveCount(2)
  await page.evaluate(() => document.fonts.ready.then(() => {}))
  const walks = await preview.evaluateHandle(article => {
    const counter = { n: 0 }
    const create = document.createTreeWalker.bind(document)
    document.createTreeWalker = (root, ...args) => {
      if (article.contains(root)) counter.n++
      return create(root, ...args)
    }
    return counter
  })
  for (const i of [0, 1, 0, 1]) {
    await placeCaret(ta, text.indexOf(i === 0 ? '目印' : '終点') + 1)
    await expect.poll(() => marks.nth(i).evaluate(el => {
      const viewport = el.closest('article')!.getBoundingClientRect()
      const rect = el.getBoundingClientRect()
      return rect.left >= viewport.left && rect.right <= viewport.right
    })).toBe(true)
  }
  expect((await walks.jsonValue()).n).toBe(1)
})

test('プレビューはホイールで横に読め、入力位置へ縦横とも追従する', async ({ page }) => {
  const ta = await openWriter(page)
  const text = Array.from({ length: 60 }, (_, i) => `段落${i}。${'漢字《かんじ》と《《強調》》の文章。'.repeat(i === 40 ? 80 : 12)}`).join('\n')
  await ta.fill(text)
  const preview = page.locator('article.preview')
  const paragraph = preview.locator('p').nth(40)
  const position = text.indexOf('段落40') + 8
  await placeCaret(ta, position)
  const visible = () => paragraph.evaluate((p) => {
    const parent = p.closest('article')
    if (!parent) return false
    const a = parent.getBoundingClientRect()
    const b = p.getBoundingClientRect()
    return b.right > a.left && b.left < a.right && b.bottom > a.top && b.top < a.bottom
  })
  await expect.poll(visible).toBe(true)
  const before = await preview.evaluate((el) => el.scrollLeft)
  await preview.hover()
  await page.mouse.wheel(0, 250)
  await expect.poll(() => preview.evaluate((el) => el.scrollLeft)).toBeLessThan(before - 100)
  const manual = await preview.evaluate((el) => el.scrollLeft)
  await page.waitForTimeout(200)
  expect(await preview.evaluate((el) => el.scrollLeft)).toBe(manual)
  await placeCaret(ta, position)
  await expect.poll(visible).toBe(true)
  const endPosition = text.indexOf('\n段落41')
  await placeCaret(ta, endPosition)
  const tailVisible = () => paragraph.evaluate((p) => {
    const article = p.closest('article')
    if (!article || !p.lastChild) return false
    const node = p.lastChild
    const range = document.createRange()
    const length = node.textContent?.length ?? 0
    range.setStart(node, Math.max(0, length - 1))
    range.setEnd(node, length)
    const b = range.getBoundingClientRect()
    const vertical = getComputedStyle(article).writingMode === 'vertical-rl'
    const a = (vertical ? article : article.parentElement!).getBoundingClientRect()
    return b.left >= a.left && b.right <= a.right && b.top >= a.top && b.bottom <= a.bottom
  })
  await expect.poll(tailVisible).toBe(true)
  await page.getByRole('group', { name: 'プレビューの組み方向' }).getByRole('button', { name: '横書き', exact: true }).click()
  await expect.poll(tailVisible).toBe(true)
  await expect.poll(visible).toBe(true)
  expect(await preview.evaluate((el) => el.parentElement!.scrollTop)).toBeGreaterThan(1000)
  await placeCaret(ta, 0)
  await expect.poll(() => preview.evaluate((el) => el.parentElement!.scrollTop)).toBeLessThan(100)
  await ta.dispatchEvent('compositionstart')
  await ta.fill(`${text}変換中`)
  await expect.poll(() => preview.evaluate((el) => el.parentElement!.scrollTop)).toBeLessThan(100)
  await ta.dispatchEvent('compositionend')
  await expect.poll(() => preview.evaluate((el) => el.parentElement!.scrollTop)).toBeGreaterThan(1000)
})

test('縦書きで中央追従を保ったまま集中表示を解除してもプレビューに重ならない', async ({ page }) => {
  await page.setViewportSize({ width: 1900, height: 920 })
  const ta = await openWriter(page)
  const value = ('縦書きの本文がプレビューと重ならず、入力位置を中央に保つ。'.repeat(30) + '\n').repeat(27)
  await ta.fill(value)
  await page.getByRole('group', { name: '本文の組み方向' }).getByRole('button', { name: '縦書き', exact: true }).click()
  await page.getByRole('button', { name: '入力行を中央に保つ', exact: true }).click()
  for (let i = 0; i < 2; i++) {
    await page.getByRole('button', { name: '集中モード', exact: true }).click()
    await placeCaret(ta, Math.floor(value.length / 2))
    await expect.poll(() => caretError(ta)).toBeLessThanOrEqual(1)
    await page.getByRole('button', { name: '集中モードを終了', exact: true }).click()
    await expect(page.locator('article.preview')).toBeVisible()
    await expect.poll(() => ta.evaluate((el) => {
      const textarea = el.getBoundingClientRect()
      const editor = el.parentElement!.getBoundingClientRect()
      return textarea.right - editor.right
    })).toBeLessThanOrEqual(1)
    await expect.poll(() => caretError(ta)).toBeLessThanOrEqual(1)
  }
  await page.setViewportSize({ width: 1100, height: 760 })
  await expect.poll(() => ta.evaluate((el) => el.getBoundingClientRect().right - el.parentElement!.getBoundingClientRect().right)).toBeLessThanOrEqual(1)
  await expect.poll(() => caretError(ta)).toBeLessThanOrEqual(1)
  await expect(ta).toHaveValue(value)
})
