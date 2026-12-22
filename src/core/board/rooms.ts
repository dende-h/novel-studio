import type { BoardKind } from './types'

/**
 * スレッドを立てずにそのまま書き込める常設の板（5 本）。
 *
 * D1 の `board_threads` / `board_posts` に決定的な id（`room-*`）で自動投入し、
 * 通常のスレッドと同じ返信・通知・未読・👍・リンクカード・通報・モデレーションの
 * 仕組みをそのまま共有する（新規テーブルや手動マイグレーションは不要）。
 */

export type PermanentRoomIcon = 'intro' | 'progress' | 'chat' | 'promo' | 'book'

export interface PermanentRoomSpec {
  readonly id: string
  readonly kind: Extract<BoardKind, 'chat' | 'intro' | 'promo'>
  readonly icon: PermanentRoomIcon
  readonly title: string
  readonly shortDesc: string
  readonly openingBody: string
  readonly guide: string
}

/** 常設スレッドの案内投稿（seq=1）に使うシステムプロフィール ID。 */
export const BOARD_SYSTEM_USER_ID = 'system:board'

export const PERMANENT_ROOMS: readonly PermanentRoomSpec[] = [
  {
    id: 'room-intro',
    kind: 'intro',
    icon: 'intro',
    title: '自己紹介',
    shortDesc: 'ペンネームやよく書くジャンルなど、はじめましての一言をどうぞ',
    openingBody:
      'コトノハ-leaf- へようこそ！\nペンネームや書いているジャンル、いま挑戦している作品など、気軽に自己紹介してみてください。',
    guide:
      '例：「現代ドラマを書いています」「短編中心です」「読む専門から書き始めました」など、ひとことだけでも大歓迎です。',
  },
  {
    id: 'room-progress',
    kind: 'chat',
    icon: 'progress',
    title: '今日の執筆・進捗報告',
    shortDesc: '「今日500字書いた」「プロット進めた」など毎日のひとこと記録に',
    openingBody:
      '今日の執筆進捗をひとこと残せる板です。\n書いた字数、終わった話数、プロットの進み具合など、日記感覚でどうぞ。',
    guide:
      '文字数の多さは関係ありません。「1行だけ書いた」「推敲した」「今日は休んだ」でもOK。毎日のペースメーカーに使ってください。',
  },
  {
    id: 'room-chat',
    kind: 'chat',
    icon: 'chat',
    title: '雑談部屋',
    shortDesc: '執筆の合間のひと息や、ちょっとした気づき・なんでも雑談',
    openingBody:
      '執筆の合間の息抜きや、ちょっとした雑談にどうぞ。\nスレッドを立てるほどでもない話題も気軽に書き込めます。',
    guide: '創作まわりの雑談から日常のちょっとした話まで、テーマを決めずに話せる場所です。',
  },
  {
    id: 'room-promo',
    kind: 'promo',
    icon: 'promo',
    title: '作品紹介',
    shortDesc: '書いた作品のURLやあらすじを紹介。URLを貼るとカードで表示されます',
    openingBody:
      '自分の作品を紹介する板です。\n作品のURLを貼るとカード形式で表示されます。ジャンルやあらすじをひとこと添えると読まれやすくなります。',
    guide:
      'コトノハ-grove- や各投稿サイトのURL・ジャンル・ひとこと紹介を添えてどうぞ。連載開始や完結報告にも使えます。',
  },
  {
    id: 'room-book',
    kind: 'chat',
    icon: 'book',
    title: 'おすすめの一冊',
    shortDesc: '最近読んでよかった小説・Web小説・創作に効いた本の感想を共有',
    openingBody:
      '読んでよかった本や Web 小説を紹介し合う板です。\nネタバレに配慮しつつ、「ここが好きだった」をひとこと添えてみてください。',
    guide:
      '市販本・Web小説・短編集・エッセイなど何でもOK。「ここが刺さった」「文章のリズムが好き」など気軽にどうぞ。',
  },
] as const

export const PERMANENT_ROOM_IDS: readonly string[] = PERMANENT_ROOMS.map((r) => r.id)

const ROOM_BY_ID = new Map<string, PermanentRoomSpec>(PERMANENT_ROOMS.map((r) => [r.id, r]))

export const permanentRoomById = (id: string): PermanentRoomSpec | undefined => ROOM_BY_ID.get(id)

export const isPermanentRoomId = (id: string): boolean => ROOM_BY_ID.has(id)
