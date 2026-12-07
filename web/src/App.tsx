/**
 * 应用根：路由 + 音频引擎 + 全局队列抽屉/Toast。
 * 前台页面在 AppLayout 内；全屏播放页与管理后台为独立布局。
 */
import { useEffect } from 'react';
import { Routes, Route } from 'react-router-dom';
import { AppLayout } from './components/layout/AppLayout';
import { HomePage } from './pages/HomePage';
import { AlbumsPage } from './pages/AlbumsPage';
import { AlbumDetailPage } from './pages/AlbumDetailPage';
import { ArtistsPage } from './pages/ArtistsPage';
import { ArtistDetailPage } from './pages/ArtistDetailPage';
import { TracksPage } from './pages/TracksPage';
import { SearchPage } from './pages/SearchPage';
import { PlaylistsPage } from './pages/PlaylistsPage';
import { PlaylistDetailPage } from './pages/PlaylistDetailPage';
import { FullPlayerPage } from './components/player/FullPlayerPage';
import { QueueDrawer } from './components/player/QueueDrawer';
import { ToastHost } from './components/common/ToastHost';
import { AdminApp } from './admin/AdminApp';
import { useAudioEngine } from './audio/engine';
import { usePlayerStore } from './state/player';
import { publicApi } from './api';

export default function App() {
  useAudioEngine();

  // 服务端播放配置（错误自动下一首等）
  useEffect(() => {
    publicApi
      .config()
      .then((cfg) => usePlayerStore.getState().setAutoNextOnError(cfg.autoNextOnError))
      .catch(() => undefined);
  }, []);

  return (
    <>
      <Routes>
        <Route element={<AppLayout />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/albums" element={<AlbumsPage />} />
          <Route path="/albums/:id" element={<AlbumDetailPage />} />
          <Route path="/artists" element={<ArtistsPage />} />
          <Route path="/artists/:id" element={<ArtistDetailPage />} />
          <Route path="/tracks" element={<TracksPage />} />
          <Route path="/search" element={<SearchPage />} />
          <Route path="/playlists" element={<PlaylistsPage />} />
          <Route path="/playlists/:id" element={<PlaylistDetailPage />} />
        </Route>
        <Route path="/player" element={<FullPlayerPage />} />
        <Route path="/admin/*" element={<AdminApp />} />
        <Route path="*" element={<HomePage />} />
      </Routes>
      <QueueDrawer />
      <ToastHost />
    </>
  );
}