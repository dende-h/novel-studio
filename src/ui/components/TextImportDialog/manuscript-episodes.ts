import { isHeadingLine, isSeparatorLine } from '@/core/importer'
import type { ManuscriptEpisode, ManuscriptSource } from '@/core/importer/site-formats'

export type ManuscriptSplit = 'files' | 'heading' | 'whole'

export interface HeadingSplitOptions {
  /** 罫線だけの行（--- や ＊＊＊）でも分ける。既定 false。 */
  separators?: boolean
  /** 見出し行を本文にも残す。既定 false。 */
  keepHeadingInBody?: boolean
}

/** 先頭・末尾の空行だけを落とす（行頭の字下げや本文中の空行はそのまま保つ）。 */
function trimBlankLines(lines: readonly string[]): string {
  let start = 0
  let end = lines.length
  while (start < end && lines[start]?.trim() === '') start++
  while (end > start && lines[end - 1]?.trim() === '') end--
  return lines.slice(start, end).join('\n')
}

export function splitHeadings(
  episode: ManuscriptEpisode,
  options?: HeadingSplitOptions,
): ManuscriptEpisode[] {
  const lines = episode.body.split('\n')
  const useSeparators = Boolean(options?.separators)
  const keepHeading = Boolean(options?.keepHeadingInBody)
  const markers: { index: number; title: string; kind: 'heading' | 'separator' }[] = []
  lines.forEach((line, index) => {
    const chapter = /^\[chapter:(.+)\]$/.exec(line.trim())
    if (chapter) {
      markers.push({ index, title: chapter[1]!, kind: 'heading' })
      return
    }
    if (isHeadingLine(line)) {
      markers.push({ index, title: line.trim(), kind: 'heading' })
      return
    }
    if (useSeparators && isSeparatorLine(line)) {
      markers.push({ index, title: '', kind: 'separator' })
    }
  })
  if (!markers.length) return [episode]
  const result: ManuscriptEpisode[] = []
  const before = trimBlankLines(lines.slice(0, markers[0]!.index))
  if (before) result.push({ ...episode, body: before })
  markers.forEach(({ index, title, kind }, i) => {
    const start = kind === 'heading' && keepHeading ? index : index + 1
    const body = trimBlankLines(lines.slice(start, markers[i + 1]?.index))
    if (kind === 'separator' && !body) return
    const named =
      kind === 'separator'
        ? `第${result.length + 1}話`
        : (/^第[0-9０-９〇零一二三四五六七八九十百千]+話[ 　]+(.+)$/.exec(title)?.[1] ?? title)
    result.push({ ...episode, title: named, body })
  })
  return result.length ? result : [episode]
}

export function joinEpisodes(first: ManuscriptEpisode, next: ManuscriptEpisode): ManuscriptEpisode {
  return {
    ...first,
    site: first.site === next.site ? first.site : undefined,
    body: `${first.body}\n\n${next.body}`,
    before:
      [first.before, next.before].filter((value) => value !== undefined).join('\n\n') || undefined,
    after:
      [first.after, next.after].filter((value) => value !== undefined).join('\n\n') || undefined,
    details: [first.details, next.details].filter(Boolean).join('\n\n') || undefined,
  }
}

export function splitManuscripts(
  sources: { id: number; source: ManuscriptSource }[],
  split: ManuscriptSplit,
  title: string,
  headingOptions?: HeadingSplitOptions,
) {
  const items = sources.flatMap(({ id, source }) => {
    const episodes =
      split === 'heading' && !source.structured
        ? source.episodes.flatMap((ep) => splitHeadings(ep, headingOptions))
        : source.episodes
    return episodes.map((episode, index) => ({
      episode,
      id: `${id}-${index}`,
      group: episode.origin ?? source.title,
    }))
  })
  if (split !== 'whole' || !items.length) return items
  const first = items[0]!
  const episode = items
    .slice(1)
    .reduce((current, next) => joinEpisodes(current, next.episode), first.episode)
  return [{ ...first, episode: { ...episode, title, frontMatter: false } }]
}

export function seemsMultiEpisode(episode: ManuscriptEpisode): boolean {
  return (
    (episode.body.match(
      /^(?:\[chapter:[^\]\n]+\]|第[0-9０-９〇零一二三四五六七八九十百千]+話(?:$|[ 　：:]))/gm,
    )?.length ?? 0) > 1
  )
}
