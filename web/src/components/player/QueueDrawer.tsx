/**
 * 播放队列抽屉（设计文档 §6.3）：查看/手动调整/移除队列。
 * 桌面右侧抽屉；移动端全宽。
 */
import { X, Trash2, ArrowUp, ArrowDown, ListOrdered } from 'lucide-react';
import { usePlayerStore } from '../../state/player';
import { CoverImage } from '../common/CoverImage';
import { publicApi } from '../../api';
import { EmptyState } from '../common/EmptyState';

export function QueueDrawer() {
  const queueOpen = usePlayerStore((s) => s.queueOpen);
  const setQueueOpen = usePlayerStore((s) => s.setQueueOpen);
  const queue = usePlayerStore((s) => s.queue);
  const currentIndex = usePlayerStore((s) => s.currentIndex);
  const playing = usePlayerStore((s) => s.playing);
  const playIndex = usePlayerStore((s) => s.playIndex);
  const removeFromQueue = usePlayerStore((s) => s.removeFromQueue);
  const moveInQueue = usePlayerStore((s) => s.moveInQueue);
  const clearQueue = usePlayerStore((s) => s.clearQueue);

  if (!queueOpen) return null;

  const current = currentIndex >= 0 ? queue[currentIndex] : null;

  return (
    <>
      {/* 点击空白处关闭（z 低于播放底栏 500：队列打开时播放控制仍可操作） */}
      <div
        style={{ position: 'fixed', inset: 0, zIndex: 400 }}
        onClick={() => setQueueOpen(false)}
        aria-hidden="true"
      />
      <aside className="queue-drawer" aria-label="播放队列">
        <div className="queue-header">
          <h3>
            <ListOrdered size={17} style={{ verticalAlign: -3, marginRight: 8 }} />
            播放队列
          </h3>
          <div className="row">
            <button
              className="btn btn-sm btn-ghost"
              onClick={clearQueue}
              disabled={queue.length <= 1}
              title="清空队列（保留正在播放）"
            >
              <Trash2 size={14} /> 清空
            </button>
            <button className="icon-btn" onClick={() => setQueueOpen(false)} aria-label="关闭队列" title="关闭">
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="queue-list">
          {queue.length === 0 ? (
            <EmptyState
              icon={<ListOrdered size={36} />}
              title="队列为空"
              description="点击歌曲开始播放，或使用「下一首播放」插队。"
            />
          ) : (
            <>
              {current ? (
                <>
                  <div className="queue-section-label">正在播放</div>
                  <QueueItem
                    index={currentIndex}
                    isCurrent
                    isPlaying={playing}
                    onPlay={() => playIndex(currentIndex)}
                    onRemove={() => removeFromQueue(currentIndex)}
                    onMoveUp={null}
                    onMoveDown={null}
                  />
                </>
              ) : null}
              <div className="queue-section-label">接下来（{Math.max(0, queue.length - 1)}）</div>
              {queue.length <= 1 ? (
                <div className="text-dim" style={{ padding: '10px 8px', fontSize: 13 }}>
                  没有更多曲目了
                </div>
              ) : (
                queue.map((track, i) => {
                  if (i === currentIndex) return null;
                  return (
                    <QueueItem
                      key={`${track.id}-${i}`}
                      index={i}
                      isCurrent={false}
                      isPlaying={false}
                      onPlay={() => playIndex(i)}
                      onRemove={() => removeFromQueue(i)}
                      onMoveUp={i > 0 ? () => moveInQueue(i, i - 1) : null}
                      onMoveDown={i < queue.length - 1 ? () => moveInQueue(i, i + 1) : null}
                    />
                  );
                })
              )}
            </>
          )}
        </div>
      </aside>
    </>
  );
}

function QueueItem({
  index,
  isCurrent,
  isPlaying,
  onPlay,
  onRemove,
  onMoveUp,
  onMoveDown,
}: {
  index: number;
  isCurrent: boolean;
  isPlaying: boolean;
  onPlay: () => void;
  onRemove: () => void;
  onMoveUp: (() => void) | null;
  onMoveDown: (() => void) | null;
}) {
  const queue = usePlayerStore((s) => s.queue);
  const track = queue[index];
  if (!track) return null;

  return (
    <div className={`queue-item ${isCurrent ? 'current' : ''}`} onClick={onPlay} role="button" tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter') onPlay(); }}>
      <div className="q-cover">
        <CoverImage src={track.hasCover ? publicApi.coverTrackUrl(track.id) : null} alt={track.title} iconSize={16} />
      </div>
      <div className="q-titles">
        <div className="q-title">{track.title}</div>
        <div className="q-artist">
          {track.artistName ?? '未知歌手'}
          {isCurrent && isPlaying ? ' · 播放中' : ''}
        </div>
      </div>
      <div className="q-actions" onClick={(e) => e.stopPropagation()}>
        {onMoveUp ? (
          <button className="icon-btn" onClick={onMoveUp} title="上移" aria-label="上移">
            <ArrowUp size={14} />
          </button>
        ) : null}
        {onMoveDown ? (
          <button className="icon-btn" onClick={onMoveDown} title="下移" aria-label="下移">
            <ArrowDown size={14} />
          </button>
        ) : null}
        <button className="icon-btn" onClick={onRemove} title="从队列移除" aria-label="从队列移除">
          <X size={15} />
        </button>
      </div>
    </div>
  );
}