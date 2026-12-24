import { expect, type Locator, type Page, test } from '@playwright/test'

// 初回のみ出る保存の仕組みの説明（FirstRunDialog）は、新規コンテキストの各テストで毎回
// 前面に出て見出しを覆い・クリックを奪う。アプリ起動前に「表示済み」フラグ（use-local-flag の
// 'ns-onboarded'='1'）を立てて出さないようにする。ダイアログ自体の検証は unit 側で担保。
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('ns-onboarded', '1')
      localStorage.setItem('ns-ui-guide-v1', '1')
    } catch {}
  })
})

/** サイドバーの「新しい作品」から作品を作る（作成後もライブラリに留まる）。 */
const createWork = async (page: Page, title: string) => {
  await page.getByRole('button', { name: '新しい作品' }).click()
  await page.getByLabel('作品タイトル').fill(title)
  await page.getByRole('button', { name: '作成', exact: true }).click()
  await expect(page.getByRole('heading', { name: title })).toBeVisible()
}

/** 作品カード（全面クリック）でエディタへ入る。 */
const openWriter = (page: Page, title: string) =>
  page.getByRole('button', { name: `「${title}」を執筆` }).click()

/** エディタ内で話を追加する。 */
const addEpisode = async (page: Page, title: string) => {
  await page.getByRole('button', { name: '新しいエピソード', exact: true }).click()
  await page.getByLabel('話タイトル').fill(title)
  await page.getByRole('button', { name: '追加', exact: true }).click()
  await expect(page.getByRole('button', { name: title, exact: true })).toBeVisible()
}

test('入口にマイライブラリ見出しが出る', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'マイライブラリ' })).toBeVisible()
})

/**
 * 解析辞書のライセンス表記（COT-59）。辞書は IPADIC に SudachiDict の今の言葉を足したもの。
 * 表記は scripts/fetch-dict.mjs が辞書の zip から public/dict/ に取り出す（ヘルプはゲストでも見られる）。
 */
test('ヘルプから解析辞書のライセンス表記（IPADIC・SudachiDict）を開ける', async ({ page, request }) => {
  await page.goto('/#/help')
  // 推敲の作品の決まり（COT-62）と、用語集の名前の扱いの説明
  await expect(page.getByText(/作品の決まりにできます。決まりは「この作品の決まり」から戻せます。/)).toBeVisible()
  await expect(page.getByText(/用語集に登録した名前は、推敲でもひとつの言葉として扱います。/)).toBeVisible()
  const notices: [string, string, string][] = [
    ['IPADIC のライセンス表記', '/dict/NOTICE-ipadic.txt', 'mecab-ipadic'],
    ['SudachiDict のライセンス表記', '/dict/NOTICE-sudachidict.txt', 'Apache License'],
  ]
  for (const [name, path, text] of notices) {
    await expect(page.getByRole('link', { name })).toHaveAttribute('href', path)
    const res = await request.get(path)
    expect(res.status()).toBe(200)
    expect(await res.text()).toContain(text)
  }
})

/**
 * AI 向けの案内（COT-24）。/llms.txt はかつて SPA のフォールバックで index.html が 200 で返る
 * 「ソフト 404」だった。静的ファイルを置いたいまはテキストで返り、未知のパスはこれまでどおり
 * アプリに落ちること（静的ファイルの追加でフォールバックを壊していないこと）を確かめる。
 */
test('/llms.txt はテキストで返り、未知のパスは従来どおりアプリに落ちる', async ({
  page,
  request,
}) => {
  for (const path of ['/llms.txt', '/llms-full.txt']) {
    const res = await request.get(path)
    expect(res.ok(), path).toBe(true)
    expect(res.headers()['content-type'], path).toContain('text/plain')
    expect(await res.text(), path).toMatch(/^# コトノハ-leaf-/)
  }
  await page.goto('/no-such-page-for-e2e')
  await expect(page.getByRole('heading', { name: 'マイライブラリ' })).toBeVisible()
})

/**
 * 参照 [[ ]] にルビ・傍点を重ねた書き方（記法ボタンを続けて押すと自然にこの形になる）。
 * プレビューでリンクと装飾の両方が効き、保存→再読込（blocks 往復）でも記法が失われないこと。
 */
test('参照とルビ・傍点を重ねてもプレビューに反映され、再読込でも保たれる', async ({ page }) => {
  await page.goto('/')
  await createWork(page, '重ね記法E2E')
  await openWriter(page, '重ね記法E2E')
  await addEpisode(page, '第一話')

  const textarea = page.getByRole('textbox', { name: '本文' })
  // 親文字がかな混じりなので ｜ が正本形（漢字だけだと自動ルビへ正規化される）。
  const body = '[[｜お嬢さん《おじょうさん》]]\n[[《《強調》》]]'
  await textarea.fill(body)

  await expect(page.locator('.preview .ref ruby rt')).toHaveText('おじょうさん')
  await expect(page.locator('.preview .ref em.dots')).toHaveText('強調')

  await expect(page.getByText('保存済み')).toBeVisible()
  await page.goto('/')
  await openWriter(page, '重ね記法E2E')
  await expect(page.getByRole('textbox', { name: '本文' })).toHaveValue(body)
})

test('作品作成→執筆→ライブプレビュー→再読込で本文が永続（IndexedDB）', async ({ page }) => {
  await page.goto('/')

  await createWork(page, '作品E2E')
  // 作成だけでは遷移しない（一覧に出る）。カードのクリックでエディタへ。
  await openWriter(page, '作品E2E')

  await addEpisode(page, '第一話')

  // 本文入力 → ライブプレビューが追従
  const textarea = page.getByRole('textbox', { name: '本文' })
  await textarea.fill('漢字《かんじ》\n《《重要》》')
  await expect(page.locator('.preview ruby rt')).toHaveText('かんじ')
  await expect(page.locator('.preview em.dots')).toHaveText('重要')

  // 自動保存を待ち、ライブラリへ戻って執筆し直しても復元できる
  await expect(page.getByText('保存済み')).toBeVisible()
  await page.goto('/')
  await openWriter(page, '作品E2E')
  await expect(page.getByRole('textbox', { name: '本文' })).toHaveValue('漢字《かんじ》\n《《重要》》')
})

test('作品メタ（著者・あらすじ）を編集 → リスト表示に反映され再読込でも残る', async ({
  page,
}) => {
  await page.goto('/')
  await createWork(page, 'メタ作品')

  // カードのケバブメニュー「情報を編集」からメタを入力
  await page.getByRole('button', { name: '「メタ作品」のメニュー' }).click()
  await page.getByRole('menuitem', { name: '情報を編集' }).click()
  await page.getByLabel('著者').fill('山田太郎')
  await page.getByLabel('あらすじ').fill('冒険の物語')
  await page.getByRole('button', { name: '保存' }).click()

  // リスト表示に著者が反映され、再読込しても永続している
  await page.getByRole('button', { name: 'リスト表示' }).click()
  await expect(page.getByText('著者: 山田太郎')).toBeVisible()
  await page.goto('/')
  await expect(page.getByText('著者: 山田太郎')).toBeVisible()
})

test('話の削除 → 一覧から消える', async ({ page }) => {
  await page.goto('/')
  await createWork(page, '削除作品')
  await openWriter(page, '削除作品')

  await addEpisode(page, '第一話')

  // 各話の削除ボタン → 確認ダイアログ → 削除
  // 削除ボタンは行ホバーで現れる（opacity-0 → group-hover）。行を先にホバーして可視化する。
  await page.getByRole('button', { name: '第一話', exact: true }).hover()
  await page.getByRole('button', { name: '「第一話」を削除' }).click()
  await page.getByRole('button', { name: '削除する' }).click()
  await expect(page.getByRole('button', { name: '第一話', exact: true })).toHaveCount(0)
})

test('本文欄がエディタペイン幅いっぱいに広がる（折り返しが狭くならない）', async ({ page }) => {
  await page.goto('/')
  await createWork(page, '幅テスト')
  await openWriter(page, '幅テスト')
  await addEpisode(page, '第一話')

  const textarea = page.getByRole('textbox', { name: '本文' })
  await textarea.waitFor()
  // textarea が固有幅(~312px)に縮まず、エディタ列（親要素）幅の9割以上を占有する
  const dims = await textarea.evaluate((el) => ({
    tw: el.getBoundingClientRect().width,
    pw: el.parentElement ? el.parentElement.getBoundingClientRect().width : 0,
  }))
  expect(dims.pw).toBeGreaterThan(400)
  expect(dims.tw).toBeGreaterThan(dims.pw * 0.9)
})

test('長い無改行の本文がプレビューの紙面内で折り返す（縦書き・横書きとも飛び出さない）', async ({
  page,
}) => {
  await page.goto('/')
  await createWork(page, '折返しテスト')
  await openWriter(page, '折返しテスト')
  await addEpisode(page, '第一話')

  const textarea = page.getByRole('textbox', { name: '本文' })
  await textarea.waitFor()
  await textarea.fill('a'.repeat(300))

  const paper = page.locator('.preview')
  await paper.waitFor()
  // 既定は縦書き：紙面の固定高さを超えて下へ飛び出さない（列へ折り返す）
  const v = await paper.evaluate((el) => ({ sh: el.scrollHeight, ch: el.clientHeight }))
  expect(v.sh).toBeLessThanOrEqual(v.ch + 2)

  // 横書きに切替：紙面幅を超えて右へ飛び出さない（行へ折り返す）
  await page.getByRole('group', { name: 'プレビューの組み方向' }).getByRole('button', { name: '横書き' }).click()
  const h = await paper.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }))
  expect(h.sw).toBeLessThanOrEqual(h.cw + 2)
})

test('長い無改行の本文でも履歴カードがパネル幅を超えず復元ボタンが届く', async ({ page }) => {
  await page.goto('/')
  await createWork(page, '履歴折返し')
  await openWriter(page, '履歴折返し')
  await addEpisode(page, '第一話')

  await page.getByRole('textbox', { name: '本文' }).fill('a'.repeat(300))
  await expect(page.getByText('保存済み')).toBeVisible()

  await page.getByRole('button', { name: '履歴' }).click()
  const panel = page.getByText('ローカル・セーフティネット').locator('xpath=ancestor::aside')
  await panel.waitFor()
  await panel.getByText(/^自動復元履歴/).click()
  const card = page
    .getByText('現在の版')
    .locator('xpath=ancestor::div[contains(@class,"rounded-lg")]')
  const excerpt = card.locator('p')
  // 抜粋が折り返し、横方向にはみ出さない（スクロール幅が見た目幅を超えない）
  const ex = await excerpt.evaluate((el) => ({ sw: el.scrollWidth, cw: el.clientWidth }))
  expect(ex.sw).toBeLessThanOrEqual(ex.cw + 2)
  // カード右端がパネル右端を超えない＝はみ出して操作不能にならない
  const panelBox = await panel.boundingBox()
  const cardBox = await card.boundingBox()
  expect((cardBox?.x ?? 0) + (cardBox?.width ?? 0)).toBeLessThanOrEqual(
    (panelBox?.x ?? 0) + (panelBox?.width ?? 0) + 2,
  )
})

test('対応下限〜の狭い画面では履歴ドロワーがオーバーレイ表示で本文幅を狭めない', async ({
  page,
}) => {
  // 対応範囲（lg=1024 以上）かつ xl=1280 未満＝オーバーレイ域
  await page.setViewportSize({ width: 1100, height: 800 })
  await page.goto('/')
  await createWork(page, 'オーバーレイ')
  await openWriter(page, 'オーバーレイ')
  await addEpisode(page, '第一話')
  await page.getByRole('textbox', { name: '本文' }).waitFor()

  const paneWidth = () =>
    page.evaluate(() => {
      const pane = document.querySelector('main > div')
      return pane instanceof HTMLElement ? pane.clientWidth : 0
    })
  const before = await paneWidth()
  await page.getByRole('button', { name: '履歴' }).click()
  await expect(page.getByText('ローカル・セーフティネット')).toBeVisible()
  const after = await paneWidth()
  // オーバーレイなので本文ペイン幅は変わらない（インライン列なら ~300px 狭まる）
  expect(Math.abs(after - before)).toBeLessThan(20)
})

test('履歴ドロワーをトグルで開閉できる', async ({ page }) => {
  await page.goto('/')
  await createWork(page, '履歴作品')
  await openWriter(page, '履歴作品')

  await addEpisode(page, '第一話')

  // 初期は履歴ドロワー非表示
  await expect(page.getByText('ローカル・セーフティネット')).toHaveCount(0)

  // 履歴トグルで開く → 閉じるボタンで閉じる
  await page.getByRole('button', { name: '履歴' }).click()
  await expect(page.getByText('ローカル・セーフティネット')).toBeVisible()
  await page.getByRole('button', { name: '履歴を閉じる' }).click()
  await expect(page.getByText('ローカル・セーフティネット')).toHaveCount(0)
})

test('エディタの一括置換で本文をまとめて書き換えられる', async ({ page }) => {
  await page.goto('/')
  await createWork(page, '置換作品')
  await openWriter(page, '置換作品')
  await addEpisode(page, '第一話')

  const textarea = page.getByRole('textbox', { name: '本文' })
  await textarea.fill('猫が来た。猫が鳴いた。')

  await page.getByRole('button', { name: '検索・置換' }).click()
  await page.getByLabel('検索する語').fill('猫')
  await expect(page.getByText('2件を置換できます')).toBeVisible()
  await page.getByLabel('置換後の語').fill('犬')
  await page.getByRole('button', { name: 'すべて置換' }).click()
  await expect(textarea).toHaveValue('犬が来た。犬が鳴いた。')
})

test('ライブラリの作品名検索で絞り込める', async ({ page }) => {
  await page.goto('/')
  await createWork(page, '静謐の森')
  await createWork(page, '春の列車')

  const search = page.getByRole('searchbox', { name: '作品名で検索' })
  await search.fill('列車')
  await expect(page.getByRole('heading', { name: '春の列車' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '静謐の森' })).toHaveCount(0)

  await search.fill('存在しない題名')
  await expect(page.getByText(/一致する作品がありません/)).toBeVisible()
})

test('サイドバーのマイライブラリでエディタから戻れる', async ({ page }) => {
  await page.goto('/')
  await createWork(page, '戻る作品')
  await openWriter(page, '戻る作品')

  // エディタのサイドバー「マイライブラリ」（戻るリンク）でライブラリへ
  const backLink = page.getByRole('button', { name: 'マイライブラリ' })
  await expect(backLink).toBeVisible()
  await backLink.click()
  await expect(page.getByRole('heading', { name: 'マイライブラリ' })).toBeVisible()
})

// 「スマホ幅では非対応案内を全面表示」のテストは、ライブラリ／エディタをスマホ対応した
// 時点で仕様ごと廃止した。狭幅の回帰は e2e/mobile.spec.ts（mobile プロジェクト）が担う。

test('作品の削除 → ライブラリから消える', async ({ page }) => {
  await page.goto('/')
  await createWork(page, '消える作品')

  // カードのケバブメニューから削除 → 確認 → カードが消える
  await page.getByRole('button', { name: '「消える作品」のメニュー' }).click()
  await page.getByRole('menuitem', { name: 'ゴミ箱へ移動' }).click()
  await page.getByRole('button', { name: 'ゴミ箱へ移動' }).click()
  await expect(page.getByRole('heading', { name: '消える作品' })).toHaveCount(0)
})

test('ゲスト（pk 不在）では同期 UI が一切出ない（Phase 2 ゲスト回帰）', async ({ page }) => {
  // pnpm dev は VITE_CLERK_PUBLISHABLE_KEY 無しで起動するため常にゲスト。
  // 同期コードは結線済み（main→Root→useSync）だが、ゲストでは全層 no-op になり
  // SyncStatusBanner は null を返す。見出しが出る＝同期コードを積んでも壊れず、
  // かつバナー文言・「今すぐ同期」が一切出ないことを確認する（執筆動作は他テストが担保）。
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'マイライブラリ' })).toBeVisible()

  await expect(page.getByText('別の端末でログイン')).toHaveCount(0)
  await expect(page.getByText('保存容量の上限')).toHaveCount(0)
  await expect(page.getByText('オフラインのため同期を保留')).toHaveCount(0)
  await expect(page.getByText('同期中…')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '今すぐ同期' })).toHaveCount(0)
})

/**
 * 復元前の差分ダイアログは変更が多いと最大高（800px）を超える。DialogBody の子が
 * flex で押し潰されると overflow-hidden な差分ボックスの中身がクリップされ、
 * スクロールもできず「画面に入る分しか読めない」状態になる（実際に起きた不具合）。
 * 本文がスクロールでき、末尾の差分まで辿れることを確認する。
 */
test('復元の差分ダイアログは変更が多くても本文をスクロールして最後まで読める', async ({
  page,
}) => {
  await page.goto('/')
  await createWork(page, '差分スクロール')
  await openWriter(page, '差分スクロール')
  await addEpisode(page, '第一話')

  const textarea = page.getByRole('textbox', { name: '本文' })
  const base = Array.from(
    { length: 120 },
    (_, i) => `${i}行目の本文です。${'あ'.repeat(40)}`
  ).join('\n')
  await textarea.fill(base)
  await expect(page.getByText('保存済み')).toBeVisible()

  // 離れた多数の行を書き換える（＝差分がダイアログに収まらない）
  await textarea.fill(
    base
      .split('\n')
      .map((l, i) => (i % 3 === 0 ? `${l}（ここを加筆しました）` : l))
      .join('\n')
  )

  await page.getByRole('button', { name: '履歴' }).click()
  const panel = page.getByText('ローカル・セーフティネット').locator('xpath=ancestor::aside')
  await panel.getByText(/^自動復元履歴/).click()
  const restore = panel.getByRole('button', { name: 'この版を復元' })
  await expect(restore).toHaveCount(1)
  await restore.click()

  const body = page.getByRole('dialog').locator('[data-slot=dialog-body]')
  await expect(body).toBeVisible()
  const { scrollH, clientH } = await body.evaluate((el) => ({
    scrollH: el.scrollHeight,
    clientH: el.clientHeight,
  }))
  // 収まりきらない量の差分がある＝スクロールできなければ読めない
  expect(scrollH).toBeGreaterThan(clientH * 2)
  const scrolledTo = await body.evaluate((el) => {
    el.scrollTop = el.scrollHeight
    return el.scrollTop
  })
  expect(scrolledTo).toBeGreaterThan(0)
})

/**
 * index.html の「起動前の受け」は、アプリが起動できなかったときだけ 1 回自動で取り直す。
 * 起動後に遅れて失敗した動的チャンクまで拾うと、main.tsx が毎回リトライ記録を消すため
 * 無限に再読み込みが繰り返される（本番で実際に起き、白画面のまま復帰できなくなった）。
 * 起動後の module script 失敗では再読み込みが走らないことを固定する。
 */
test('起動後に module script が失敗しても自動再読み込みが走らない', async ({ page }) => {
  let navigations = 0
  page.on('framenavigated', (f) => {
    if (f === page.mainFrame()) navigations++
  })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'マイライブラリ' })).toBeVisible()
  expect(await page.evaluate(() => window.__nsBooted === true)).toBe(true)

  // 起動後に動的チャンクの取得が失敗する状況を作る（Clerk のチャンクなどで実際に起きた）
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const s = document.createElement('script')
        s.type = 'module'
        s.src = '/assets/this-chunk-does-not-exist.js'
        s.addEventListener('error', () => resolve())
        s.addEventListener('load', () => resolve())
        document.head.appendChild(s)
      })
  )
  await page.waitForTimeout(2000)

  // 最初の 1 回（goto）以外にナビゲーションが起きていない＝再読み込みループしていない
  expect(navigations).toBe(1)
  await expect(page.getByRole('heading', { name: 'マイライブラリ' })).toBeVisible()
})

/** 要素の中心でいちばん上に描かれているのがその要素自身か（何かの下に隠れていないか）。 */
const drawnOnTop = (target: Locator) =>
  target.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el
  })

/**
 * 執筆の記録の年カレンダーは 1 年ぶんの週列を横に並べるので、PC レイアウトの最小幅
 * （ビューポート 1024px・サイドバー 248px）では右にはみ出す。以前は常に左端（1 月）で開き、
 * 秋以降は今日のマスが画面外に隠れていた。今年を開いたら今日のマスが見える範囲に入ることと、
 * 横にずれても曜日ラベルが左端に残ること、縦のページスクロールまでは動かさないことを固定する。
 */
test('1024px 幅で今年の執筆の記録を開くと、今日のマスが横スクロールの見える範囲に入る', async ({
  page,
}) => {
  // 秋の日付に固定する（年の前半だと直す前から見えていて検証にならない）
  await page.clock.setFixedTime(new Date('2026-10-20T12:00:00'))
  await page.setViewportSize({ width: 1024, height: 768 })
  await page.goto('/#/activity')

  const calendar = page.getByRole('region', { name: '年間の執筆カレンダー' })
  const todayCell = calendar.locator('[aria-current="date"]')
  await expect(todayCell).toHaveCount(1)

  // 前提：この幅ではカレンダーが横にはみ出している
  const overflows = await calendar.evaluate((el) => el.scrollWidth > el.clientWidth)
  expect(overflows).toBe(true)

  const area = await calendar.boundingBox()
  const cell = await todayCell.boundingBox()
  if (!area || !cell) throw new Error('カレンダーか今日のマスが描画されていない')
  expect(cell.x).toBeGreaterThanOrEqual(area.x)
  expect(cell.x + cell.width).toBeLessThanOrEqual(area.x + area.width)
  // 左に留めた曜日ラベル列の下に隠れていない
  expect(await drawnOnTop(todayCell)).toBe(true)

  // 横にずれても曜日ラベルは左端に残り、流れてくるマスに覆われない（列を sticky で留めている）
  expect(await calendar.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0)
  const monday = calendar.getByText('月', { exact: true })
  const mondayBox = await monday.boundingBox()
  if (!mondayBox) throw new Error('曜日ラベルが描画されていない')
  expect(mondayBox.x).toBeGreaterThanOrEqual(area.x)
  expect(mondayBox.x + mondayBox.width).toBeLessThanOrEqual(area.x + 28)
  expect(await drawnOnTop(monday)).toBe(true)

  // 縦のページスクロールは動かしていない（scrollIntoView を使わない）
  const pageScrollTop = await page.evaluate(() => document.querySelector('main > div')?.scrollTop)
  expect(pageScrollTop).toBe(0)
})

test('脚本形式を保存し、縦横プレビュー・再読込・小説への切替に反映する', async ({ page }) => {
  await page.goto('/')
  await createWork(page, '脚本E2E')
  await page.getByRole('button', { name: '「脚本E2E」のメニュー' }).click()
  await page.getByRole('menuitem', { name: '情報を編集' }).click()
  await page.getByRole('radio', { name: '脚本', exact: true }).check()
  await page.getByRole('button', { name: '保存', exact: true }).click()
  // ダイアログが閉じる前はラジオのラベル「脚本」も一致するので、閉じてから一覧のバッジを見る。
  await expect(page.getByLabel('作品情報')).toBeHidden()
  await expect(page.getByRole('article').getByText('脚本', { exact: true })).toBeVisible()
  await openWriter(page, '脚本E2E')
  await addEpisode(page, '第一話')
  await expect(page.getByRole('button', { name: '柱', exact: true })).toBeVisible()
  // PC のト書きは Tab / Shift+Tab で入れるのでボタンは出さない。書き方は ⓘ に畳む。
  await expect(page.getByRole('button', { name: 'ト書き', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '脚本の書き方の説明を開く' }).click()
  await expect(page.getByRole('dialog', { name: '脚本の書き方' })).toBeVisible()
  await expect(page.getByText(/柱でもセリフでもない行はすべてト書き/)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: '脚本の書き方' })).toBeHidden()
  await expect(page.getByRole('button', { name: '三点リーダー', exact: true })).toBeVisible()
  // Tab で字下げ、Enter で字下げ継続（Tab 直後でも）、Shift+Tab で解除。
  const ta = page.getByRole('textbox', { name: '本文' })
  await ta.click()
  await ta.press('Tab')
  await ta.press('Enter')
  await ta.pressSequentially('風が吹く')
  await ta.press('Enter')
  await expect(ta).toHaveValue('　　　\n　　　風が吹く\n　　　')
  await ta.press('Shift+Tab')
  await expect(ta).toHaveValue('　　　\n　　　風が吹く\n')
  const body = '○公園（夕方）\n　看板に「立入禁止」とある。\nユイ（声）「こんにちは」'
  await page.getByRole('textbox', { name: '本文' }).fill(body)
  // 脚本のプレビューは原稿用紙（20字×20行）。ト書きは3字下げ、柱・セリフは行頭に置く。
  const sheet = page.locator('.sheet')
  await expect(sheet).toHaveAttribute('data-sheet-pages', '1')
  await expect(page.getByText('本編 1 枚')).toBeVisible()
  await expect(sheet.locator('.sheet-line--slug').first()).toHaveText('○公園（夕方）')
  await expect(sheet.locator('.sheet-line--direction').first()).toHaveText(
    '　　　看板に「立入禁止」とある。',
  )
  await expect(sheet.locator('.sheet-line--dialogue').first()).toHaveText('ユイ（声）「こんにちは」')
  await expect(sheet).toHaveClass(/sheet--vertical/)
  await page.getByRole('group', { name: 'プレビューの組み方向' }).getByRole('button', { name: '横書き', exact: true }).click()
  await expect(page.locator('.sheet')).toHaveClass(/sheet--horizontal/)
  await expect(page.getByText('横書き 40字×40行')).toBeVisible()
  await page.getByRole('group', { name: 'プレビューの組み方向' }).getByRole('button', { name: '縦書き', exact: true }).click()
  await expect(page.getByText('保存済み')).toBeVisible()
  await page.goto('/')
  await openWriter(page, '脚本E2E')
  await expect(page.getByRole('textbox', { name: '本文' })).toHaveValue(body)
  await expect(page.locator('.sheet-line--slug').first()).toBeVisible()
  // 書き出しは脚本（提出用）だけ（EPUB・投稿サイトは出さない）
  await page.getByRole('button', { name: '書き出し' }).click()
  await expect(page.getByText('脚本（提出用）', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Word A4・14pt' })).toBeVisible()
  await expect(page.getByText('EPUB / 電子書籍')).toHaveCount(0)
  await expect(page.getByText(/本文 \d+ 枚（20字×20行換算）/)).toBeVisible()
  await page.getByRole('button', { name: '執筆画面に戻る', exact: true }).click()
  await page.goto('/')
  await page.getByRole('button', { name: '「脚本E2E」のメニュー' }).click()
  await page.getByRole('menuitem', { name: '情報を編集' }).click()
  await page.getByRole('radio', { name: '小説', exact: true }).check()
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await openWriter(page, '脚本E2E')
  await expect(page.locator('.sheet')).toHaveCount(0)
  await expect(page.locator('.preview')).toBeVisible()
  await expect(page.getByRole('button', { name: '柱', exact: true })).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: '本文' })).toHaveValue(body)
})

/**
 * 推敲（COT-40）。小説の本文の下に推敲チェックは出さない（推敲画面へ移した）。
 * 推敲画面を開かない限り、解析器（wasm）と辞書（/dict/）は取りに行かない。
 * 推敲画面そのものは無料会員以上なので、ゲストで走る e2e では入口が無いことだけを見る。
 */
test('小説では本文の下に推敲チェックを出さず、執筆画面では解析器と辞書を取りに行かない', async ({
  page,
}) => {
  const heavy: string[] = []
  page.on('request', (req) => {
    const url = new URL(req.url())
    if (url.pathname.endsWith('.wasm') || url.pathname.startsWith('/dict/')) heavy.push(url.pathname)
  })
  await page.goto('/')
  await createWork(page, '推敲E2E')
  await openWriter(page, '推敲E2E')
  await addEpisode(page, '第一話')
  await page
    .getByRole('textbox', { name: '本文' })
    .fill('彼は言った。「待って!すぐ終わるから。」\n　光がが揺れて…、出来ることは、できることだ。')
  await expect(page.getByText('保存済み')).toBeVisible()
  await expect(page.getByText(/推敲チェック/)).toHaveCount(0)
  await expect(page.getByRole('button', { name: '推敲', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /直すと決めた箇所/ })).toHaveCount(0)
  expect(heavy).toEqual([])
})

test('サイドバーと本文・プレビューの幅をドラッグで変更でき、再読込後も保持されダブルクリックで戻る', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/')
  await createWork(page, '幅調整E2E')
  await openWriter(page, '幅調整E2E')
  await addEpisode(page, '第一話')

  const nav = page.getByRole('navigation', { name: 'メインメニュー' })
  const sidebarHandle = page.getByRole('separator', { name: 'サイドバーの幅を調整' })
  const splitHandle = page.getByRole('separator', { name: '本文とプレビューの幅を調整' })
  const editor = page.getByRole('textbox', { name: '本文' })

  const initialNavWidth = (await nav.boundingBox())?.width ?? 0
  const initialEditorWidth = (await editor.boundingBox())?.width ?? 0

  // サイドバーを右へ 80px ドラッグ
  const shBox = (await sidebarHandle.boundingBox())!
  await page.mouse.move(shBox.x + shBox.width / 2, shBox.y + shBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(shBox.x + 80, shBox.y + shBox.height / 2, { steps: 5 })
  await page.mouse.up()
  const resizedNavWidth = (await nav.boundingBox())?.width ?? 0
  expect(resizedNavWidth).toBeGreaterThan(initialNavWidth + 50)

  // 本文・プレビュー境界を左へ 120px ドラッグ（本文を狭め、プレビューを広げる）
  const spBox = (await splitHandle.boundingBox())!
  await page.mouse.move(spBox.x + spBox.width / 2, spBox.y + spBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(spBox.x - 120, spBox.y + spBox.height / 2, { steps: 5 })
  await page.mouse.up()
  const resizedEditorWidth = (await editor.boundingBox())?.width ?? 0
  expect(resizedEditorWidth).toBeLessThan(initialEditorWidth - 80)

  // 再読込後もライブラリ・執筆画面の両方で幅が保持される
  await page.goto('/')
  await page.reload()
  await expect(nav).toBeVisible()
  expect(Math.abs(((await nav.boundingBox())?.width ?? 0) - resizedNavWidth)).toBeLessThan(4)
  await openWriter(page, '幅調整E2E')
  await expect(editor).toBeVisible()
  expect(Math.abs(((await editor.boundingBox())?.width ?? 0) - resizedEditorWidth)).toBeLessThan(4)

  // ダブルクリックで初期幅に戻る
  await sidebarHandle.dblclick()
  expect(Math.abs(((await nav.boundingBox())?.width ?? 0) - initialNavWidth)).toBeLessThan(4)
  await splitHandle.dblclick()
  expect(Math.abs(((await editor.boundingBox())?.width ?? 0) - initialEditorWidth)).toBeLessThan(4)
})

test('サイドバーの3スタイル（標準・コンパクト・タブ）を設定で切替でき、二重スクロールがない', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  await createWork(page, 'サイドバー切替E2E')
  await openWriter(page, 'サイドバー切替E2E')
  await addEpisode(page, '第一話')
  await addEpisode(page, '第二話')

  const nav = page.getByRole('navigation', { name: 'メインメニュー' })
  // 既定は標準（list）で、外側 nav は overflow-hidden、内側スクロール領域は 1 本だけ
  await expect(nav).toHaveAttribute('data-sidebar-layout', 'list')
  expect(await nav.evaluate((el) => getComputedStyle(el).overflowY)).toBe('hidden')
  await expect(nav.locator('[data-sidebar-scroll="true"]')).toHaveCount(1)

  // 設定から「コンパクト」へ切替
  await nav.getByRole('button', { name: '設定', exact: true }).click()
  await expect(page).toHaveURL(/#\/settings/)
  await page.getByRole('button', { name: '執筆画面のサイドバー: コンパクト' }).click()
  await page.goto('/')
  await openWriter(page, 'サイドバー切替E2E')
  await expect(nav).toHaveAttribute('data-sidebar-layout', 'compact')
  await expect(nav.locator('[data-sidebar-scroll="true"]')).toHaveCount(1)
  await expect(nav.getByRole('button', { name: '第一話', exact: true })).toBeVisible()

  // 設定から「タブ」へ切替し、原稿・道具タブの切替と再読込後の維持を確認
  await nav.getByRole('button', { name: '設定', exact: true }).click()
  await page.getByRole('button', { name: '執筆画面のサイドバー: タブ' }).click()
  await page.goto('/')
  await page.reload()
  await openWriter(page, 'サイドバー切替E2E')
  await expect(nav).toHaveAttribute('data-sidebar-layout', 'tabs')
  await expect(nav.locator('[data-sidebar-scroll="true"]')).toHaveCount(1)
  await expect(nav.getByRole('button', { name: '第一話', exact: true })).toBeVisible()
  await nav.getByRole('tab', { name: '道具' }).click()
  await expect(nav.getByRole('button', { name: '用語集', exact: true })).toBeVisible()
  await nav.getByRole('tab', { name: /原稿/ }).click()
  await expect(nav.getByRole('button', { name: '第二話', exact: true })).toBeVisible()
})

test('UI/UXオンボーディングガイドが初回表示され、スタイル選択後に閉じて設定から再表示できる', async ({
  browser,
}) => {
  const context = await browser.newContext()
  const page = await context.newPage()
  // 既存ユーザー想定（FirstRunDialog 済み・UI ガイド未表示）
  await page.addInitScript(() => {
    try {
      localStorage.setItem('ns-onboarded', '1')
    } catch {}
  })
  await page.goto('/')

  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('サイドバーの表示を 3 種類から選べます')).toBeVisible()

  // ステップ 1 でコンパクトを選択し、全 5 ステップを進めて閉じる
  await dialog.getByRole('button', { name: /コンパクト/ }).click()
  for (let i = 0; i < 4; i++) {
    await dialog.getByRole('button', { name: '次へ' }).click()
  }
  await expect(dialog.getByText('ライブラリの絞り込みと並び替え')).toBeVisible()
  await dialog.getByRole('button', { name: 'はじめる' }).click()
  await expect(dialog).toBeHidden()

  // 再読込では自動表示されず、選択したスタイルも設定に反映されている
  await page.reload()
  await expect(page.getByRole('heading', { name: 'マイライブラリ' })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await page.getByRole('button', { name: '設定', exact: true }).click()
  await expect(
    page.getByRole('button', { name: '執筆画面のサイドバー: コンパクト' }),
  ).toHaveAttribute('aria-pressed', 'true')

  // 設定の「ガイドを見る」からいつでも再表示できる
  await page.getByRole('button', { name: 'ガイドを見る' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await context.close()
})

test('保存版に名前を付けて差分を切り替え、復元前の本文も残す',async({page})=>{
  await page.goto('/')
  await createWork(page,'版の比較')
  await openWriter(page,'版の比較')
  await addEpisode(page,'第一話')
  const editor=page.getByRole('textbox',{name:'本文'})
  await editor.fill('雨が降る。')
  await page.getByRole('button',{name:'版を保存',exact:true}).click()
  await page.getByRole('button',{name:'履歴',exact:true}).click()
  await page.getByRole('button',{name:'名前を付ける'}).click()
  await page.getByLabel('版の名前').fill('初稿')
  await page.getByRole('button',{name:'決定',exact:true}).click()
  await expect(page.getByText('初稿',{exact:true})).toBeVisible()
  await page.getByRole('button',{name:'差分を見る'}).click()
  await editor.fill('雪が降る。')
  await expect(page.locator('del')).toHaveText('雨')
  await expect(page.locator('ins')).toHaveText('雪')
  await editor.press('Control+s')
  await expect(page.getByText('比較元からの変更はありません。')).toBeVisible()
  await page.getByLabel('比較元').selectOption({index:1})
  await expect(page.locator('del')).toHaveText('雨')
  await page.setViewportSize({width:390,height:844})
  await page.getByRole('button',{name:'本文',exact:true}).click()
  await editor.fill('風が吹く。')
  await page.getByRole('button',{name:'差分',exact:true}).click()
  await expect(page.locator('ins').first()).toBeVisible()
  await page.setViewportSize({width:1280,height:800})
  await page.getByRole('button',{name:'履歴',exact:true}).click()
  await page.getByRole('button',{name:'この版を復元'}).last().click()
  await page.getByRole('dialog').getByRole('button',{name:'この版を復元'}).click()
  await expect(editor).toHaveValue('雨が降る。')
  await page.getByText(/操作・同期時の退避/).click()
  await expect(page.locator('details').getByText('風が吹く。',{exact:true}).last()).toBeVisible()
})

test('長文の連続Backspaceで本文とプレビューの末尾が一致する',async({page})=>{
 await page.goto('/')
 await createWork(page,'削除の確認')
 await openWriter(page,'削除の確認')
 await addEpisode(page,'第一話')
 const editor=page.getByRole('textbox',{name:'本文'})
 const text='海辺の駅で電車を待った。'.repeat(5)
 const draft=Array(500).fill(text).join('\n')
 await editor.fill(draft)
 await expect(page.locator('.preview').locator('p').last()).toHaveText(text)
 await editor.press('Control+End')
 for(let i=0;i<20;i++)await page.keyboard.press('Backspace')
 await expect(editor).toHaveValue(draft.slice(0,-20))
 await expect(page.locator('.preview').locator('p').last()).toHaveText(text.slice(0,-20))
})

test('差分は本文の組み方向に追従し、縦書きではホイールで左へ読める', async ({ page }) => {
  await page.goto('/')
  await createWork(page, '組み方向')
  await openWriter(page, '組み方向')
  await addEpisode(page, '第一話')
  const editor = page.getByRole('textbox', { name: '本文' })
  const direction = page.getByRole('group', { name: '本文の組み方向' })
  await editor.fill('雨の朝')
  await page.getByRole('button', { name: '版を保存', exact: true }).click()
  await page.getByRole('button', { name: '差分', exact: true }).click()
  await editor.fill('雪の朝')
  const diff = page.getByRole('region', { name: '本文の差分' })
  await expect(diff.locator('del')).toHaveText('雨')
  await expect(diff).toHaveCSS('writing-mode', 'horizontal-tb')
  await expect(diff.locator('del')).toHaveCSS('text-decoration-line', 'none')
  await direction.getByRole('button', { name: '縦書き' }).click()
  await expect(diff).toHaveCSS('writing-mode', 'vertical-rl')
  await expect(diff.locator('del')).toHaveCSS('text-decoration-line', 'none')
  await expect(diff.locator('ins')).toHaveText('雪')
  await expect(page.getByLabel('比較元')).toHaveCSS('writing-mode', 'horizontal-tb')
  await editor.fill('雪の朝。'.repeat(700))
  await expect.poll(() => diff.evaluate(el => el.scrollWidth > el.clientWidth)).toBeTruthy()
  await diff.hover()
  await page.mouse.wheel(0, 140)
  await expect.poll(() => diff.evaluate(el => el.scrollLeft)).toBeLessThan(0)
  await direction.getByRole('button', { name: '横書き' }).click()
  await expect(diff).toHaveCSS('writing-mode', 'horizontal-tb')
  await expect(editor).toHaveValue('雪の朝。'.repeat(700))
})

test('定期版を Worker で追記し、再読込後も古い版を復元できる', async ({ page }) => {
  const start = Date.UTC(2026, 0, 1)
  await page.clock.setFixedTime(start)
  await page.goto('/')
  await createWork(page, '定期版')
  await openWriter(page, '定期版')
  await addEpisode(page, '第一話')
  const draft = page.getByRole('textbox', { name: '本文', exact: true })
  const history = page.getByRole('button', { name: '履歴', exact: true })
  const panel = page.getByText('ローカル・セーフティネット').locator('xpath=ancestor::aside')
  const versions = panel.getByText(/^自動復元履歴/)
  await draft.fill('初めの原稿')
  await expect(page.getByText('保存済み')).toBeVisible()
  await history.click()
  await versions.click()
  await expect(panel.getByText('初めの原稿')).toBeVisible()
  await page.clock.setFixedTime(start + 15 * 60_000)
  const worker = page.waitForEvent('worker', (w) => w.url().includes('periodic-snapshot'))
  await draft.fill('次の原稿')
  await worker
  await expect(panel.getByText('次の原稿')).toBeVisible()
  await page.goto('/')
  await openWriter(page, '定期版')
  await expect(draft).toHaveValue('次の原稿')
  await history.click()
  await versions.click()
  await panel.getByRole('button', { name: 'この版を復元' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'この版を復元' }).click()
  await expect(draft).toHaveValue('初めの原稿')
})

test('保存前の照合は別タブの更新を上書きせず、編集中の下書きを残す', async ({ page, context }) => {
  await page.goto('/')
  await createWork(page, '同時編集')
  await openWriter(page, '同時編集')
  const worker = page.waitForEvent('worker', (w) => w.url().includes('check-current-work'))
  await addEpisode(page, '第一話')
  const draft = page.getByRole('textbox', { name: '本文', exact: true })
  const initial = '夜明けの空。\n'.repeat(600)
  await draft.fill(initial)
  await worker
  await expect(page.getByText('保存済み')).toBeVisible()

  const other = await context.newPage()
  await other.goto('/')
  await openWriter(other, '同時編集')
  const otherDraft = other.getByRole('textbox', { name: '本文', exact: true })
  await expect(otherDraft).toHaveValue(initial)
  await otherDraft.fill('別タブで保存した原稿')
  await expect(other.getByText('保存済み')).toBeVisible()
  await draft.fill('こちらの下書き')
  await expect(page.getByText(/保存できませんでした。下書きは残っています/).first()).toBeVisible()
  await expect(draft).toHaveValue('こちらの下書き')
  await other.goto('/')
  await openWriter(other, '同時編集')
  await expect(otherDraft).toHaveValue('別タブで保存した原稿')
})
