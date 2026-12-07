/**
 * 专辑详情页：封面、曲目列表、播放全部/随机、添加到歌单。
 */
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Play, Shuffle, ListMusic, Disc3 } from 'lucide-react';
import { publicApi } from '../api';
import type { AlbumDto, TrackDto } from '../types';
import { usePlayerStore } from '../state/player';
import { TrackList } from '../components/library/TrackList';
import { CoverImage } from '../components/common/CoverImage';
import { AddToPlaylistModal } from '../components/common/AddToPlaylistModal';
import { EmptyState } from '../components/common/EmptyState';
import { formatDuration, formatTotalDuration } from '../lib/format';

export function AlbumDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const albumId = Number(id);
  const playQueue = usePlayerStore((s) => s.playQueue);

  const [album, setAlbum] = useState<AlbumDto | null>(null);
  const [tracks, setTracks] = useState<TrackDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);

  useEffect(() => {
    if (!Number.isInteger(albumId) || albumId <= 0) {
      setError('无效的专辑');
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    publicApi
      .album(albumId)
      .then((res) => {
        if (cancelled) return;
        setAlbum(res.album);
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
  }, [albumId]);

  if (loading) {
    return (
      <div className="loading-block">
        <div className="spinner" />
      </div>
    );
  }
  if (error || !album) {
    return (
      <EmptyState
        icon={<Disc3 size={44} />}
        title="专辑不存在"
        description={error ?? undefined}
        action={
          <button className="btn btn-ghost" onClick={() => navigate('/albums')}>
            返回专辑列表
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
      {/* 头部 */}
      <div className="row" style={{ alignItems: 'flex-end', gap: 24, marginBottom: 28, flexWrap: 'wrap' }}>
        <div
          style={{
            width: 200,
            height: 200,
            borderRadius: 'var(--radius-lg)',
            overflow: 'hidden',
            boxShadow: 'var(--shadow)',
            flexShrink: 0,
          }}
        >
          <CoverImage src={album.hasCover ? publicApi.coverAlbumUrl(album.id) : null} alt={album.title} iconSize={48} />
        </div>
        <div style={{ minWidth: 0 }}>
          <div className="text-dim" style={{ fontSize: 12, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase' }}>
            专辑
          </div>
          <h1 style={{ fontSize: 34, fontWeight: 800, margin: '6px 0 10px', lineHeight: 1.15 }}>{album.title}</h1>
          <div className="text-sub" style={{ fontSize: 13.5 }}>
            {album.artistName ? (
              <span
                style={{ cursor: 'pointer', fontWeight: 600, color: 'var(--text)' }}
                onClick={() => album.artistId && navigate(`/artists/${album.artistId}`)}
              >
                {album.artistName}
              </span>
            ) : (
              '未知歌手'
            )}
            {album.year ? ` · ${album.year}` : ''} · {album.trackCount} 首曲目 ·{' '}
            {formatTotalDuration(album.totalDurationMs)}
          </div>
          <div className="row mt-2" style={{ flexWrap: 'wrap' }}>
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
            <button className="btn btn-ghost btn-lg" onClick={() => setAddOpen(true)} disabled={tracks.length === 0}>
              <ListMusic size={17} /> 添加全部到歌单
            </button>
          </div>
        </div>
      </div>

      {/* 曲目 */}
      <TrackList
        tracks={tracks}
        showHeader={false}
        emptyHint="这张专辑还没有曲目"
      />

      <AddToPlaylistModal open={addOpen} tracks={tracks} onClose={() => setAddOpen(false)} />

      <p className="text-dim mt-3" style={{ fontSize: 12 }}>
        总时长 {formatTotalDuration(tracks.reduce((sum, t) => sum + (t.durationMs ?? 0), 0))} · 单首平均{' '}
        {formatDuration(
          tracks.length
            ? tracks.reduce((sum, t) => sum + (t.durationMs ?? 0), 0) / tracks.length
            : null,
        )}
      </p>
    </div>
  );
}