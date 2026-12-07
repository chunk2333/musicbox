/**
 * 歌手详情页：专辑网格 + 全部曲目（按曲目号排序）。
 */
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Play, Shuffle, Mic2 } from 'lucide-react';
import { publicApi } from '../api';
import type { AlbumDto, ArtistDto, TrackDto } from '../types';
import { usePlayerStore } from '../state/player';
import { ArtistAvatar } from '../components/common/CoverImage';
import { AlbumCard } from '../components/library/CoverCard';
import { TrackList } from '../components/library/TrackList';
import { EmptyState } from '../components/common/EmptyState';

export function ArtistDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const artistId = Number(id);
  const playQueue = usePlayerStore((s) => s.playQueue);

  const [artist, setArtist] = useState<ArtistDto | null>(null);
  const [albums, setAlbums] = useState<AlbumDto[]>([]);
  const [tracks, setTracks] = useState<TrackDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!Number.isInteger(artistId) || artistId <= 0) {
      setError('无效的歌手');
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    publicApi
      .artist(artistId)
      .then((res) => {
        if (cancelled) return;
        setArtist(res.artist);
        setAlbums(res.albums);
        setTracks(res.tracks);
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
  }, [artistId]);

  if (loading) {
    return (
      <div className="loading-block">
        <div className="spinner" />
      </div>
    );
  }
  if (error || !artist) {
    return (
      <EmptyState
        icon={<Mic2 size={44} />}
        title="歌手不存在"
        description={error ?? undefined}
        action={
          <button className="btn btn-ghost" onClick={() => navigate('/artists')}>
            返回歌手列表
          </button>
        }
      />
    );
  }

  const playable = tracks.filter((t) => t.playStatus !== 'missing_file');

  const shufflePlay = () => {
    if (playable.length === 0) return;
    const shuffled = [...playable];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
    }
    playQueue(shuffled, 0);
  };

  return (
    <div>
      <div className="row" style={{ alignItems: 'flex-end', gap: 24, marginBottom: 28, flexWrap: 'wrap' }}>
        <div style={{ width: 170, height: 170, borderRadius: '50%', overflow: 'hidden', boxShadow: 'var(--shadow)', flexShrink: 0 }}>
          <ArtistAvatar name={artist.name} src={null} />
        </div>
        <div style={{ minWidth: 0 }}>
          <div className="text-dim" style={{ fontSize: 12, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase' }}>
            歌手
          </div>
          <h1 style={{ fontSize: 34, fontWeight: 800, margin: '6px 0 10px', lineHeight: 1.15 }}>{artist.name}</h1>
          <div className="text-sub" style={{ fontSize: 13.5 }}>
            {artist.albumCount} 张专辑 · {artist.trackCount} 首曲目
          </div>
          <div className="row mt-2">
            <button
              className="btn btn-primary btn-lg"
              onClick={() => playable.length > 0 && playQueue(playable, 0)}
              disabled={playable.length === 0}
            >
              <Play size={18} fill="currentColor" /> 播放
            </button>
            <button className="btn btn-ghost btn-lg" onClick={shufflePlay} disabled={playable.length === 0}>
              <Shuffle size={17} /> 随机播放
            </button>
          </div>
        </div>
      </div>

      {albums.length > 0 ? (
        <section className="section">
          <div className="section-header">
            <h2 className="section-title">专辑</h2>
          </div>
          <div className="card-grid">
            {albums.map((a) => (
              <AlbumCard key={a.id} album={a} />
            ))}
          </div>
        </section>
      ) : null}

      <section className="section">
        <div className="section-header">
          <h2 className="section-title">全部曲目</h2>
        </div>
        <TrackList tracks={tracks} showHeader={false} emptyHint="这位歌手还没有曲目" />
      </section>
    </div>
  );
}