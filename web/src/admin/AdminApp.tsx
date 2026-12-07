/**
 * 管理后台应用（设计文档 §6.4）：
 * 会话守卫（未登录/未初始化 → 登录页）+ 侧边导航 + 页面路由。
 * 后端已限定仅局域网可访问；前端同样不暴露后台入口细节。
 */
import { useEffect, useState, type FormEvent } from 'react';
import { NavLink, Route, Routes, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Upload,
  ScanSearch,
  Library,
  ListMusic,
  Settings,
  Music,
  LogOut,
  ArrowLeft,
  ShieldCheck,
} from 'lucide-react';
import { adminApi } from '../api';
import type { SessionInfo } from '../types';
import { useToastStore } from '../state/toast';
import { ToastHost } from '../components/common/ToastHost';
import { DashboardPage } from './DashboardPage';
import { UploadPage } from './UploadPage';
import { ScanPage } from './ScanPage';
import { LibraryPage } from './LibraryPage';
import { PlaylistsAdminPage } from './PlaylistsAdminPage';
import { SettingsPage } from './SettingsPage';

export function AdminApp() {
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const refreshSession = () => {
    adminApi
      .session()
      .then((s) => {
        setSession(s);
        setLoadError(null);
      })
      .catch((err: Error) => setLoadError(err.message));
  };

  useEffect(() => {
    refreshSession();
  }, []);

  if (loadError) {
    return (
      <div className="login-page">
        <div className="login-card">
          <div className="login-error">无法连接服务器：{loadError}</div>
          <button className="btn btn-primary btn-block" onClick={refreshSession}>
            重试
          </button>
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="login-page">
        <div className="spinner" />
      </div>
    );
  }

  if (session.needsSetup || !session.authenticated) {
    return <LoginPage needsSetup={session.needsSetup} onDone={refreshSession} />;
  }

  return <AdminShell onLogout={refreshSession} />;
}

// ---------------------------------------------------------------------------
// 登录 / 初始化设置
// ---------------------------------------------------------------------------

function LoginPage({ needsSetup, onDone }: { needsSetup: boolean; onDone: () => void }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (needsSetup && password !== confirm) {
      setError('两次输入的密码不一致');
      return;
    }
    setBusy(true);
    try {
      if (needsSetup) {
        await adminApi.setup(password);
      } else {
        await adminApi.login(password);
      }
      setPassword('');
      setConfirm('');
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-logo">
          <span className="logo-mark" style={{ width: 34, height: 34, borderRadius: 9, background: 'var(--accent)', color: 'var(--accent-text)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
            <Music size={19} />
          </span>
          MusicBox
        </div>
        <div className="login-sub">
          {needsSetup ? '首次使用：请设置管理员密码' : '管理员登录（仅局域网可访问）'}
        </div>

        {error ? <div className="login-error">{error}</div> : null}

        <form onSubmit={submit}>
          <div className="field">
            <label className="field-label" htmlFor="admin-password">
              {needsSetup ? '设置密码（至少 8 位）' : '密码'}
            </label>
            <input
              id="admin-password"
              className="input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={needsSetup ? 'new-password' : 'current-password'}
              autoFocus
            />
          </div>
          {needsSetup ? (
            <div className="field">
              <label className="field-label" htmlFor="admin-confirm">
                确认密码
              </label>
              <input
                id="admin-confirm"
                className="input"
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                autoComplete="new-password"
              />
            </div>
          ) : null}
          <button className="btn btn-primary btn-block btn-lg" type="submit" disabled={busy || !password}>
            {busy ? '处理中…' : needsSetup ? '设置密码并进入' : '登录'}
          </button>
        </form>

        {needsSetup ? (
          <p className="field-hint mt-2" style={{ marginBottom: 0, textAlign: 'center' }}>
            忘记密码时可在服务器上执行本地 CLI 重置（见部署文档）。
          </p>
        ) : (
          <p className="field-hint mt-2" style={{ marginBottom: 0, textAlign: 'center' }}>
            <ShieldCheck size={12} style={{ verticalAlign: -2 }} /> 后台仅局域网可访问；连续失败 5 次锁定 15 分钟
          </p>
        )}
        <div style={{ textAlign: 'center', marginTop: 18 }}>
          <NavLink to="/" className="section-link">
            <ArrowLeft size={12} style={{ verticalAlign: -2 }} /> 返回前台
          </NavLink>
        </div>
      </div>
      <ToastHost />
    </div>
  );
}

// ---------------------------------------------------------------------------
// 后台壳
// ---------------------------------------------------------------------------

function AdminShell({ onLogout }: { onLogout: () => void }) {
  const navigate = useNavigate();
  const pushToast = useToastStore((s) => s.push);

  const handleLogout = async () => {
    try {
      await adminApi.logout();
    } catch {
      /* 忽略 */
    }
    onLogout();
    navigate('/admin');
    pushToast('success', '已退出登录');
  };

  const navItems = [
    { to: '/admin', label: '仪表盘', icon: LayoutDashboard, end: true },
    { to: '/admin/upload', label: '上传', icon: Upload },
    { to: '/admin/scan', label: '扫描导入', icon: ScanSearch },
    { to: '/admin/library', label: '曲库管理', icon: Library },
    { to: '/admin/playlists', label: '共享歌单', icon: ListMusic },
    { to: '/admin/settings', label: '系统设置', icon: Settings },
  ];

  return (
    <div className="admin-shell">
      <header className="admin-header">
        <span className="admin-title">
          <Music size={17} className="text-accent" /> MusicBox 管理后台
        </span>
        <div className="row">
          <button className="btn btn-sm btn-ghost" onClick={() => navigate('/')}>
            <ArrowLeft size={14} /> 返回前台
          </button>
          <button className="btn btn-sm btn-ghost" onClick={handleLogout}>
            <LogOut size={14} /> 退出
          </button>
        </div>
      </header>
      <div className="admin-body">
        <nav className="admin-sidebar" style={{ paddingTop: 10 }}>
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `sidebar-item ${isActive ? 'active' : ''}`}
              style={{ margin: '0 8px', width: 'calc(100% - 16px)' }}
            >
              <item.icon size={18} />
              {item.label}
            </NavLink>
          ))}
          {/* 移动端横向标签 */}
          <div className="admin-mobile-tabs" style={{ margin: '10px 8px', display: 'none' }} />
        </nav>
        <main className="admin-main">
          <Routes>
            <Route index element={<DashboardPage />} />
            <Route path="upload" element={<UploadPage />} />
            <Route path="scan" element={<ScanPage />} />
            <Route path="library" element={<LibraryPage />} />
            <Route path="playlists" element={<PlaylistsAdminPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="*" element={<DashboardPage />} />
          </Routes>
        </main>
      </div>
      <ToastHost />
    </div>
  );
}