/**
 * 仪表盘（设计文档 §6.4 第 2 项）：曲库统计、磁盘占用、待完善提醒、
 * 最近导入记录、系统健康信息。
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Music,
  Disc3,
  Mic2,
  Clock,
  HardDrive,
  AlertTriangle,
  Wand2,
  RefreshCw,
  ShieldCheck,
  Activity,
} from 'lucide-react';
import { adminApi } from '../api';
import type { StatsDto, AdminSystemInfo } from '../types';
import { formatBytes, formatTotalDuration, formatDateTime, formatRelative } from '../lib/format';
import { useToastStore } from '../state/toast';

export function DashboardPage() {
  const navigate = useNavigate();
  const pushToast = useToastStore((s) => s.push);
  const [stats, setStats] = useState<StatsDto | null>(null);
  const [system, setSystem] = useState<AdminSystemInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);

  const load = useCallback(() => {
    let cancelled = false;
    Promise.all([adminApi.stats(), adminApi.system()])
      .then(([s, sys]) => {
        if (cancelled) return;
        setStats(s);
        setSystem(sys);
      })
      .catch((err: Error) => {
        if (!cancelled) pushToast('error', `加载失败：${err.message}`);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [pushToast]);

  useEffect(() => load(), [load]);

  const runConsistency = async () => {
    setChecking(true);
    try {
      const report = await adminApi.consistencyCheck();
      pushToast(
        report.missing > 0 ? 'error' : 'success',
        `一致性检查完成：检查 ${report.checked} 首，缺失 ${report.missing}，恢复 ${report.restored}`,
      );
      load();
    } catch (err) {
      pushToast('error', `检查失败：${(err as Error).message}`);
    } finally {
      setChecking(false);
    }
  };

  if (loading) {
    return (
      <div className="loading-block">
        <div className="spinner" />
      </div>
    );
  }
  if (!stats) {
    return <div className="error-block">无法加载统计数据</div>;
  }

  const diskWarn = stats.disk.freePct < 10;
  const diskCritical = stats.disk.freePct < 5;

  return (
    <div>
      <div className="row-between mb-2">
        <div>
          <h1 className="page-title" style={{ marginBottom: 2 }}>仪表盘</h1>
          <p className="page-subtitle" style={{ marginBottom: 0 }}>曲库与系统状态概览</p>
        </div>
        <div className="row">
          <button className="btn btn-sm btn-ghost" onClick={runConsistency} disabled={checking}>
            <ShieldCheck size={14} /> {checking ? '检查中…' : '一致性检查'}
          </button>
          <button className="btn btn-sm btn-ghost" onClick={load}>
            <RefreshCw size={14} /> 刷新
          </button>
        </div>
      </div>

      {diskCritical || diskWarn ? (
        <div className={`alert-banner ${diskCritical ? 'error' : 'warn'}`}>
          <AlertTriangle size={17} />
          磁盘空间不足：剩余 {stats.disk.freePct.toFixed(1)}%（{formatBytes(stats.disk.freeBytes)}）。
          {diskCritical ? '请立即清理或扩容，否则导入将失败。' : '建议关注曲库增长。'}
        </div>
      ) : null}

      <div className="stat-grid">
        <div className="stat-card">
          <span className="stat-label">
            <Music size={14} /> 歌曲
          </span>
          <span className="stat-value">{stats.tracks}</span>
          <span className="stat-sub">
            {stats.tracksOk} 正常 · {stats.tracksPending} 待完善 · {stats.tracksMissing} 缺失
          </span>
        </div>
        <div className="stat-card">
          <span className="stat-label">
            <Disc3 size={14} /> 专辑
          </span>
          <span className="stat-value">{stats.albums}</span>
        </div>
        <div className="stat-card">
          <span className="stat-label">
            <Mic2 size={14} /> 歌手
          </span>
          <span className="stat-value">{stats.artists}</span>
        </div>
        <div className="stat-card">
          <span className="stat-label">
            <Clock size={14} /> 总时长
          </span>
          <span className="stat-value" style={{ fontSize: 20 }}>
            {formatTotalDuration(stats.totalDurationMs)}
          </span>
        </div>
        <div className="stat-card">
          <span className="stat-label">
            <HardDrive size={14} /> 曲库占用
          </span>
          <span className="stat-value" style={{ fontSize: 20 }}>
            {formatBytes(stats.libraryBytes)}
          </span>
          <div className="disk-bar" title={`磁盘剩余 ${stats.disk.freePct.toFixed(1)}%`}>
            <div
              className={`fill ${diskCritical ? 'critical' : diskWarn ? 'warn' : ''}`}
              style={{ width: `${Math.min(100, 100 - stats.disk.freePct)}%` }}
            />
          </div>
          <span className="stat-sub">
            磁盘剩余 {formatBytes(stats.disk.freeBytes)} / {formatBytes(stats.disk.totalBytes)}（
            {stats.disk.freePct.toFixed(1)}%）
          </span>
        </div>
        <div
          className={`stat-card clickable ${stats.tracksPending > 0 ? 'warn' : ''}`}
          onClick={() => navigate('/admin/library?tab=pending')}
          title="查看待完善曲目"
        >
          <span className="stat-label">
            <Wand2 size={14} /> 待完善
          </span>
          <span className="stat-value">{stats.tracksPending + stats.tracksMissing}</span>
          <span className="stat-sub">元数据缺失 {stats.tracksPending} · 文件缺失 {stats.tracksMissing}</span>
        </div>
        <div
          className="stat-card clickable"
          onClick={() => navigate('/admin/library?tab=suggestions')}
          title="查看元数据建议"
        >
          <span className="stat-label">
            <Wand2 size={14} /> 待处理建议
          </span>
          <span className="stat-value">{stats.suggestionsPending}</span>
          <span className="stat-sub">在线匹配建议（需人工确认）</span>
        </div>
      </div>

      <div className="row" style={{ gap: 20, flexWrap: 'wrap', alignItems: 'stretch' }}>
        {/* 最近任务 */}
        <section className="card grow" style={{ minWidth: 320 }}>
          <h3 style={{ fontSize: 15, marginBottom: 12 }}>最近导入记录</h3>
          {stats.recentJobs.length === 0 ? (
            <p className="text-dim" style={{ fontSize: 13 }}>暂无导入记录。去「上传」或「扫描导入」添加音乐。</p>
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>类型</th>
                    <th>状态</th>
                    <th>时间</th>
                    <th>概要</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.recentJobs.map((job) => {
                    const st = job.stats as { imported?: number; duplicate?: number; rejected?: number; failed?: number; total?: number } | null;
                    return (
                      <tr key={job.id}>
                        <td>{job.kind === 'upload' ? '上传' : '扫描'}</td>
                        <td>
                          <span
                            className={`chip ${
                              job.status === 'done'
                                ? 'chip-ok'
                                : job.status === 'running'
                                  ? 'chip-info'
                                  : 'chip-error'
                            }`}
                          >
                            {job.status === 'done' ? '完成' : job.status === 'running' ? '进行中' : job.status === 'interrupted' ? '中断' : '失败'}
                          </span>
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>{formatRelative(job.createdAt)}</td>
                        <td className="text-sub" style={{ fontSize: 12.5 }}>
                          {st
                            ? `入 ${st.imported ?? 0} · 重 ${st.duplicate ?? 0} · 拒 ${st.rejected ?? 0} · 败 ${st.failed ?? 0}`
                            : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* 系统健康 */}
        <section className="card" style={{ width: 320, flexShrink: 0 }}>
          <h3 style={{ fontSize: 15, marginBottom: 12 }}>
            <Activity size={15} style={{ verticalAlign: -3, marginRight: 6 }} />
            系统状态
          </h3>
          <div className="setting-row" style={{ padding: '7px 0' }}>
            <span className="text-sub" style={{ fontSize: 13 }}>版本</span>
            <span style={{ fontSize: 13 }}>v{stats.version}（Node {stats.nodeVersion}）</span>
          </div>
          <div className="setting-row" style={{ padding: '7px 0' }}>
            <span className="text-sub" style={{ fontSize: 13 }}>运行时间</span>
            <span style={{ fontSize: 13 }}>{formatUptime(stats.uptimeSec)}</span>
          </div>
          <div className="setting-row" style={{ padding: '7px 0' }}>
            <span className="text-sub" style={{ fontSize: 13 }}>进程内存</span>
            <span style={{ fontSize: 13 }}>{formatBytes(stats.memRssBytes)}</span>
          </div>
          <div className="setting-row" style={{ padding: '7px 0' }}>
            <span className="text-sub" style={{ fontSize: 13 }}>活动音频流</span>
            <span style={{ fontSize: 13 }}>{stats.activeStreams}</span>
          </div>
          <div className="setting-row" style={{ padding: '7px 0' }}>
            <span className="text-sub" style={{ fontSize: 13 }}>数据库大小</span>
            <span style={{ fontSize: 13 }}>{formatBytes(stats.dbBytes)}</span>
          </div>
          {system ? (
            <div className="setting-row" style={{ padding: '7px 0', borderBottom: 'none' }}>
              <span className="text-sub" style={{ fontSize: 13 }}>在线匹配服务</span>
              <span style={{ fontSize: 12.5 }}>
                MusicBrainz：
                <ServiceDot ok={system.suggestionStatus.musicbrainz.ok} />
                {'  '}封面库：
                <ServiceDot ok={system.suggestionStatus.coverArtArchive.ok} />
              </span>
            </div>
          ) : null}
        </section>
      </div>

      <p className="text-dim mt-3" style={{ fontSize: 12 }}>
        数据时间：{formatDateTime(new Date().toISOString())}（本机时区）
      </p>
    </div>
  );
}

function ServiceDot({ ok }: { ok: boolean | null }) {
  if (ok === null) return <span className="text-dim">未探测</span>;
  return ok ? (
    <span className="text-accent">正常</span>
  ) : (
    <span className="text-error">不可达</span>
  );
}

function formatUptime(sec: number): string {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d} 天 ${h} 小时`;
  if (h > 0) return `${h} 小时 ${m} 分`;
  return `${m} 分钟`;
}