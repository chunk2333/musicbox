/** 移动端底部导航 */
import { NavLink } from 'react-router-dom';
import { Home, Disc3, Search, Library } from 'lucide-react';

export function BottomNav() {
  const items = [
    { to: '/', label: '首页', icon: Home, end: true },
    { to: '/albums', label: '音乐库', icon: Disc3 },
    { to: '/search', label: '搜索', icon: Search },
    { to: '/playlists', label: '歌单', icon: Library },
  ];
  return (
    <nav className="bottom-nav">
      {items.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.end}
          className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
        >
          <item.icon size={20} />
          {item.label}
        </NavLink>
      ))}
    </nav>
  );
}