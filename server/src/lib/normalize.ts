/**
 * 专辑/歌手同一性判定（设计文档 §6.1，用户已确认的规则）：
 * 规范化后精确匹配 —— 统一大小写、去首尾空格、全半角统一（NFKC）、忽略标点差异。
 * 规范化后相同 → 归入已有实体；不同 → 新建。不做模糊匹配、不做别名识别。
 */
export function normalizeName(input: string | null | undefined): string {
  if (!input) return '';
  let s = input.normalize('NFKC');
  s = s.toLowerCase();
  // 忽略标点与符号差异：直接移除（而非替换为空格），使 "AC/DC" 与 "ACDC" 视为同一
  s = s.replace(/[\p{P}\p{S}]+/gu, '');
  s = s.replace(/\s+/g, ' ').trim();
  return s;
}

/** 专辑同一性键 = 规范化(专辑名) + 规范化(歌手名) */
export function albumNormKey(title: string | null | undefined, artistName: string | null | undefined): string {
  return `${normalizeName(title)}\u0000${normalizeName(artistName)}`;
}

/** 歌手同一性键 */
export function artistNormKey(name: string | null | undefined): string {
  return normalizeName(name);
}