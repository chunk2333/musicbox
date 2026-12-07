/**
 * 前台应用壳：侧边栏 + 顶栏 + 页面内容 + 播放底栏 + 移动端底部导航。
 * 队列抽屉/Toast 由 App 根部全局渲染（全屏播放页也可用）。
 * 移动端：侧边栏隐藏，底部导航 + 紧凑播放栏。
 */
import { useEffect } from 'react';
import { Outlet } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';
import { BottomNav } from './BottomNav';
import { PlayerBar } from '../player/PlayerBar';
import { useLocalStore } from '../../state/local';

export function AppLayout() {
  const theme = useLocalStore((s) => s.theme);

  // 主题同步到 <html data-theme>
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  return (
    <div className="app-shell">
      <div className="app-body">
        <Sidebar />
        <div className="main-area">
          <TopBar />
          <main className="page-scroll">
            <Outlet />
          </main>
        </div>
      </div>
      <PlayerBar />
      <BottomNav />
    </div>
  );
}