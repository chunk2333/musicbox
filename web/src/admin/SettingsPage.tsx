/**
 * 系统设置（设计文档 §6.4 第 7 项 + §9）：
 * 密码修改、局域网限定、运行参数、磁盘与系统信息、CLI 重置提示。
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { KeyRound, RefreshCw, HardDrive, Terminal } from 'lucide-react';
import { adminApi } from '../api';
import type { AdminSystemInfo, RuntimeSettings } from '../types';
import { formatBytes, formatUptimeSafe } from '../lib/format';
import { useToastStore } from '../state/toast';

export function SettingsPage() {
  const pushToast = useToastStore((s) => s.push);
  const [settings, setSettings] = useState<RuntimeSettings | null>(null);
  const [system, setSystem] = useState<AdminSystemInfo | null>(null);
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwBusy, setPwBusy] = useState(false);

  const load = useCallback(() => {
    adminApi.settings().then(setSettings).catch(() => undefined);
    adminApi.system().then(setSystem).catch(() => undefined);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const updateSetting = async (key: keyof RuntimeSettings, value: unknown) => {
    setSavingKey(key);
    try {
      const updated = await adminApi.updateSettings({ [key]: value } as Partial<RuntimeSettings>);
      setSettings(updated);
      pushToast('success', '设置已保存');
    } catch (err) {
      pushToast('error', `保存失败：${(err as Error).message}`);
      load();
    } finally {
      setSavingKey(null);
    }
  };

  const changePassword = async (e: FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      pushToast('error', '两次输入的新密码不一致');
      return;
    }
    setPwBusy(true);
    try {
      await adminApi.changePassword(currentPassword, newPassword);
      pushToast('success', '密码已修改（其他设备的登录已失效）');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err) {
      pushToast('error', `修改失败：${(err as Error).message}`);
    } finally {
      setPwBusy(false);
    }
  };

  if (!settings) {
    return (
      <div className="loading-block">
        <div className="spinner" />
      </div>
    );
  }

  return (
    <div>
      <div className="row-between mb-2">
        <div>
          <h1 className="page-title" style={{ marginBottom: 2 }}>系统设置</h1>
          <p className="page-subtitle" style={{ marginBottom: 0 }}>运行参数与安全选项</p>
        </div>
        <button className="btn btn-sm btn-ghost" onClick={load}>
          <RefreshCw size={14} /> 刷新
        </button>
      </div>

      {/* 安全 */}
      <section className="settings-section card">
        <h3>安全</h3>
        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-name">管理后台仅局域网可访问</div>
            <div className="setting-desc">
              开启后，非内网来源访问 /admin 与 /api/admin 一律返回 404（不暴露后台存在）。公网无 SSL 时的核心兜底，建议保持开启。
            </div>
          </div>
          <div className="setting-control">
            <label className="switch">
              <input
                type="checkbox"
                checked={settings.lanOnlyAdmin}
                disabled={savingKey === 'lanOnlyAdmin'}
                onChange={(e) => updateSetting('lanOnlyAdmin', e.target.checked)}
                aria-label="局域网限定"
              />
              <span className="slider" />
            </label>
          </div>
        </div>
        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-name">
              <KeyRound size={14} style={{ verticalAlign: -2 }} /> 修改管理员密码
            </div>
            <div className="setting-desc">
              忘记密码时可在服务器本地执行 CLI 重置：
              <code style={{ background: 'var(--bg-input)', padding: '1px 6px', borderRadius: 4 }}>
                node /srv/musicbox/app/dist/cli.js password 新密码
              </code>
            </div>
          </div>
        </div>
        <form onSubmit={changePassword} style={{ maxWidth: 420 }}>
          <div className="field">
            <label className="field-label" htmlFor="sp-cur">当前密码</label>
            <input
              id="sp-cur"
              className="input"
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              autoComplete="current-password"
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="sp-new">新密码（至少 8 位）</label>
            <input
              id="sp-new"
              className="input"
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              autoComplete="new-password"
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="sp-confirm">确认新密码</label>
            <input
              id="sp-confirm"
              className="input"
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              autoComplete="new-password"
            />
          </div>
          <button
            className="btn btn-primary btn-sm"
            type="submit"
            disabled={pwBusy || !currentPassword || !newPassword || !confirmPassword}
          >
            {pwBusy ? '修改中…' : '修改密码'}
          </button>
        </form>
      </section>

      {/* 运行参数 */}
      <section className="settings-section card">
        <h3>运行参数</h3>
        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-name">单 IP 并发播放流上限</div>
            <div className="setting-desc">超出返回 429（设计默认 4）</div>
          </div>
          <div className="setting-control">
            <NumberSetting
              value={settings.maxConcurrentStreams}
              min={1}
              max={32}
              saving={savingKey === 'maxConcurrentStreams'}
              onCommit={(v) => updateSetting('maxConcurrentStreams', v)}
              label="并发流上限"
            />
          </div>
        </div>
        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-name">单文件大小上限（MB）</div>
            <div className="setting-desc">Hi-Res FLAC 可达 GB 级（设计默认 2048）</div>
          </div>
          <div className="setting-control">
            <NumberSetting
              value={settings.maxUploadMb}
              min={64}
              max={8192}
              saving={savingKey === 'maxUploadMb'}
              onCommit={(v) => updateSetting('maxUploadMb', v)}
              label="上传大小上限"
            />
          </div>
        </div>
        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-name">磁盘剩余预警阈值（%）</div>
            <div className="setting-desc">低于该值仪表盘显示警告（设计默认 10）</div>
          </div>
          <div className="setting-control">
            <NumberSetting
              value={settings.diskWarnPct}
              min={1}
              max={50}
              saving={savingKey === 'diskWarnPct'}
              onCommit={(v) => updateSetting('diskWarnPct', v)}
              label="磁盘预警阈值"
            />
          </div>
        </div>
        <div className="setting-row">
          <div className="setting-info">
            <div className="setting-name">播放出错自动跳下一首</div>
            <div className="setting-desc">前台播放器遇到不可播曲目时自动继续队列</div>
          </div>
          <div className="setting-control">
            <label className="switch">
              <input
                type="checkbox"
                checked={settings.autoNextOnError}
                disabled={savingKey === 'autoNextOnError'}
                onChange={(e) => updateSetting('autoNextOnError', e.target.checked)}
                aria-label="错误自动下一首"
              />
              <span className="slider" />
            </label>
          </div>
        </div>
      </section>

      {/* 系统信息 */}
      <section className="settings-section card">
        <h3>
          <HardDrive size={15} style={{ verticalAlign: -3, marginRight: 6 }} />
          系统与磁盘
        </h3>
        {system ? (
          <>
            <div className="setting-row">
              <span className="text-sub">版本 / Node</span>
              <span>v{system.version} · {system.nodeVersion}</span>
            </div>
            <div className="setting-row">
              <span className="text-sub">运行时间</span>
              <span>{formatUptimeSafe(system.uptimeSec)}</span>
            </div>
            <div className="setting-row">
              <span className="text-sub">进程内存</span>
              <span>{formatBytes(system.memRssBytes)}</span>
            </div>
            <div className="setting-row">
              <span className="text-sub">磁盘</span>
              <span>
                剩余 {formatBytes(system.disk.freeBytes)} / {formatBytes(system.disk.totalBytes)}（
                {system.disk.freePct.toFixed(1)}%）
              </span>
            </div>
            <div className="setting-row">
              <span className="text-sub">曲库目录</span>
              <span style={{ fontSize: 12, fontFamily: 'ui-monospace, monospace' }}>{system.paths.library}</span>
            </div>
            <div className="setting-row">
              <span className="text-sub">数据库</span>
              <span style={{ fontSize: 12, fontFamily: 'ui-monospace, monospace' }}>{system.paths.db}</span>
            </div>
          </>
        ) : (
          <p className="text-dim">系统信息加载中…</p>
        )}
      </section>

      <p className="text-dim" style={{ fontSize: 12 }}>
        <Terminal size={12} style={{ verticalAlign: -2 }} /> 备份提示：data/ 目录（musicbox.db + library + covers + lyrics）整体打包即可完整备份曲库与元数据。
      </p>
    </div>
  );
}

function NumberSetting({
  value,
  min,
  max,
  saving,
  onCommit,
  label,
}: {
  value: number;
  min: number;
  max: number;
  saving: boolean;
  onCommit: (v: number) => void;
  label: string;
}) {
  const [text, setText] = useState(String(value));

  useEffect(() => {
    setText(String(value));
  }, [value]);

  const commit = () => {
    const n = parseInt(text, 10);
    if (!Number.isFinite(n) || n < min || n > max) {
      setText(String(value));
      return;
    }
    if (n !== value) onCommit(n);
  };

  return (
    <span className="row" style={{ gap: 6 }}>
      <input
        className="input"
        type="number"
        min={min}
        max={max}
        value={text}
        disabled={saving}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
        aria-label={label}
      />
      {saving ? <span className="text-dim" style={{ fontSize: 12 }}>保存中…</span> : null}
    </span>
  );
}