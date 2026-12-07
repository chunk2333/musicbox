/** 专辑页：网格浏览 */
import { useEffect, useState } from 'react';
import { Disc3 } from 'lucide-react';
import { publicApi } from '../api';
import type { AlbumDto } from '../types';
import { AlbumCard } from '../components/library/CoverCard';
import { EmptyState } from '../components/common/EmptyState';

export function AlbumsPage() {
  const [albums, setAlbums] = useState<AlbumDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    publicApi
      .albums({ limit: 500 })
      .then((res) => {
        if (!cancelled) setAlbums(res.items);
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
  }, []);

  if (loading) {
    return (
      <div className="loading-block">
        <div className="spinner" />
      </div>
    );
  }
  if (error) return <div className="error-block">加载失败：{error}</div>;
  if (albums.length === 0) {
    return (
      <EmptyState
        icon={<Disc3 size={44} />}
        title="还没有专辑"
        description="入库的音乐会自动按歌手/专辑组织。"
      />
    );
  }

  return (
    <div>
      <h1 className="page-title">专辑</h1>
      <p className="page-subtitle">{albums.length} 张专辑</p>
      <div className="card-grid">
        {albums.map((a) => (
          <AlbumCard key={a.id} album={a} />
        ))}
      </div>
    </div>
  );
}