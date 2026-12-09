import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { resolveSegments } from '../src/core/narration/resolve'
import { emptyNarration, type VoiceTake } from '../src/core/narration/types'

const title = 'その社へと続く道は、いつか聞いた懐かしい声と、まだ見ぬ明日へ続いている。'.repeat(3)

test('専用画面でブロックごとの指示を保存し、再読込後も同じジョブと音声を使ってMP3で書き出す', async ({
  page,
}) => {
  test.setTimeout(60000)
  const takes: VoiceTake[] = []
  let posts = 0
  let releaseDownloads = () => {}
  const downloadsMayStart = new Promise<void>((resolve) => {
    releaseDownloads = resolve
  })
  await page.route('**/api/narration*', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.searchParams.get('action') === 'audio') {
      await downloadsMayStart
      await route.fulfill({
        contentType: 'audio/mpeg',
        body: readFileSync('public/narration-samples/silence.mp3'),
      })
      return
    }
    if (request.method() === 'POST') {
      posts++
      const body = request.postDataJSON()
      for (const s of body.segments) {
        takes.push({
          id: crypto.randomUUID(),
          jobId: body.id,
          segmentId: s.id,
          fingerprint: s.fingerprint,
          state: 'generating',
          createdAt: Date.now(),
        })
      }
      await route.fulfill({ status: 202, json: { id: body.id } })
      return
    }
    await route.fulfill({
      json: {
        entitlement: {
          plan: 'standard',
          label: '980円プラン',
          limit: 10000,
          used: 0,
          reserved: takes.length * 6,
          remaining: 10000 - takes.length * 6,
          preview: { remaining: 5, limit: 5, period: 'preview:2026-11-07' },
          period: '2026-11',
          periodEnd: Date.now() + 86400000,
          model: 's2.1-pro-free',
          development: true,
          enabled: true,
          voices: [{ id: 'default', label: 'Shiori', description: '日本語', version: '1' }],
        },
        jobs: [...new Set(takes.map((t) => t.jobId))],
        takes,
      },
    })
  })
  await page.goto('/')
  await page.evaluate(async (title) => {
    localStorage.setItem('ns-onboarded', '1')
    localStorage.setItem('ns-ui-guide-v1', '1')
    const request = indexedDB.open('novel-studio', 1)
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('kv', 'readwrite')
      tx.objectStore('kv').put(
        {
          id: 'narration-e2e',
          title,
          episodes: [
            {
              id: 'episode',
              title,
              blocks: ['私は鳥居を見上げた。', '「おかえり」', '「ただいま。会いたかった」'].map(
                (text, i) => ({ id: `b${i}`, type: 'paragraph', inlines: [{ type: 'text', text }] }),
              ),
            },
          ],
        },
        'work:narration-e2e',
      )
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  }, title)
  await page.goto('/#/narration/narration-e2e/episode')
  await expect(page.getByRole('heading', { name: '朗読制作', exact: true })).toBeVisible()
  await expect(page.locator('.narration-popover summary').first()).toContainText('残り 10,000文字')
  await page.locator('.narration-popover summary').first().click()
  await expect(page.getByRole('region', { name: '利用枠' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('region', { name: '利用枠' })).toBeHidden()

  const usable = await page
    .locator('.narration-workspace')
    .evaluate((el) => el.getBoundingClientRect().height / window.innerHeight)
  expect(usable).toBeGreaterThan(0.78)
  await expect(page.getByLabel('語り手の声（ひとり朗読）')).toBeVisible()

  await page.getByRole('button', { name: '段落2を選ぶ', exact: true }).click()
  await page
    .getByLabel('どう読んでほしい？（任意）')
    .fill('そっとささやくように。懐かしさと喜びを隠しながら。'.repeat(4))
  await page.getByRole('button', { name: '× 一話全体へ', exact: true }).click()
  await page.getByRole('button', { name: '段落3を選ぶ', exact: true }).click()
  await page.getByLabel('どう読んでほしい？（任意）').fill('少し寂しそうに。最後だけ温かく')
  await page.getByRole('button', { name: '× 一話全体へ', exact: true }).click()
  await page.getByRole('button', { name: '段落2を選ぶ', exact: true }).click()
  await expect(page.getByLabel('どう読んでほしい？（任意）')).toHaveValue(/そっとささやく/)

  for (const width of [1440, 1024, 768, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
  }
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.getByRole('button', { name: '× 一話全体へ', exact: true }).click()

  await page.getByRole('button', { name: '一話を生成', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  expect(posts).toBe(0)
  await page.getByRole('button', { name: 'キャンセル', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  expect(posts).toBe(0)

  await page.getByRole('button', { name: '一話を生成', exact: true }).click()
  await page.getByRole('button', { name: '同意して生成', exact: true }).click()
  await expect.poll(() => posts).toBe(1)
  await page.reload()
  await expect(page.getByText(/生成中：残り 3区間/)).toBeVisible()
  for (const take of takes) take.state = 'ready'
  releaseDownloads()

  await page.getByRole('button', { name: '通して聴く', exact: true }).waitFor()
  await expect(page.getByRole('button', { name: '通して聴く', exact: true })).toBeEnabled({
    timeout: 10000,
  })
  await page.getByRole('button', { name: '通して聴く', exact: true }).click()
  await expect(page.locator('.narration-player audio')).toHaveAttribute('src', /^blob:/)
  await expect(page.getByRole('button', { name: 'MP3で保存', exact: true })).toBeEnabled()
  await page.locator('footer input[type=range]').focus()
  await page.keyboard.press('End')
  await page.locator('footer').getByRole('button', { name: 'ここを直す', exact: true }).click()
  await expect(page.getByRole('button', { name: '段落3を選ぶ', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await page.getByRole('button', { name: '× 一話全体へ', exact: true }).click()

  await page.reload()
  await expect(page.getByRole('button', { name: 'MP3で保存', exact: true })).toBeEnabled()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'MP3で保存', exact: true }).click()
  expect((await download).suggestedFilename()).toMatch(/\.mp3$/)
  expect(posts).toBe(1)

  // 1ブロック再生成は聴き比べを出さず、完了時に即時上書きされる
  await page.getByRole('button', { name: '段落3を選ぶ', exact: true }).click()
  await expect(page.getByLabel('どう読んでほしい？（任意）')).toHaveValue(
    '少し寂しそうに。最後だけ温かく',
  )
  await page.getByRole('button', { name: 'このブロックを再生成（上書き）', exact: true }).click()
  await expect.poll(() => posts).toBe(2)
  for (const take of takes) take.state = 'ready'
  await expect(page.locator('.narration-paragraph[data-narration-state=ready]')).toHaveCount(3, {
    timeout: 10000,
  })
  await expect(page.getByRole('button', { name: 'こちらを採用', exact: true })).toHaveCount(0)

  await page.getByRole('button', { name: '× 一話全体へ', exact: true }).click()
  await page.getByLabel('朗読スタイル').selectOption('quiet')
  await page.getByRole('button', { name: '一話を再生成（上書き）', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('現在の音声を上書きします')
  await page.getByRole('button', { name: 'キャンセル', exact: true }).click()
  expect(posts).toBe(2)

  // 簡易読み辞書に語句を追加できる
  await page.locator('.narration-dictionary summary').click()
  await page.locator('.narration-dictionary').getByLabel('表記').first().fill('鳥居')
  await page.locator('.narration-dictionary').getByLabel('読み').first().fill('とりい')
  await page.locator('.narration-dictionary').getByRole('button', { name: '追加', exact: true }).click()
  await expect(page.locator('.narration-dictionary summary')).toContainText('1件')

  await page.getByRole('button', { name: '段落3を選ぶ', exact: true }).click()
  await expect(page.locator('.narration-direction blockquote')).toHaveText(
    '「ただいま。会いたかった」',
  )
  await page.keyboard.press('Escape')
  await expect(page.getByLabel('朗読スタイル')).toBeVisible()
})

test('ひとり朗読専用で1ブロックずつ選択でき、複数話者UIを出さずにモバイルでも崩れない', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1304, height: 884 })
  await page.route('**/api/narration*', (route) =>
    route.fulfill({
      json: {
        entitlement: {
          plan: 'standard',
          label: '980円プラン',
          limit: 10000,
          used: 0,
          reserved: 0,
          remaining: 10000,
          preview: { remaining: 5, limit: 5, period: 'preview:2026-11-07' },
          period: '2026-11',
          periodEnd: null,
          model: 's2.1-pro-free',
          development: true,
          enabled: true,
          voices: [
            { id: 'default', label: 'テスト用の声A', description: 'テスト用', version: '1' },
            { id: 'second', label: 'テスト用の声B', description: 'テスト用', version: '2' },
          ],
        },
        jobs: [],
        takes: [],
      },
    }),
  )
  await page.goto('/')
  await page.evaluate(async (title) => {
    localStorage.setItem('ns-onboarded', '1')
    localStorage.setItem('ns-ui-guide-v1', '1')
    const req = indexedDB.open('novel-studio', 1)
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('kv', 'readwrite')
      tx.objectStore('kv').put(
        {
          id: 'narration-long',
          title,
          glossary: [
            { id: 'person', category: '人物', name: '用語集だけの人物', aliases: [], createdAt: 1, updatedAt: 1 },
          ],
          episodes: [
            {
              id: 'episode',
              title,
              blocks: Array.from({ length: 20 }, (_, i) => ({
                id: `b${i}`,
                type: 'paragraph',
                inlines: [
                  {
                    type: 'text',
                    text:
                      i % 2 === 0
                        ? '風が木々を揺らしていた。遠くに見える社へと、ゆっくり歩いていく。'
                        : '「ずっと、この場所で待っていたんだよ。おかえりなさい」',
                  },
                ],
              })),
            },
          ],
        },
        'work:narration-long',
      )
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  }, title)
  await page.goto('/#/narration/narration-long/episode')
  const inspector = page.locator('.narration-inspector')
  await expect(page.getByRole('heading', { name: '一話全体の設定' })).toBeVisible()
  await expect(page.getByRole('button', { name: '複数の声', exact: true })).toHaveCount(0)
  await expect(inspector.getByText('配役を設定', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('region', { name: '本文の色分け' })).toBeVisible()
  await expect(page.locator('.narration-block')).toHaveCount(20)

  // 1ブロック選択のみ（別ブロックをクリックすると単一選択が切り替わる）
  await page.getByRole('button', { name: '段落1を選ぶ', exact: true }).click()
  await expect(page.locator('.narration-paragraph.is-selected')).toHaveCount(1)
  await page.getByRole('button', { name: '段落3を選ぶ', exact: true }).click()
  await expect(page.locator('.narration-paragraph.is-selected')).toHaveCount(1)
  await expect(page.getByRole('button', { name: '段落3を選ぶ', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(page.getByRole('button', { name: '段落1を選ぶ', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  )
  await page.getByRole('button', { name: '段落3を選ぶ', exact: true }).click()
  await expect(page.locator('.narration-paragraph.is-selected')).toHaveCount(0)

  for (const width of [1024, 768, 390]) {
    await page.setViewportSize({ width, height: 884 })
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
    expect(await inspector.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  }
})

test('1ブロック単位で生成・再生し、再生成で即座に上書きしたあと音声を削除できる', async ({
  page,
}) => {
  test.setTimeout(60000)
  const takes: VoiceTake[] = []
  let posts = 0
  await page.route('**/api/narration*', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.searchParams.get('action') === 'audio') {
      await route.fulfill({
        contentType: 'audio/mpeg',
        body: readFileSync('e2e/fixtures/narration-tone.mp3'),
      })
      return
    }
    if (request.method() === 'POST') {
      posts++
      const body = request.postDataJSON()
      for (const s of body.segments) {
        takes.push({
          id: crypto.randomUUID(),
          jobId: body.id,
          segmentId: s.id,
          fingerprint: s.fingerprint,
          state: 'generating',
          createdAt: Date.now(),
        })
      }
      await route.fulfill({ status: 202, json: { id: body.id } })
      return
    }
    await route.fulfill({
      json: {
        entitlement: {
          plan: 'standard',
          label: '980円プラン',
          limit: 10000,
          used: 0,
          reserved: takes.length * 6,
          remaining: 10000 - takes.length * 6,
          preview: { remaining: 5, limit: 5, period: 'preview:2026-11-07' },
          period: '2026-11',
          periodEnd: Date.now() + 86400000,
          model: 's2.1-pro-free',
          development: true,
          enabled: true,
          voices: [{ id: 'default', label: 'Shiori', description: '日本語', version: '1' }],
        },
        jobs: [...new Set(takes.map((t) => t.jobId))],
        takes,
      },
    })
  })
  await page.goto('/')
  await page.evaluate(async (title) => {
    localStorage.setItem('ns-onboarded', '1')
    localStorage.setItem('ns-ui-guide-v1', '1')
    const request = indexedDB.open('novel-studio', 1)
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('kv', 'readwrite')
      tx.objectStore('kv').put(
        {
          id: 'narration-e2e',
          title,
          episodes: [
            {
              id: 'episode',
              title,
              blocks: ['私は鳥居を見上げた。風が吹いた。', '「おかえり」'].map((text, i) => ({
                id: `b${i}`,
                type: 'paragraph',
                inlines: [{ type: 'text', text }],
              })),
            },
          ],
        },
        'work:narration-e2e',
      )
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
    })
    db.close()
  }, title)
  await page.goto('/#/narration/narration-e2e/episode')

  await page.getByRole('button', { name: '段落1を選ぶ', exact: true }).click()
  await page.getByRole('button', { name: 'このブロックを生成', exact: true }).click()
  await page.getByRole('button', { name: '同意して生成', exact: true }).click()
  await expect.poll(() => posts).toBe(1)
  for (const take of takes) take.state = 'ready'
  await expect(page.getByRole('button', { name: 'このブロックを再生', exact: true })).toBeVisible({
    timeout: 10000,
  })
  await expect(page.getByRole('button', { name: 'こちらを採用', exact: true })).toHaveCount(0)
  await expect(page.locator('.narration-paragraph[data-narration-state=ready]')).toHaveCount(1)

  await page.getByRole('button', { name: 'このブロックを再生', exact: true }).click()
  await expect(page.locator('.narration-player audio')).toHaveAttribute('src', /^blob:/)

  // 再生成すると聴き比べなしで上書き完了する
  await page.getByLabel('どう読んでほしい？（任意）').fill('静かに落ち着いた声で')
  await page.getByRole('button', { name: 'このブロックを再生成（上書き）', exact: true }).click()
  await expect.poll(() => posts).toBe(2)
  for (const take of takes) take.state = 'ready'
  await expect(page.locator('.narration-paragraph[data-narration-state=ready]')).toHaveCount(1, {
    timeout: 10000,
  })
  await expect(page.getByRole('button', { name: 'こちらを採用', exact: true })).toHaveCount(0)

  // 一話全体へ戻ってこの話の音声を削除できる
  await page.getByRole('button', { name: '× 一話全体へ', exact: true }).click()
  await page.getByRole('button', { name: 'この話の音声を削除', exact: true }).click()
  await expect(page.getByRole('dialog')).toContainText('原稿や読み方の設定は残ります')
  await page.getByRole('dialog').getByRole('button', { name: '音声を削除', exact: true }).click()
  await expect(page.getByText('この話の朗読音声を削除しました。')).toBeVisible()
  await expect(page.locator('.narration-paragraph[data-narration-state=empty]')).toHaveCount(2)
  await page.reload()
  await expect(page.locator('.narration-paragraph[data-narration-state=empty]')).toHaveCount(2)
})

test('分割済みの旧セリフ音声を保持し、一話再生成で一つのセリフにまとめる', async ({ page }) => {
  const work = {
    id: 'legacy-audio',
    title: '旧音声',
    episodes: [
      {
        id: 'episode',
        title: '話',
        blocks: [{ id: 'b0', type: 'paragraph' as const, inlines: [{ type: 'text' as const, text: '「朝。夜。」' }] }],
      },
    ],
  }
  const record = emptyNarration(work.id)
  const [group] = resolveSegments(work.episodes[0]!, record.settings)
  const old = ['「朝。', '夜。」'].map((text, i) => ({
    ...group!,
    id: `episode:b0:old-part-${i}`,
    spanId: `old-part-${i}`,
    text,
    characters: text.length,
    source: { ...group!.source, inlines: [{ type: 'text' as const, text }] },
  }))
  record.snapshots = { episode: old }
  record.takes = old.map((s, i) => ({
    id: `old-take-${i}`,
    segmentId: s.id,
    fingerprint: s.fingerprint,
    state: 'ready' as const,
    jobId: 'old-job',
    createdAt: 1,
  }))
  record.accepted = Object.fromEntries(record.takes.map((take) => [take.segmentId, take.id]))
  const takes = [...record.takes]
  let generated: string[] = []
  let posts = 0
  await page.route('**/api/narration*', async (route) => {
    if (new URL(route.request().url()).searchParams.get('action') === 'audio') {
      await route.fulfill({
        contentType: 'audio/mpeg',
        body: readFileSync('e2e/fixtures/narration-tone.mp3'),
      })
      return
    }
    if (route.request().method() === 'POST') {
      posts++
      const body = route.request().postDataJSON()
      generated = body.segments.map((segment: { text: string }) => segment.text)
      for (const part of body.segments) {
        takes.push({
          id: crypto.randomUUID(),
          segmentId: part.id,
          fingerprint: part.fingerprint,
          jobId: body.id,
          state: 'ready',
          createdAt: 2,
        })
      }
      await route.fulfill({ status: 202, json: { id: body.id } })
      return
    }
    await route.fulfill({
      json: {
        entitlement: {
          plan: 'standard',
          label: '980円プラン',
          limit: 10000,
          used: 0,
          reserved: 0,
          remaining: 10000,
          preview: { remaining: 5, limit: 5 },
          period: '2026-11',
          periodEnd: null,
          model: 's2.1-pro-free',
          enabled: true,
          development: true,
          voices: [{ id: 'default', label: 'Shiori', description: '日本語', version: '1' }],
        },
        jobs: [],
        takes,
      },
    })
  })
  await page.goto('/')
  await page.evaluate(
    async ({ work, record }) => {
      localStorage.setItem('ns-onboarded', '1')
    localStorage.setItem('ns-ui-guide-v1', '1')
      localStorage.setItem('ns-narration-consent', '1')
      const req = indexedDB.open('novel-studio', 1)
      const db = await new Promise<IDBDatabase>((resolve) => {
        req.onsuccess = () => resolve(req.result)
      })
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('kv', 'readwrite')
        const store = tx.objectStore('kv')
        store.put(work, `work:${work.id}`)
        store.put(record, `narration:local:${work.id}`)
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error)
      })
      db.close()
    },
    { work, record },
  )
  await page.goto('/#/narration/legacy-audio/episode')
  await expect(page.getByRole('button', { name: '通して聴く', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: '段落1を選ぶ', exact: true }).click()
  await expect(page.getByRole('button', { name: 'このブロックを生成', exact: true })).toBeDisabled()
  await expect(
    page.getByText(/前回の音声と区間の分け方が異なります。一話全体へ戻って再生成/),
  ).toBeVisible()
  expect(posts).toBe(0)
  await page.getByRole('button', { name: '× 一話全体へ', exact: true }).click()
  await page.getByRole('button', { name: '一話を再生成（上書き）', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: '同意して生成', exact: true }).click()
  await expect.poll(() => posts).toBe(1)
  expect(generated).toEqual(['「朝。夜。」'])
  await expect(page.locator('.narration-paragraph[data-narration-state=ready]')).toHaveCount(1)
  await page.getByRole('button', { name: '段落1を選ぶ', exact: true }).click()
  await expect(
    page.getByRole('button', { name: 'このブロックを再生成（上書き）', exact: true }),
  ).toBeEnabled()
})

test('モデルを切り替えても採用済み音声を維持し、話ごとに選んだモデルで生成する', async ({
  page,
}) => {
  const work = {
    id: 'shared-quota',
    title: '共通枠',
    episodes: [
      {
        id: 'first',
        title: '第一話',
        blocks: [{ id: 'a', type: 'paragraph' as const, inlines: [{ type: 'text' as const, text: '朝だ。' }] }],
      },
      {
        id: 'second',
        title: '第二話',
        blocks: [{ id: 'b', type: 'paragraph' as const, inlines: [{ type: 'text' as const, text: '風吹く。' }] }],
      },
    ],
  }
  const record = emptyNarration(work.id)
  const voices = [{ id: 'default', label: 'Shiori', description: '', version: '1' }]
  const [original] = resolveSegments(work.episodes[0]!, record.settings, undefined, {
    model: 's2.1-pro',
    voices,
  })
  const adopted: VoiceTake = {
    id: 'original',
    jobId: 'old',
    segmentId: original!.id,
    fingerprint: original!.fingerprint,
    state: 'ready',
    createdAt: 1,
  }
  record.takes = [adopted]
  record.accepted[original!.id] = adopted.id
  const takes = [adopted]
  let units = 12001
  let postedModel = ''
  await page.route('**/api/narration*', async (route) => {
    const request = route.request()
    if (new URL(request.url()).searchParams.get('action') === 'audio') {
      await route.fulfill({
        contentType: 'audio/mpeg',
        body: readFileSync('e2e/fixtures/narration-tone.mp3'),
      })
      return
    }
    if (request.method() === 'POST') {
      const body = request.postDataJSON()
      postedModel = body.model
      const segments = body.segments as Array<{ id: string; characters: number; fingerprint: string }>
      units -= segments.reduce(
        (sum, segment) => sum + segment.characters * (body.model === 'drama-3' ? 2 : 1),
        0,
      )
      for (const segment of segments) {
        takes.push({
          id: crypto.randomUUID(),
          jobId: body.id,
          segmentId: segment.id,
          fingerprint: segment.fingerprint,
          model: body.model,
          state: 'ready',
          createdAt: 2,
        })
      }
      await route.fulfill({ status: 202, json: { id: body.id } })
      return
    }
    const allowance = (scale: number) => ({
      limit: 24000 / scale,
      remaining: Math.floor(units / scale),
      used: Math.floor((24000 - units) / scale),
      reserved: 0,
    })
    await route.fulfill({
      json: {
        entitlement: {
          ...allowance(2),
          plan: 'standard',
          label: '980円プラン',
          model: 'drama-3',
          modelAllowances: { 'drama-3': allowance(2), 's2.1-pro': allowance(1) },
          unitQuota: 24000,
          period: '2026-11',
          periodEnd: null,
          voices,
          enabled: true,
          development: false,
        },
        jobs: [...new Set(takes.map((take) => take.jobId))],
        takes,
      },
    })
  })
  await page.goto('/')
  await page.evaluate(
    async ({ work, record }) => {
      localStorage.setItem('ns-onboarded', '1')
    localStorage.setItem('ns-ui-guide-v1', '1')
      localStorage.setItem('ns-narration-consent', '1')
      const request = indexedDB.open('novel-studio', 1)
      const db = await new Promise<IDBDatabase>((resolve) => {
        request.onsuccess = () => resolve(request.result)
      })
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('kv', 'readwrite')
        tx.objectStore('kv').put(work, `work:${work.id}`)
        tx.objectStore('kv').put(record, `narration:local:${work.id}`)
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error)
      })
      db.close()
    },
    { work, record },
  )
  await page.goto('/#/narration/shared-quota/first')
  const quota = page.locator('.narration-popover summary').first()
  await expect(quota).toContainText('残り 6,000文字')
  await expect(page.locator('.narration-paragraph[data-narration-state=ready]')).toHaveCount(1)
  await quota.click()
  const model = page.getByLabel('この話のモデル')
  await model.selectOption('s2.1-pro')
  await expect(quota).toContainText('残り 12,001文字')
  await page.keyboard.press('Escape')
  await expect(page.locator('.narration-paragraph[data-narration-state=ready]')).toHaveCount(1)
  await expect(page.getByRole('button', { name: '通して聴く', exact: true })).toBeEnabled()
  await expect(page.getByRole('button', { name: 'MP3で保存', exact: true })).toBeEnabled()
  await expect(page.getByText('再生・MP3保存ができます')).toBeVisible()

  await page.goto('/#/narration/shared-quota/second')
  await page.reload()
  await expect(quota).toContainText('Drama 3')
  await quota.click()
  await model.selectOption('s2.1-pro')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '一話を生成', exact: true }).click()
  await expect.poll(() => postedModel).toBe('s2.1-pro')
  await expect(quota).toContainText('残り 11,997文字')
  await quota.click()
  await model.selectOption('drama-3')
  await expect(quota).toContainText('残り 5,998文字')
})
