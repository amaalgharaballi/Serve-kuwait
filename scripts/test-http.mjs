// Positive-flow HTTP helper. Negative CSRF tests deliberately use global fetch directly.
export function createTestFetch() {
  const raw = globalThis.fetch;
  const csrf = new Map();
  return async function testFetch(url, options = {}) {
    const method = String(options.method || "GET").toUpperCase();
    if (!["POST", "PUT", "PATCH", "DELETE"].includes(method)) return raw(url, options);
    const origin = new URL(url).origin;
    if (!csrf.has(origin)) {
      const response = await raw(`${origin}/api/account/me`);
      const body = await response.json();
      const cookie = (response.headers.getSetCookie?.() || [response.headers.get("set-cookie") || ""])
        .find(value => value.startsWith("sk_csrf="))?.split(";")[0];
      if (!response.ok || !body.csrfToken || !cookie) throw new Error("Could not initialize the test CSRF cookie.");
      csrf.set(origin, { token: body.csrfToken, cookie });
    }
    const token = csrf.get(origin), headers = new Headers(options.headers || {});
    const cookies = String(headers.get("cookie") || "").split(";").map(value => value.trim())
      .filter(value => value && !value.startsWith("sk_csrf="));
    headers.set("cookie", [...cookies, token.cookie].join("; "));
    headers.set("X-CSRF-Token", token.token);
    return raw(url, { ...options, headers });
  };
}
