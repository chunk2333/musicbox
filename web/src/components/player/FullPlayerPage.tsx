/**
 * 全屏播放页（设计文档 §6.3：播放页展开 + 歌词滚动）。
 * - 背景 = 当前曲目封面模糊放大
 * - 同步歌词：当前行高亮 + 自动滚动 + 点击行跳转
 * - 无歌词时显示大封面（设计约定）
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ChevronDown,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Shuffle,
  Repeat,
  Repeat1,
  ListOrdered,
  Music,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { usePlayerStore } from '../../state/player';
import { useLocalStore } from '../../state/local';
import { publicApi } from '../../api';
import { parseLrc, currentLineIndex } from '../../lib/lrc';
import { seekAudio } from '../../audio/engine';
import { CoverImage } from '../common/CoverImage';
import { Slider } from './Slider';
import { formatTime, qualityLabel } from '../../lib/format';

export function FullPlayerPage() {
  const navigate = useNavigate();
  const queue = usePlayerStore((s) => s.queue);
  const currentIndex = usePlayerStore((s) => s.currentIndex);
  const playing = usePlayerStore((s) => s.playing);
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const shuffle = usePlayerStore((s) => s.shuffle);
  const repeat = usePlayerStore((s) => s.repeat);
  const toggle = usePlayerStore((s) => s.toggle);
  const next = usePlayerStore((s) => s.next);
  const prev = usePlayerStore((s) => s.prev);
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle);
  const cycleRepeat = usePlayerStore((s) => s.cycleRepeat);
  const setQueueOpen = usePlayerStore((s) => s.setQueueOpen);
  const queueOpen = usePlayerStore((s) => s.queueOpen);

  const volume = useLocalStore((s) => s.volume);
  const muted = useLocalStore((s) => s.muted);
  const setVolume = useLocalStore((s) => s.setVolume);
  const setMuted = useLocalStore((s) => s.setMuted);

  const current = currentIndex >= 0 ? queue[currentIndex] : null;

  // 歌词加载（仅当曲目声明有歌词时才请求，避免无谓 404）
  const [lyricsContent, setLyricsContent] = useState<string | null>(null);
  useEffect(() => {
    setLyricsContent(null);
    if (!current || !current.hasLyrics) return;
    let cancelled = false;
    publicApi
      .lyrics(current.id)
      .then((res) => {
        if (!cancelled) setLyricsContent(res.content);
      })
      .catch(() => {
        if (!cancelled) setLyricsContent(null);
      });
    return () => {
      cancelled = true;
    };
  }, [current?.id, current?.hasLyrics]);

  const parsed = useMemo(() => parseLrc(lyricsContent), [lyricsContent]);
  const activeIndex = useMemo(
    () => (parsed.synced ? currentLineIndex(parsed.lines, currentTime) : -1),
    [parsed, currentTime],
  );

  // 自动滚动到当前行
  const lyricsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (activeIndex < 0 || !lyricsRef.current) return;
    const el = lyricsRef.current.querySelector<HTMLElement>(`[data-line="${activeIndex}"]`);
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [activeIndex]);

  const progress = duration > 0 ? currentTime / duration : 0;
  const VolumeIcon = muted || volume === 0 ? VolumeX : Volume2;

  // 退出过渡：先播放收起动画，再真正离开路由
  const [leaving, setLeaving] = useState(false);
  const leavingTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (leavingTimer.current !== null) window.clearTimeout(leavingTimer.current);
    },
    [],
  );
  const close = () => {
    if (leaving) return;
    setLeaving(true);
    leavingTimer.current = window.setTimeout(() => navigate(-1), 240);
  };

  if (!current) {
    return (
      <div className={`full-player${leaving ? ' leaving' : ''}`}>
        <div className="fp-content">
          <div className="fp-topbar">
            <span className="fp-label">正在播放</span>
            <button className="icon-btn" onClick={close} aria-label="关闭播放页" title="关闭">
              <ChevronDown size={22} />
            </button>
          </div>
          <div className="fp-main" style={{ flexDirection: 'column' }}>
            <Music size={56} className="text-dim" />
            <p className="text-sub">当前没有正在播放的曲目</p>
            <button className="btn btn-primary" onClick={() => navigate('/')}>
              去挑一首歌
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`full-player${leaving ? ' leaving' : ''}`}>
      <div
        className="fp-bg"
        style={
          current.hasCover
            ? { backgroundImage: `url(${publicApi.coverTrackUrl(current.id)})` }
            : undefined
        }
        aria-hidden="true"
      />
      <div className="fp-content">
        <div className="fp-topbar">
          <span className="fp-label">正在播放 · 来自 {current.albumTitle ?? '未知专辑'}</span>
          <button className="icon-btn" onClick={close} aria-label="收起播放页" title="收起">
            <ChevronDown size={22} />
          </button>
        </div>

        <div className="fp-main">
          <div className="fp-art">
            <CoverImage
              src={current.hasCover ? publicApi.coverTrackUrl(current.id) : null}
              alt={current.title}
              iconSize={64}
            />
          </div>

          <div className="fp-lyrics" ref={lyricsRef}>
            {parsed.lines.length === 0 ? (
              <div className="fp-lyrics-empty">
                {current.hasLyrics ? '歌词加载中…' : '暂无歌词'}
                <br />
                <span style={{ fontSize: 12 }}>
                  {current.hasLyrics ? '' : '可由管理员在后台上传歌词'}
                </span>
              </div>
            ) : parsed.synced ? (
              parsed.lines.map((line, i) => (
                <div
                  key={i}
                  data-line={i}
                  className={`fp-lyric-line ${i === activeIndex ? 'active' : ''}`}
                  onClick={() => {
                    if (line.time !== null) seekAudio(line.time);
                  }}
                >
                  {line.text || '♪'}
                </div>
              ))
            ) : (
              parsed.lines.map((line, i) => (
                <div key={i} className="fp-lyric-line plain">
                  {line.text}
                </div>
              ))
            )}
          </div>
        </div>

        <div className="fp-controls">
          <div className="fp-title-row">
            <div style={{ minWidth: 0 }}>
              <div className="fp-title truncate">{current.title}</div>
              <div className="fp-artist truncate">
                {current.artistName ?? '未知歌手'}
                {current.albumYear ? ` · ${current.albumYear}` : ''}
              </div>
            </div>
            <div className="fp-quality" style={{ textAlign: 'right' }}>
              {qualityLabel(current.sampleRate, current.bitsPerSample)}
              {current.format === 'flac' ? ' · FLAC' : ' · MP3'}
              {current.hasLyrics ? ' · 歌词' : ''}
            </div>
          </div>

          <div className="pb-progress" style={{ maxWidth: '100%' }}>
            <span className="pb-time">{formatTime(currentTime)}</span>
            <Slider
              value={progress}
              disabled={duration <= 0}
              ariaLabel="播放进度"
              onChange={() => undefined}
              onCommit={(v) => {
                if (duration > 0) seekAudio(v * duration);
              }}
            />
            <span className="pb-time">{formatTime(duration)}</span>
          </div>

          <div className="pb-controls fp-row">
            <button
              className={`icon-btn lg ${shuffle ? 'active' : ''}`}
              onClick={toggleShuffle}
              title={shuffle ? '随机播放：开' : '随机播放：关'}
              aria-label="随机播放"
              aria-pressed={shuffle}
            >
              <Shuffle size={19} />
            </button>

            {/* 核心走带控件：上一首/播放/下一首 组成一个整体 */}
            <div className="transport-group" role="group" aria-label="播放控制">
              <button className="icon-btn lg" onClick={() => prev()} title="上一首" aria-label="上一首">
                <SkipBack size={24} fill="currentColor" />
              </button>
              <button
                className="pb-play-btn"
                style={{ width: 52, height: 52 }}
                onClick={() => toggle()}
                title={playing ? '暂停' : '播放'}
                aria-label={playing ? '暂停' : '播放'}
              >
                {playing ? (
                  <Pause size={24} fill="currentColor" />
                ) : (
                  <Play size={24} fill="currentColor" style={{ marginLeft: 3 }} />
                )}
              </button>
              <button className="icon-btn lg" onClick={() => next(false)} title="下一首" aria-label="下一首">
                <SkipForward size={24} fill="currentColor" />
              </button>
            </div>

            <button
              className={`icon-btn lg ${repeat !== 'off' ? 'active' : ''}`}
              onClick={cycleRepeat}
              title={repeat === 'off' ? '循环：关' : repeat === 'all' ? '列表循环' : '单曲循环'}
              aria-label="循环模式"
            >
              {repeat === 'one' ? <Repeat1 size={19} /> : <Repeat size={19} />}
            </button>
            <button
              className={`icon-btn lg ${queueOpen ? 'active' : ''}`}
              onClick={() => setQueueOpen(!queueOpen)}
              title="播放队列"
              aria-label="播放队列"
            >
              <ListOrdered size={19} />
            </button>
            <div className="volume-control">
              <button
                className="icon-btn"
                onClick={() => setMuted(!muted)}
                title={muted ? '取消静音' : '静音'}
                aria-label={muted ? '取消静音' : '静音'}
              >
                <VolumeIcon size={18} />
              </button>
              <Slider
                trackClassName="volume"
                value={muted ? 0 : volume}
                ariaLabel="音量"
                onChange={(v) => {
                  setVolume(v);
                  if (muted && v > 0) setMuted(false);
                }}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}