/**
 * 管理员后台局域网限定（设计文档 §9.1）：
 * 请求来源 IP 属于内网网段（192.168.0.0/16、10.0.0.0/8、172.16.0.0/12 及本机）
 * 才放行 /admin 与 /api/admin/*；其余来源返回 404（不暴露后台存在）。
 * 默认开启，可在设置中关闭（用户自担风险）。
 */

export function isPrivateIp(ip: string | undefined | null): boolean {
  if (!ip) return false;
  let addr = ip.trim();
  // IPv4-mapped IPv6
  if (addr.toLowerCase().startsWith('::ffff:')) addr = addr.slice(7);
  // 带 zone id 的 IPv6（fe80::1%eth0）
  const pct = addr.indexOf('%');
  if (pct >= 0) addr = addr.slice(0, pct);

  if (addr === '::1' || addr === 'localhost') return true;
  if (addr.startsWith('127.')) return true; // 127.0.0.0/8
  if (addr.startsWith('192.168.')) return true; // 192.168.0.0/16
  if (addr.startsWith('10.')) return true; // 10.0.0.0/8
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(addr)) return true; // 172.16.0.0/12
  if (/^f[cd][0-9a-f]{2}:/i.test(addr)) return true; // fc00::/7 ULA
  if (/^fe[89ab][0-9a-f]:/i.test(addr)) return true; // fe80::/10 link-local
  return false;
}