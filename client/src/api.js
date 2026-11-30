export class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function api(path, options = {}) {
  const isForm = options.body instanceof FormData;
  const response = await fetch(path, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...options,
    headers: { ...(isForm ? {} : { 'Content-Type': 'application/json' }), ...options.headers },
  });
  const isJson = response.headers.get('content-type')?.includes('application/json');
  const data = isJson ? await response.json() : {};
  if (response.ok && response.status !== 204 && !isJson) {
    throw new ApiError('API 응답을 확인할 수 없습니다. 서버 연결을 확인해 주세요.', response.status);
  }
  if (
    response.status === 401 &&
    window.location.pathname.startsWith('/app') &&
    !options.signal?.aborted &&
    !path.startsWith('/api/auth/')
  ) {
    window.dispatchEvent(new Event('saida:session-expired'));
  }
  if (!response.ok)
    throw new ApiError(data.message || '요청을 처리하지 못했습니다.', response.status, data.error);
  return data;
}

export const json = (method, value) => ({ method, body: JSON.stringify(value) });
export const dateTime = (value) =>
  value
    ? new Intl.DateTimeFormat('ko-KR', {
        timeZone: 'Asia/Seoul',
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(value))
    : '기한 없음';

export function asLocalInput(value) {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

export const messageOf = (error) => error?.message || '요청을 처리하지 못했습니다.';
