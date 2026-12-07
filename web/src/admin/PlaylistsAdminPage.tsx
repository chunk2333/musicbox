/**
 * 共享歌单管理（设计文档 §6.4 第 6 项）：创建/编辑/排序/删除歌单及其曲目。
 */
import { useCallback, useEffect, useState } from 'react';
import {
  Plus,
  Pencil,
  Trash2,
  ArrowUp,
  ArrowDown,
  ListMusic,
  Search,
  X,
  ImagePlus,
  Save,
} from 'lucide-react';
import { adminApi, publicApi } from '../api';
import type { PlaylistDto, TrackDto } from '../types';
import { formatDateTime } from '../lib/format';
import { useToastStore } from '../state/toast';
import { Modal } from '../components/common/Modal';
import { EmptyState } from '../components/common/EmptyState';

export function PlaylistsAdminPage() {
  const pushToast = useToastStore((s) => s.push);
  const [playlists, setPlaylists] = useState<PlaylistDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [editPlaylist, setEditPlaylist] = useState<PlaylistDto | null>(null);
  const [managePlaylist, setManagePlaylist] = useState<PlaylistDto | null>(null);
  const [deletePlaylist, setDeletePlaylist] = useState<PlaylistDto | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');

  const load = useCallback(() => {
    adminApi
      .playlists()
      .then((res) => setPlaylists(res.items))
      .catch((err: Error) => pushToast('error', `加载失败：${err.message}`))
      .finally(() => setLoading(false));
  }, [pushToast]);

  useEffect(() => {
    load();
  }, [load]);

  const move = async (playlist: PlaylistDto, dir: -1 | 1) => {
    const idx = playlists.findIndex((p) => p.id === playlist.id);
    const target = playlists[idx + dir];
    if (!target) return;
    try {
      await adminApi.updatePlaylist(playlist.id, { position: target.position });
      await adminApi.updatePlaylist(target.id, { position: playlist.position });
      load();
    } catch (err) {
      pushToast('error', `排序失败：${(err as Error).message}`);
    }
  };

  const handleDelete = async () => {
    if (!deletePlaylist) return;
    try {
      await adminApi.deletePlaylist(deletePlaylist.id);
      pushToast('success', `已删除歌单「${deletePlaylist.title}」`);
      setDeletePlaylist(null);
      load();
    } catch (err) {
      pushToast('error', `删除失败：${(err as Error).message}`);
    }
  };

  const handleCreate = async () => {
    if (!newTitle.trim()) return;
    try {
      await adminApi.createPlaylist(newTitle.trim(), newDesc.trim() || undefined);
      pushToast('success', '歌单已创建');
      setCreateOpen(false);
      setNewTitle('');
      setNewDesc('');
      load();
    } catch (err) {
      pushToast('error', `创建失败：${(err as Error).message}`);
    }
  };

  const handleCover = async (playlistId: number) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/jpeg,image/png,image/webp';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const fd = new FormData();
        fd.append('cover', file);
        const res = await fetch(`/api/admin/playlists/${playlistId}/cover`, {
          method: 'POST',
          body: fd,
          credentials: 'same-origin',
          headers: { 'x-musicbox-csrf': '1' },
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        pushToast('success', '歌单封面已更新');
        load();
      } catch (err) {
        pushToast('error', `封面上传失败：${(err as Error).message}`);
      }
    };
    input.click();
  };

  return (
    <div>
      <div className="row-between mb-2">
        <div>
          <h1 className="page-title" style={{ marginBottom: 2 }}>共享歌单</h1>
          <p className="page-subtitle" style={{ marginBottom: 0 }}>服务器端歌单，所有访客可见；仅管理员可编辑</p>
        </div>
        <button className="btn btn-primary btn-sm" onClick={() => setCreateOpen(true)}>
          <Plus size={15} /> 新建歌单
        </button>
      </div>

      {loading ? (
        <div className="loading-block">
          <div className="spinner" />
        </div>
      ) : playlists.length === 0 ? (
        <EmptyState
          icon={<ListMusic size={40} />}
          title="还没有共享歌单"
          description="点击右上角「新建歌单」创建第一个共享歌单。"
        />
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ width: 40 }}>序</th>
                <th>歌单</th>
                <th>描述</th>
                <th>曲目</th>
                <th>更新时间</th>
                <th className="actions-cell">操作</th>
              </tr>
            </thead>
            <tbody>
              {playlists.map((p, idx) => (
                <tr key={p.id}>
                  <td>
                    <div className="row" style={{ gap: 0 }}>
                      <button
                        className="icon-btn"
                        style={{ width: 24, height: 24 }}
                        disabled={idx === 0}
                        onClick={() => move(p, -1)}
                        title="上移"
                        aria-label="上移"
                      >
                        <ArrowUp size={13} />
                      </button>
                      <button
                        className="icon-btn"
                        style={{ width: 24, height: 24 }}
                        disabled={idx === playlists.length - 1}
                        onClick={() => move(p, 1)}
                        title="下移"
                        aria-label="下移"
                      >
                        <ArrowDown size={13} />
                      </button>
                    </div>
                  </td>
                  <td style={{ fontWeight: 600 }}>{p.title}</td>
                  <td className="text-sub" style={{ fontSize: 12.5, maxWidth: 240, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {p.description ?? '—'}
                  </td>
                  <td>{p.trackCount}</td>
                  <td className="text-sub" style={{ fontSize: 12.5, whiteSpace: 'nowrap' }}>{formatDateTime(p.updatedAt)}</td>
                  <td className="actions-cell">
                    <button className="icon-btn" title="管理曲目" aria-label={`管理曲目 ${p.title}`} onClick={() => setManagePlaylist(p)}>
                      <ListMusic size={15} />
                    </button>
                    <button className="icon-btn" title="编辑" aria-label={`编辑 ${p.title}`} onClick={() => setEditPlaylist(p)}>
                      <Pencil size={15} />
                    </button>
                    <button className="icon-btn" title="上传封面" aria-label={`上传封面 ${p.title}`} onClick={() => handleCover(p.id)}>
                      <ImagePlus size={15} />
                    </button>
                    <button className="icon-btn text-error" title="删除" aria-label={`删除 ${p.title}`} onClick={() => setDeletePlaylist(p)}>
                      <Trash2 size={15} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* 新建 */}
      <Modal
        open={createOpen}
        title="新建共享歌单"
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <button className="btn btn-ghost" onClick={() => setCreateOpen(false)}>取消</button>
            <button className="btn btn-primary" onClick={handleCreate} disabled={!newTitle.trim()}>创建</button>
          </>
        }
      >
        <div className="field">
          <label className="field-label" htmlFor="pl-title">标题</label>
          <input id="pl-title" className="input" value={newTitle} onChange={(e) => setNewTitle(e.target.value)} autoFocus />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="pl-desc">描述（可选）</label>
          <input id="pl-desc" className="input" value={newDesc} onChange={(e) => setNewDesc(e.target.value)} />
        </div>
      </Modal>

      {editPlaylist ? (
        <EditPlaylistModal playlist={editPlaylist} onClose={() => setEditPlaylist(null)} onSaved={load} />
      ) : null}

      {managePlaylist ? (
        <ManageTracksModal playlist={managePlaylist} onClose={() => setManagePlaylist(null)} onSaved={load} />
      ) : null}

      {/* 删除确认 */}
      <Modal
        open={deletePlaylist !== null}
        title="删除歌单"
        onClose={() => setDeletePlaylist(null)}
        footer={
          <>
            <button className="btn btn-ghost" onClick={() => setDeletePlaylist(null)}>取消</button>
            <button className="btn btn-danger" onClick={handleDelete}>
              <Trash2 size={15} /> 确认删除
            </button>
          </>
        }
      >
        <p style={{ marginTop: 0 }}>
          确定要删除共享歌单 <b>「{deletePlaylist?.title}」</b> 吗？此操作不可恢复（歌曲本身不会从曲库删除）。
        </p>
      </Modal>
    </div>
  );
}

function EditPlaylistModal({ playlist, onClose, onSaved }: { playlist: PlaylistDto; onClose: () => void; onSaved: () => void }) {
  const pushToast = useToastStore((s) => s.push);
  const [title, setTitle] = useState(playlist.title);
  const [desc, setDesc] = useState(playlist.description ?? '');
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      await adminApi.updatePlaylist(playlist.id, { title: title.trim(), description: desc.trim() || null });
      pushToast('success', '歌单已更新');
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
      title="编辑歌单"
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>取消</button>
          <button className="btn btn-primary" onClick={save} disabled={saving || !title.trim()}>保存</button>
        </>
      }
    >
      <div className="field">
        <label className="field-label" htmlFor="epl-title">标题</label>
        <input id="epl-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
      </div>
      <div className="field">
        <label className="field-label" htmlFor="epl-desc">描述</label>
        <input id="epl-desc" className="input" value={desc} onChange={(e) => setDesc(e.target.value)} />
      </div>
    </Modal>
  );
}

function ManageTracksModal({ playlist, onClose, onSaved }: { playlist: PlaylistDto; onClose: () => void; onSaved: () => void }) {
  const pushToast = useToastStore((s) => s.push);
  const [draft, setDraft] = useState<TrackDto[]>([]);
  const [q, setQ] = useState('');
  const [results, setResults] = useState<TrackDto[]>([]);
  const [searching, setSearching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadingCurrent, setLoadingCurrent] = useState(true);

  // 载入当前曲目
  useEffect(() => {
    publicApi
      .playlist(playlist.id)
      .then((res) => setDraft(res.tracks.map((t) => ({ ...t }))))
      .catch(() => undefined)
      .finally(() => setLoadingCurrent(false));
  }, [playlist.id]);

  // 搜索
  useEffect(() => {
    const query = q.trim();
    if (!query) {
      setResults([]);
      return;
    }
    const timer = setTimeout(() => {
      setSearching(true);
      adminApi
        .tracks({ q: query, limit: 20 })
        .then((res) => setResults(res.items))
        .catch(() => undefined)
        .finally(() => setSearching(false));
    }, 300);
    return () => clearTimeout(timer);
  }, [q]);

  const addTrack = (t: TrackDto) => {
    if (draft.some((d) => d.id === t.id)) {
      pushToast('info', '该曲目已在歌单中');
      return;
    }
    setDraft([...draft, t]);
  };

  const move = (from: number, to: number) => {
    if (to < 0 || to >= draft.length) return;
    const next = [...draft];
    const [m] = next.splice(from, 1);
    next.splice(to, 0, m!);
    setDraft(next);
  };

  const save = async () => {
    setSaving(true);
    try {
      await adminApi.setPlaylistTracks(playlist.id, draft.map((t) => t.id));
      pushToast('success', `歌单已保存（${draft.length} 首）`);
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
      title={`管理曲目：${playlist.title}`}
      onClose={onClose}
      width={720}
      footer={
        <>
          <span className="text-sub grow" style={{ fontSize: 13 }}>共 {draft.length} 首</span>
          <button className="btn btn-ghost" onClick={onClose}>取消</button>
          <button className="btn btn-primary" onClick={save} disabled={saving}>
            <Save size={15} /> {saving ? '保存中…' : '保存歌单'}
          </button>
        </>
      }
    >
      {/* 搜索添加 */}
      <div className="topbar-search mb-2" style={{ maxWidth: 'none' }}>
        <Search size={15} className="search-icon" />
        <input
          placeholder="搜索曲库添加曲目…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="搜索曲目"
        />
      </div>
      {q.trim() ? (
        <div className="card mb-2" style={{ maxHeight: 180, overflowY: 'auto', padding: 8 }}>
          {searching ? (
            <div className="loading-block" style={{ padding: 16 }}>
              <div className="spinner" />
            </div>
          ) : results.length === 0 ? (
            <p className="text-dim" style={{ fontSize: 13, padding: 8 }}>没有匹配曲目</p>
          ) : (
            results.map((t) => (
              <div key={t.id} className="queue-item" style={{ padding: '5px 8px' }}>
                <div className="q-titles">
                  <div className="q-title">{t.title}</div>
                  <div className="q-artist">{t.artistName ?? '未知歌手'} · {t.albumTitle ?? '未知专辑'}</div>
                </div>
                <button className="btn btn-sm btn-ghost" onClick={() => addTrack(t)}>添加</button>
              </div>
            ))
          )}
        </div>
      ) : null}

      {/* 当前草稿 */}
      {loadingCurrent ? (
        <div className="loading-block">
          <div className="spinner" />
        </div>
      ) : draft.length === 0 ? (
        <p className="text-dim" style={{ fontSize: 13 }}>歌单为空——在上方搜索添加曲目。</p>
      ) : (
        <div style={{ maxHeight: 300, overflowY: 'auto' }}>
          {draft.map((t, i) => (
            <div key={`${t.id}-${i}`} className="queue-item" style={{ padding: '6px 8px' }}>
              <span className="text-dim" style={{ width: 24, fontSize: 12 }}>{i + 1}</span>
              <div className="q-titles">
                <div className="q-title">{t.title}</div>
                <div className="q-artist">{t.artistName ?? '未知歌手'} · {t.albumTitle ?? '未知专辑'}</div>
              </div>
              <div className="row" style={{ gap: 0 }}>
                <button className="icon-btn" style={{ width: 26, height: 26 }} disabled={i === 0} onClick={() => move(i, i - 1)} title="上移" aria-label="上移">
                  <ArrowUp size={13} />
                </button>
                <button className="icon-btn" style={{ width: 26, height: 26 }} disabled={i === draft.length - 1} onClick={() => move(i, i + 1)} title="下移" aria-label="下移">
                  <ArrowDown size={13} />
                </button>
                <button className="icon-btn" style={{ width: 26, height: 26 }} onClick={() => setDraft(draft.filter((_, x) => x !== i))} title="移除" aria-label="移除">
                  <X size={14} />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}