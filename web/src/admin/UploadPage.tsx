/**
 * 上传页（设计文档 §6.4 第 3 项）：拖拽/选择上传、队列与进度、失败原因列表。
 * 支持单文件、多文件、专辑 zip；逐文件进度与结果（已入库/已存在/拒收原因）。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { UploadCloud, X, FileAudio, FileArchive, CheckCircle2, AlertCircle, Loader2, Ban } from 'lucide-react';
import { adminApi } from '../api';
import type { ImportJobDto, UploadResponse } from '../types';
import { formatBytes, formatRelative } from '../lib/format';
import { useToastStore } from '../state/toast';

interface QueueItem {
  id: string;
  file: File;
  status: 'queued' | 'uploading' | 'done';
  progress: number;
  result?: UploadResponse['results'][number];
  xhr?: XMLHttpRequest;
}

const ACCEPT = '.mp3,.flac,.zip';

let itemSeq = 0;

export function UploadPage() {
  const pushToast = useToastStore((s) => s.push);
  const [items, setItems] = useState<QueueItem[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [jobs, setJobs] = useState<ImportJobDto[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const itemsRef = useRef<QueueItem[]>([]);
  const runningRef = useRef(false);

  itemsRef.current = items;

  const loadJobs = useCallback(() => {
    adminApi
      .uploadJobs(10)
      .then((res) => setJobs(res.items))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    loadJobs();
  }, [loadJobs]);

  const updateItem = (id: string, patch: Partial<QueueItem>) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  };

  /** 处理单个上传（含进度回调）；队列顺序执行（局域网带宽充足，避免并发竞态） */
  const processItem = useCallback(
    async (item: QueueItem) => {
      updateItem(item.id, { status: 'uploading', progress: 0 });
      try {
        const result = await new Promise<UploadResponse>((resolve, reject) => {
          const fd = new FormData();
          fd.append('files', item.file);
          const xhr = new XMLHttpRequest();
          updateItem(item.id, { xhr });
          xhr.open('POST', '/api/admin/upload');
          xhr.setRequestHeader('x-musicbox-csrf', '1');
          xhr.withCredentials = true;
          xhr.upload.onprogress = (e) => {
            if (e.lengthComputable) {
              updateItem(item.id, { progress: Math.round((e.loaded / e.total) * 100) });
            }
          };
          xhr.onload = () => {
            try {
              const body = JSON.parse(xhr.responseText) as UploadResponse & {
                error?: { code?: string; message?: string };
              };
              if (xhr.status >= 200 && xhr.status < 300) resolve(body);
              else reject(new Error(body?.error?.message ?? `HTTP ${xhr.status}`));
            } catch {
              reject(new Error(`HTTP ${xhr.status}`));
            }
          };
          xhr.onerror = () => reject(new Error('网络错误'));
          xhr.onabort = () => reject(new Error('ABORTED'));
          xhr.send(fd);
        });
        const first = result.results[0];
        updateItem(item.id, {
          status: 'done',
          progress: 100,
          result: first ?? { filename: item.file.name, status: 'failed', reason: '无处理结果' },
        });
        if (first?.status === 'imported') {
          pushToast('success', `「${item.file.name}」已入库`);
        }
      } catch (err) {
        const msg = (err as Error).message;
        if (msg === 'ABORTED') {
          setItems((prev) => prev.filter((it) => it.id !== item.id));
        } else {
          updateItem(item.id, {
            status: 'done',
            result: { filename: item.file.name, status: 'failed', reason: msg },
          });
          pushToast('error', `「${item.file.name}」上传失败：${msg}`);
        }
      }
    },
    [pushToast],
  );

  // 队列调度：顺序处理第一个"排队中"的条目
  useEffect(() => {
    if (runningRef.current) return;
    const next = items.find((it) => it.status === 'queued');
    if (!next) return;
    runningRef.current = true;
    void processItem(next).finally(() => {
      runningRef.current = false;
    });
  }, [items, processItem]);

  const addFiles = (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    const newItems: QueueItem[] = files.map((file) => ({
      id: `up-${++itemSeq}`,
      file,
      status: 'queued',
      progress: 0,
    }));
    setItems((prev) => [...prev, ...newItems]);
  };

  const removeItem = (id: string) => {
    const it = itemsRef.current.find((x) => x.id === id);
    if (it?.xhr && it.status === 'uploading') {
      it.xhr.abort();
      return;
    }
    setItems((prev) => prev.filter((x) => x.id !== id));
  };

  const clearFinished = () => {
    setItems((prev) => prev.filter((it) => it.status !== 'done'));
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files.length > 0) addFiles(e.dataTransfer.files);
  };

  const pendingCount = items.filter((it) => it.status !== 'done').length;
  const doneCount = items.filter((it) => it.status === 'done').length;

  return (
    <div>
      <h1 className="page-title" style={{ marginBottom: 2 }}>上传音乐</h1>
      <p className="page-subtitle">
        支持 MP3 / FLAC / 专辑 zip（单文件上限在「系统设置」中调整）。上传文件经格式校验与哈希去重后复制入库。
      </p>

      {/* 拖放区 */}
      <div
        className={`dropzone ${dragOver ? 'dragover' : ''}`}
        onClick={() => fileInputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
        }}
        aria-label="上传音乐文件"
      >
        <UploadCloud size={40} className="dz-icon" />
        <h3>拖拽文件到这里，或点击选择</h3>
        <p>MP3 / FLAC / ZIP（专辑打包）· 可多文件</p>
      </div>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={ACCEPT}
        style={{ display: 'none' }}
        onChange={(e) => {
          if (e.target.files) addFiles(e.target.files);
          e.target.value = '';
        }}
      />

      {/* 队列 */}
      {items.length > 0 ? (
        <section className="mt-3">
          <div className="row-between mb-1">
            <h3 style={{ fontSize: 15 }}>
              上传队列（{pendingCount} 个等待/进行中，{doneCount} 个已完成）
            </h3>
            <div className="row">
              {doneCount > 0 ? (
                <button className="btn btn-sm btn-ghost" onClick={clearFinished}>
                  清除已完成
                </button>
              ) : null}
              {doneCount > 0 ? (
                <button className="btn btn-sm btn-ghost" onClick={loadJobs}>
                  刷新历史
                </button>
              ) : null}
            </div>
          </div>

          {items.map((item) => {
            const isZip = item.file.name.toLowerCase().endsWith('.zip');
            const r = item.result;
            return (
              <div className="upload-item" key={item.id}>
                <span className="u-icon">
                  {isZip ? <FileArchive size={20} /> : <FileAudio size={20} />}
                </span>
                <div className="u-main">
                  <div className="u-name" title={item.file.name}>
                    {item.file.name}
                  </div>
                  <div className="u-meta">
                    {formatBytes(item.file.size)}
                    {r ? (
                      <span className={r.status === 'imported' ? 'text-accent' : r.status === 'failed' || r.status === 'rejected' ? 'text-error' : 'text-sub'}>
                        {' · '}
                        {statusLabel(r)}
                        {r.reason ? `：${r.reason}` : ''}
                      </span>
                    ) : null}
                  </div>
                  {item.status === 'uploading' ? (
                    <div className="progress u-progress">
                      <div className="bar" style={{ width: `${item.progress}%` }} />
                    </div>
                  ) : null}
                </div>
                <span className="u-status">
                  {item.status === 'queued' ? (
                    <button className="icon-btn" onClick={() => removeItem(item.id)} title="移除" aria-label="移除">
                      <X size={16} />
                    </button>
                  ) : item.status === 'uploading' ? (
                    <span className="row" style={{ gap: 6 }}>
                      <Loader2 size={15} className="spinner" style={{ width: 15, height: 15 }} />
                      <button className="icon-btn" onClick={() => removeItem(item.id)} title="取消上传" aria-label="取消上传">
                        <X size={16} />
                      </button>
                    </span>
                  ) : r?.status === 'imported' ? (
                    <CheckCircle2 size={18} className="text-accent" />
                  ) : r?.status === 'duplicate' ? (
                    <span title="已存在">
                      <Ban size={18} className="text-warning" />
                    </span>
                  ) : (
                    <AlertCircle size={18} className="text-error" />
                  )}
                </span>
              </div>
            );
          })}
        </section>
      ) : null}

      {/* 历史 */}
      <section className="mt-3">
        <h3 style={{ fontSize: 15, marginBottom: 10 }}>最近上传任务</h3>
        {jobs.length === 0 ? (
          <p className="text-dim" style={{ fontSize: 13 }}>暂无上传记录。</p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>状态</th>
                  <th>时间</th>
                  <th>结果</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((job) => {
                  const st = job.stats as UploadResponse | null;
                  return (
                    <tr key={job.id}>
                      <td>{job.id}</td>
                      <td>
                        <span className={`chip ${job.status === 'done' ? 'chip-ok' : job.status === 'running' ? 'chip-info' : 'chip-error'}`}>
                          {job.status === 'done' ? '完成' : job.status === 'running' ? '进行中' : job.status === 'interrupted' ? '中断' : '失败'}
                        </span>
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>{formatRelative(job.createdAt)}</td>
                      <td className="text-sub" style={{ fontSize: 12.5 }}>
                        {st ? `共 ${st.total} · 入库 ${st.imported} · 重复 ${st.duplicate} · 拒收 ${st.rejected} · 失败 ${st.failed}` : '—'}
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

function statusLabel(r: UploadResponse['results'][number]): string {
  switch (r.status) {
    case 'imported':
      return '已入库';
    case 'duplicate':
      return '曲库已存在';
    case 'rejected':
      return '已拒收';
    case 'failed':
      return '失败';
  }
}