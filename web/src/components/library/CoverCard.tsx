/**
 * 封面卡片：专辑卡片 / 歌手卡片 / 歌单卡片 / 曲目横滑卡。
 * hover 出现悬浮播放按钮（Spotify 风格）。
 */
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Play } from 'lucide-react';
import { CoverImage, ArtistAvatar } from '../common/CoverImage';
import { publicApi } from '../../api';
import type { AlbumDto, ArtistDto, PlaylistDto, TrackDto } from '../../types';

interface CoverCardProps {
  title: string;
  subtitle?: string | null;
  coverSrc?: string | null;
  onClick: () => void;
  onPlay?: () => void;
  /** 圆形（歌手） */
  round?: boolean;
  badge?: ReactNode;
}

export function CoverCard({ title, subtitle, coverSrc, onClick, onPlay, round, badge }: CoverCardProps) {
  return (
    <div
      className={`cover-card ${round ? 'artist-card' : ''}`}
      onClick={onClick}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onClick();
      }}
    >
      <div className="cover-img-wrap">
        {round ? (
          <ArtistAvatar name={title} src={coverSrc} />
        ) : (
          <CoverImage src={coverSrc} alt={title} iconSize={34} />
        )}
        {badge}
        {onPlay ? (
          <button
            className="card-play-fab"
            aria-label={`播放 ${title}`}
            title={`播放 ${title}`}
            onClick={(e) => {
              e.stopPropagation();
              onPlay();
            }}
          >
            <Play size={19} fill="currentColor" />
          </button>
        ) : null}
      </div>
      <div>
        <div className="card-title">{title}</div>
        {subtitle ? <div className="card-sub">{subtitle}</div> : null}
      </div>
    </div>
  );
}

export function AlbumCard({ album }: { album: AlbumDto }) {
  const navigate = useNavigate();
  return (
    <CoverCard
      title={album.title}
      subtitle={album.artistName ?? '未知歌手'}
      coverSrc={album.hasCover ? publicApi.coverAlbumUrl(album.id) : null}
      onClick={() => navigate(`/albums/${album.id}`)}
    />
  );
}

export function ArtistCard({ artist }: { artist: ArtistDto }) {
  const navigate = useNavigate();
  return (
    <CoverCard
      round
      title={artist.name}
      subtitle={`${artist.albumCount} 张专辑 · ${artist.trackCount} 首`}
      coverSrc={null}
      onClick={() => navigate(`/artists/${artist.id}`)}
    />
  );
}

export function PlaylistCard({
  playlist,
  onClick,
  onPlay,
}: {
  playlist: PlaylistDto;
  onClick: () => void;
  onPlay?: () => void;
}) {
  return (
    <CoverCard
      title={playlist.title}
      subtitle={playlist.description ?? `${playlist.trackCount} 首曲目`}
      coverSrc={playlist.hasCover ? `/api/public/playlist-cover/${playlist.id}` : null}
      onClick={onClick}
      onPlay={onPlay}
    />
  );
}

/** 首页"最近播放"横滑卡：曲目卡 */
export function RecentTrackCard({ track, onPlay }: { track: TrackDto; onPlay: () => void }) {
  return (
    <div style={{ width: 150 }}>
      <CoverCard
        title={track.title}
        subtitle={track.artistName ?? '未知歌手'}
        coverSrc={track.hasCover ? publicApi.coverTrackUrl(track.id) : null}
        onClick={onPlay}
        onPlay={onPlay}
      />
    </div>
  );
}

/** 小尺寸元信息行（专辑详情页用） */
export function MetaLine({ items }: { items: Array<string | number | null | undefined> }) {
  const parts = items.filter((x) => x !== null && x !== undefined && x !== '');
  return <span className="text-sub" style={{ fontSize: 13 }}>{parts.join(' · ')}</span>;
}