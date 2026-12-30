export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export async function request(path, { token, body, method = 'GET', fetcher = fetch, responseType = 'json', timeoutMs = 15000 } = {}) {
  let response;
  try {
    response = await fetcher(`/api${path}`, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch { throw new ApiError('Cannot reach Health Wallet. Check your connection and try again.', 0); }
  if (response.status === 204) return null;
  if (response.ok && responseType === 'blob') return response.blob();
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(data?.error || 'The request could not be completed. Please try again.', response.status);
  if (!data) throw new ApiError('The server returned an unexpected response.', response.status);
  return data;
}
