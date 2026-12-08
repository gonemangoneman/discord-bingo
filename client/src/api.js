import { getAccessToken } from './discord.js';

/**
 * Call the bingo API with the player's Discord access token. Inside Discord
 * requests go through the /.proxy prefix; fall back to the plain path if
 * that fails at the network level.
 */
export async function apiFetch(path, { method = 'GET', body } = {}) {
  const options = {
    method,
    headers: {
      Authorization: `Bearer ${getAccessToken()}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  };
  let res;
  try {
    res = await fetch(`/.proxy${path}`, options);
  } catch {
    res = await fetch(path, options);
  }
  return res;
}

/** apiFetch, then parse JSON; throws with the server's message on an error status. */
export async function apiJson(path, options) {
  const res = await apiFetch(path, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}
