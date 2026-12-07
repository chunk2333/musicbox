/**
 * 首页（设计文档 §6.5）：最近播放（本地）| 共享歌单 | 最近添加。
 */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Music, Clock, Upload } from 'lucide-react';
import { publicApi } from '../api';
import type { AlbumDto, PlaylistDto, TrackDto } from '../types';
import { useLocalStore } from '../state/local';
import { usePlayerStore } from '../state/player';
import { AlbumCard, PlaylistCard, RecentTrackCard } from '../components/library/CoverCard';
import { EmptyState } from '../components/common/EmptyState';

function greeting(): string {
  const h = new Date().getHours();
  if (h < 6) return '夜深了';
  if (h < 12) return '早上好';
  if (h < 18) return '下午好';
  return '晚上好';
}

export function HomePage() {
  const navigate = useNavigate();
  const recents = useLocalStore((s) => s.recents);
  const playQueue = usePlayerStore((s) => s.playQueue);

  const [recentAlbums, setRecentAlbums] = useState<AlbumDto[]>([]);
  const [sharedPlaylists, setSharedPlaylists] = useState<PlaylistDto[]>([]);
  const [totalTracks, setTotalTracks] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      publicApi.albums({ sort: 'created', order: 'desc', limit: 12 }),
      publicApi.playlists(),
      publicApi.tracks({ limit: 1 }),
    ])
      .then(([albums, playlists, tracks]) => {
        if (cancelled) return;
        setRecentAlbums(albums.items);
        setSharedPlaylists(playlists.items);
        setTotalTracks(tracks.total);
        setError(null);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) {
    return (
      <div className="loading-block">
        <div className="spinner" />
      </div>
    );
  }
  if (error) {
    return <div className="error-block">加载失败：{error}</div>;
  }

  if (totalTracks === 0) {
    return (
      <EmptyState
        icon={<Music size={44} />}
        title="曲库还是空的"
        description="音乐尚未入库。管理员可在后台上传音乐或配置目录扫描导入；导入后这里会出现你的曲库。"
        action={
          <button className="btn btn-primary" onClick={() => navigate('/admin/upload')}>
            <Upload size={16} /> 前往管理后台
          </button>
        }
      />
    );
  }

  const recentTracks: TrackDto[] = recents.map((r) => r.track);

  return (
    <div>
      <h1 className="page-title">{greeting()}，欢迎回到 MusicBox</h1>
      <p className="page-subtitle">
        共 {totalTracks} 首曲目 · {recentAlbums.length > 0 ? `${recentAlbums.length} 张最近添加的专辑` : '你的私人曲库'}
      </p>

      {recentTracks.length > 0 ? (
        <section className="section">
          <div className="section-header">
            <h2 className="section-title">
              <Clock size={17} style={{ verticalAlign: -3, marginRight: 8 }} />
              最近播放
            </h2>
            <span className="text-dim" style={{ fontSize: 12 }}>
              记录保存在本设备浏览器
            </span>
          </div>
          <div className="hscroll">
            {recentTracks.map((t) => (
              <RecentTrackCard
                key={t.id}
                track={t}
                onPlay={() => playQueue(recentTracks, recentTracks.findIndex((x) => x.id === t.id))}
              />
            ))}
          </div>
        </section>
      ) : null}

      {sharedPlaylists.length > 0 ? (
        <section className="section">
          <div className="section-header">
            <h2 className="section-title">共享歌单</h2>
            <button className="section-link" onClick={() => navigate('/playlists')}>
              查看全部
            </button>
          </div>
          <div className="hscroll">
            {sharedPlaylists.map((p) => (
              <div key={p.id} style={{ width: 170 }}>
                <PlaylistCard playlist={p} onClick={() => navigate(`/playlists/${p.id}`)} />
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {recentAlbums.length > 0 ? (
        <section className="section">
          <div className="section-header">
            <h2 className="section-title">最近添加</h2>
            <button className="section-link" onClick={() => navigate('/albums')}>
              全部专辑
            </button>
          </div>
          <div className="card-grid">
            {recentAlbums.map((a) => (
              <AlbumCard key={a.id} album={a} />
            ))}
          </div>
        </section>
      ) : null}

      {recentTracks.length === 0 && sharedPlaylists.length === 0 && recentAlbums.length > 0 ? (
        <p className="text-dim" style={{ fontSize: 12.5 }}>
          提示：播放记录与个人歌单只保存在本设备浏览器中，不会上传服务器。
        </p>
      ) : null}
    </div>
  );
}