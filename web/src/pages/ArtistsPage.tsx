/** 歌手页：网格浏览（不设"热门曲目"——私人曲库无数据来源，§6.3 已确认） */
import { useEffect, useState } from 'react';
import { Mic2 } from 'lucide-react';
import { publicApi } from '../api';
import type { ArtistDto } from '../types';
import { ArtistCard } from '../components/library/CoverCard';
import { EmptyState } from '../components/common/EmptyState';

export function ArtistsPage() {
  const [artists, setArtists] = useState<ArtistDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    publicApi
      .artists({ limit: 500 })
      .then((res) => {
        if (!cancelled) setArtists(res.items);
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
  if (artists.length === 0) {
    return (
      <EmptyState
        icon={<Mic2 size={44} />}
        title="还没有歌手"
        description="入库的音乐会自动按歌手组织。"
      />
    );
  }

  return (
    <div>
      <h1 className="page-title">歌手</h1>
      <p className="page-subtitle">{artists.length} 位歌手</p>
      <div className="card-grid">
        {artists.map((a) => (
          <ArtistCard key={a.id} artist={a} />
        ))}
      </div>
    </div>
  );
}