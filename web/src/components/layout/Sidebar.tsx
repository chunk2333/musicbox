/**
 * 桌面侧边栏：导航 + 我的歌单（本地）+ 主题切换。
 * 歌单区域明确提示"保存在本设备浏览器"。
 */
import { NavLink, useNavigate } from 'react-router-dom';
import {
  Home,
  Library,
  Disc3,
  Mic2,
  ListMusic,
  Search,
  Music,
  Plus,
  Moon,
  Sun,
  Shield,
} from 'lucide-react';
import { useLocalStore } from '../../state/local';

export function Sidebar() {
  const navigate = useNavigate();
  const playlists = useLocalStore((s) => s.playlists);
  const theme = useLocalStore((s) => s.theme);
  const setTheme = useLocalStore((s) => s.setTheme);
  const createPlaylist = useLocalStore((s) => s.createPlaylist);

  const navItems = [
    { to: '/', label: '首页', icon: Home, end: true },
    { to: '/albums', label: '专辑', icon: Disc3 },
    { to: '/artists', label: '歌手', icon: Mic2 },
    { to: '/tracks', label: '歌曲', icon: ListMusic },
    { to: '/search', label: '搜索', icon: Search },
    { to: '/playlists', label: '歌单', icon: Library },
  ];

  return (
    <aside className="sidebar">
      <div className="sidebar-logo">
        <span className="logo-mark">
          <Music size={17} />
        </span>
        MusicBox
      </div>

      <nav className="sidebar-nav">
        {navItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) => `sidebar-item ${isActive ? 'active' : ''}`}
          >
            <item.icon size={20} />
            {item.label}
          </NavLink>
        ))}
      </nav>

      <div className="sidebar-section">
        我的歌单
        <button
          className="icon-btn"
          title="新建歌单"
          aria-label="新建歌单"
          onClick={() => {
            const id = createPlaylist(`新歌单 ${playlists.length + 1}`);
            navigate(`/playlists/${id}`);
          }}
        >
          <Plus size={16} />
        </button>
      </div>

      <div className="sidebar-playlists">
        {playlists.length === 0 ? (
          <div className="sidebar-empty">
            歌单保存在本设备浏览器中。
            <br />
            在歌曲上点「添加到歌单」即可创建。
          </div>
        ) : (
          playlists.map((p) => (
            <NavLink
              key={p.id}
              to={`/playlists/${p.id}`}
              className={({ isActive }) => `sidebar-playlist-item ${isActive ? 'active' : ''}`}
            >
              <ListMusic size={15} />
              <span className="pl-name">{p.name}</span>
            </NavLink>
          ))
        )}
      </div>

      <div className="sidebar-footer">
        <button
          className="icon-btn"
          title={theme === 'dark' ? '切换浅色模式' : '切换深色模式'}
          aria-label="切换主题"
          onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
        >
          {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
        </button>
        <button
          className="icon-btn"
          title="管理员后台（仅局域网）"
          aria-label="管理员后台"
          onClick={() => navigate('/admin')}
        >
          <Shield size={17} />
        </button>
        <span className="version">v1.0.0</span>
      </div>
    </aside>
  );
}