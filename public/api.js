// Same-origin API wrapper. CSRF state is deliberately memory-only.
let csrfToken = "";

async function readMeToken() {
  const response = await fetch("/api/account/me", { credentials: "same-origin" });
  let data = {};
  try { data = await response.json(); } catch {}
  csrfToken = typeof data.csrfToken === "string" ? data.csrfToken : "";
  return data;
}

export async function requestApi(path, method = "GET", body) {
  const verb = String(method || "GET").toUpperCase();
  const mutate = !["GET", "HEAD", "OPTIONS"].includes(verb);
  if (mutate && !csrfToken) await readMeToken();
  const send = async () => {
    const headers = {};
    if (body !== undefined) headers["content-type"] = "application/json";
    if (mutate) headers["X-CSRF-Token"] = csrfToken;
    const response = await fetch(path, {
      method: verb, headers, credentials: "same-origin",
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    let data = null;
    try { data = await response.json(); } catch {}
    if (!response.ok) throw Object.assign(new Error(data?.error || String(response.status)), {
      status: response.status, details: data
    });
    if (path === "/api/account/me" && typeof data?.csrfToken === "string") csrfToken = data.csrfToken;
    return data;
  };
  try {
    return await send();
  } catch (error) {
    if (mutate && error.status === 403 && error.message === "csrf_invalid") {
      await readMeToken();
      return send();
    }
    throw error;
  }
}
