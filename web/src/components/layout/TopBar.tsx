/** 顶栏：前进/后退 + 搜索框 + 主题切换（桌面） */
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Search, Sun, Moon } from 'lucide-react';
import { useLocalStore } from '../../state/local';

export function TopBar() {
  const navigate = useNavigate();
  const theme = useLocalStore((s) => s.theme);
  const setTheme = useLocalStore((s) => s.setTheme);
  const [q, setQ] = useState('');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const query = q.trim();
    if (query) navigate(`/search?q=${encodeURIComponent(query)}`);
  };

  return (
    <header className="topbar">
      <button className="icon-btn" onClick={() => navigate(-1)} title="后退" aria-label="后退">
        <ChevronLeft size={20} />
      </button>
      <button className="icon-btn" onClick={() => navigate(1)} title="前进" aria-label="前进">
        <ChevronRight size={20} />
      </button>

      <form className="topbar-search" onSubmit={submit} role="search">
        <Search size={15} className="search-icon" />
        <input
          type="search"
          placeholder="搜索歌曲、歌手或专辑…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label="搜索"
        />
      </form>

      <div className="grow" />
      <button
        className="icon-btn hide-mobile"
        onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
        title={theme === 'dark' ? '切换浅色模式' : '切换深色模式'}
        aria-label="切换主题"
      >
        {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
      </button>
    </header>
  );
}