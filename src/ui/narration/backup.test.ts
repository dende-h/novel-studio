// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type BackupState, deserializeBackup, serializeBackup } from '@/core/backup'
import { createBackupArchive, readBackupArchive } from '@/core/backup/archive'
import { audioHash } from '@/core/narration/backup'
import { emptyNarration } from '@/core/narration/types'
import { MemoryStore } from '@/core/storage/memoryStore'
import { createLocalBackupService } from '@/ui/backup/backup-service'
import { NarrationBackupIO } from './backup'

const empty = (): BackupState => ({
  works: [],
  trash: [],
  profile: {},
  activity: [],
  ideas: [],
  structures: [],
  plots: [],
  stagings: [],
  proofreads: [],
  nameDismissals: [],
  proofreadRules: [],
  gameAssets: [],
})
const token = async () => 'x.' + btoa(JSON.stringify({ sub: 'alice' })) + '.x'
afterEach(() => vi.unstubAllGlobals())

async function fixture() {
  const source = new NarrationBackupIO('alice', token, new MemoryStore())
  const record = emptyNarration('work')
  record.settings.cues = [
    {
      id: 'cue',
      episodeId: 'e',
      scope: 'range',
      refs: [{ blockId: 'b', snapshot: '朝。' }],
      direction: '寂しそうに',
    },
  ]
  record.settings.dictionary = [{ id: 'd', surface: '朝', reading: 'あさ' }]
  record.takes = [
    {
      id: 'take-1',
      segmentId: 's',
      fingerprint: 'fp1',
      jobId: 'j',
      state: 'ready',
      createdAt: 1,
    },
  ]
  record.accepted = { s: 'take-1' }
  await source.repository.save(record)
  await source.repository.saveAudio('take-1', new Blob(['first audio']))
  await source.repository.restorePending(
    'work',
    JSON.stringify({ id: 'fixed-request', workId: 'work', segments: [] }),
  )
  return { source, record }
}

describe('朗読を含むバックアップ（設定のみ同期・クラウド音声保管なし）', () => {
  it('gather は音声バイナリを同梱せず設定と送信待ちのみを収集し、upload も通信しない', async () => {
    const { source, record } = await fixture()
    const entries = await source.gatherAll()
    expect(entries).toHaveLength(1)
    expect(entries[0]?.record).toEqual(record)
    expect(entries[0]?.audio).toEqual({})
    expect(entries[0]?.pending).toContain('fixed-request')

    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    await source.upload(entries)
    await source.usage()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('旧形式の音声同梱ZIPは後方互換で音声ごと復元でき、破損は検出する', async () => {
    const { record } = await fixture()
    const bytes = new TextEncoder().encode('legacy zip audio')
    const hash = await audioHash(bytes)
    const entries = [{ record, audio: { 'take-1': hash }, owner: 'alice' }]
    const target = new NarrationBackupIO('alice', token, new MemoryStore())
    const json = serializeBackup({ ...empty(), narrations: entries }, 1)
    const zip = createBackupArchive(json, new Map([[hash, bytes]]))

    const svc = createLocalBackupService(
      {
        gather: async () => empty(),
        replaceAll: async (s) => {
          await target.apply(s.narrations ?? [])
        },
      },
      () => 1,
      target,
    )
    await svc.restoreFile!(zip)
    expect(await (await target.audio('take-1')).text()).toBe('legacy zip audio')

    const badTarget = new NarrationBackupIO('alice', token, new MemoryStore())
    await expect(
      badTarget.prepare(entries, new Map([[hash + '.mp3', new TextEncoder().encode('tampered')]])),
    ).rejects.toThrow('破損')
  })

  it('旧JSONは朗読の欄を補わず、未知の設定項目は往復で残す', () => {
    expect(deserializeBackup(serializeBackup(empty(), 1)).narrations).toBeUndefined()
    const record = { ...emptyNarration('work'), future: { retained: true } }
    const result = deserializeBackup(
      serializeBackup({ ...empty(), narrations: [{ record, audio: {} }] }, 1),
    )
    expect((result.narrations?.[0]?.record as unknown as { future: unknown }).future).toEqual({
      retained: true,
    })
  })

  it('アカウントを混ぜず、端末に無い音声は7日一時保存エンドポイントから取得する', async () => {
    const db = new MemoryStore()
    const alice = new NarrationBackupIO('alice', token, db)
    await alice.repository.save(emptyNarration('w'))
    await alice.repository.saveAudio('a', new Blob(['alice']))
    expect(await new NarrationBackupIO('bob', token, db).gatherAll()).toEqual([])
    await expect(new NarrationBackupIO('bob', token, db).audio('a')).rejects.toThrow('アカウント')

    const bytes = new TextEncoder().encode('ephemeral')
    const fetch = vi.fn(async (_url: string) => new Response(bytes))
    vi.stubGlobal('fetch', fetch)
    expect(await (await alice.audio('remote')).text()).toBe('ephemeral')
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls[0]?.[0]).toContain('/api/narration?action=audio&take=remote')
  })

  it('ZIP内の音声破損をCRCで検出する', () => {
    const zip = createBackupArchive(serializeBackup(empty(), 1), new Map())
    zip[45] = zip[45]! ^ 1
    expect(() => readBackupArchive(zip)).toThrow()
  })
})
