/**
 * LRC 歌词解析（设计文档 §6.3：播放页滚动显示同步歌词）。
 * 支持 [mm:ss.xx] / [mm:ss] / [mm:ss.xxx] 时间标签；
 * 无时间标签的文本按普通歌词显示（synced=false）。
 */

export interface LrcLine {
  /** 秒；普通文本行为 null */
  time: number | null;
  text: string;
}

export interface ParsedLrc {
  lines: LrcLine[];
  synced: boolean;
}

const TIME_TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;

export function parseLrc(content: string | null | undefined): ParsedLrc {
  if (!content || !content.trim()) return { lines: [], synced: false };

  const rawLines = content.split(/\r?\n/);
  const lines: LrcLine[] = [];
  let hasTimeTag = false;
  let sawAnyTag = false;

  for (const raw of rawLines) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;

    // 元数据标签 [ar:...] [ti:...] [al:...] [by:...] [offset:...] 等跳过
    const metaOnly = /^\s*\[[a-zA-Z#+]+:[^\]]*\]\s*$/.test(line) && !/\[\d{1,3}:\d{1,2}/.test(line);
    if (metaOnly) {
      sawAnyTag = true;
      continue;
    }

    TIME_TAG.lastIndex = 0;
    let match: RegExpExecArray | null;
    const times: number[] = [];
    let consumed = '';
    while ((match = TIME_TAG.exec(line)) !== null) {
      hasTimeTag = true;
      consumed += match[0];
      const mm = parseInt(match[1]!, 10);
      const ss = parseInt(match[2]!, 10);
      let frac = 0;
      if (match[3]) {
        const fracStr = match[3];
        // .xx → 百分秒；.xxx → 毫秒；.x → 分秒（少见）
        if (fracStr.length === 3) frac = parseInt(fracStr, 10) / 1000;
        else if (fracStr.length === 2) frac = parseInt(fracStr, 10) / 100;
        else frac = parseInt(fracStr, 10) / 10;
      }
      times.push(mm * 60 + ss + frac);
    }

    const text = line.replace(TIME_TAG, '').trim();
    if (times.length > 0) {
      for (const t of times) lines.push({ time: t, text });
    } else if (!sawAnyTag || text) {
      // 非时间标签行：纯文本歌词
      lines.push({ time: null, text: line.trim() });
    }
    void consumed;
  }

  // 按时间排序（多时间标签展开后可能乱序）
  const syncedLines = lines.filter((l) => l.time !== null).sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
  const plainLines = lines.filter((l) => l.time === null);

  if (hasTimeTag) {
    return { lines: [...syncedLines, ...plainLines], synced: true };
  }
  return { lines: plainLines.length ? plainLines : lines, synced: false };
}

/** 当前播放时间对应的歌词行索引（无则 -1） */
export function currentLineIndex(lines: LrcLine[], currentTimeSec: number): number {
  let idx = -1;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i]!.time;
    if (t !== null && t <= currentTimeSec + 0.2) idx = i;
    else if (t !== null && t > currentTimeSec + 0.2) break;
  }
  return idx;
}