/**
 * 浏览器本地状态（设计文档 §6.3 个人歌单）：
 * 歌单、最近播放、主题、音量——全部存 localStorage，永不上服务器。
 * 界面需明确提示"歌单保存在本设备浏览器中"。
 */
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { TrackDto } from '../types';

export interface LocalPlaylist {
  id: string;
  name: string;
  tracks: TrackDto[];
  createdAt: number;
  updatedAt: number;
}

export interface RecentEntry {
  track: TrackDto;
  at: number;
}

interface LocalState {
  playlists: LocalPlaylist[];
  recents: RecentEntry[];
  theme: 'dark' | 'light';
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: 'off' | 'all' | 'one';

  createPlaylist: (name: string) => string;
  renamePlaylist: (id: string, name: string) => void;
  deletePlaylist: (id: string) => void;
  addToPlaylist: (playlistId: string, tracks: TrackDto[]) => number;
  removeFromPlaylist: (playlistId: string, trackId: number) => void;
  moveInPlaylist: (playlistId: string, from: number, to: number) => void;
  isTrackInPlaylist: (playlistId: string, trackId: number) => boolean;

  addRecent: (track: TrackDto) => void;
  clearRecents: () => void;

  setTheme: (theme: 'dark' | 'light') => void;
  setVolume: (volume: number) => void;
  setMuted: (muted: boolean) => void;
  setShuffle: (shuffle: boolean) => void;
  setRepeat: (repeat: 'off' | 'all' | 'one') => void;

  /** 导出全部本地数据为 JSON（歌单数据保险，§6.3） */
  exportJson: () => string;
  /** 从 JSON 导入歌单（新增，不覆盖现有）；返回导入的歌单数 */
  importJson: (json: string) => { ok: boolean; message: string; imported: number };
}

const MAX_RECENTS = 50;

function newId(): string {
  return `lp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export const useLocalStore = create<LocalState>()(
  persist(
    (set, get) => ({
      playlists: [],
      recents: [],
      theme: 'dark',
      volume: 0.8,
      muted: false,
      shuffle: false,
      repeat: 'off',

      createPlaylist: (name) => {
        const id = newId();
        const now = Date.now();
        set((s) => ({
          playlists: [...s.playlists, { id, name: name.trim() || '新歌单', tracks: [], createdAt: now, updatedAt: now }],
        }));
        return id;
      },

      renamePlaylist: (id, name) =>
        set((s) => ({
          playlists: s.playlists.map((p) =>
            p.id === id ? { ...p, name: name.trim() || p.name, updatedAt: Date.now() } : p,
          ),
        })),

      deletePlaylist: (id) => set((s) => ({ playlists: s.playlists.filter((p) => p.id !== id) })),

      addToPlaylist: (playlistId, tracks) => {
        let added = 0;
        set((s) => ({
          playlists: s.playlists.map((p) => {
            if (p.id !== playlistId) return p;
            const existing = new Set(p.tracks.map((t) => t.id));
            const fresh = tracks.filter((t) => !existing.has(t.id));
            added = fresh.length;
            return { ...p, tracks: [...p.tracks, ...fresh], updatedAt: Date.now() };
          }),
        }));
        return added;
      },

      removeFromPlaylist: (playlistId, trackId) =>
        set((s) => ({
          playlists: s.playlists.map((p) =>
            p.id === playlistId
              ? { ...p, tracks: p.tracks.filter((t) => t.id !== trackId), updatedAt: Date.now() }
              : p,
          ),
        })),

      moveInPlaylist: (playlistId, from, to) =>
        set((s) => ({
          playlists: s.playlists.map((p) => {
            if (p.id !== playlistId) return p;
            if (from < 0 || from >= p.tracks.length || to < 0 || to >= p.tracks.length) return p;
            const tracks = [...p.tracks];
            const [moved] = tracks.splice(from, 1);
            tracks.splice(to, 0, moved!);
            return { ...p, tracks, updatedAt: Date.now() };
          }),
        })),

      isTrackInPlaylist: (playlistId, trackId) =>
        get().playlists.some((p) => p.id === playlistId && p.tracks.some((t) => t.id === trackId)),

      addRecent: (track) =>
        set((s) => ({
          recents: [{ track, at: Date.now() }, ...s.recents.filter((r) => r.track.id !== track.id)].slice(
            0,
            MAX_RECENTS,
          ),
        })),

      clearRecents: () => set({ recents: [] }),

      setTheme: (theme) => set({ theme }),
      setVolume: (volume) => set({ volume: Math.min(1, Math.max(0, volume)) }),
      setMuted: (muted) => set({ muted }),
      setShuffle: (shuffle) => set({ shuffle }),
      setRepeat: (repeat) => set({ repeat }),

      exportJson: () => {
        const { playlists } = get();
        return JSON.stringify(
          { app: 'musicbox', version: 1, exportedAt: new Date().toISOString(), playlists },
          null,
          2,
        );
      },

      importJson: (json) => {
        try {
          const data = JSON.parse(json) as { app?: string; playlists?: LocalPlaylist[] };
          if (data.app !== 'musicbox' || !Array.isArray(data.playlists)) {
            return { ok: false, message: '文件格式不正确（需要 MusicBox 导出的 JSON）', imported: 0 };
          }
          let imported = 0;
          const now = Date.now();
          const newPlaylists: LocalPlaylist[] = [];
          for (const p of data.playlists) {
            if (!p || typeof p.name !== 'string' || !Array.isArray(p.tracks)) continue;
            newPlaylists.push({
              id: newId(),
              name: p.name,
              tracks: p.tracks.filter((t) => t && typeof t.id === 'number' && typeof t.title === 'string'),
              createdAt: now,
              updatedAt: now,
            });
            imported += 1;
          }
          if (imported > 0) set((s) => ({ playlists: [...s.playlists, ...newPlaylists] }));
          return { ok: imported > 0, message: imported > 0 ? `已导入 ${imported} 个歌单` : '文件中没有歌单', imported };
        } catch {
          return { ok: false, message: 'JSON 解析失败', imported: 0 };
        }
      },
    }),
    {
      name: 'musicbox.local.v1',
      partialize: (s) => ({
        playlists: s.playlists,
        recents: s.recents,
        theme: s.theme,
        volume: s.volume,
        muted: s.muted,
        shuffle: s.shuffle,
        repeat: s.repeat,
      }),
    },
  ),
);