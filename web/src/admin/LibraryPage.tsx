/**
 * 曲库管理页（设计文档 §6.4 第 5 项）：
 * 歌曲/专辑/歌手三级浏览与编辑；"待完善"过滤视图；元数据建议面板。
 * 编辑范围 = 字段编辑 + 单曲改归属 + 封面上传/更换 + 歌词上传/粘贴 + 删除（二次确认）。
 * 不含专辑/歌手合并工具（用户已确认）。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Pencil,
  Trash2,
  ImagePlus,
  ScrollText,
  Search,
  Wand2,
  AlertCircle,
} from 'lucide-react';
import { adminApi, publicApi } from '../api';
import type { AlbumDto, ArtistDto, TrackDto } from '../types';
import { formatDuration, formatBytes, qualityLabel, formatBitrate } from '../lib/format';
import { useToastStore } from '../state/toast';
import { Modal } from '../components/common/Modal';
import { EmptyState } from '../components/common/EmptyState';
import { AlbumsTab, ArtistsTab } from './LibraryAlbumsArtists';
import { SuggestionsPanel } from './SuggestionsPanel';

type TabKey = 'tracks' | 'albums' | 'artists' | 'pending' | 'suggestions';

export function LibraryPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');
  const [tab, setTab] = useState<TabKey>(
    tabParam === 'pending' || tabParam === 'suggestions' || tabParam === 'albums' || tabParam === 'artists'
      ? (tabParam as TabKey)
      : 'tracks',
  );

  const switchTab = (t: TabKey) => {
    setTab(t);
    setSearchParams(t === 'tracks' ? {} : { tab: t });
  };

  const tabs: Array<{ key: TabKey; label: string }> = [
    { key: 'tracks', label: '歌曲' },
    { key: 'albums', label: '专辑' },
    { key: 'artists', label: '歌手' },
    { key: 'pending', label: '待完善' },
    { key: 'suggestions', label: '元数据建议' },
  ];

  return (
    <div>
      <h1 className="page-title" style={{ marginBottom: 2 }}>曲库管理</h1>
      <p className="page-subtitle">浏览与编辑曲库；编辑元数据不会移动磁盘文件（数据库为唯一真相源）</p>

      <div className="tabs" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            className={`tab ${tab === t.key ? 'active' : ''}`}
            onClick={() => switchTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'tracks' ? <TracksTab /> : null}
      {tab === 'albums' ? <AlbumsTab /> : null}
      {tab === 'artists' ? <ArtistsTab /> : null}
      {tab === 'pending' ? <PendingTab /> : null}
      {tab === 'suggestions' ? <SuggestionsPanel /> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 歌曲 Tab
// ---------------------------------------------------------------------------

function TracksTab({ filterOverride }: { filterOverride?: 'pending' | 'missing' }) {
  const pushToast = useToastStore((s) => s.push);
  const [tracks, setTracks] = useState<TrackDto[]>([]);
  const [total, setTotal] = useState(0);
  const [filter, setFilter] = useState(filterOverride ?? 'all');
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(0);
  const pageSize = 50;

  const [editTrack, setEditTrack] = useState<TrackDto | null>(null);
  const [deleteTrack, setDeleteTrack] = useState<TrackDto | null>(null);
  const [lyricsTrack, setLyricsTrack] = useState<TrackDto | null>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const [coverTrackId, setCoverTrackId] = useState<number | null>(null);

  const load = useCallback(() => {
    let cancelled = false;
    setLoading(true);
    adminApi
      .tracks({ filter: filterOverride ?? filter, q: q || undefined, limit: pageSize, offset: page * pageSize })
      .then((res) => {
        if (cancelled) return;
        setTracks(res.items);
        setTotal(res.total);
      })
      .catch((err: Error) => {
        if (!cancelled) pushToast('error', `加载失败：${err.message}`);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filter, filterOverride, q, page, pushToast]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCoverFile = async (file: File) => {
    if (coverTrackId === null) return;
    try {
      await adminApi.uploadTrackCover(coverTrackId, file);
      pushToast('success', '封面已更新');
      load();
    } catch (err) {
      pushToast('error', `封面上传失败：${(err as Error).message}`);
    }
  };

  const handleDelete = async () => {
    if (!deleteTrack) return;
    try {
      await adminApi.deleteTrack(deleteTrack.id);
      pushToast('success', `已删除「${deleteTrack.title}」（含磁盘文件）`);
      setDeleteTrack(null);
      load();
    } catch (err) {
      pushToast('error', `删除失败：${(err as Error).message}`);
    }
  };

  const totalPages = Math.ceil(total / pageSize);

  return (
    <div>
      {!filterOverride ? (
        <div className="row mb-2" style={{ flexWrap: 'wrap' }}>
          <div className="topbar-search" style={{ maxWidth: 280 }}>
            <Search size={15} className="search-icon" />
            <input
              placeholder="搜索歌名/歌手/专辑…"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(0);
              }}
              aria-label="搜索曲目"
            />
          </div>
          <select
            className="select"
            style={{ width: 160 }}
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setPage(0);
            }}
            aria-label="状态过滤"
          >
            <option value="all">全部状态</option>
            <option value="pending">待完善</option>
            <option value="missing">文件缺失</option>
            <option value="no_cover">无封面</option>
            <option value="no_lyrics">无歌词</option>
          </select>
          <span className="text-dim" style={{ fontSize: 13 }}>共 {total} 首</span>
        </div>
      ) : (
        <p className="text-sub mb-2" style={{ fontSize: 13 }}>
          {filterOverride === 'pending' ? '元数据缺失的曲目（歌名/歌手/专辑不完整）' : '磁盘文件缺失的曲目（前台不可播放）'}
          ，共 {total} 首
        </p>
      )}

      {loading && tracks.length === 0 ? (
        <div className="loading-block">
          <div className="spinner" />
        </div>
      ) : tracks.length === 0 ? (
        <EmptyState title="没有符合条件的曲目" description="调整过滤条件或搜索词。" />
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>曲目</th>
                <th>歌手</th>
                <th>专辑</th>
                <th>时长</th>
                <th>格式</th>
                <th>状态</th>
                <th className="actions-cell">操作</th>
              </tr>
            </thead>
            <tbody>
              {tracks.map((t) => (
                <tr key={t.id}>
                  <td>
                    <div style={{ fontWeight: 600, maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={t.title}>
                      {t.trackNo ? `${String(t.trackNo).padStart(2, '0')}. ` : ''}
                      {t.title}
                    </div>
                    {!t.titleFromTags ? (
                      <div className="text-dim" style={{ fontSize: 11 }}>歌名由文件名兜底</div>
                    ) : null}
                  </td>
                  <td>{t.artistName ?? <span className="text-warning">未知歌手</span>}</td>
                  <td>{t.albumTitle ?? <span className="text-warning">未知专辑</span>}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{formatDuration(t.durationMs)}</td>
                  <td style={{ fontSize: 12 }} className="text-sub">
                    {t.format.toUpperCase()}
                    {qualityLabel(t.sampleRate, t.bitsPerSample) ? ` · ${qualityLabel(t.sampleRate, t.bitsPerSample)}` : ''}
                    {formatBitrate(t.bitrate) ? ` · ${formatBitrate(t.bitrate)}` : ''}
                    <br />
                    {formatBytes(t.sizeBytes)}
                  </td>
                  <td>
                    {t.playStatus === 'ok' ? (
                      <span className="chip chip-ok">正常</span>
                    ) : t.playStatus === 'pending_review' ? (
                      <span className="chip chip-warn">待完善</span>
                    ) : (
                      <span className="chip chip-error">文件缺失</span>
                    )}
                    {t.hasCover ? null : <span className="chip" style={{ marginLeft: 4 }}>无封面</span>}
                  </td>
                  <td className="actions-cell">
                    <button
                      className="icon-btn"
                      title="编辑"
                      aria-label={`编辑 ${t.title}`}
                      onClick={() => setEditTrack(t)}
                    >
                      <Pencil size={15} />
                    </button>
                    <button
                      className="icon-btn"
                      title="上传/更换封面"
                      aria-label={`上传封面 ${t.title}`}
                      onClick={() => {
                        setCoverTrackId(t.id);
                        coverInputRef.current?.click();
                      }}
                    >
                      <ImagePlus size={15} />
                    </button>
                    <button
                      className="icon-btn"
                      title="歌词"
                      aria-label={`歌词 ${t.title}`}
                      onClick={() => setLyricsTrack(t)}
                    >
                      <ScrollText size={15} />
                    </button>
                    <button
                      className="icon-btn text-error"
                      title="删除"
                      aria-label={`删除 ${t.title}`}
                      onClick={() => setDeleteTrack(t)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {totalPages > 1 ? (
        <div className="row mt-2" style={{ justifyContent: 'center' }}>
          <button className="btn btn-sm btn-ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>
            上一页
          </button>
          <span className="text-sub" style={{ fontSize: 13 }}>
            {page + 1} / {totalPages}
          </span>
          <button className="btn btn-sm btn-ghost" disabled={page >= totalPages - 1} onClick={() => setPage(page + 1)}>
            下一页
          </button>
        </div>
      ) : null}

      <input
        ref={coverInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        style={{ display: 'none' }}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleCoverFile(file);
          e.target.value = '';
        }}
      />

      {editTrack ? (
        <EditTrackModal track={editTrack} onClose={() => setEditTrack(null)} onSaved={load} />
      ) : null}

      {/* 删除二次确认 */}
      <Modal
        open={deleteTrack !== null}
        title="删除曲目"
        onClose={() => setDeleteTrack(null)}
        footer={
          <>
            <button className="btn btn-ghost" onClick={() => setDeleteTrack(null)}>取消</button>
            <button className="btn btn-danger" onClick={handleDelete}>
              <Trash2 size={15} /> 确认删除
            </button>
          </>
        }
      >
        {deleteTrack ? (
          <div>
            <p style={{ marginTop: 0 }}>
              确定要删除 <b>「{deleteTrack.title}」</b>（{deleteTrack.artistName ?? '未知歌手'}）吗？
            </p>
            <p className="text-error" style={{ fontSize: 13 }}>
              <AlertCircle size={14} style={{ verticalAlign: -2 }} /> 将同时删除磁盘音频文件、封面与歌词文件，不可恢复。
            </p>
          </div>
        ) : null}
      </Modal>

      {lyricsTrack ? (
        <LyricsModal track={lyricsTrack} onClose={() => setLyricsTrack(null)} onSaved={load} />
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 待完善 Tab
// ---------------------------------------------------------------------------

function PendingTab() {
  const [sub, setSub] = useState<'pending' | 'missing'>('pending');
  const [editTrack, setEditTrack] = useState<TrackDto | null>(null);
  const [tracks, setTracks] = useState<TrackDto[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    let cancelled = false;
    setLoading(true);
    adminApi
      .tracks({ filter: sub, limit: 200 })
      .then((res) => {
        if (!cancelled) setTracks(res.items);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [sub]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div>
      <div className="row mb-2">
        <button className={`btn btn-sm ${sub === 'pending' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setSub('pending')}>
          元数据待完善
        </button>
        <button className={`btn btn-sm ${sub === 'missing' ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setSub('missing')}>
          文件缺失
        </button>
        <span className="grow" />
        {sub === 'pending' ? (
          <button
            className="btn btn-sm btn-ghost"
            onClick={async () => {
              try {
                const res = await adminApi.generateSuggestions();
                useToastStore.getState().push('success', `已加入建议生成队列（${res.queued} 首）`);
              } catch (err) {
                useToastStore.getState().push('error', (err as Error).message);
              }
            }}
          >
            <Wand2 size={14} /> 为待完善曲目生成在线建议
          </button>
        ) : null}
      </div>

      {loading ? (
        <div className="loading-block">
          <div className="spinner" />
        </div>
      ) : tracks.length === 0 ? (
        <EmptyState
          title={sub === 'pending' ? '没有待完善的曲目' : '没有文件缺失的曲目'}
          description={sub === 'pending' ? '曲库元数据完整，很好。' : '曲库文件完好。'}
        />
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>曲目</th>
                <th>歌手</th>
                <th>专辑</th>
                <th>问题</th>
                <th className="actions-cell">操作</th>
              </tr>
            </thead>
            <tbody>
              {tracks.map((t) => (
                <tr key={t.id}>
                  <td style={{ maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.title}</td>
                  <td>{t.artistName ?? <span className="text-warning">未知歌手</span>}</td>
                  <td>{t.albumTitle ?? <span className="text-warning">未知专辑</span>}</td>
                  <td style={{ fontSize: 12.5 }} className="text-sub">
                    {!t.titleFromTags ? '歌名缺失；' : ''}
                    {!t.artistId ? '歌手缺失；' : ''}
                    {!t.albumId ? '专辑缺失；' : ''}
                    {!t.hasCover ? '无封面' : ''}
                    {t.playStatus === 'missing_file' ? '磁盘文件丢失' : ''}
                  </td>
                  <td className="actions-cell">
                    <button className="btn btn-sm btn-ghost" onClick={() => setEditTrack(t)}>
                      <Pencil size={13} /> 编辑
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editTrack ? <EditTrackModal track={editTrack} onClose={() => setEditTrack(null)} onSaved={load} /> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 编辑曲目模态框（字段编辑 + 单曲改归属）
// ---------------------------------------------------------------------------

function EditTrackModal({ track, onClose, onSaved }: { track: TrackDto; onClose: () => void; onSaved: () => void }) {
  const pushToast = useToastStore((s) => s.push);
  const [artists, setArtists] = useState<ArtistDto[]>([]);
  const [albums, setAlbums] = useState<AlbumDto[]>([]);

  const [title, setTitle] = useState(track.title);
  const [trackNo, setTrackNo] = useState(track.trackNo?.toString() ?? '');
  const [discNo, setDiscNo] = useState(track.discNo?.toString() ?? '');
  const [credits, setCredits] = useState(track.credits ?? '');

  const [artistMode, setArtistMode] = useState<'keep' | 'clear' | 'create' | number>('keep');
  const [artistName, setArtistName] = useState('');
  const [albumMode, setAlbumMode] = useState<'keep' | 'clear' | 'create' | number>('keep');
  const [albumTitle, setAlbumTitle] = useState('');
  const [albumYear, setAlbumYear] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    adminApi.artists({ limit: 500 }).then((res) => setArtists(res.items)).catch(() => undefined);
    adminApi.albums({ limit: 500 }).then((res) => setAlbums(res.items)).catch(() => undefined);
  }, []);

  const save = async () => {
    setSaving(true);
    try {
      const patch: Record<string, unknown> = {};
      if (title !== track.title) patch.title = title.trim() || null;
      const tn = trackNo.trim() === '' ? null : parseInt(trackNo, 10);
      if (tn !== track.trackNo) patch.trackNo = Number.isFinite(tn as number) ? tn : null;
      const dn = discNo.trim() === '' ? null : parseInt(discNo, 10);
      if (dn !== track.discNo) patch.discNo = Number.isFinite(dn as number) ? dn : null;
      if (credits !== (track.credits ?? '')) patch.credits = credits.trim() || null;

      if (artistMode === 'clear') patch.artist = { action: 'clear' };
      else if (artistMode === 'create') {
        if (!artistName.trim()) throw new Error('新建歌手需要填写名称');
        patch.artist = { action: 'create', name: artistName.trim() };
      } else if (typeof artistMode === 'number') patch.artist = { action: 'set', id: artistMode };

      if (albumMode === 'clear') patch.album = { action: 'clear' };
      else if (albumMode === 'create') {
        if (!albumTitle.trim()) throw new Error('新建专辑需要填写名称');
        patch.album = {
          action: 'create',
          title: albumTitle.trim(),
          year: albumYear.trim() ? parseInt(albumYear, 10) : undefined,
        };
      } else if (typeof albumMode === 'number') patch.album = { action: 'set', id: albumMode };

      if (Object.keys(patch).length === 0) {
        pushToast('info', '没有修改');
        onClose();
        return;
      }
      await adminApi.updateTrack(track.id, patch);
      pushToast('success', '已保存');
      onSaved();
      onClose();
    } catch (err) {
      pushToast('error', `保存失败：${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      title={`编辑：${track.title}`}
      onClose={onClose}
      width={620}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>取消</button>
          <button className="btn btn-primary" onClick={save} disabled={saving}>
            {saving ? '保存中…' : '保存'}
          </button>
        </>
      }
    >
      <div className="field">
        <label className="field-label" htmlFor="et-title">歌名</label>
        <input id="et-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div className="row" style={{ gap: 12 }}>
        <div className="field grow">
          <label className="field-label" htmlFor="et-tn">曲目号</label>
          <input id="et-tn" className="input" type="number" min={1} value={trackNo} onChange={(e) => setTrackNo(e.target.value)} />
        </div>
        <div className="field grow">
          <label className="field-label" htmlFor="et-dn">碟号</label>
          <input id="et-dn" className="input" type="number" min={1} value={discNo} onChange={(e) => setDiscNo(e.target.value)} />
        </div>
      </div>
      <div className="field">
        <label className="field-label" htmlFor="et-credits">歌手署名（credits，多歌手术语文本）</label>
        <input id="et-credits" className="input" value={credits} onChange={(e) => setCredits(e.target.value)} placeholder="如：周杰伦 / 某某" />
      </div>

      <div className="field">
        <label className="field-label" htmlFor="et-artist">归属歌手（改归属）</label>
        <select
          id="et-artist"
          className="select"
          value={typeof artistMode === 'number' ? String(artistMode) : artistMode}
          onChange={(e) => {
            const v = e.target.value;
            setArtistMode(v === 'keep' ? 'keep' : v === 'clear' ? 'clear' : v === 'create' ? 'create' : Number(v));
          }}
        >
          <option value="keep">保持：{track.artistName ?? '未知歌手'}</option>
          <option value="clear">清除（归入未知歌手）</option>
          <option value="create">＋ 新建歌手…</option>
          {artists.map((a) => (
            <option key={a.id} value={String(a.id)}>
              {a.name}
            </option>
          ))}
        </select>
        {artistMode === 'create' ? (
          <input
            className="input mt-1"
            placeholder="新歌手名称"
            value={artistName}
            onChange={(e) => setArtistName(e.target.value)}
          />
        ) : null}
      </div>

      <div className="field">
        <label className="field-label" htmlFor="et-album">归属专辑（改归属）</label>
        <select
          id="et-album"
          className="select"
          value={typeof albumMode === 'number' ? String(albumMode) : albumMode}
          onChange={(e) => {
            const v = e.target.value;
            setAlbumMode(v === 'keep' ? 'keep' : v === 'clear' ? 'clear' : v === 'create' ? 'create' : Number(v));
          }}
        >
          <option value="keep">保持：{track.albumTitle ?? '未知专辑（单曲）'}</option>
          <option value="clear">清除（归入单曲）</option>
          <option value="create">＋ 新建专辑…</option>
          {albums.map((a) => (
            <option key={a.id} value={String(a.id)}>
              {a.title}
              {a.artistName ? ` — ${a.artistName}` : ''}
            </option>
          ))}
        </select>
        {albumMode === 'create' ? (
          <div className="row mt-1" style={{ gap: 8 }}>
            <input
              className="input grow"
              placeholder="新专辑名称"
              value={albumTitle}
              onChange={(e) => setAlbumTitle(e.target.value)}
            />
            <input
              className="input"
              style={{ width: 100 }}
              placeholder="年份"
              type="number"
              value={albumYear}
              onChange={(e) => setAlbumYear(e.target.value)}
            />
          </div>
        ) : null}
      </div>

      <p className="field-hint" style={{ marginBottom: 0 }}>
        提示：编辑元数据不会移动/重命名磁盘文件；曲库目录结构仅为入库时的初始组织。
      </p>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// 歌词模态框
// ---------------------------------------------------------------------------

function LyricsModal({ track, onClose, onSaved }: { track: TrackDto; onClose: () => void; onSaved: () => void }) {
  const pushToast = useToastStore((s) => s.push);
  const [content, setContent] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!track.hasLyrics) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    publicApi
      .lyrics(track.id)
      .then((res) => {
        if (!cancelled) setContent(res.content);
      })
      .catch(() => {
        if (!cancelled) setContent(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [track]);

  const save = async () => {
    setSaving(true);
    try {
      await adminApi.putLyrics(track.id, content ?? '');
      pushToast('success', '歌词已保存（来源：手动上传）');
      onSaved();
      onClose();
    } catch (err) {
      pushToast('error', `保存失败：${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  const clear = async () => {
    setSaving(true);
    try {
      await adminApi.putLyrics(track.id, null);
      pushToast('success', '歌词已清除');
      onSaved();
      onClose();
    } catch (err) {
      pushToast('error', `操作失败：${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      title={`歌词：${track.title}`}
      onClose={onClose}
      width={620}
      footer={
        <>
          {track.hasLyrics ? (
            <button className="btn btn-ghost text-error" onClick={clear} disabled={saving}>
              清除歌词
            </button>
          ) : null}
          <span className="grow" />
          <button className="btn btn-ghost" onClick={onClose}>取消</button>
          <button className="btn btn-primary" onClick={save} disabled={saving || content === null || !content.trim()}>
            {saving ? '保存中…' : '保存歌词'}
          </button>
        </>
      }
    >
      <div className="row mb-1">
        <span className="text-sub" style={{ fontSize: 13 }}>
          当前来源：
          {track.lyricSource === 'embedded' ? '内嵌歌词' : track.lyricSource === 'manual' ? '手动上传' : '无'}
        </span>
        <span className="grow" />
        <button className="btn btn-sm btn-ghost" onClick={() => fileRef.current?.click()}>
          从文件导入（.lrc）
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".lrc,text/plain"
          style={{ display: 'none' }}
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            try {
              setContent(await file.text());
            } catch {
              pushToast('error', '读取文件失败');
            }
          }}
        />
      </div>
      {loading ? (
        <div className="loading-block">
          <div className="spinner" />
        </div>
      ) : (
        <textarea
          className="textarea"
          style={{ minHeight: 260, fontFamily: 'ui-monospace, monospace', fontSize: 12.5 }}
          value={content ?? ''}
          onChange={(e) => setContent(e.target.value)}
          placeholder={'粘贴歌词，支持 LRC 同步时间轴格式：\n[00:01.00]第一行\n[00:05.30]第二行'}
        />
      )}
      <p className="field-hint" style={{ marginBottom: 0 }}>
        含 [mm:ss.xx] 时间轴的歌词将在播放页滚动同步显示；纯文本歌词静态显示。
      </p>
    </Modal>
  );
}