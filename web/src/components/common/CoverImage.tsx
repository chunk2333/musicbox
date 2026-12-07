/**
 * 封面图片：加载失败/无封面时显示占位符（渐变底 + 音符图标）。
 * 使用 track/album id 构造稳定 URL；浏览器 404 时回退占位。
 */
import { useState, useEffect } from 'react';
import { Music } from 'lucide-react';

interface CoverImageProps {
  /** 完整 URL；null/undefined 或加载失败 → 占位符 */
  src?: string | null;
  alt: string;
  className?: string;
  /** 占位符图标尺寸 */
  iconSize?: number;
}

export function CoverImage({ src, alt, className, iconSize = 28 }: CoverImageProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <div className={`cover-placeholder cover-fill ${className ?? ''}`} aria-label={alt} role="img">
        <Music size={iconSize} />
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => setFailed(true)}
      className={`cover-fill ${className ?? ''}`}
      draggable={false}
    />
  );
}

/** 歌手头像：无封面时用首字母渐变圆 */
export function ArtistAvatar({
  name,
  src,
  className,
}: {
  name: string;
  src?: string | null;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);

  if (!src || failed) {
    const initial = (name ?? '?').trim().charAt(0).toUpperCase() || '?';
    // 由名字生成稳定的色相
    let hash = 0;
    for (const ch of name ?? '') hash = (hash * 31 + ch.charCodeAt(0)) % 360;
    return (
      <div
        className={`artist-avatar ${className ?? ''}`}
        style={{ background: `linear-gradient(135deg, hsl(${hash}, 55%, 45%) 0%, hsl(${(hash + 40) % 360}, 55%, 35%) 100%)` }}
        aria-label={name}
        role="img"
      >
        {initial}
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={name}
      loading="lazy"
      onError={() => setFailed(true)}
      className={className}
      style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: '50%' }}
      draggable={false}
    />
  );
}