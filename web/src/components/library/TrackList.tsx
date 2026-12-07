/**
 * 曲目列表：可复用的表格组件（前台各处 + 歌单详情）。
 * - 行点击 = 从该曲开始播放整个列表
 * - 行操作：下一首播放、添加到歌单、（可选）移除/排序
 * - 文件缺失/不可播放的曲目禁用并提示
 */
import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Play, ListPlus, ListMusic, ArrowUp, ArrowDown, Trash2, AlertCircle } from 'lucide-react';
import type { TrackDto } from '../../types';
import { formatDuration } from '../../lib/format';
import { CoverImage } from '../common/CoverImage';
import { AddToPlaylistModal } from '../common/AddToPlaylistModal';
import { usePlayerStore } from '../../state/player';
import { useToastStore } from '../../state/toast';
import { publicApi } from '../../api';

interface TrackListProps {
  tracks: TrackDto[];
  /** 是否显示表头（含可排序列） */
  showHeader?: boolean;
  sort?: { key: string; order: 'asc' | 'desc' };
  onSortChange?: (key: string) => void;
  /** 每行额外操作按钮（如管理端"编辑"） */
  renderExtraActions?: (track: TrackDto) => ReactNode;
  /** 本地歌单模式：支持移除与排序 */
  localPlaylistId?: string;
  onRemoveFromPlaylist?: (trackId: number) => void;
  onMoveInPlaylist?: (from: number, to: number) => void;
  /** 显示序号列内容（歌单位置号等） */
  indexOffset?: number;
  emptyHint?: string;
}

export function TrackList({
  tracks,
  showHeader = true,
  sort,
  onSortChange,
  renderExtraActions,
  localPlaylistId,
  onRemoveFromPlaylist,
  onMoveInPlaylist,
  indexOffset = 0,
  emptyHint,
}: TrackListProps) {
  const [addToOpen, setAddToOpen] = useState(false);
  const [addToTracks, setAddToTracks] = useState<TrackDto[]>([]);
  const navigate = useNavigate();
  const playQueue = usePlayerStore((s) => s.playQueue);
  const enqueueNext = usePlayerStore((s) => s.enqueueNext);
  const currentIndex = usePlayerStore((s) => s.currentIndex);
  const queue = usePlayerStore((s) => s.queue);
  const playing = usePlayerStore((s) => s.playing);
  const pushToast = useToastStore((s) => s.push);

  const playFrom = (index: number) => {
    const track = tracks[index];
    if (!track) return;
    if (track.playStatus === 'missing_file') {
      pushToast('error', `「${track.title}」的文件缺失，无法播放`);
      return;
    }
    playQueue(tracks, index);
  };

  const openAdd = (track: TrackDto) => {
    setAddToTracks([track]);
    setAddToOpen(true);
  };

  const sortIcon = (key: string) => {
    if (!sort || sort.key !== key) return null;
    return <span style={{ fontSize: 10 }}>{sort.order === 'asc' ? '▲' : '▼'}</span>;
  };

  if (tracks.length === 0) {
    return (
      <div className="text-dim" style={{ padding: '24px 12px', fontSize: 13.5 }}>
        {emptyHint ?? '暂无曲目'}
      </div>
    );
  }

  // 当前队列中正在播放的曲目 id（用于高亮）
  const currentQueueTrackId = currentIndex >= 0 ? queue[currentIndex]?.id : -1;

  return (
    <div className="track-list">
      {showHeader ? (
        <div className="track-list-header">
          <span className="th-index">#</span>
          <span
            className={`sortable ${onSortChange ? '' : ''}`}
            onClick={() => onSortChange?.('title')}
            role={onSortChange ? 'button' : undefined}
          >
            标题 {sortIcon('title')}
          </span>
          <span className="sortable th-artist" onClick={() => onSortChange?.('artist')} role={onSortChange ? 'button' : undefined}>
            歌手 {sortIcon('artist')}
          </span>
          <span className="sortable th-album" onClick={() => onSortChange?.('album')} role={onSortChange ? 'button' : undefined}>
            专辑 {sortIcon('album')}
          </span>
          <span className="sortable th-duration th-right" onClick={() => onSortChange?.('duration')} role={onSortChange ? 'button' : undefined}>
            时长 {sortIcon('duration')}
          </span>
          <span className="th-actions th-right">操作</span>
        </div>
      ) : null}

      {tracks.map((track, index) => {
        const disabled = track.playStatus === 'missing_file';
        const isCurrent = currentQueueTrackId === track.id;
        return (
          <div
            key={`${track.id}-${index}`}
            className={`track-row ${isCurrent && playing ? 'playing' : ''} ${disabled ? 'disabled' : ''}`}
            onClick={() => !disabled && playFrom(index)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !disabled) playFrom(index);
            }}
            title={disabled ? '此曲目的文件缺失' : undefined}
          >
            <span className="t-index">
              <span className="idx-num">
                {disabled ? <AlertCircle size={14} className="text-error" /> : index + 1 + indexOffset}
              </span>
              {!disabled ? (
                <span className="idx-play">
                  <Play size={14} fill="currentColor" />
                </span>
              ) : null}
            </span>

            <span className="t-main">
              <span className="t-cover">
                <CoverImage
                  src={track.hasCover ? publicApi.coverTrackUrl(track.id) : null}
                  alt={track.title}
                  iconSize={16}
                />
              </span>
              <span className="t-titles">
                <span className="t-title">{track.title}</span>
                <br />
                <span className="t-artist" onClick={(e) => {
                  e.stopPropagation();
                  if (track.artistId) navigate(`/artists/${track.artistId}`);
                }}>
                  {track.artistName ?? '未知歌手'}
                </span>
              </span>
            </span>

            <span className="t-album">
              {track.albumTitle ? (
                <span
                  onClick={(e) => {
                    e.stopPropagation();
                    if (track.albumId) navigate(`/albums/${track.albumId}`);
                  }}
                >
                  {track.albumTitle}
                </span>
              ) : (
                <span className="text-dim">未知专辑</span>
              )}
            </span>

            <span className="t-duration">{formatDuration(track.durationMs)}</span>

            <span className="t-actions" onClick={(e) => e.stopPropagation()}>
              {!disabled ? (
                <button
                  className="icon-btn"
                  title="下一首播放"
                  aria-label={`将 ${track.title} 插入下一首播放`}
                  onClick={() => {
                    enqueueNext(track);
                    pushToast('success', `「${track.title}」已插入下一首播放`);
                  }}
                >
                  <ListPlus size={16} />
                </button>
              ) : null}
              <button
                className="icon-btn"
                title="添加到歌单"
                aria-label={`将 ${track.title} 添加到歌单`}
                onClick={() => openAdd(track)}
              >
                <ListMusic size={16} />
              </button>
              {localPlaylistId && onRemoveFromPlaylist ? (
                <>
                  <button
                    className="icon-btn"
                    title="上移"
                    aria-label="上移"
                    disabled={index === 0}
                    onClick={() => onMoveInPlaylist?.(index, index - 1)}
                  >
                    <ArrowUp size={15} />
                  </button>
                  <button
                    className="icon-btn"
                    title="下移"
                    aria-label="下移"
                    disabled={index === tracks.length - 1}
                    onClick={() => onMoveInPlaylist?.(index, index + 1)}
                  >
                    <ArrowDown size={15} />
                  </button>
                  <button
                    className="icon-btn"
                    title="从歌单移除"
                    aria-label="从歌单移除"
                    onClick={() => onRemoveFromPlaylist(track.id)}
                  >
                    <Trash2 size={15} />
                  </button>
                </>
              ) : null}
              {renderExtraActions?.(track)}
            </span>
          </div>
        );
      })}

      <AddToPlaylistModal open={addToOpen} tracks={addToTracks} onClose={() => setAddToOpen(false)} />
    </div>
  );
}