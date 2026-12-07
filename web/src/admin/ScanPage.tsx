/**
 * 扫描导入页（设计文档 §6.4 第 4 项）：扫描目录配置、手动触发、
 * 结果预览（新增/重复/不支持/失败）与确认入库、扫描历史日志。
 * 复制语义：原目录文件保持不动。
 */
import { useCallback, useEffect, useState } from 'react';
import { FolderPlus, X, ScanSearch, Import, History, AlertCircle } from 'lucide-react';
import { adminApi } from '../api';
import type { ImportJobDto, ScanItem, ScanPreview } from '../types';
import { formatBytes, formatDateTime } from '../lib/format';
import { useToastStore } from '../state/toast';

export function ScanPage() {
  const pushToast = useToastStore((s) => s.push);
  const [dirs, setDirs] = useState<string[]>([]);
  const [newDir, setNewDir] = useState('');
  const [savingDirs, setSavingDirs] = useState(false);

  const [preview, setPreview] = useState<ScanPreview | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [scanning, setScanning] = useState(false);
  const [importing, setImporting] = useState(false);
  const [history, setHistory] = useState<ImportJobDto[]>([]);
  const [error, setError] = useState<string | null>(null);

  const loadDirs = useCallback(() => {
    adminApi
      .scanDirs()
      .then((res) => setDirs(res.dirs))
      .catch((err: Error) => setError(err.message));
  }, []);

  const loadHistory = useCallback(() => {
    adminApi
      .scanHistory(10)
      .then((res) => setHistory(res.items))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    loadDirs();
    loadHistory();
  }, [loadDirs, loadHistory]);

  const saveDirs = async (next: string[]) => {
    setSavingDirs(true);
    try {
      const res = await adminApi.setScanDirs(next);
      setDirs(res.dirs);
      pushToast('success', '扫描目录已保存');
    } catch (err) {
      pushToast('error', `保存失败：${(err as Error).message}`);
    } finally {
      setSavingDirs(false);
    }
  };

  const addDir = () => {
    const d = newDir.trim();
    if (!d) return;
    if (dirs.includes(d)) {
      pushToast('info', '该目录已在列表中');
      return;
    }
    saveDirs([...dirs, d]);
    setNewDir('');
  };

  const runPreview = async () => {
    setScanning(true);
    setError(null);
    try {
      const res = await adminApi.scanPreview();
      setPreview(res);
      setSelected(new Set(res.items.filter((i) => i.status === 'new').map((i) => i.path)));
      if (res.summary.new === 0) {
        pushToast('info', '扫描完成：没有可入库的新文件');
      }
    } catch (err) {
      setError((err as Error).message);
      pushToast('error', `扫描失败：${(err as Error).message}`);
    } finally {
      setScanning(false);
    }
  };

  const runImport = async () => {
    if (!preview) return;
    const paths = preview.items.filter((i) => selected.has(i.path)).map((i) => i.path);
    if (paths.length === 0) {
      pushToast('info', '没有选中的文件');
      return;
    }
    setImporting(true);
    try {
      const res = await adminApi.scanImport(preview.scanId, paths);
      pushToast(
        res.failed > 0 ? 'error' : 'success',
        `导入完成：成功 ${res.imported}，失败 ${res.failed}`,
      );
      setPreview(null);
      setSelected(new Set());
      loadHistory();
    } catch (err) {
      pushToast('error', `导入失败：${(err as Error).message}`);
    } finally {
      setImporting(false);
    }
  };

  const toggleSelect = (path: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const selectedCount = preview ? preview.items.filter((i) => selected.has(i.path)).length : 0;

  return (
    <div>
      <h1 className="page-title" style={{ marginBottom: 2 }}>扫描导入</h1>
      <p className="page-subtitle">
        配置服务器本地目录 → 预览扫描结果 → 确认入库。导入为<b>复制</b>语义，原目录文件保持不动；非音乐文件自动忽略。
      </p>

      {/* 目录配置 */}
      <section className="card mb-3">
        <h3 style={{ fontSize: 15, marginBottom: 10 }}>扫描目录</h3>
        {dirs.length === 0 ? (
          <p className="text-dim" style={{ fontSize: 13 }}>
            尚未配置扫描目录。添加一个服务器本地路径（运行账户需可读，见部署文档权限检查）。
          </p>
        ) : (
          <div className="row" style={{ flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            {dirs.map((d) => (
              <span className="dir-chip" key={d}>
                {d}
                <button
                  className="icon-btn"
                  style={{ width: 22, height: 22 }}
                  title="移除目录"
                  aria-label={`移除目录 ${d}`}
                  onClick={() => saveDirs(dirs.filter((x) => x !== d))}
                >
                  <X size={13} />
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="row" style={{ maxWidth: 560 }}>
          <input
            className="input grow"
            placeholder="/srv/music 或 /home/user/Music（绝对路径）"
            value={newDir}
            onChange={(e) => setNewDir(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') addDir();
            }}
            aria-label="新扫描目录路径"
          />
          <button className="btn btn-ghost" onClick={addDir} disabled={!newDir.trim() || savingDirs}>
            <FolderPlus size={15} /> 添加
          </button>
        </div>
      </section>

      {/* 预览 */}
      <section className="card mb-3">
        <div className="row-between mb-2">
          <h3 style={{ fontSize: 15 }}>扫描预览</h3>
          <button className="btn btn-primary btn-sm" onClick={runPreview} disabled={scanning || dirs.length === 0}>
            <ScanSearch size={15} /> {scanning ? '扫描中（大曲库需要一些时间）…' : '开始扫描'}
          </button>
        </div>

        {error ? <div className="alert-banner error"><AlertCircle size={16} /> {error}</div> : null}

        {!preview && !scanning ? (
          <p className="text-dim" style={{ fontSize: 13 }}>
            {dirs.length === 0 ? '请先配置扫描目录。' : '点击「开始扫描」生成预览；确认后才执行入库。'}
          </p>
        ) : null}

        {preview ? (
          <>
            <div className="scan-summary">
              <span className="sum-chip">共 {preview.summary.total} 个文件</span>
              <span className="sum-chip new">将新增 {preview.summary.new}</span>
              <span className="sum-chip dup">已存在 {preview.summary.duplicate}</span>
              <span className="sum-chip unsup">不支持 {preview.summary.unsupported}</span>
              <span className="sum-chip err">读取失败 {preview.summary.error}</span>
            </div>

            <div className="table-wrap" style={{ maxHeight: 420, overflowY: 'auto' }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th style={{ width: 36 }} />
                    <th>状态</th>
                    <th>文件</th>
                    <th>标签</th>
                    <th style={{ textAlign: 'right' }}>大小</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.items.map((item) => (
                    <ScanRow
                      key={item.path}
                      item={item}
                      checked={selected.has(item.path)}
                      onToggle={() => toggleSelect(item.path)}
                    />
                  ))}
                </tbody>
              </table>
            </div>

            <div className="row-between mt-2">
              <span className="text-sub" style={{ fontSize: 13 }}>
                已选 {selectedCount} 个文件待入库
              </span>
              <div className="row">
                <button className="btn btn-ghost btn-sm" onClick={() => setPreview(null)}>
                  放弃预览
                </button>
                <button
                  className="btn btn-primary btn-sm"
                  onClick={runImport}
                  disabled={importing || selectedCount === 0}
                >
                  <Import size={15} /> {importing ? '入库中…' : `确认入库（${selectedCount}）`}
                </button>
              </div>
            </div>
          </>
        ) : null}
      </section>

      {/* 历史 */}
      <section className="card">
        <h3 style={{ fontSize: 15, marginBottom: 10 }}>
          <History size={15} style={{ verticalAlign: -3, marginRight: 6 }} />
          扫描历史
        </h3>
        {history.length === 0 ? (
          <p className="text-dim" style={{ fontSize: 13 }}>暂无扫描记录。</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>目录</th>
                  <th>状态</th>
                  <th>时间</th>
                  <th>结果</th>
                </tr>
              </thead>
              <tbody>
                {history.map((job) => {
                  const st = job.stats as { phase?: string; imported?: number; failed?: number; summary?: { total?: number; new?: number } } | null;
                  return (
                    <tr key={job.id}>
                      <td>{job.id}</td>
                      <td style={{ fontSize: 12, maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={job.source ?? ''}>
                        {job.source}
                      </td>
                      <td>
                        <span className={`chip ${job.status === 'done' ? 'chip-ok' : job.status === 'running' ? 'chip-info' : 'chip-error'}`}>
                          {job.status === 'done' ? '完成' : job.status === 'running' ? '进行中' : job.status === 'interrupted' ? '中断' : '失败'}
                        </span>
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(job.createdAt)}</td>
                      <td className="text-sub" style={{ fontSize: 12.5 }}>
                        {st?.phase === 'import'
                          ? `入库 ${st.imported ?? 0} · 失败 ${st.failed ?? 0}`
                          : st?.summary
                            ? `扫描 ${st.summary.total ?? 0} 个 · 可入库 ${st.summary.new ?? 0}`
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
    </div>
  );
}

function ScanRow({ item, checked, onToggle }: { item: ScanItem; checked: boolean; onToggle: () => void }) {
  const statusChip =
    item.status === 'new' ? (
      <span className="chip chip-ok">将新增</span>
    ) : item.status === 'duplicate' ? (
      <span className="chip chip-info">已存在</span>
    ) : item.status === 'unsupported' ? (
      <span className="chip chip-warn">不支持</span>
    ) : (
      <span className="chip chip-error">失败</span>
    );
  return (
    <tr>
      <td>
        {item.status === 'new' ? (
          <input type="checkbox" checked={checked} onChange={onToggle} aria-label={`选择 ${item.path}`} />
        ) : null}
      </td>
      <td>{statusChip}</td>
      <td style={{ fontSize: 12.5, maxWidth: 340, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={item.path}>
        {item.path}
        {item.reason ? (
          <div className="text-dim" style={{ fontSize: 11.5 }}>
            {item.reason}
          </div>
        ) : null}
      </td>
      <td className="text-sub" style={{ fontSize: 12.5 }}>
        {item.title || item.artist || item.album ? (
          <>
            {item.title ?? '—'} · {item.artist ?? '未知歌手'} · {item.album ?? '未知专辑'}
          </>
        ) : (
          '—'
        )}
      </td>
      <td style={{ textAlign: 'right', fontSize: 12.5 }}>{item.sizeBytes > 0 ? formatBytes(item.sizeBytes) : '—'}</td>
    </tr>
  );
}