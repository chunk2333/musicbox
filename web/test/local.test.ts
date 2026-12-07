import { describe, it, expect, beforeEach } from 'vitest';
import { useLocalStore } from '../src/state/local';
import type { TrackDto } from '../src/types';

function mkTrack(id: number, title = `曲目${id}`): TrackDto {
  return {
    id,
    title,
    titleFromTags: true,
    artistId: 1,
    artistName: '周杰伦',
    albumId: 1,
    albumTitle: '范特西',
    albumYear: 2001,
    trackNo: id,
    discNo: 1,
    credits: null,
    durationMs: 200_000,
    format: 'mp3',
    sampleRate: 44100,
    bitsPerSample: 16,
    bitrate: 320_000,
    sizeBytes: 5_000_000,
    hasCover: false,
    hasLyrics: false,
    lyricSource: null,
    playStatus: 'ok',
    libraryPath: `周杰伦/范特西/${String(id).padStart(2, '0')} - ${title}.mp3`,
    originalFilename: `${title}.mp3`,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}

function resetStore() {
  useLocalStore.setState({
    playlists: [],
    recents: [],
    theme: 'dark',
    volume: 0.8,
    muted: false,
    shuffle: false,
    repeat: 'off',
  });
}

describe('本地歌单状态', () => {
  beforeEach(resetStore);

  it('创建/重命名/删除歌单', () => {
    const id = useLocalStore.getState().createPlaylist('我的最爱');
    expect(useLocalStore.getState().playlists).toHaveLength(1);
    expect(useLocalStore.getState().playlists[0]!.name).toBe('我的最爱');

    useLocalStore.getState().renamePlaylist(id, '改名后');
    expect(useLocalStore.getState().playlists[0]!.name).toBe('改名后');

    useLocalStore.getState().deletePlaylist(id);
    expect(useLocalStore.getState().playlists).toHaveLength(0);
  });

  it('添加曲目去重', () => {
    const id = useLocalStore.getState().createPlaylist('P');
    const added = useLocalStore.getState().addToPlaylist(id, [mkTrack(1), mkTrack(2)]);
    expect(added).toBe(2);
    const added2 = useLocalStore.getState().addToPlaylist(id, [mkTrack(1), mkTrack(3)]);
    expect(added2).toBe(1); // 曲目 1 已存在
    expect(useLocalStore.getState().playlists[0]!.tracks).toHaveLength(3);
    expect(useLocalStore.getState().isTrackInPlaylist(id, 2)).toBe(true);
  });

  it('移除与排序', () => {
    const id = useLocalStore.getState().createPlaylist('P');
    useLocalStore.getState().addToPlaylist(id, [mkTrack(1), mkTrack(2), mkTrack(3)]);
    useLocalStore.getState().moveInPlaylist(id, 0, 2);
    expect(useLocalStore.getState().playlists[0]!.tracks.map((t) => t.id)).toEqual([2, 3, 1]);
    useLocalStore.getState().removeFromPlaylist(id, 2);
    expect(useLocalStore.getState().playlists[0]!.tracks.map((t) => t.id)).toEqual([3, 1]);
  });

  it('越界排序不生效', () => {
    const id = useLocalStore.getState().createPlaylist('P');
    useLocalStore.getState().addToPlaylist(id, [mkTrack(1), mkTrack(2)]);
    useLocalStore.getState().moveInPlaylist(id, 0, 5);
    expect(useLocalStore.getState().playlists[0]!.tracks.map((t) => t.id)).toEqual([1, 2]);
  });
});

describe('最近播放', () => {
  beforeEach(resetStore);

  it('添加去重 + 最新在前', () => {
    useLocalStore.getState().addRecent(mkTrack(1));
    useLocalStore.getState().addRecent(mkTrack(2));
    useLocalStore.getState().addRecent(mkTrack(1)); // 重复 → 移到最前
    const recents = useLocalStore.getState().recents;
    expect(recents.map((r) => r.track.id)).toEqual([1, 2]);
  });

  it('上限 50 条', () => {
    for (let i = 1; i <= 60; i++) useLocalStore.getState().addRecent(mkTrack(i));
    expect(useLocalStore.getState().recents).toHaveLength(50);
    expect(useLocalStore.getState().recents[0]!.track.id).toBe(60);
  });

  it('清空', () => {
    useLocalStore.getState().addRecent(mkTrack(1));
    useLocalStore.getState().clearRecents();
    expect(useLocalStore.getState().recents).toHaveLength(0);
  });
});

describe('导出/导入 JSON', () => {
  beforeEach(resetStore);

  it('导出包含歌单，导入生成新歌单（不覆盖）', () => {
    const id = useLocalStore.getState().createPlaylist('导出测试');
    useLocalStore.getState().addToPlaylist(id, [mkTrack(1)]);
    const json = useLocalStore.getState().exportJson();
    const parsed = JSON.parse(json);
    expect(parsed.app).toBe('musicbox');
    expect(parsed.playlists).toHaveLength(1);

    const res = useLocalStore.getState().importJson(json);
    expect(res.ok).toBe(true);
    expect(res.imported).toBe(1);
    // 新 id，不与原歌单冲突
    const playlists = useLocalStore.getState().playlists;
    expect(playlists).toHaveLength(2);
    expect(playlists[1]!.id).not.toBe(id);
    expect(playlists[1]!.tracks).toHaveLength(1);
  });

  it('拒绝非 MusicBox 格式与坏 JSON', () => {
    expect(useLocalStore.getState().importJson('{"foo":1}').ok).toBe(false);
    expect(useLocalStore.getState().importJson('not json').ok).toBe(false);
  });

  it('导入过滤无效曲目', () => {
    const json = JSON.stringify({
      app: 'musicbox',
      playlists: [{ name: 'P', tracks: [{ id: 1, title: 'A' }, { bad: true }, null] }],
    });
    const res = useLocalStore.getState().importJson(json);
    expect(res.ok).toBe(true);
    expect(useLocalStore.getState().playlists[0]!.tracks).toHaveLength(1);
  });
});

describe('偏好设置', () => {
  beforeEach(resetStore);

  it('音量钳制在 0-1', () => {
    useLocalStore.getState().setVolume(1.5);
    expect(useLocalStore.getState().volume).toBe(1);
    useLocalStore.getState().setVolume(-0.2);
    expect(useLocalStore.getState().volume).toBe(0);
  });

  it('主题/随机/循环切换', () => {
    useLocalStore.getState().setTheme('light');
    expect(useLocalStore.getState().theme).toBe('light');
    useLocalStore.getState().setShuffle(true);
    expect(useLocalStore.getState().shuffle).toBe(true);
    useLocalStore.getState().setRepeat('one');
    expect(useLocalStore.getState().repeat).toBe('one');
  });
});