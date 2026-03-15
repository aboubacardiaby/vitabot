/**
 * VitaBot Mobile — API Client
 * Change API_BASE to point to your FastAPI backend.
 */

// Android emulator → 10.0.2.2 maps to host machine localhost
// iOS simulator   → localhost works fine
// Physical device → use your Mac's LAN IP (e.g. http://192.168.x.x:8000/api/v1)
export const API_BASE = 'http://10.0.2.2:8000/api/v1';

let _token = null;

export function setToken(t) { _token = t; }
export function getToken()  { return _token; }
export function clearToken() { _token = null; }

async function request(method, path, body) {
  const headers = { 'Content-Type': 'application/json' };
  if (_token) headers['Authorization'] = `Bearer ${_token}`;

  const res = await fetch(API_BASE + path, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(err.detail || `HTTP ${res.status}`);
  }
  if (res.status === 204) return null;
  return res.json();
}

export const api = {
  post:   (path, body) => request('POST',   path, body),
  get:    (path)       => request('GET',    path),
  patch:  (path, body) => request('PATCH',  path, body),
  delete: (path)       => request('DELETE', path),
};
