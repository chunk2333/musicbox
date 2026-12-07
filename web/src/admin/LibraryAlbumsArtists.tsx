/** 曲库管理：专辑 Tab 与歌手 Tab（字段编辑 + 封面上传） */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pencil, ImagePlus, Search } from 'lucide-react';
import { adminApi } from '../api';
import type { AlbumDto, ArtistDto } from '../types';
import { formatTotalDuration } from '../lib/format';
import { useToastStore } from '../state/toast';
import { Modal } from '../components/common/Modal';
import { EmptyState } from '../components/common/EmptyState';
import { CoverImage } from '../components/common/CoverImage';

// ---------------------------------------------------------------------------
// 专辑 Tab
// ---------------------------------------------------------------------------

export function AlbumsTab() {
  const pushToast = useToastStore((s) => s.push);
  const [albums, setAlbums] = useState<AlbumDto[]>([]);
  const [total, setTotal] = useState(0);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [editAlbum, setEditAlbum] = useState<AlbumDto | null>(null);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const [coverAlbumId, setCoverAlbumId] = useState<number | null>(null);

  const load = useCallback(() => {
    let cancelled = false;
    setLoading(true);
    adminApi
      .albums({ q: q || undefined, limit: 300 })
      .then((res) => {
        if (cancelled) return;
        setAlbums(res.items);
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
  }, [q, pushToast]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCoverFile = async (file: File) => {
    if (coverAlbumId === null) return;
    try {
      await adminApi.uploadAlbumCover(coverAlbumId, file);
      pushToast('success', '专辑封面已更新');
      load();
    } catch (err) {
      pushToast('error', `封面上传失败：${(err as Error).message}`);
    }
  };

  return (
    <div>
      <div className="row mb-2">
        <div className="topbar-search" style={{ maxWidth: 280 }}>
          <Search size={15} className="search-icon" />
          <input placeholder="搜索专辑/歌手…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="搜索专辑" />
        </div>
        <span className="text-dim" style={{ fontSize: 13 }}>共 {total} 张专辑</span>
      </div>

      {loading && albums.length === 0 ? (
        <div className="loading-block">
          <div className="spinner" />
        </div>
      ) : albums.length === 0 ? (
        <EmptyState title="没有专辑" description="入库音乐后自动归并专辑。" />
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ width: 56 }}>封面</th>
                <th>专辑</th>
                <th>歌手</th>
                <th>年份</th>
                <th>曲目</th>
                <th>总时长</th>
                <th className="actions-cell">操作</th>
              </tr>
            </thead>
            <tbody>
              {albums.map((a) => (
                <tr key={a.id}>
                  <td>
                    <div style={{ width: 40, height: 40, borderRadius: 6, overflow: 'hidden' }}>
                      <CoverImage src={a.hasCover ? `/api/public/cover/album/${a.id}` : null} alt={a.title} iconSize={16} />
                    </div>
                  </td>
                  <td style={{ fontWeight: 600 }}>{a.title}</td>
                  <td>{a.artistName ?? <span className="text-warning">未知歌手</span>}</td>
                  <td>{a.year ?? '—'}</td>
                  <td>{a.trackCount}</td>
                  <td className="text-sub" style={{ fontSize: 12.5 }}>{formatTotalDuration(a.totalDurationMs)}</td>
                  <td className="actions-cell">
                    <button className="icon-btn" title="编辑" aria-label={`编辑专辑 ${a.title}`} onClick={() => setEditAlbum(a)}>
                      <Pencil size={15} />
                    </button>
                    <button
                      className="icon-btn"
                      title="上传/更换封面"
                      aria-label={`上传专辑封面 ${a.title}`}
                      onClick={() => {
                        setCoverAlbumId(a.id);
                        coverInputRef.current?.click();
                      }}
                    >
                      <ImagePlus size={15} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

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

      {editAlbum ? <EditAlbumModal album={editAlbum} onClose={() => setEditAlbum(null)} onSaved={load} /> : null}
    </div>
  );
}

function EditAlbumModal({ album, onClose, onSaved }: { album: AlbumDto; onClose: () => void; onSaved: () => void }) {
  const pushToast = useToastStore((s) => s.push);
  const [title, setTitle] = useState(album.title);
  const [year, setYear] = useState(album.year?.toString() ?? '');
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      const patch: { title?: string; year?: number | null } = {};
      if (title.trim() && title !== album.title) patch.title = title.trim();
      const y = year.trim() === '' ? null : parseInt(year, 10);
      if ((y ?? null) !== album.year) patch.year = Number.isFinite(y as number) ? y : null;
      if (Object.keys(patch).length === 0) {
        pushToast('info', '没有修改');
        onClose();
        return;
      }
      await adminApi.updateAlbum(album.id, patch);
      pushToast('success', '专辑已更新');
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
      title={`编辑专辑：${album.title}`}
      onClose={onClose}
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
        <label className="field-label" htmlFor="ea-title">专辑名</label>
        <input id="ea-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div className="field">
        <label className="field-label" htmlFor="ea-year">年份</label>
        <input id="ea-year" className="input" type="number" value={year} onChange={(e) => setYear(e.target.value)} placeholder="如 2001" />
      </div>
      <p className="field-hint" style={{ marginBottom: 0 }}>
        当前歌手：{album.artistName ?? '未知歌手'}（歌手变更请在曲目编辑中改归属）
      </p>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// 歌手 Tab
// ---------------------------------------------------------------------------

export function ArtistsTab() {
  const pushToast = useToastStore((s) => s.push);
  const [artists, setArtists] = useState<ArtistDto[]>([]);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [editArtist, setEditArtist] = useState<ArtistDto | null>(null);

  const load = useCallback(() => {
    let cancelled = false;
    setLoading(true);
    adminApi
      .artists({ q: q || undefined, limit: 300 })
      .then((res) => {
        if (!cancelled) setArtists(res.items);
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
  }, [q, pushToast]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div>
      <div className="row mb-2">
        <div className="topbar-search" style={{ maxWidth: 280 }}>
          <Search size={15} className="search-icon" />
          <input placeholder="搜索歌手…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="搜索歌手" />
        </div>
        <span className="text-dim" style={{ fontSize: 13 }}>共 {artists.length} 位歌手</span>
      </div>

      {loading && artists.length === 0 ? (
        <div className="loading-block">
          <div className="spinner" />
        </div>
      ) : artists.length === 0 ? (
        <EmptyState title="没有歌手" description="入库音乐后自动归并歌手。" />
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>歌手</th>
                <th>专辑数</th>
                <th>曲目数</th>
                <th className="actions-cell">操作</th>
              </tr>
            </thead>
            <tbody>
              {artists.map((a) => (
                <tr key={a.id}>
                  <td style={{ fontWeight: 600 }}>{a.name}</td>
                  <td>{a.albumCount}</td>
                  <td>{a.trackCount}</td>
                  <td className="actions-cell">
                    <button className="icon-btn" title="编辑名称" aria-label={`编辑歌手 ${a.name}`} onClick={() => setEditArtist(a)}>
                      <Pencil size={15} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editArtist ? <EditArtistModal artist={editArtist} onClose={() => setEditArtist(null)} onSaved={load} /> : null}
    </div>
  );
}

function EditArtistModal({ artist, onClose, onSaved }: { artist: ArtistDto; onClose: () => void; onSaved: () => void }) {
  const pushToast = useToastStore((s) => s.push);
  const [name, setName] = useState(artist.name);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      await adminApi.updateArtist(artist.id, name);
      pushToast('success', '歌手名称已更新');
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
      title={`编辑歌手：${artist.name}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>取消</button>
          <button className="btn btn-primary" onClick={save} disabled={saving || !name.trim()}>
            {saving ? '保存中…' : '保存'}
          </button>
        </>
      }
    >
      <div className="field">
        <label className="field-label" htmlFor="ear-name">歌手名称</label>
        <input id="ear-name" className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      </div>
      <p className="field-hint" style={{ marginBottom: 0 }}>
        注意：改名不会自动识别别名（"Jay Chou" 与 "周杰伦" 视为两个歌手，§6.1）。
      </p>
    </Modal>
  );
}