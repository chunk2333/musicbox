/**
 * 全部歌曲页：平铺列表，支持排序（§6.3）。
 * 支持 ?q= 搜索参数（搜索页"查看全部"跳转）。
 */
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ListMusic } from 'lucide-react';
import { publicApi } from '../api';
import type { TrackDto } from '../types';
import { TrackList } from '../components/library/TrackList';
import { EmptyState } from '../components/common/EmptyState';

const PAGE_SIZE = 200;

export function TracksPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const q = searchParams.get('q') ?? '';

  const [sort, setSort] = useState('created');
  const [order, setOrder] = useState<'asc' | 'desc'>('desc');
  const [tracks, setTracks] = useState<TrackDto[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    let cancelled = false;
    setLoading(true);
    publicApi
      .tracks({ sort, order, limit: PAGE_SIZE, offset: 0, q: q || undefined })
      .then((res) => {
        if (cancelled) return;
        setTracks(res.items);
        setTotal(res.total);
        setError(null);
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
  }, [sort, order, q]);

  useEffect(() => load(), [load]);

  const onSortChange = (key: string) => {
    if (sort === key) {
      setOrder(order === 'asc' ? 'desc' : 'asc');
    } else {
      setSort(key);
      setOrder('asc');
    }
  };

  if (loading && tracks.length === 0) {
    return (
      <div className="loading-block">
        <div className="spinner" />
      </div>
    );
  }
  if (error) return <div className="error-block">加载失败：{error}</div>;
  if (tracks.length === 0) {
    return (
      <EmptyState
        icon={<ListMusic size={44} />}
        title={q ? `没有找到与「${q}」相关的歌曲` : '曲库为空'}
        description={q ? '换个关键词试试。' : '管理员入库后会显示在这里。'}
      />
    );
  }

  return (
    <div>
      <h1 className="page-title">{q ? `搜索「${q}」` : '全部歌曲'}</h1>
      <p className="page-subtitle">
        {total} 首{q ? '（点击列头排序）' : ''}
        {q ? (
          <button
            className="section-link"
            style={{ marginLeft: 10 }}
            onClick={() => setSearchParams({})}
          >
            清除搜索
          </button>
        ) : null}
      </p>
      <TrackList
        tracks={tracks}
        sort={{ key: sort, order }}
        onSortChange={onSortChange}
        emptyHint="暂无曲目"
      />
    </div>
  );
}