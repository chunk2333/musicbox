/**
 * 音频引擎：单例 <audio> 元素 + 与播放器 store 的双向绑定。
 * 流接口 /api/public/stream/:id 支持 Range，浏览器原生拖动进度。
 *
 * 换曲播放采用"loadedmetadata 后重试"模式：
 * play() 与 load() 并发会互相中断（AbortError），若在 catch 里直接置为暂停
 * 会形成"暂停死循环"。正确做法：换曲只 load()，元数据就绪后若意图为播放
 * 再 play()；play() 的 AbortError/Interrupted 类错误忽略（由后续事件重试），
 * 仅 NotAllowedError（自动播放策略）才回写暂停状态。
 */
import { useEffect } from 'react';
import { usePlayerStore } from '../state/player';
import { useLocalStore } from '../state/local';
import { publicApi } from '../api';
import { useToastStore } from '../state/toast';

let audioEl: HTMLAudioElement | null = null;

export function getAudio(): HTMLAudioElement {
  if (!audioEl) {
    audioEl = new Audio();
    audioEl.preload = 'metadata';
    // 挂载到 DOM：便于调试/测试查询（无 controls 的 audio 不可见）
    if (typeof document !== 'undefined' && !audioEl.isConnected) {
      document.body.appendChild(audioEl);
    }
  }
  return audioEl;
}

/** 在 App 根部挂载一次：驱动 audio 与 store 同步 */
export function useAudioEngine(): void {
  useEffect(() => {
    const audio = getAudio();
    const store = usePlayerStore;

    const syncTime = () => {
      store
        .getState()
        .tick(audio.currentTime, Number.isFinite(audio.duration) ? audio.duration : 0);
    };

    /** 意图播放且当前暂停 → 尝试播放 */
    const tryPlay = () => {
      const state = store.getState();
      const track = state.currentIndex >= 0 ? state.queue[state.currentIndex] : null;
      if (!state.playing || !track) return;
      const p = audio.play();
      if (p) {
        p.catch((err: unknown) => {
          const name = (err as { name?: string })?.name;
          if (name === 'NotAllowedError') {
            // 自动播放策略拦截：回写暂停，等用户手势
            usePlayerStore.setState({ playing: false });
            return;
          }
          // AbortError / Interrupted 等：换曲时序造成，忽略（loadedmetadata/statechange 会重试）
        });
      }
    };

    const onTimeUpdate = syncTime;
    const onLoadedMeta = () => {
      syncTime();
      // 新 src 元数据就绪：若意图播放且仍暂停 → 恢复播放（换曲后 play 的重试点）
      const state = store.getState();
      if (state.playing && audio.paused) tryPlay();
    };
    const onCanPlay = () => {
      const state = store.getState();
      if (state.playing && audio.paused) tryPlay();
    };
    const onEnded = () => store.getState().onEnded();
    const onError = () => {
      const state = store.getState();
      const track = state.current();
      if (!track) return;
      if (track.playStatus === 'missing_file') {
        useToastStore.getState().push('error', '此曲目的文件缺失，无法播放');
      } else {
        useToastStore.getState().push('error', `播放失败：${track.title}（已尝试跳过）`);
      }
      state.onError();
    };

    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('loadedmetadata', onLoadedMeta);
    audio.addEventListener('canplay', onCanPlay);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);

    // store → audio
    let lastTrackId = -1;
    let lastPlaying = false;
    const unsub = store.subscribe((state, prev) => {
      const track = state.currentIndex >= 0 ? state.queue[state.currentIndex] : null;
      const trackId = track?.id ?? -1;

      // 换曲 → 设置 src 并 load；播放交由 loadedmetadata/canplay 重试点触发
      if (trackId !== lastTrackId) {
        lastTrackId = trackId;
        if (track) {
          audio.src = publicApi.streamUrl(track.id);
          audio.load();
        } else {
          audio.removeAttribute('src');
          audio.load();
        }
      }

      // 播放/暂停意图变化
      if (state.playing !== lastPlaying) {
        lastPlaying = state.playing;
        if (state.playing) {
          if (audio.paused) tryPlay();
        } else {
          audio.pause();
        }
      }

      // 音量/静音（本地偏好变化时同步）
      if (state !== prev) {
        const local = useLocalStore.getState();
        audio.volume = local.muted ? 0 : local.volume;
        audio.muted = local.muted;
      }
    });

    // 初始音量
    const local0 = useLocalStore.getState();
    audio.volume = local0.muted ? 0 : local0.volume;
    audio.muted = local0.muted;

    // 本地音量变化 → audio
    const unsubLocal = useLocalStore.subscribe((s) => {
      audio.volume = s.muted ? 0 : s.volume;
      audio.muted = s.muted;
    });

    return () => {
      unsub();
      unsubLocal();
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('loadedmetadata', onLoadedMeta);
      audio.removeEventListener('canplay', onCanPlay);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
    };
  }, []);
}

/** seek 由 UI 直接驱动 audio 元素（store.currentTime 仅作显示同步） */
export function seekAudio(sec: number): void {
  const audio = getAudio();
  try {
    audio.currentTime = sec;
    usePlayerStore.getState().seek(sec);
  } catch {
    /* 元数据未加载时忽略 */
  }
}