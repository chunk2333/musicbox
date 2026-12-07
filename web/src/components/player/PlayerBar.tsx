/**
 * 全局播放底栏（设计文档 §6.3）：
 * 播放/暂停、上一首/下一首、进度条（可拖动）、音量、随机、循环、队列、展开全屏。
 * 移动端为紧凑模式（CSS 控制），点标题/封面展开全屏播放页。
 */
import { useNavigate } from 'react-router-dom';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Shuffle,
  Repeat,
  Repeat1,
  ListOrdered,
  ChevronUp,
  Volume2,
  Volume1,
  VolumeX,
  Music,
} from 'lucide-react';
import { usePlayerStore } from '../../state/player';
import { useLocalStore } from '../../state/local';
import { CoverImage } from '../common/CoverImage';
import { Slider } from './Slider';
import { seekAudio, getAudio } from '../../audio/engine';
import { formatTime } from '../../lib/format';
import { publicApi } from '../../api';

export function PlayerBar() {
  const navigate = useNavigate();
  const queue = usePlayerStore((s) => s.queue);
  const currentIndex = usePlayerStore((s) => s.currentIndex);
  const playing = usePlayerStore((s) => s.playing);
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const shuffle = usePlayerStore((s) => s.shuffle);
  const repeat = usePlayerStore((s) => s.repeat);
  const queueOpen = usePlayerStore((s) => s.queueOpen);
  const toggle = usePlayerStore((s) => s.toggle);
  const next = usePlayerStore((s) => s.next);
  const prev = usePlayerStore((s) => s.prev);
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle);
  const cycleRepeat = usePlayerStore((s) => s.cycleRepeat);
  const setQueueOpen = usePlayerStore((s) => s.setQueueOpen);

  const volume = useLocalStore((s) => s.volume);
  const muted = useLocalStore((s) => s.muted);
  const setVolume = useLocalStore((s) => s.setVolume);
  const setMuted = useLocalStore((s) => s.setMuted);

  const current = currentIndex >= 0 ? queue[currentIndex] : null;
  const hasQueue = queue.length > 0 && current !== null;
  const progress = duration > 0 ? currentTime / duration : 0;

  const VolumeIcon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;

  return (
    <footer className="player-bar" aria-label="播放控制">
      {/* 左：当前曲目 */}
      <div className="pb-track">
        {hasQueue && current ? (
          <>
            <div
              className="pb-cover"
              onClick={() => navigate('/player')}
              title="打开播放页"
              role="button"
            >
              <CoverImage
                src={current.hasCover ? publicApi.coverTrackUrl(current.id) : null}
                alt={current.title}
                iconSize={20}
              />
            </div>
            <div className="pb-titles" onClick={() => navigate('/player')} role="button" title="打开播放页">
              <div className="pb-title">{current.title}</div>
              <div className="pb-artist">{current.artistName ?? '未知歌手'}</div>
            </div>
          </>
        ) : (
          <div className="pb-empty-hint">
            <Music size={18} style={{ verticalAlign: -4, marginRight: 6 }} />
            选择一首歌曲开始播放
          </div>
        )}
      </div>

      {/* 中：控制 + 进度 */}
      <div className="pb-center">
        <div className="pb-controls">
          <button
            className={`icon-btn pb-shuffle ${shuffle ? 'active' : ''}`}
            onClick={toggleShuffle}
            title={shuffle ? '随机播放：开' : '随机播放：关'}
            aria-label="随机播放"
            aria-pressed={shuffle}
          >
            <Shuffle size={16} />
          </button>
          <button
            className="icon-btn lg"
            onClick={() => prev()}
            disabled={!hasQueue}
            title="上一首"
            aria-label="上一首"
          >
            <SkipBack size={19} fill="currentColor" />
          </button>
          <button
            className="pb-play-btn"
            onClick={() => toggle()}
            disabled={!hasQueue}
            title={playing ? '暂停' : '播放'}
            aria-label={playing ? '暂停' : '播放'}
          >
            {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" style={{ marginLeft: 2 }} />}
          </button>
          <button
            className="icon-btn lg"
            onClick={() => next(false)}
            disabled={!hasQueue}
            title="下一首"
            aria-label="下一首"
          >
            <SkipForward size={19} fill="currentColor" />
          </button>
          <button
            className={`icon-btn pb-repeat ${repeat !== 'off' ? 'active' : ''}`}
            onClick={cycleRepeat}
            title={repeat === 'off' ? '循环：关' : repeat === 'all' ? '循环：列表循环' : '循环：单曲循环'}
            aria-label="循环模式"
          >
            {repeat === 'one' ? <Repeat1 size={16} /> : <Repeat size={16} />}
          </button>
        </div>

        <div className="pb-progress">
          <span className="pb-time">{formatTime(currentTime)}</span>
          <Slider
            value={progress}
            disabled={!hasQueue || duration <= 0}
            ariaLabel="播放进度"
            onChange={() => undefined}
            onCommit={(v) => {
              if (duration > 0) seekAudio(v * duration);
            }}
          />
          <span className="pb-time">{formatTime(duration)}</span>
        </div>
      </div>

      {/* 右：队列 + 音量 + 展开 */}
      <div className="pb-right">
        <div className="queue-btn-wrap">
          <button
            className={`icon-btn ${queueOpen ? 'active' : ''}`}
            onClick={() => setQueueOpen(!queueOpen)}
            title="播放队列"
            aria-label="播放队列"
          >
            <ListOrdered size={17} />
          </button>
          {queue.length > 1 ? <span className="queue-badge">{queue.length}</span> : null}
        </div>

        <div className="volume-control">
          <button
            className="icon-btn"
            onClick={() => setMuted(!muted)}
            title={muted ? '取消静音' : '静音'}
            aria-label={muted ? '取消静音' : '静音'}
          >
            <VolumeIcon size={17} />
          </button>
          <Slider
            trackClassName="volume"
            value={muted ? 0 : volume}
            ariaLabel="音量"
            onChange={(v) => {
              setVolume(v);
              if (muted && v > 0) setMuted(false);
              getAudio().volume = v;
            }}
          />
        </div>

        <button
          className="icon-btn"
          onClick={() => navigate('/player')}
          disabled={!hasQueue}
          title="展开播放页（歌词）"
          aria-label="展开播放页"
        >
          <ChevronUp size={19} />
        </button>
      </div>
    </footer>
  );
}