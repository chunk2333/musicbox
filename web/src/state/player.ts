/**
 * 全局播放器状态（zustand）：队列、播放控制、随机/循环。
 * 音频元素由 audio/engine.ts 单例驱动，本 store 只管状态与意图。
 */
import { create } from 'zustand';
import type { TrackDto } from '../types';
import { useLocalStore } from './local';

export type RepeatMode = 'off' | 'all' | 'one';

interface PlayerState {
  queue: TrackDto[];
  currentIndex: number; // -1 = 空队列
  playing: boolean;
  currentTime: number; // 秒
  duration: number; // 秒
  shuffle: boolean;
  repeat: RepeatMode;
  queueOpen: boolean;
  /** 错误时是否自动跳下一首（来自服务端配置，可后台调整） */
  autoNextOnError: boolean;
  setAutoNextOnError: (v: boolean) => void;

  current: () => TrackDto | null;

  /** 以某首歌曲开始构建队列并播放 */
  playQueue: (tracks: TrackDto[], startIndex?: number) => void;
  /** 插入到"当前曲之后"播放（§6.3 队列语义） */
  enqueueNext: (track: TrackDto) => void;
  /** 追加到队列末尾 */
  enqueueLast: (track: TrackDto) => void;
  playIndex: (index: number) => void;
  toggle: () => void;
  stop: () => void;
  seek: (sec: number) => void;
  tick: (currentTime: number, duration: number) => void;
  next: (auto?: boolean) => void;
  prev: () => void;
  onEnded: () => void;
  onError: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  removeFromQueue: (index: number) => void;
  moveInQueue: (from: number, to: number) => void;
  clearQueue: () => void;
  setQueueOpen: (open: boolean) => void;
}

export const usePlayerStore = create<PlayerState>((set, get) => ({
  queue: [],
  currentIndex: -1,
  playing: false,
  currentTime: 0,
  duration: 0,
  shuffle: useLocalStore.getState().shuffle,
  repeat: useLocalStore.getState().repeat as RepeatMode,
  queueOpen: false,
  autoNextOnError: true,

  setAutoNextOnError: (v) => set({ autoNextOnError: v }),

  current: () => {
    const { queue, currentIndex } = get();
    return currentIndex >= 0 && currentIndex < queue.length ? (queue[currentIndex] ?? null) : null;
  },

  playQueue: (tracks, startIndex = 0) => {
    if (tracks.length === 0) return;
    const idx = Math.min(Math.max(0, startIndex), tracks.length - 1);
    set({ queue: tracks, currentIndex: idx, playing: true, currentTime: 0, duration: 0 });
    const track = tracks[idx]!;
    useLocalStore.getState().addRecent(track);
  },

  enqueueNext: (track) => {
    const { queue, currentIndex } = get();
    if (currentIndex < 0) {
      // 空队列 → 直接播放
      set({ queue: [track], currentIndex: 0, playing: true, currentTime: 0, duration: 0 });
      useLocalStore.getState().addRecent(track);
      return;
    }
    const next = [...queue];
    next.splice(currentIndex + 1, 0, track);
    set({ queue: next });
  },

  enqueueLast: (track) => {
    const { queue, currentIndex } = get();
    if (currentIndex < 0) {
      set({ queue: [track], currentIndex: 0, playing: true, currentTime: 0, duration: 0 });
      useLocalStore.getState().addRecent(track);
      return;
    }
    set({ queue: [...queue, track] });
  },

  playIndex: (index) => {
    const { queue } = get();
    if (index < 0 || index >= queue.length) return;
    set({ currentIndex: index, playing: true, currentTime: 0, duration: 0 });
    useLocalStore.getState().addRecent(queue[index]!);
  },

  toggle: () => {
    const { currentIndex, queue } = get();
    if (currentIndex < 0 || currentIndex >= queue.length) return;
    set((s) => ({ playing: !s.playing }));
  },

  stop: () => set({ playing: false, currentIndex: -1, queue: [], currentTime: 0, duration: 0 }),

  seek: (sec) => {
    const { duration } = get();
    const clamped = Math.min(Math.max(0, sec), duration || sec);
    set({ currentTime: clamped });
  },

  tick: (currentTime, duration) => set({ currentTime, duration: duration || get().duration }),

  next: (auto = false) => {
    const { queue, currentIndex, repeat, shuffle } = get();
    if (queue.length === 0) return;
    if (auto && repeat === 'one') {
      // 单曲循环：重播当前（由 engine 重新设置 src 触发）
      set({ currentTime: 0, playing: true });
      return;
    }
    if (shuffle && queue.length > 1) {
      let idx = currentIndex;
      while (idx === currentIndex) idx = Math.floor(Math.random() * queue.length);
      set({ currentIndex: idx, playing: true, currentTime: 0, duration: 0 });
      useLocalStore.getState().addRecent(queue[idx]!);
      return;
    }
    const nextIdx = currentIndex + 1;
    if (nextIdx >= queue.length) {
      if (repeat === 'all') {
        set({ currentIndex: 0, playing: true, currentTime: 0, duration: 0 });
        useLocalStore.getState().addRecent(queue[0]!);
      } else {
        // 列表播完：停止（手动 next 时循环？Spotify 默认列表循环——设计未明确，采用：手动也循环）
        set({ currentIndex: 0, playing: !auto, currentTime: 0, duration: 0 });
        useLocalStore.getState().addRecent(queue[0]!);
      }
      return;
    }
    set({ currentIndex: nextIdx, playing: true, currentTime: 0, duration: 0 });
    useLocalStore.getState().addRecent(queue[nextIdx]!);
  },

  prev: () => {
    const { queue, currentIndex, currentTime, shuffle } = get();
    if (queue.length === 0) return;
    // 播放超过 3 秒 → 回到本曲开头；否则上一首
    if (currentTime > 3 || currentIndex <= 0) {
      set({ currentTime: 0 });
      return;
    }
    const prevIdx = currentIndex - 1;
    set({ currentIndex: prevIdx, playing: true, currentTime: 0, duration: 0 });
    useLocalStore.getState().addRecent(queue[prevIdx]!);
    void shuffle;
  },

  onEnded: () => get().next(true),

  onError: () => {
    const { autoNextOnError, queue, currentIndex } = get();
    if (autoNextOnError && queue.length > 1 && currentIndex >= 0) {
      // 跳过错误曲目继续
      const nextIdx = (currentIndex + 1) % queue.length;
      set({ currentIndex: nextIdx, playing: true, currentTime: 0, duration: 0 });
    } else {
      set({ playing: false });
    }
  },

  toggleShuffle: () => {
    const shuffle = !get().shuffle;
    set({ shuffle });
    useLocalStore.getState().setShuffle(shuffle);
  },

  cycleRepeat: () => {
    const order: RepeatMode[] = ['off', 'all', 'one'];
    const repeat = order[(order.indexOf(get().repeat) + 1) % order.length]!;
    set({ repeat });
    useLocalStore.getState().setRepeat(repeat);
  },

  removeFromQueue: (index) => {
    const { queue, currentIndex } = get();
    if (index < 0 || index >= queue.length) return;
    const next = queue.filter((_, i) => i !== index);
    let nextIndex = currentIndex;
    if (index === currentIndex) {
      // 移除当前曲：播放下一首（或停止）
      nextIndex = currentIndex >= next.length ? -1 : currentIndex;
      if (next.length === 0) nextIndex = -1;
      set({ queue: next, currentIndex: nextIndex, playing: nextIndex >= 0, currentTime: 0, duration: 0 });
    } else if (index < currentIndex) {
      nextIndex = currentIndex - 1;
      set({ queue: next, currentIndex: nextIndex });
    } else {
      set({ queue: next });
    }
  },

  moveInQueue: (from, to) => {
    const { queue, currentIndex } = get();
    if (from < 0 || from >= queue.length || to < 0 || to >= queue.length) return;
    const next = [...queue];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved!);
    let nextIndex = currentIndex;
    if (from === currentIndex) nextIndex = to;
    else if (from < currentIndex && to >= currentIndex) nextIndex = currentIndex - 1;
    else if (from > currentIndex && to <= currentIndex) nextIndex = currentIndex + 1;
    set({ queue: next, currentIndex: nextIndex });
  },

  clearQueue: () => {
    const { queue, currentIndex } = get();
    if (queue.length === 0) return;
    // 保留当前播放的曲目
    const currentTrack = currentIndex >= 0 ? queue[currentIndex] : null;
    set({
      queue: currentTrack ? [currentTrack] : [],
      currentIndex: currentTrack ? 0 : -1,
      playing: Boolean(currentTrack),
      currentTime: 0,
      duration: 0,
    });
  },

  setQueueOpen: (open) => set({ queueOpen: open }),
}));