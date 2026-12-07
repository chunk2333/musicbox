/**
 * 搜索页：歌名/歌手/专辑即时搜索（300ms 防抖），结果分组展示（§6.3）。
 */
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Search, Music, Disc3, Mic2 } from 'lucide-react';
import { publicApi } from '../api';
import type { SearchResults } from '../types';
import { TrackList } from '../components/library/TrackList';
import { AlbumCard, ArtistCard } from '../components/library/CoverCard';
import { EmptyState } from '../components/common/EmptyState';

export function SearchPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const initialQ = searchParams.get('q') ?? '';
  const [q, setQ] = useState(initialQ);
  const [results, setResults] = useState<SearchResults | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // URL 变化（如顶栏搜索跳转）→ 同步输入框
  useEffect(() => {
    setQ(initialQ);
  }, [initialQ]);

  // 防抖即时搜索
  useEffect(() => {
    const query = q.trim();
    if (!query) {
      setResults(null);
      return;
    }
    const timer = setTimeout(() => {
      let cancelled = false;
      setLoading(true);
      publicApi
        .search(query)
        .then((res) => {
          if (!cancelled) {
            setResults(res);
            setError(null);
          }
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
    }, 300);
    return () => clearTimeout(timer);
  }, [q]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const query = q.trim();
    setSearchParams(query ? { q: query } : {});
  };

  const hasResults =
    results && (results.tracks.length > 0 || results.albums.length > 0 || results.artists.length > 0);

  return (
    <div>
      <h1 className="page-title">搜索</h1>
      <form onSubmit={submit} style={{ maxWidth: 480, marginBottom: 24 }} role="search">
        <div className="topbar-search" style={{ maxWidth: 'none' }}>
          <Search size={16} className="search-icon" />
          <input
            type="search"
            autoFocus
            placeholder="搜索歌曲、歌手或专辑…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="搜索输入"
          />
        </div>
      </form>

      {error ? <div className="error-block">搜索失败：{error}</div> : null}

      {!q.trim() ? (
        <EmptyState
          icon={<Search size={44} />}
          title="想听什么？"
          description="输入歌名、歌手或专辑名，结果会即时显示。"
        />
      ) : loading && !results ? (
        <div className="loading-block">
          <div className="spinner" />
        </div>
      ) : !hasResults ? (
        <EmptyState
          icon={<Music size={44} />}
          title={`没有找到与「${q.trim()}」相关的结果`}
          description="试试其他关键词，或检查拼写。"
        />
      ) : (
        <>
          {results && results.tracks.length > 0 ? (
            <section className="section">
              <div className="section-header">
                <h2 className="section-title">
                  <Music size={16} style={{ verticalAlign: -3, marginRight: 8 }} />
                  歌曲
                </h2>
                <button className="section-link" onClick={() => navigate(`/tracks?q=${encodeURIComponent(q.trim())}`)}>
                  查看全部
                </button>
              </div>
              <TrackList tracks={results.tracks.slice(0, 20)} showHeader={false} />
            </section>
          ) : null}

          {results && results.albums.length > 0 ? (
            <section className="section">
              <div className="section-header">
                <h2 className="section-title">
                  <Disc3 size={16} style={{ verticalAlign: -3, marginRight: 8 }} />
                  专辑
                </h2>
              </div>
              <div className="card-grid">
                {results.albums.map((a) => (
                  <AlbumCard key={a.id} album={a} />
                ))}
              </div>
            </section>
          ) : null}

          {results && results.artists.length > 0 ? (
            <section className="section">
              <div className="section-header">
                <h2 className="section-title">
                  <Mic2 size={16} style={{ verticalAlign: -3, marginRight: 8 }} />
                  歌手
                </h2>
              </div>
              <div className="card-grid">
                {results.artists.map((a) => (
                  <ArtistCard key={a.id} artist={a} />
                ))}
              </div>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}