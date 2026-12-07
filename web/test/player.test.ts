import { describe, it, expect, beforeEach } from 'vitest';
import { usePlayerStore } from '../src/state/player';
import { useLocalStore } from '../src/state/local';
import type { TrackDto } from '../src/types';

function mkTrack(id: number): TrackDto {
  return {
    id,
    title: `曲目${id}`,
    titleFromTags: true,
    artistId: 1,
    artistName: '歌手',
    albumId: 1,
    albumTitle: '专辑',
    albumYear: 2020,
    trackNo: id,
    discNo: 1,
    credits: null,
    durationMs: 180_000,
    format: 'mp3',
    sampleRate: 44100,
    bitsPerSample: 16,
    bitrate: 320_000,
    sizeBytes: 4_000_000,
    hasCover: false,
    hasLyrics: false,
    lyricSource: null,
    playStatus: 'ok',
    libraryPath: `x/${id}.mp3`,
    originalFilename: `${id}.mp3`,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}

const T3 = [mkTrack(1), mkTrack(2), mkTrack(3)];

function reset() {
  useLocalStore.getState().clearRecents();
  usePlayerStore.setState({
    queue: [],
    currentIndex: -1,
    playing: false,
    currentTime: 0,
    duration: 0,
    shuffle: false,
    repeat: 'off',
    queueOpen: false,
  });
}

describe('播放器队列', () => {
  beforeEach(reset);

  it('playQueue 构建队列并从指定位置播放', () => {
    usePlayerStore.getState().playQueue(T3, 1);
    const s = usePlayerStore.getState();
    expect(s.queue).toHaveLength(3);
    expect(s.currentIndex).toBe(1);
    expect(s.playing).toBe(true);
    expect(s.current()?.id).toBe(2);
    // 写入最近播放
    expect(useLocalStore.getState().recents[0]!.track.id).toBe(2);
  });

  it('playQueue 越界索引被钳制', () => {
    usePlayerStore.getState().playQueue(T3, 99);
    expect(usePlayerStore.getState().currentIndex).toBe(2);
    usePlayerStore.getState().playQueue(T3, -5);
    expect(usePlayerStore.getState().currentIndex).toBe(0);
  });

  it('enqueueNext 插到当前曲之后', () => {
    usePlayerStore.getState().playQueue(T3, 0);
    usePlayerStore.getState().enqueueNext(mkTrack(9));
    const s = usePlayerStore.getState();
    expect(s.queue.map((t) => t.id)).toEqual([1, 9, 2, 3]);
    expect(s.currentIndex).toBe(0);
  });

  it('enqueueNext 空队列直接播放', () => {
    usePlayerStore.getState().enqueueNext(mkTrack(5));
    expect(usePlayerStore.getState().currentIndex).toBe(0);
    expect(usePlayerStore.getState().playing).toBe(true);
  });

  it('next 顺序播放；列表末尾默认回到开头并继续（手动）', () => {
    usePlayerStore.getState().playQueue(T3, 0);
    usePlayerStore.getState().next(false);
    expect(usePlayerStore.getState().currentIndex).toBe(1);
    usePlayerStore.getState().next(false);
    usePlayerStore.getState().next(false);
    expect(usePlayerStore.getState().currentIndex).toBe(0); // 循环
    expect(usePlayerStore.getState().playing).toBe(true);
  });

  it('auto next 在列表末尾停止（repeat=off）', () => {
    usePlayerStore.getState().playQueue(T3, 2);
    usePlayerStore.getState().next(true);
    const s = usePlayerStore.getState();
    expect(s.currentIndex).toBe(0);
    expect(s.playing).toBe(false);
  });

  it('repeat=all 自动播放时循环', () => {
    usePlayerStore.getState().playQueue(T3, 2);
    usePlayerStore.getState().cycleRepeat(); // off → all
    expect(usePlayerStore.getState().repeat).toBe('all');
    usePlayerStore.getState().onEnded();
    expect(usePlayerStore.getState().currentIndex).toBe(0);
    expect(usePlayerStore.getState().playing).toBe(true);
  });

  it('repeat=one 自动播放时重播当前', () => {
    usePlayerStore.getState().playQueue(T3, 1);
    usePlayerStore.getState().cycleRepeat();
    usePlayerStore.getState().cycleRepeat(); // all → one
    usePlayerStore.getState().tick(100, 180);
    usePlayerStore.getState().onEnded();
    const s = usePlayerStore.getState();
    expect(s.currentIndex).toBe(1);
    expect(s.currentTime).toBe(0);
    expect(s.playing).toBe(true);
  });

  it('prev：播放超 3 秒回开头，否则上一首', () => {
    usePlayerStore.getState().playQueue(T3, 1);
    usePlayerStore.getState().tick(10, 180);
    usePlayerStore.getState().prev();
    expect(usePlayerStore.getState().currentIndex).toBe(1);
    expect(usePlayerStore.getState().currentTime).toBe(0);

    usePlayerStore.getState().tick(1, 180);
    usePlayerStore.getState().prev();
    expect(usePlayerStore.getState().currentIndex).toBe(0);
  });

  it('shuffle 开启时 next 随机且不重复当前', () => {
    usePlayerStore.getState().playQueue(T3, 0);
    usePlayerStore.getState().toggleShuffle();
    expect(useLocalStore.getState().shuffle).toBe(true);
    for (let i = 0; i < 10; i++) {
      const before = usePlayerStore.getState().currentIndex;
      usePlayerStore.getState().next(false);
      const after = usePlayerStore.getState().currentIndex;
      expect(after).not.toBe(before);
      expect(after).toBeGreaterThanOrEqual(0);
    }
  });

  it('removeFromQueue 当前曲 → 自动播下一首；移除前面 → 索引左移', () => {
    usePlayerStore.getState().playQueue(T3, 1);
    usePlayerStore.getState().removeFromQueue(1); // 移除当前
    let s = usePlayerStore.getState();
    expect(s.queue.map((t) => t.id)).toEqual([1, 3]);
    expect(s.currentIndex).toBe(1); // 原 index 2 的曲目现在在 1
    expect(s.current()?.id).toBe(3);

    usePlayerStore.getState().playQueue(T3, 2);
    usePlayerStore.getState().removeFromQueue(0); // 移除当前之前
    s = usePlayerStore.getState();
    expect(s.currentIndex).toBe(1);
    expect(s.current()?.id).toBe(3);
  });

  it('moveInQueue 保持当前曲目跟随', () => {
    usePlayerStore.getState().playQueue(T3, 0);
    usePlayerStore.getState().moveInQueue(0, 2);
    let s = usePlayerStore.getState();
    expect(s.queue.map((t) => t.id)).toEqual([2, 3, 1]);
    expect(s.currentIndex).toBe(2); // 当前曲（原 0）移到了 2

    usePlayerStore.getState().moveInQueue(2, 0);
    s = usePlayerStore.getState();
    expect(s.queue.map((t) => t.id)).toEqual([1, 2, 3]);
    expect(s.currentIndex).toBe(0);
  });

  it('clearQueue 保留当前曲', () => {
    usePlayerStore.getState().playQueue(T3, 1);
    usePlayerStore.getState().clearQueue();
    const s = usePlayerStore.getState();
    expect(s.queue).toHaveLength(1);
    expect(s.current()?.id).toBe(2);
    expect(s.currentIndex).toBe(0);
  });

  it('onError：autoNextOnError 时跳过错误曲', () => {
    usePlayerStore.getState().playQueue(T3, 0);
    usePlayerStore.getState().setAutoNextOnError(true);
    usePlayerStore.getState().onError();
    expect(usePlayerStore.getState().currentIndex).toBe(1);
    expect(usePlayerStore.getState().playing).toBe(true);
  });

  it('onError：关闭自动跳过时暂停', () => {
    usePlayerStore.getState().playQueue(T3, 0);
    usePlayerStore.getState().setAutoNextOnError(false);
    usePlayerStore.getState().onError();
    expect(usePlayerStore.getState().playing).toBe(false);
  });

  it('cycleRepeat 循环 off → all → one → off', () => {
    const p = usePlayerStore.getState();
    expect(p.repeat).toBe('off');
    p.cycleRepeat();
    expect(usePlayerStore.getState().repeat).toBe('all');
    p.cycleRepeat();
    expect(usePlayerStore.getState().repeat).toBe('one');
    p.cycleRepeat();
    expect(usePlayerStore.getState().repeat).toBe('off');
  });

  it('toggle 播放/暂停', () => {
    usePlayerStore.getState().playQueue(T3, 0);
    expect(usePlayerStore.getState().playing).toBe(true);
    usePlayerStore.getState().toggle();
    expect(usePlayerStore.getState().playing).toBe(false);
    usePlayerStore.getState().toggle();
    expect(usePlayerStore.getState().playing).toBe(true);
  });
});