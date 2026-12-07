/**
 * 统一 API 错误：{error: {code, message}}（设计文档 §8）。
 */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  toJSON(): { error: { code: string; message: string } } {
    return { error: { code: this.code, message: this.message } };
  }
}

export const badRequest = (message: string, code = 'bad_request') =>
  new ApiError(400, code, message);
export const unauthorized = (message = '需要登录', code = 'unauthorized') =>
  new ApiError(401, code, message);
export const forbidden = (message = '无权操作', code = 'forbidden') =>
  new ApiError(403, code, message);
export const notFound = (message = '资源不存在', code = 'not_found') =>
  new ApiError(404, code, message);
export const conflict = (message: string, code = 'conflict') =>
  new ApiError(409, code, message);
export const payloadTooLarge = (message: string, code = 'payload_too_large') =>
  new ApiError(413, code, message);
export const gone = (message: string, code = 'gone') => new ApiError(410, code, message);
export const tooManyRequests = (message: string, code = 'rate_limited') =>
  new ApiError(429, code, message);
export const locked = (message: string, code = 'locked') => new ApiError(423, code, message);