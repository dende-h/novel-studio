import { hamelnTag } from './hameln-notation'

const siteTag =
  /\[(?:newpage|(?:b|i|chapter|jump|jumpuri):[^\]\n]+)\]|\[\[jumpuri:[^\]\n]+\]\]|<\/?(?:b|i|u|s)>|\{(?:LINK|URL)[^}\n]+\}/gi

/** 転送先が解釈しない装飾・区切りなどの位置。ハーメルンの囲みタグは対で見つかったときだけ扱う。 */
export function* postingTags(text: string, surroundingText?: string) {
  const tags = new RegExp(`${siteTag.source}|${hamelnTag.source}`, 'gi')
  for (const match of text.matchAll(tags)) {
    const tag = /^《(\/?)([a-z]+)(?::[^《》]+)?》$/i.exec(match[0].toLowerCase())
    if (tag && tag[2] !== 'hr' && tag[2] !== 'id') {
      const counterpart = tag[1] ? `《${tag[2]}(?::[^《》]+)?》` : `《/${tag[2]}》`
      const context =
        surroundingText ??
        (tag[1] ? text.slice(0, match.index) : text.slice(match.index + match[0].length))
      if (!new RegExp(counterpart, 'i').test(context)) continue
    }
    yield match
  }
}
