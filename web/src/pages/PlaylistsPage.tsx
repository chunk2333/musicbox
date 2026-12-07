/**
 * 歌单页：共享歌单（服务器端）+ 我的歌单（浏览器本地，§6.3）。
 * 共享歌单可"复制为我的歌单"。
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Library, Copy, Plus, HardDriveDownload } from 'lucide-react';
import { publicApi } from '../api';
import type { PlaylistDto } from '../types';
import { useLocalStore } from '../state/local';
import { usePlayerStore } from '../state/player';
import { useToastStore } from '../state/toast';
import { PlaylistCard } from '../components/library/CoverCard';
import { CoverImage } from '../components/common/CoverImage';
import { EmptyState } from '../components/common/EmptyState';

export function PlaylistsPage() {
  const navigate = useNavigate();
  const [shared, setShared] = useState<PlaylistDto[]>([]);
  const [loading, setLoading] = useState(true);
  const localPlaylists = useLocalStore((s) => s.playlists);
  const createPlaylist = useLocalStore((s) => s.createPlaylist);
  const addToPlaylist = useLocalStore((s) => s.addToPlaylist);
  const pushToast = useToastStore((s) => s.push);
  const playQueue = usePlayerStore((s) => s.playQueue);

  const loadShared = useCallback(() => {
    publicApi
      .playlists()
      .then((res) => setShared(res.items))
      .catch(() => setShared([]))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    loadShared();
  }, [loadShared]);

  const copySharedToLocal = async (playlist: PlaylistDto) => {
    try {
      const res = await publicApi.playlist(playlist.id);
      const id = createPlaylist(playlist.title);
      addToPlaylist(id, res.tracks.map((t) => ({ ...t })));
      pushToast('success', `已复制「${playlist.title}」到我的歌单`);
      navigate(`/playlists/${id}`);
    } catch (err) {
      pushToast('error', `复制失败：${(err as Error).message}`);
    }
  };

  const playShared = async (playlist: PlaylistDto) => {
    try {
      const res = await publicApi.playlist(playlist.id);
      const playable = res.tracks.map((t) => ({ ...t }));
      if (playable.length === 0) {
        pushToast('info', '这个歌单还没有曲目');
        return;
      }
      playQueue(playable, 0);
    } catch (err) {
      pushToast('error', `播放失败：${(err as Error).message}`);
    }
  };

  return (
    <div>
      <h1 className="page-title">歌单</h1>
      <p className="page-subtitle">共享歌单由管理员维护；我的歌单保存在本设备浏览器中</p>

      {loading ? (
        <div className="loading-block">
          <div className="spinner" />
        </div>
      ) : (
        <>
          <section className="section">
            <div className="section-header">
              <h2 className="section-title">共享歌单（{shared.length}）</h2>
            </div>
            {shared.length === 0 ? (
              <EmptyState
                icon={<Library size={40} />}
                title="还没有共享歌单"
                description="管理员可以在后台创建共享歌单。"
              />
            ) : (
              <div className="card-grid">
                {shared.map((p) => (
                  <div key={p.id} style={{ position: 'relative' }}>
                    <PlaylistCard playlist={p} onClick={() => navigate(`/playlists/${p.id}`)} onPlay={() => playShared(p)} />
                    <button
                      className="btn btn-sm btn-ghost"
                      style={{ marginTop: 8, width: '100%' }}
                      onClick={() => copySharedToLocal(p)}
                      title="复制到本地歌单（可自由编辑）"
                    >
                      <Copy size={13} /> 复制为我的歌单
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="section">
            <div className="section-header">
              <h2 className="section-title">我的歌单（{localPlaylists.length}）</h2>
              <button
                className="section-link"
                onClick={() => {
                  const id = createPlaylist(`新歌单 ${localPlaylists.length + 1}`);
                  navigate(`/playlists/${id}`);
                }}
              >
                <Plus size={13} style={{ verticalAlign: -2 }} /> 新建
              </button>
            </div>
            {localPlaylists.length === 0 ? (
              <EmptyState
                icon={<HardDriveDownload size={40} />}
                title="还没有本地歌单"
                description="在任意歌曲/专辑上点「添加到歌单」即可创建。歌单只保存在本设备浏览器中，可在歌单详情页导出 JSON 备份。"
              />
            ) : (
              <div className="card-grid">
                {localPlaylists.map((p) => (
                  <div
                    key={p.id}
                    className="cover-card"
                    onClick={() => navigate(`/playlists/${p.id}`)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') navigate(`/playlists/${p.id}`);
                    }}
                  >
                    <div className="cover-img-wrap">
                      {p.tracks[0]?.hasCover ? (
                        <CoverImage
                          src={publicApi.coverTrackUrl(p.tracks[0]!.id)}
                          alt={p.name}
                          iconSize={30}
                        />
                      ) : (
                        <div className="cover-placeholder">
                          <Library size={34} />
                        </div>
                      )}
                    </div>
                    <div>
                      <div className="card-title">{p.name}</div>
                      <div className="card-sub">{p.tracks.length} 首 · 本设备</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}