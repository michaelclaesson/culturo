import { $ } from './dom.js';
import { Problem } from './translate.js';

export function showLogin() {
  if (!$('#login').open) $('#login').showModal();
}

// The server has already put its errors into words. Others are looked up when they are shown.
export async function api(method, url, body) {
  let response;
  try {
    response = await fetch(url, { method, ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  } catch { throw new Problem('error.offline'); }
  const data = await response.json().catch(() => ({}));
  if (response.status === 401 && url !== '/api/login') showLogin();
  if (!response.ok) throw data.error ? new Error(data.error) : new Problem('error.status', { status: response.status });
  return data;
}
