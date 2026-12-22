/// <reference types="@cloudflare/workers-types" />
/**
 * 掲示板の共有ページ（`/board/<id>`・`/events/<id>`）と動的 OGP 画像（`/og/board/<id>.png`）が
 * 共通して参照する公開データの読み込み。
 *
 * 守るべき不変条件：
 * - 削除・非表示のスレッドは `null`（404）を返し、タイトルも本文も露出させない（§7-6）。
 * - イベントは先頭投稿（seq=1）が削除・非表示のときも非公開（`PUBLIC_EVENT` と同一）。
 * - 通常スレッドで先頭投稿だけ削除・非表示のときは抜粋を空にする（伏字以外で漏らさない）。
 * - `author_mode = 'staff'` の投稿は必ず「運営」と表記し、個人ペンネームを出さない。
 * - アンケートは票数を返さない（投票前の非公開ルール §7-7 を OGP でも崩さない）。
 */

import { eventPeriod, eventStatusLabel, eventStatusOf } from '../../../src/core/board/events'
import type { BoardOgCardInput } from '../../../src/core/board/og-card'
import { boardBodyToPlain } from '../../../src/core/board/render'
import { isPermanentRoomId, permanentRoomById } from '../../../src/core/board/rooms'
import { ensurePermanentRooms, toAuthor } from './board-store'

export interface PublicBoardOgTarget {
  id: string
  isEvent: boolean
  title: string
  description: string
  card: BoardOgCardInput
  /** キャッシュバスティング用の版文字列（状態・改訂・最終更新に応じて変わる）。 */
  version: string
}

interface OgThreadRow {
  id: string
  kind: string
  title: string
  reply_count: number
  bumped_at: number
  created_at: number
  head_body: string | null
  head_deleted: number | null
  head_hidden: number | null
  author_name: string | null
  author_role: string | null
  author_deleted: number | null
  author_mode: 'member' | 'staff' | null
  poll_question: string | null
  poll_options: string | null
  poll_multiple: number | null
  poll_closes_at: number | null
  event_starts_at: number | null
  event_ends_at: number | null
  event_cancelled_at: number | null
  event_revision: number | null
  participant_count: number | null
}

function formatShortJstDate(ms: number): string {
  const parts = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(ms)
  const m = parts.find((p) => p.type === 'month')?.value ?? ''
  const d = parts.find((p) => p.type === 'day')?.value ?? ''
  return `${m}/${d}`
}

function parsePollOptions(raw: string | null): string[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is string => typeof item === 'string' && item.trim() !== '')
  } catch {
    return []
  }
}

export async function readPublicBoardOgTarget(
  db: D1Database,
  threadId: string,
  now: number,
): Promise<PublicBoardOgTarget | null> {
  if (!threadId || threadId.length > 100) return null
  if (isPermanentRoomId(threadId)) {
    await ensurePermanentRooms(db, now)
  }

  const row = await db
    .prepare(`
      SELECT
        t.id, t.kind, t.title, t.reply_count, t.bumped_at, t.created_at,
        head.body AS head_body,
        head.deleted_at AS head_deleted,
        head.hidden_at AS head_hidden,
        head.author_mode AS author_mode,
        pr.display_name AS author_name,
        pr.role AS author_role,
        pr.deleted_at AS author_deleted,
        po.question AS poll_question,
        po.options AS poll_options,
        po.multiple AS poll_multiple,
        po.closes_at AS poll_closes_at,
        ev.starts_at AS event_starts_at,
        ev.ends_at AS event_ends_at,
        ev.cancelled_at AS event_cancelled_at,
        ev.revision AS event_revision,
        (SELECT COUNT(*) FROM board_event_participants ep
          JOIN board_profiles epr ON epr.user_id = ep.user_id AND epr.deleted_at = 0
          WHERE ep.thread_id = t.id AND ep.withdrawn_at IS NULL AND ep.hidden_at = 0) AS participant_count
      FROM board_threads t
      LEFT JOIN board_posts head ON head.thread_id = t.id AND head.seq = 1
      LEFT JOIN board_profiles pr ON pr.user_id = t.user_id
      LEFT JOIN board_polls po ON po.thread_id = t.id
      LEFT JOIN board_events ev ON ev.thread_id = t.id
      WHERE t.id = ? AND t.deleted_at = 0 AND t.hidden_at = 0
    `)
    .bind(threadId)
    .first<OgThreadRow>()

  if (!row) return null

  const headVisible =
    row.head_body !== null && (row.head_deleted ?? 0) === 0 && (row.head_hidden ?? 0) === 0
  const plainBody = headVisible && row.head_body ? boardBodyToPlain(row.head_body) : ''
  const author = toAuthor({
    author_name: row.author_name,
    author_role: row.author_role,
    author_mode: row.author_mode,
    author_deleted: row.author_deleted,
  })

  // 1. イベント（先頭本文が削除・非表示なら非公開）
  if (row.kind === 'event' && row.event_starts_at !== null && row.event_ends_at !== null) {
    if (!headVisible) return null
    const schedule = {
      startsAt: row.event_starts_at,
      endsAt: row.event_ends_at,
      cancelledAt: row.event_cancelled_at,
    }
    const status = eventStatusOf(schedule, now)
    const statusLabel = eventStatusLabel[status]
    const period = eventPeriod(schedule)
    const participantCount = row.participant_count ?? 0
    return {
      id: row.id,
      isEvent: true,
      title: row.title,
      description: period,
      card: {
        kind: 'event',
        title: row.title,
        statusLabel,
        statusTone: status,
        period,
        excerpt: plainBody,
        hostName: author.displayName,
        participantCount,
      },
      version: `e${row.event_revision ?? 1}-${status}-${participantCount}`,
    }
  }

  // 2. 常設の板
  const roomSpec = permanentRoomById(row.id)
  if (roomSpec) {
    return {
      id: row.id,
      isEvent: false,
      title: roomSpec.title,
      description: roomSpec.guide,
      card: {
        kind: 'room',
        title: roomSpec.title,
        guide: roomSpec.guide,
        replyCount: row.reply_count,
      },
      version: `r-${row.reply_count}`,
    }
  }

  // 3. アンケート付きスレッド
  const pollOptions = parsePollOptions(row.poll_options)
  if (row.poll_question && pollOptions.length >= 2 && row.poll_closes_at !== null) {
    const closed = now >= row.poll_closes_at
    const closesAtLabel = closed ? '受付終了' : `${formatShortJstDate(row.poll_closes_at)} まで`
    return {
      id: row.id,
      isEvent: false,
      title: row.title,
      description: `${row.poll_question}（${pollOptions.slice(0, 4).join(' / ')}）`,
      card: {
        kind: 'poll',
        title: row.poll_question || row.title,
        options: pollOptions,
        multiple: Boolean(row.poll_multiple),
        closed,
        closesAtLabel,
      },
      version: `p-${closed ? '1' : '0'}-${row.created_at}`,
    }
  }

  // 4. 通常スレッド
  return {
    id: row.id,
    isEvent: false,
    title: row.title,
    description: plainBody || 'コトノハ-leaf- の掲示板スレッド',
    card: {
      kind: 'thread',
      title: row.title,
      excerpt: plainBody,
      authorName: author.displayName,
      replyCount: row.reply_count,
    },
    version: `t-${row.reply_count}-${row.bumped_at}`,
  }
}
