/**
 * API 客户端：统一错误处理（{error:{code,message}}），管理接口带 CSRF 头。
 * 上传使用 XHR 以获取逐文件进度。
 */
import type {
  AdminSystemInfo,
  AlbumDto,
  ArtistDto,
  ImportJobDto,
  Paged,
  PlaylistDto,
  PlaylistItemDto,
  PublicConfig,
  RuntimeSettings,
  ScanItem,
  ScanPreview,
  SearchResults,
  SessionInfo,
  StatsDto,
  SuggestionDto,
  TrackDto,
  UploadResponse,
} from './types';

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

const CSRF_HEADER = 'x-musicbox-csrf';

async function http<T>(path: string, init: RequestInit = {}): Promise<T> {
  const isFormData = typeof FormData !== 'undefined' && init.body instanceof FormData;
  const method = (init.method ?? 'GET').toUpperCase();
  const headers: Record<string, string> = {
    ...(init.headers as Record<string, string> | undefined),
  };
  // 仅在确有 JSON 体时设置 content-type（无体 POST 带 json 头会让 fastify 解析空体报 400）
  if (init.body !== undefined && !isFormData && !('content-type' in headers)) {
    headers['content-type'] = 'application/json';
  }
  // 管理端写操作统一带 CSRF 头（服务端豁免 login/setup/logout）
  if (path.startsWith('/api/admin') && method !== 'GET' && method !== 'HEAD') {
    headers[CSRF_HEADER] = '1';
  }
  const res = await fetch(path, {
    credentials: 'same-origin',
    ...init,
    headers,
  });
  if (!res.ok) {
    let code = `http_${res.status}`;
    let message = res.statusText || '请求失败';
    try {
      const body = (await res.json()) as { error?: { code?: string; message?: string } };
      if (body?.error?.code) code = body.error.code;
      if (body?.error?.message) message = body.error.message;
    } catch {
      /* 非 JSON 错误体 */
    }
    throw new ApiClientError(res.status, code, message);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

function qs(params: Record<string, string | number | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

// ---------------------------------------------------------------------------
// 公开 API
// ---------------------------------------------------------------------------

export const publicApi = {
  config: () => http<PublicConfig>('/api/public/config'),
  albums: (params: { sort?: string; order?: string; limit?: number; offset?: number } = {}) =>
    http<Paged<AlbumDto>>(`/api/public/albums${qs(params)}`),
  album: (id: number) => http<{ album: AlbumDto; tracks: TrackDto[] }>(`/api/public/albums/${id}`),
  artists: (params: { limit?: number; offset?: number } = {}) =>
    http<Paged<ArtistDto>>(`/api/public/artists${qs(params)}`),
  artist: (id: number) =>
    http<{ artist: ArtistDto; albums: AlbumDto[]; tracks: TrackDto[] }>(`/api/public/artists/${id}`),
  tracks: (
    params: { sort?: string; order?: string; limit?: number; offset?: number; q?: string } = {},
  ) => http<Paged<TrackDto>>(`/api/public/tracks${qs(params)}`),
  search: (q: string) => http<SearchResults>(`/api/public/search${qs({ q })}`),
  playlists: () => http<{ items: PlaylistDto[] }>('/api/public/playlists'),
  playlist: (id: number) => http<{ playlist: PlaylistDto; tracks: PlaylistItemDto[] }>(`/api/public/playlists/${id}`),
  lyrics: (trackId: number) => http<{ source: string; content: string }>(`/api/public/lyrics/${trackId}`),
  streamUrl: (trackId: number) => `/api/public/stream/${trackId}`,
  coverAlbumUrl: (albumId: number) => `/api/public/cover/album/${albumId}`,
  coverTrackUrl: (trackId: number) => `/api/public/cover/track/${trackId}`,
};

// ---------------------------------------------------------------------------
// 管理 API
// ---------------------------------------------------------------------------

const ADMIN = '/api/admin';

export const adminApi = {
  session: () => http<SessionInfo>(`${ADMIN}/session`),
  setup: (password: string) =>
    http<{ ok: boolean }>(`${ADMIN}/setup`, { method: 'POST', body: JSON.stringify({ password }) }),
  login: (password: string) =>
    http<{ ok: boolean }>(`${ADMIN}/login`, { method: 'POST', body: JSON.stringify({ password }) }),
  logout: () => http<{ ok: boolean }>(`${ADMIN}/logout`, { method: 'POST' }),
  changePassword: (currentPassword: string, newPassword: string) =>
    http<{ ok: boolean }>(`${ADMIN}/password`, {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),

  stats: () => http<StatsDto>(`${ADMIN}/stats`),
  system: () => http<AdminSystemInfo>(`${ADMIN}/system`),
  settings: () => http<RuntimeSettings>(`${ADMIN}/settings`),
  updateSettings: (patch: Partial<RuntimeSettings>) =>
    http<RuntimeSettings>(`${ADMIN}/settings`, { method: 'PUT', body: JSON.stringify(patch) }),
  consistencyCheck: () =>
    http<{ checked: number; missing: number; restored: number; missingTrackIds: number[] }>(
      `${ADMIN}/consistency/check`,
      { method: 'POST' },
    ),
  jobs: (params: { kind?: string; limit?: number } = {}) =>
    http<{ items: ImportJobDto[] }>(`${ADMIN}/jobs${qs(params)}`),

  // 曲库
  tracks: (
    params: { filter?: string; q?: string; sort?: string; order?: string; limit?: number; offset?: number } = {},
  ) => http<Paged<TrackDto>>(`${ADMIN}/tracks${qs(params)}`),
  updateTrack: (
    id: number,
    patch: Record<string, unknown>,
  ) => http<TrackDto>(`${ADMIN}/tracks/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteTrack: (id: number) => http<{ ok: boolean }>(`${ADMIN}/tracks/${id}`, { method: 'DELETE' }),
  uploadTrackCover: (id: number, file: File) =>
    http<{ ok: boolean }>(`${ADMIN}/tracks/${id}/cover`, {
      method: 'POST',
      body: formDataBody({ cover: file }),
    }),
  putLyrics: (id: number, content: string | null) =>
    http<{ ok: boolean }>(`${ADMIN}/tracks/${id}/lyrics`, {
      method: 'PUT',
      body: JSON.stringify(content === null ? { clear: true } : { content }),
    }),

  albums: (params: { q?: string; limit?: number; offset?: number } = {}) =>
    http<Paged<AlbumDto>>(`${ADMIN}/albums${qs(params)}`),
  updateAlbum: (id: number, patch: { title?: string; year?: number | null }) =>
    http<AlbumDto>(`${ADMIN}/albums/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  uploadAlbumCover: (id: number, file: File) =>
    http<{ ok: boolean }>(`${ADMIN}/albums/${id}/cover`, {
      method: 'POST',
      body: formDataBody({ cover: file }),
    }),

  artists: (params: { q?: string; limit?: number; offset?: number } = {}) =>
    http<Paged<ArtistDto>>(`${ADMIN}/artists${qs(params)}`),
  createArtist: (name: string) =>
    http<{ id: number; name: string }>(`${ADMIN}/artists`, { method: 'POST', body: JSON.stringify({ name }) }),
  updateArtist: (id: number, name: string) =>
    http<{ id: number; name: string }>(`${ADMIN}/artists/${id}`, { method: 'PATCH', body: JSON.stringify({ name }) }),

  // 上传
  uploadJobs: (limit = 50) => http<{ items: ImportJobDto[] }>(`${ADMIN}/upload/jobs${qs({ limit })}`),
  uploadFile: (file: File, onProgress?: (loaded: number, total: number) => void): Promise<UploadResponse> =>
    xhrUpload([file], onProgress),

  // 扫描
  scanDirs: () => http<{ dirs: string[] }>(`${ADMIN}/scan/dirs`),
  setScanDirs: (dirs: string[]) =>
    http<{ dirs: string[] }>(`${ADMIN}/scan/dirs`, { method: 'PUT', body: JSON.stringify({ dirs }) }),
  scanPreview: (dirs?: string[]) =>
    http<ScanPreview>(`${ADMIN}/scan/preview`, { method: 'POST', body: JSON.stringify({ dirs }) }),
  scanImport: (scanId: string, paths?: string[]) =>
    http<{ jobId: number; total: number; imported: number; failed: number }>(`${ADMIN}/scan/import`, {
      method: 'POST',
      body: JSON.stringify({ scanId, paths }),
    }),
  scanHistory: (limit = 50) => http<{ items: ImportJobDto[] }>(`${ADMIN}/scan/history${qs({ limit })}`),

  // 建议
  suggestions: (status: 'pending' | 'accepted' | 'dismissed' | 'all' = 'pending') =>
    http<{ items: SuggestionDto[] }>(`${ADMIN}/suggestions${qs({ status })}`),
  suggestionStatus: () =>
    http<{
      musicbrainz: { ok: boolean | null; lastError?: string; lastAt?: string };
      coverArtArchive: { ok: boolean | null; lastError?: string; lastAt?: string };
      queueLength: number;
      running: boolean;
    }>(`${ADMIN}/suggestions/status`),
  generateSuggestions: (trackIds?: number[]) =>
    http<{ ok: boolean; queued: number }>(`${ADMIN}/suggestions/generate`, {
      method: 'POST',
      body: JSON.stringify({ trackIds }),
    }),
  acceptSuggestion: (id: number) =>
    http<{ ok: boolean }>(`${ADMIN}/suggestions/${id}/accept`, { method: 'POST' }),
  dismissSuggestion: (id: number) =>
    http<{ ok: boolean }>(`${ADMIN}/suggestions/${id}/dismiss`, { method: 'POST' }),

  // 共享歌单
  playlists: () => http<{ items: PlaylistDto[] }>(`${ADMIN}/playlists`),
  createPlaylist: (title: string, description?: string) =>
    http<PlaylistDto>(`${ADMIN}/playlists`, { method: 'POST', body: JSON.stringify({ title, description }) }),
  updatePlaylist: (id: number, patch: { title?: string; description?: string | null; position?: number }) =>
    http<PlaylistDto>(`${ADMIN}/playlists/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deletePlaylist: (id: number) => http<{ ok: boolean }>(`${ADMIN}/playlists/${id}`, { method: 'DELETE' }),
  setPlaylistTracks: (id: number, trackIds: number[]) =>
    http<PlaylistDto>(`${ADMIN}/playlists/${id}/tracks`, { method: 'PUT', body: JSON.stringify({ trackIds }) }),
};

function formDataBody(fields: Record<string, File>): FormData {
  const fd = new FormData();
  for (const [key, file] of Object.entries(fields)) fd.append(key, file);
  return fd;
}

/** multipart 上传（XHR 以支持进度回调；带 CSRF 头） */
export function xhrUpload(
  files: File[],
  onProgress?: (loaded: number, total: number) => void,
): Promise<UploadResponse> {
  return new Promise((resolve, reject) => {
    const fd = new FormData();
    for (const f of files) fd.append('files', f);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${ADMIN}/upload`);
    xhr.setRequestHeader(CSRF_HEADER, '1');
    xhr.withCredentials = true;
    if (onProgress) {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress(e.loaded, e.total);
      };
    }
    xhr.onload = () => {
      try {
        const body = JSON.parse(xhr.responseText) as UploadResponse & { error?: { code?: string; message?: string } };
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(body);
        } else {
          reject(new ApiClientError(xhr.status, body?.error?.code ?? `http_${xhr.status}`, body?.error?.message ?? '上传失败'));
        }
      } catch {
        reject(new ApiClientError(xhr.status, 'bad_response', `上传失败（HTTP ${xhr.status}）`));
      }
    };
    xhr.onerror = () => reject(new ApiClientError(0, 'network_error', '网络错误，上传失败'));
    xhr.onabort = () => reject(new ApiClientError(0, 'aborted', '上传已取消'));
    xhr.send(fd);
  });
}

export { ScanItem };