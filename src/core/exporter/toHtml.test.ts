import { describe, expect, it } from 'vitest'
import { parseEpisodeBody } from '../parser/parseNotation'
import { blocksToHtml } from './toHtml'

describe('blocksToHtml（ライブプレビュー描画）', () => {
  it('text は HTML エスケープされる', () => {
    expect(blocksToHtml(parseEpisodeBody('a<b>&c'))).toBe('<p>a&lt;b&gt;&amp;c</p>')
  })

  it('ruby は ruby/rt 要素に描画（rp フォールバック括弧つき）', () => {
    expect(blocksToHtml(parseEpisodeBody('漢字《かんじ》'))).toBe(
      '<p><ruby>漢字<rp>（</rp><rt>かんじ</rt><rp>）</rp></ruby></p>',
    )
  })

  it('傍点は em.dots（既定 = CSS text-emphasis 用）に描画', () => {
    expect(blocksToHtml(parseEpisodeBody('《《重要》》'))).toBe('<p><em class="dots">重要</em></p>')
  })

  it('行頭の全角スペース（著者の字下げ）はプレビューでもそのまま残す（EPUB と一致・字下げは本文が唯一の真実）', () => {
    expect(blocksToHtml(parseEpisodeBody('　それはまるで'))).toBe('<p>　それはまるで</p>')
  })

  it('空 paragraph は間（blank 段落）として描画', () => {
    expect(blocksToHtml(parseEpisodeBody('上\n\n下'))).toBe(
      '<p>上</p><p class="blank"></p><p>下</p>',
    )
  })

  it('＊行は通常の段落として描画（sceneBreak 廃止）', () => {
    expect(blocksToHtml(parseEpisodeBody('前\n＊\n後'))).toBe('<p>前</p><p>＊</p><p>後</p>')
  })

  it('ruby の base/reading 内もエスケープ', () => {
    expect(blocksToHtml(parseEpisodeBody('｜a<b《よ&み》'))).toBe(
      '<p><ruby>a&lt;b<rp>（</rp><rt>よ&amp;み</rt><rp>）</rp></ruby></p>',
    )
  })

  it('1〜2 桁の半角数字は縦中横 span で包む', () => {
    expect(blocksToHtml(parseEpisodeBody('第1話'))).toBe('<p>第<span class="tcy">1</span>話</p>')
    expect(blocksToHtml(parseEpisodeBody('12月3日'))).toBe(
      '<p><span class="tcy">12</span>月<span class="tcy">3</span>日</p>',
    )
  })

  it('3 桁以上の半角数字は縦中横にしない（横倒し回避は漢数字に委ねる）', () => {
    expect(blocksToHtml(parseEpisodeBody('西暦2026年'))).toBe('<p>西暦2026年</p>')
  })

  it('傍点内の数字も縦中横で包む', () => {
    expect(blocksToHtml(parseEpisodeBody('《《30》》'))).toBe(
      '<p><em class="dots"><span class="tcy">30</span></em></p>',
    )
  })

  it('半角の ! / ? は 1〜2 文字を縦中横、3 文字以上は 1 文字ずつ正立させる', () => {
    expect(blocksToHtml(parseEpisodeBody('待て!'))).toBe('<p>待て<span class="tcy">!</span></p>')
    expect(blocksToHtml(parseEpisodeBody('本当?'))).toBe('<p>本当<span class="tcy">?</span></p>')
    expect(blocksToHtml(parseEpisodeBody('嘘だ!!'))).toBe('<p>嘘だ<span class="tcy">!!</span></p>')
    expect(blocksToHtml(parseEpisodeBody('まさか!?'))).toBe(
      '<p>まさか<span class="tcy">!?</span></p>',
    )
    expect(blocksToHtml(parseEpisodeBody('なに?!'))).toBe('<p>なに<span class="tcy">?!</span></p>')
    expect(blocksToHtml(parseEpisodeBody('えっ??'))).toBe('<p>えっ<span class="tcy">??</span></p>')
    expect(blocksToHtml(parseEpisodeBody('うわ!!!'))).toBe(
      '<p>うわ<span class="tcy">!</span><span class="tcy">!</span><span class="tcy">!</span></p>',
    )
    expect(blocksToHtml(parseEpisodeBody('えっ!!?'))).toBe(
      '<p>えっ<span class="tcy">!</span><span class="tcy">!</span><span class="tcy">?</span></p>',
    )
    expect(blocksToHtml(parseEpisodeBody('1!!'))).toBe(
      '<p><span class="tcy">1</span><span class="tcy">!!</span></p>',
    )
  })

  // ── @参照 ref の描画（P1・D-GLOS-PREVIEW-API = resolvedNames Set） ──
  it('GE-H1: 解決済み ref は span.ref で名前を描画（未解決クラス無し）', () => {
    const html = blocksToHtml(parseEpisodeBody('[[アリス]]'), new Set(['アリス']))
    expect(html).toBe('<p><span class="ref" data-ref-name="アリス">アリス</span></p>')
  })

  it('GE-H2: 未解決 ref は ref--unresolved マーカーを持つ', () => {
    const html = blocksToHtml(parseEpisodeBody('[[未登録]]'), new Set(['アリス']))
    expect(html).toBe(
      '<p><span class="ref ref--unresolved" data-ref-name="未登録">未登録</span></p>',
    )
  })

  it('GE-H2: 空名 ref は常に未解決', () => {
    expect(blocksToHtml(parseEpisodeBody('[[]]'), new Set())).toBe(
      '<p><span class="ref ref--unresolved" data-ref-name=""></span></p>',
    )
  })

  it('GE-H3: resolvedNames 未指定（EPUB 等 plain モード）は ref をプレーン化', () => {
    expect(blocksToHtml(parseEpisodeBody('私は[[アリス]]'))).toBe('<p>私はアリス</p>')
  })

  // ── ref × ルビ／傍点の重ね（プレビューで両方効かせる） ──
  it('GE-H4: ルビを重ねた ref はリンクの中に <ruby> を描く（data-ref-name は親文字）', () => {
    const html = blocksToHtml(parseEpisodeBody('[[｜言葉《ことば》]]'), new Set(['言葉']))
    expect(html).toBe(
      '<p><span class="ref" data-ref-name="言葉"><ruby>言葉<rp>（</rp><rt>ことば</rt><rp>）</rp></ruby></span></p>',
    )
  })

  it('GE-H5: 傍点を重ねた ref はリンクの中に em.dots を描く', () => {
    const html = blocksToHtml(parseEpisodeBody('[[《《言葉》》]]'), new Set(['言葉']))
    expect(html).toBe(
      '<p><span class="ref" data-ref-name="言葉"><em class="dots">言葉</em></span></p>',
    )
  })

  it('GE-H6: plain モード（EPUB 等）でもルビは残る（リンクだけ落ちる）', () => {
    expect(blocksToHtml(parseEpisodeBody('[[｜言葉《ことば》]]'))).toBe(
      '<p><ruby>言葉<rp>（</rp><rt>ことば</rt><rp>）</rp></ruby></p>',
    )
  })

  it('ref 名もエスケープ／数字は縦中横', () => {
    const html = blocksToHtml(parseEpisodeBody('[[A<2]]'), new Set(['A<2']))
    expect(html).toBe(
      '<p><span class="ref" data-ref-name="A&lt;2">A&lt;<span class="tcy">2</span></span></p>',
    )
  })
})

it('○ や 名前「」 で始まる行も小説では素の段落のまま', () => {
  const blocks = parseEpisodeBody('　それはまるで\n○公園\nユイ（声）「…」')
  expect(blocksToHtml(blocks)).toBe('<p>　それはまるで</p><p>○公園</p><p>ユイ（声）「…」</p>')
})
