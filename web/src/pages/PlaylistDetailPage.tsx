/**
 * 歌单详情页：共享歌单（数字 id，只读 + 可复制）或本地歌单（lp-* id，可编辑）。
 * 本地歌单支持：重命名、删除、排序、移除、导出/导入 JSON（§6.3 数据保险）。
 */
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Play,
  Shuffle,
  Copy,
  Pencil,
  Trash2,
  Download,
  Upload,
  Library,
  ArrowLeft,
} from 'lucide-react';
import { publicApi } from '../api';
import type { PlaylistDto, TrackDto } from '../types';
import { useLocalStore } from '../state/local';
import { usePlayerStore } from '../state/player';
import { useToastStore } from '../state/toast';
import { TrackList } from '../components/library/TrackList';
import { CoverImage } from '../components/common/CoverImage';
import { Modal } from '../components/common/Modal';
import { EmptyState } from '../components/common/EmptyState';

export function PlaylistDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const isLocal = Boolean(id && id.startsWith('lp-'));

  const playQueue = usePlayerStore((s) => s.playQueue);
  const pushToast = useToastStore((s) => s.push);

  // 共享歌单状态
  const [sharedPlaylist, setSharedPlaylist] = useState<PlaylistDto | null>(null);
  const [sharedTracks, setSharedTracks] = useState<TrackDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // 本地歌单状态
  const localPlaylists = useLocalStore((s) => s.playlists);
  const renamePlaylist = useLocalStore((s) => s.renamePlaylist);
  const deletePlaylist = useLocalStore((s) => s.deletePlaylist);
  const removeFromPlaylist = useLocalStore((s) => s.removeFromPlaylist);
  const moveInPlaylist = useLocalStore((s) => s.moveInPlaylist);
  const createPlaylist = useLocalStore((s) => s.createPlaylist);
  const addToPlaylist = useLocalStore((s) => s.addToPlaylist);
  const importJson = useLocalStore((s) => s.importJson);
  const exportJson = useLocalStore((s) => s.exportJson);

  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const localPlaylist = isLocal ? localPlaylists.find((p) => p.id === id) ?? null : null;

  useEffect(() => {
    if (isLocal) {
      setLoading(false);
      return;
    }
    const numId = Number(id);
    if (!Number.isInteger(numId) || numId <= 0) {
      setError('无效的歌单');
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    publicApi
      .playlist(numId)
      .then((res) => {
        if (cancelled) return;
        setSharedPlaylist(res.playlist);
        setSharedTracks(res.tracks.map((t) => ({ ...t })));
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
  }, [id, isLocal]);

  // ---------------- 渲染数据准备 ----------------
  const title = isLocal ? localPlaylist?.name ?? '歌单' : sharedPlaylist?.title ?? '歌单';
  const tracks: TrackDto[] = isLocal ? localPlaylist?.tracks ?? [] : sharedTracks;
  const notFound = (isLocal && !loading && !localPlaylist) || (!isLocal && !loading && (error || !sharedPlaylist));

  if (loading) {
    return (
      <div className="loading-block">
        <div className="spinner" />
      </div>
    );
  }

  if (notFound) {
    return (
      <EmptyState
        icon={<Library size={44} />}
        title="歌单不存在"
        description={isLocal ? '它可能已被删除（本地歌单清除浏览器数据后会丢失）。' : error ?? undefined}
        action={
          <button className="btn btn-ghost" onClick={() => navigate('/playlists')}>
            <ArrowLeft size={15} /> 返回歌单列表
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

  const handleExport = () => {
    const json = exportJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `musicbox-playlists-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    pushToast('success', '已导出全部本地歌单（JSON）');
  };

  const handleImportFile = async (file: File) => {
    try {
      const text = await file.text();
      const res = importJson(text);
      pushToast(res.ok ? 'success' : 'error', res.message);
    } catch {
      pushToast('error', '导入失败：无法读取文件');
    }
  };

  const copySharedToLocal = async () => {
    if (!sharedPlaylist) return;
    try {
      const res = await publicApi.playlist(sharedPlaylist.id);
      const newId = createPlaylist(sharedPlaylist.title);
      addToPlaylist(newId, res.tracks.map((t) => ({ ...t })));
      pushToast('success', `已复制「${sharedPlaylist.title}」到我的歌单`);
      navigate(`/playlists/${newId}`);
    } catch (err) {
      pushToast('error', `复制失败：${(err as Error).message}`);
    }
  };

  return (
    <div>
      <div className="row" style={{ alignItems: 'flex-end', gap: 24, marginBottom: 24, flexWrap: 'wrap' }}>
        <div
          style={{
            width: 180,
            height: 180,
            borderRadius: 'var(--radius-lg)',
            overflow: 'hidden',
            boxShadow: 'var(--shadow)',
            flexShrink: 0,
          }}
        >
          {!isLocal && sharedPlaylist?.hasCover ? (
            <CoverImage src={`/api/public/playlist-cover/${sharedPlaylist.id}`} alt={title} iconSize={44} />
          ) : tracks[0]?.hasCover ? (
            <CoverImage src={publicApi.coverTrackUrl(tracks[0]!.id)} alt={title} iconSize={44} />
          ) : (
            <div className="cover-placeholder" style={{ width: '100%', height: '100%' }}>
              <Library size={44} />
            </div>
          )}
        </div>
        <div style={{ minWidth: 0 }}>
          <div className="text-dim" style={{ fontSize: 12, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase' }}>
            {isLocal ? '我的歌单 · 保存在本设备浏览器' : '共享歌单'}
          </div>
          <h1 style={{ fontSize: 32, fontWeight: 800, margin: '6px 0 8px', lineHeight: 1.15 }}>{title}</h1>
          {!isLocal && sharedPlaylist?.description ? (
            <div className="text-sub" style={{ fontSize: 13.5, marginBottom: 8 }}>
              {sharedPlaylist.description}
            </div>
          ) : null}
          <div className="text-sub" style={{ fontSize: 13.5 }}>
            {tracks.length} 首曲目
          </div>

          <div className="row mt-2" style={{ flexWrap: 'wrap' }}>
            <button
              className="btn btn-primary"
              onClick={() => playable.length > 0 && playQueue(playable, 0)}
              disabled={playable.length === 0}
            >
              <Play size={16} fill="currentColor" /> 播放
            </button>
            <button className="btn btn-ghost" onClick={shufflePlay} disabled={playable.length === 0}>
              <Shuffle size={15} /> 随机播放
            </button>
            {!isLocal ? (
              <button className="btn btn-ghost" onClick={copySharedToLocal}>
                <Copy size={15} /> 复制为我的歌单
              </button>
            ) : (
              <>
                <button
                  className="btn btn-ghost"
                  onClick={() => {
                    setRenameValue(localPlaylist?.name ?? '');
                    setRenameOpen(true);
                  }}
                >
                  <Pencil size={15} /> 重命名
                </button>
                <button className="btn btn-ghost" onClick={handleExport} title="导出全部本地歌单为 JSON 备份">
                  <Download size={15} /> 导出
                </button>
                <button className="btn btn-ghost" onClick={() => fileInputRef.current?.click()} title="从 JSON 文件导入歌单">
                  <Upload size={15} /> 导入
                </button>
                <button className="btn btn-ghost text-error" onClick={() => setDeleteOpen(true)}>
                  <Trash2 size={15} /> 删除
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="application/json,.json"
        style={{ display: 'none' }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleImportFile(file);
          e.target.value = '';
        }}
      />

      {isLocal ? (
        <TrackList
          tracks={tracks}
          showHeader={false}
          localPlaylistId={localPlaylist?.id}
          onRemoveFromPlaylist={(trackId) => {
            if (localPlaylist) removeFromPlaylist(localPlaylist.id, trackId);
            pushToast('success', '已从歌单移除');
          }}
          onMoveInPlaylist={(from, to) => {
            if (localPlaylist) moveInPlaylist(localPlaylist.id, from, to);
          }}
          emptyHint="这个歌单还是空的——去歌曲列表点「添加到歌单」吧"
        />
      ) : (
        <TrackList tracks={tracks} showHeader={false} emptyHint="这个歌单还没有曲目" />
      )}

      {/* 重命名模态框 */}
      <Modal
        open={renameOpen}
        title="重命名歌单"
        onClose={() => setRenameOpen(false)}
        footer={
          <>
            <button className="btn btn-ghost" onClick={() => setRenameOpen(false)}>
              取消
            </button>
            <button
              className="btn btn-primary"
              onClick={() => {
                if (localPlaylist && renameValue.trim()) {
                  renamePlaylist(localPlaylist.id, renameValue);
                  pushToast('success', '已重命名');
                }
                setRenameOpen(false);
              }}
              disabled={!renameValue.trim()}
            >
              保存
            </button>
          </>
        }
      >
        <div className="field">
          <label className="field-label" htmlFor="rename-input">
            歌单名称
          </label>
          <input
            id="rename-input"
            className="input"
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && renameValue.trim() && localPlaylist) {
                renamePlaylist(localPlaylist.id, renameValue);
                setRenameOpen(false);
              }
            }}
            autoFocus
          />
        </div>
      </Modal>

      {/* 删除确认（二次确认，§6.4 删除需二次确认） */}
      <Modal
        open={deleteOpen}
        title="删除歌单"
        onClose={() => setDeleteOpen(false)}
        footer={
          <>
            <button className="btn btn-ghost" onClick={() => setDeleteOpen(false)}>
              取消
            </button>
            <button
              className="btn btn-danger"
              onClick={() => {
                if (localPlaylist) {
                  deletePlaylist(localPlaylist.id);
                  pushToast('success', `已删除歌单「${localPlaylist.name}」`);
                  navigate('/playlists');
                }
                setDeleteOpen(false);
              }}
            >
              确认删除
            </button>
          </>
        }
      >
        <p style={{ margin: 0 }}>
          确定要删除歌单「{localPlaylist?.name}」吗？此操作不可恢复（歌曲本身不会从曲库删除）。
          建议先「导出」备份。
        </p>
      </Modal>
    </div>
  );
}