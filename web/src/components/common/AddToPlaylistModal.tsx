/**
 * "添加到歌单"模态框：列出本地歌单（点击添加）+ 新建歌单。
 * 界面明确提示：歌单保存在本设备浏览器中（§6.3）。
 */
import { useState } from 'react';
import { Plus, ListMusic } from 'lucide-react';
import { Modal } from './Modal';
import { useLocalStore } from '../../state/local';
import { useToastStore } from '../../state/toast';
import type { TrackDto } from '../../types';

interface AddToPlaylistModalProps {
  open: boolean;
  tracks: TrackDto[];
  onClose: () => void;
}

export function AddToPlaylistModal({ open, tracks, onClose }: AddToPlaylistModalProps) {
  const playlists = useLocalStore((s) => s.playlists);
  const addToPlaylist = useLocalStore((s) => s.addToPlaylist);
  const createPlaylist = useLocalStore((s) => s.createPlaylist);
  const pushToast = useToastStore((s) => s.push);
  const [newName, setNewName] = useState('');

  const handleAdd = (playlistId: string, playlistName: string) => {
    const added = addToPlaylist(playlistId, tracks);
    pushToast(
      'success',
      added > 0 ? `已添加 ${added} 首到「${playlistName}」` : `曲目已在「${playlistName}」中`,
    );
    if (added > 0) onClose();
  };

  const handleCreate = () => {
    const name = newName.trim();
    if (!name) return;
    const id = createPlaylist(name);
    const added = addToPlaylist(id, tracks);
    pushToast('success', `已创建「${name}」并添加 ${added} 首`);
    setNewName('');
    onClose();
  };

  return (
    <Modal open={open} title="添加到歌单" onClose={onClose}>
      <p className="field-hint mb-2" style={{ marginTop: 0 }}>
        歌单保存在本设备浏览器中，不会上传到服务器。
      </p>
      <div style={{ maxHeight: 260, overflowY: 'auto', marginBottom: 14 }}>
        {playlists.length === 0 ? (
          <p className="text-dim" style={{ fontSize: 13, padding: '8px 0' }}>
            还没有歌单，在下方新建一个。
          </p>
        ) : (
          playlists.map((p) => (
            <button
              key={p.id}
              className="sidebar-playlist-item"
              style={{ fontSize: 14 }}
              onClick={() => handleAdd(p.id, p.name)}
            >
              <ListMusic size={16} />
              <span className="pl-name grow">{p.name}</span>
              <span className="text-dim" style={{ fontSize: 12 }}>
                {p.tracks.length} 首
              </span>
            </button>
          ))
        )}
      </div>
      <div className="row">
        <input
          className="input grow"
          placeholder="新建歌单名称…"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleCreate();
          }}
        />
        <button className="btn btn-primary" onClick={handleCreate} disabled={!newName.trim()}>
          <Plus size={16} /> 创建并添加
        </button>
      </div>
      {tracks.length === 1 ? (
        <p className="field-hint mt-1" style={{ marginBottom: 0 }}>
          将添加：{tracks[0]?.title}
        </p>
      ) : tracks.length > 1 ? (
        <p className="field-hint mt-1" style={{ marginBottom: 0 }}>
          将添加 {tracks.length} 首曲目
        </p>
      ) : null}
    </Modal>
  );
}