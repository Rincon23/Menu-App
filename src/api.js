// GET/POST/PUT em JSON; erro com a mensagem que o checador mandou.
export async function api(path, { method = "GET", body, signal } = {}) {
  const res = await fetch(path, {
    method,
    signal,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body && JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `checador respondeu ${res.status}`), { status: res.status });
  return data;
}
