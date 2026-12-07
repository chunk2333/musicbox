/**
 * 元数据建议面板（设计文档 §6.2 第二层 + 确认机制）：
 * 在线匹配（MusicBrainz / Cover Art Archive）结果必须经管理员采纳才写入。
 */
import { useCallback, useEffect, useState } from 'react';
import { Wand2, Check, X, RefreshCw, Globe } from 'lucide-react';
import { adminApi } from '../api';
import type { SuggestionDto } from '../types';
import { useToastStore } from '../state/toast';
import { EmptyState } from '../components/common/EmptyState';

const FIELD_LABELS: Record<string, string> = {
  title: '歌名',
  artist: '歌手',
  album: '专辑',
  cover: '封面',
};

export function SuggestionsPanel() {
  const pushToast = useToastStore((s) => s.push);
  const [suggestions, setSuggestions] = useState<SuggestionDto[]>([]);
  const [status, setStatus] = useState<Awaited<ReturnType<typeof adminApi.suggestionStatus>> | null>(null);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);

  const load = useCallback(() => {
    let cancelled = false;
    Promise.all([adminApi.suggestions('pending'), adminApi.suggestionStatus()])
      .then(([list, st]) => {
        if (cancelled) return;
        setSuggestions(list.items);
        setStatus(st);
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

  useEffect(() => {
    load();
  }, [load]);

  // 生成进行中 → 每 2 秒轮询
  useEffect(() => {
    if (!status?.running && status?.queueLength === 0) return;
    const timer = setInterval(() => {
      adminApi.suggestionStatus().then(setStatus).catch(() => undefined);
      adminApi.suggestions('pending').then((res) => setSuggestions(res.items)).catch(() => undefined);
    }, 2000);
    return () => clearInterval(timer);
  }, [status?.running, status?.queueLength]);

  const generate = async () => {
    setGenerating(true);
    try {
      const res = await adminApi.generateSuggestions();
      pushToast('success', `已加入生成队列：${res.queued} 首曲目（遵循 1 请求/秒速率限制）`);
      // 等待队列开始
      setTimeout(() => {
        load();
      }, 500);
    } catch (err) {
      pushToast('error', `生成失败：${(err as Error).message}`);
    } finally {
      setGenerating(false);
    }
  };

  const accept = async (s: SuggestionDto) => {
    try {
      await adminApi.acceptSuggestion(s.id);
      pushToast('success', '已采纳并写入曲库');
      load();
    } catch (err) {
      pushToast('error', `采纳失败：${(err as Error).message}`);
    }
  };

  const dismiss = async (s: SuggestionDto) => {
    try {
      await adminApi.dismissSuggestion(s.id);
      pushToast('info', '已忽略该建议');
      load();
    } catch (err) {
      pushToast('error', `操作失败：${(err as Error).message}`);
    }
  };

  return (
    <div>
      <div className="row mb-2" style={{ flexWrap: 'wrap', gap: 12 }}>
        <button className="btn btn-primary btn-sm" onClick={generate} disabled={generating || status?.running}>
          <Wand2 size={15} /> {generating ? '排队中…' : status?.running ? '生成中…' : '为待完善曲目生成建议'}
        </button>
        <button className="btn btn-ghost btn-sm" onClick={load}>
          <RefreshCw size={14} /> 刷新
        </button>
        <span className="grow" />
        {status ? (
          <span className="text-sub" style={{ fontSize: 12.5 }}>
            <Globe size={13} style={{ verticalAlign: -2 }} /> MusicBrainz：
            <ServiceState ok={status.musicbrainz.ok} /> · 封面库：
            <ServiceState ok={status.coverArtArchive.ok} />
            {status.queueLength > 0 ? ` · 队列 ${status.queueLength}` : ''}
          </span>
        ) : null}
      </div>

      {status?.musicbrainz.ok === false && status.musicbrainz.lastError ? (
        <div className="alert-banner warn">
          在线匹配服务暂时不可达（{status.musicbrainz.lastError}）。建议生成会静默跳过，不影响入库与播放。
        </div>
      ) : null}

      {loading ? (
        <div className="loading-block">
          <div className="spinner" />
        </div>
      ) : suggestions.length === 0 ? (
        <EmptyState
          icon={<Wand2 size={40} />}
          title="没有待处理的建议"
          description="点击「为待完善曲目生成建议」，系统会查询 MusicBrainz 与封面库，生成需人工确认的建议。"
        />
      ) : (
        <div>
          {suggestions.map((s) => (
            <div className="suggestion-row" key={s.id}>
              <div className="s-track">
                <div style={{ fontWeight: 600, fontSize: 13.5 }}>{s.track_title}</div>
                <div className="text-dim" style={{ fontSize: 12 }}>
                  当前：{s.artist_name ?? '未知歌手'} · {s.original_filename ?? ''}
                </div>
              </div>
              <div>
                <div className="s-field">{FIELD_LABELS[s.field] ?? s.field} 建议{ s.source === 'cover-art-archive' ? '（封面库）' : '（MusicBrainz）'}</div>
                <div className="s-value">
                  {s.field === 'cover' ? '在线封面图片' : s.suggested_value}
                </div>
              </div>
              <div className="s-actions">
                <button className="btn btn-sm btn-primary" onClick={() => accept(s)} title="采纳并写入">
                  <Check size={14} /> 采纳
                </button>
                <button className="btn btn-sm btn-ghost" onClick={() => dismiss(s)} title="忽略">
                  <X size={14} /> 忽略
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <p className="field-hint mt-2" style={{ fontSize: 12 }}>
        遵循 MusicBrainz 官方速率政策（约 1 请求/秒，带 UA 标识）；采纳专辑/歌手建议时按"规范化精确匹配"归并或新建实体。
      </p>
    </div>
  );
}

function ServiceState({ ok }: { ok: boolean | null }) {
  if (ok === null) return <span className="text-dim">未探测</span>;
  return ok ? <span className="text-accent">正常</span> : <span className="text-error">不可达</span>;
}