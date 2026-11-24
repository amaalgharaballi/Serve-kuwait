import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const languages = [
  { code: "en", dir: "ltr" },
  { code: "ar", dir: "rtl" },
  { code: "ur", dir: "rtl" },
  { code: "tl", dir: "ltr" }
];
const staticAssets = [
  "/styles.css",
  "/app.js",
  "/i18n.js",
  "/config.js",
  "/sample.js",
  "/assets/dome-s-mark.svg",
  "/assets/dome-wave-tile.svg",
  "/fonts/readex-pro-latin-400-normal.woff2"
];

function findChromium() {
  const configured = process.env.CHROMIUM_PATH;
  const candidates = configured
    ? [configured]
    : [
        "/repl/tools/bin/chromium",
        "/usr/bin/chromium",
        "/usr/bin/chromium-browser",
        "/usr/bin/google-chrome"
      ];
  return candidates.find(path => existsSync(path));
}

async function unusedPort() {
  const server = createServer();
  await new Promise((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolvePromise);
  });
  const { port } = server.address();
  await new Promise((resolvePromise, reject) =>
    server.close(error => error ? reject(error) : resolvePromise())
  );
  return port;
}

async function waitForServer(url, processHandle) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (processHandle.exitCode !== null) {
      throw new Error("The local Pages server exited before it became ready.");
    }
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {}
    await delay(200);
  }
  throw new Error(`The local Pages server did not start at ${url}.`);
}

async function readBrowserEndpoint(processHandle) {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const match = processHandle.output.match(/DevTools listening on (ws:\/\/[^\s]+)/);
    if (match) return match[1];
    if (processHandle.child.exitCode !== null) {
      throw new Error("Chromium exited before its debugging endpoint was ready.");
    }
    await delay(50);
  }
  throw new Error("Chromium did not expose its local debugging endpoint.");
}

function connectCdp(url) {
  const socket = new WebSocket(url);
  let nextId = 0;
  const pending = new Map();
  const listeners = new Map();
  const ready = new Promise((resolvePromise, reject) => {
    socket.addEventListener("open", resolvePromise, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });

  socket.addEventListener("message", event => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve: resolvePromise, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolvePromise(message.result);
      return;
    }
    for (const listener of listeners.get(message.method) || []) {
      listener(message.params);
    }
  });

  return {
    ready,
    on(method, listener) {
      const group = listeners.get(method) || [];
      group.push(listener);
      listeners.set(method, group);
    },
    once(method) {
      return new Promise(resolvePromise => {
        const listener = value => {
          const group = listeners.get(method) || [];
          listeners.set(method, group.filter(candidate => candidate !== listener));
          resolvePromise(value);
        };
        this.on(method, listener);
      });
    },
    send(method, params = {}) {
      const id = ++nextId;
      const response = new Promise((resolvePromise, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`Timed out waiting for Chromium command ${method}.`));
        }, 10_000);
        pending.set(id, {
          resolve: value => {
            clearTimeout(timer);
            resolvePromise(value);
          },
          reject: error => {
            clearTimeout(timer);
            reject(error);
          }
        });
      });
      socket.send(JSON.stringify({ id, method, params }));
      return response;
    },
    close() {
      socket.close();
    }
  };
}

async function evaluate(cdp, expression, awaitPromise = false) {
  const result = await cdp.send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  }
  return result.result.value;
}

async function stopProcess(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise(resolvePromise => child.once("exit", resolvePromise));
  child.kill("SIGTERM");
  await Promise.race([exited, delay(2_000)]);
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
}

async function waitForApp(cdp) {
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    const value = await evaluate(cdp, `({
      ready: !document.querySelector("#list .loading"),
      count: document.querySelector("#count")?.textContent?.trim(),
      list: document.querySelector("#list")?.textContent?.trim()
    })`);
    if (value.ready && value.count) return value;
    await delay(100);
  }
  throw new Error("The page did not finish loading its read-only ad list.");
}

async function main() {
  const chromium = findChromium();
  assert.ok(
    chromium,
    "Chromium is required for this smoke test. Set CHROMIUM_PATH to its executable."
  );

  const port = await unusedPort();
  const origin = `http://127.0.0.1:${port}`;
  const server = spawn(
    process.execPath,
    [
      resolve(root, "node_modules/wrangler/bin/wrangler.js"),
      "pages",
      "dev",
      "public",
      "--ip",
      "127.0.0.1",
      "--port",
      String(port),
      "--compatibility-date",
      "2026-11-24"
    ],
    { cwd: root, stdio: ["ignore", "ignore", "pipe"] }
  );
  let chrome;
  let cdp;
  let profileDir;
  const failures = [];
  const localRequestFailures = [];
  const databaseRequests = [];
  const requestUrls = new Map();

  try {
    await waitForServer(origin, server);
    const home = await fetch(origin);
    assert.equal(home.status, 200, "The home page should load successfully.");
    assert.match(await home.text(), /<html lang="en" dir="ltr">/);

    for (const path of staticAssets) {
      const response = await fetch(new URL(path, origin));
      assert.equal(response.status, 200, `Static asset ${path} should load.`);
      assert.ok(Number(response.headers.get("content-length") || 0) > 0 ||
        (await response.arrayBuffer()).byteLength > 0, `Static asset ${path} should not be empty.`);
    }

    const previewAd = await fetch(`${origin}/a/00000000-0000-0000-0000-000000000001`);
    assert.equal(previewAd.status, 404, "Preview ad pages must not read production listings.");
    assert.match(await previewAd.text(), /This ad is no longer available/);
    const previewSitemap = await fetch(`${origin}/sitemap.xml`);
    assert.equal(previewSitemap.status, 200);
    assert.doesNotMatch(await previewSitemap.text(), /<loc>https:\/\/servekuwait\.com\/a\//,
      "The preview sitemap must not list production ads.");

    chrome = spawn(
      chromium,
      [
        "--headless=new",
        "--no-sandbox",
        "--disable-gpu",
        "--disable-dev-shm-usage",
        "--no-first-run",
        "--no-default-browser-check",
        "--remote-debugging-port=0",
        "--remote-debugging-address=127.0.0.1",
        `--user-data-dir=${profileDir = mkdtempSync(join(tmpdir(), "serve-kuwait-smoke-"))}`,
        "about:blank"
      ],
      { stdio: ["ignore", "ignore", "pipe"] }
    );
    chrome.output = "";
    chrome.stderr.on("data", chunk => { chrome.output += chunk.toString(); });
    const browserEndpoint = await readBrowserEndpoint({ child: chrome, get output() { return chrome.output; } });
    const browserUrl = new URL(browserEndpoint);
    const targetResponse = await fetch(`http://${browserUrl.host}/json/new?about:blank`, { method: "PUT" });
    assert.equal(targetResponse.status, 200, "Chromium should create a test page.");
    const target = await targetResponse.json();
    cdp = connectCdp(target.webSocketDebuggerUrl);
    await cdp.ready;

    cdp.on("Runtime.exceptionThrown", event => {
      failures.push(event.exceptionDetails.exception?.description || event.exceptionDetails.text);
    });
    cdp.on("Log.entryAdded", event => {
      // The smoke test intentionally blocks optional external requests; Chromium reports
      // those as resource errors even though they are not application JavaScript errors.
      if (event.entry.level === "error" &&
          event.entry.text !== "Failed to load resource: net::ERR_BLOCKED_BY_CLIENT") {
        failures.push(event.entry.text);
      }
    });
    cdp.on("Network.requestWillBeSent", event => {
      requestUrls.set(event.requestId, event.request.url);
      if (event.request.url.includes(".supabase.co/")) databaseRequests.push(event.request.url);
    });
    cdp.on("Network.loadingFailed", event => {
      const url = requestUrls.get(event.requestId);
      if (url?.startsWith(origin)) localRequestFailures.push(`${url}: ${event.errorText}`);
    });
    cdp.on("Fetch.requestPaused", async event => {
      const request = event.request;
      try {
        if (request.url.includes(".supabase.co/")) {
          if (request.method === "OPTIONS") {
            await cdp.send("Fetch.fulfillRequest", {
              requestId: event.requestId,
              responseCode: 204,
              responseHeaders: [
                { name: "access-control-allow-origin", value: "*" },
                { name: "access-control-allow-methods", value: "GET, OPTIONS" },
                { name: "access-control-allow-headers", value: "apikey, authorization, content-type" }
              ],
              body: ""
            });
          } else if (request.method !== "GET") {
            await cdp.send("Fetch.failRequest", {
              requestId: event.requestId,
              errorReason: "BlockedByClient"
            });
          } else {
            await cdp.send("Fetch.fulfillRequest", {
              requestId: event.requestId,
              responseCode: 200,
              responseHeaders: [
                { name: "content-type", value: "application/json" },
                { name: "access-control-allow-origin", value: "*" }
              ],
              body: Buffer.from("[]").toString("base64")
            });
          }
        } else if (!request.url.startsWith(origin) && request.url.startsWith("https://fonts.googleapis.com/")) {
          await cdp.send("Fetch.fulfillRequest", {
            requestId: event.requestId,
            responseCode: 200,
            responseHeaders: [{ name: "content-type", value: "text/css" }],
            body: ""
          });
        } else if (!request.url.startsWith(origin)) {
          await cdp.send("Fetch.failRequest", {
            requestId: event.requestId,
            errorReason: "BlockedByClient"
          });
        } else {
          await cdp.send("Fetch.continueRequest", { requestId: event.requestId });
        }
      } catch (error) {
        failures.push(`Request interception failed: ${error.message}`);
      }
    });

    await cdp.send("Runtime.enable");
    await cdp.send("Page.enable");
    await cdp.send("Log.enable");
    await cdp.send("Network.enable");
    await cdp.send("Fetch.enable");

    for (const language of languages) {
      const pageLoad = cdp.once("Page.loadEventFired");
      await cdp.send("Page.navigate", { url: `${origin}/?lang=${language.code}` });
      await pageLoad;
      const pageState = await waitForApp(cdp);
      const documentState = await evaluate(cdp, `({
        lang: document.documentElement.lang,
        dir: document.documentElement.dir,
        selection: document.querySelector("#lang").value,
        roleLabel: document.querySelector("#roleJob").textContent.trim(),
        intro: document.querySelector("#intro").textContent.trim()
      })`);
      assert.equal(documentState.lang, language.code, `${language.code} should set the document language.`);
      assert.equal(documentState.dir, language.dir, `${language.code} should set ${language.dir} text direction.`);
      assert.equal(documentState.selection, language.code, `${language.code} should be selected in the language menu.`);
      assert.ok(documentState.roleLabel, `${language.code} should render translated navigation text.`);
      assert.ok(documentState.intro, `${language.code} should render translated page text.`);
      assert.ok(pageState.count, `${language.code} should finish rendering the listing.`);
      console.log(`PASS ${language.code}: home, assets, text, and ${language.dir.toUpperCase()} direction`);

      if (language.code === "en") {
        const navigationBefore = await evaluate(cdp, `document.querySelector("#intro").textContent`);
        await evaluate(cdp, `document.querySelector("#roleWorker").click()`);
        const workerSide = await evaluate(cdp, `({
          pressed: document.querySelector("#roleWorker").getAttribute("aria-pressed"),
          intro: document.querySelector("#intro").textContent
        })`);
        assert.equal(workerSide.pressed, "true", "The worker navigation option should become active.");
        assert.notEqual(workerSide.intro, navigationBefore, "Switching sides should update the introduction.");
        await evaluate(cdp, `document.querySelector("#roleJob").click()`);
        assert.equal(
          await evaluate(cdp, `document.querySelector("#roleJob").getAttribute("aria-pressed")`),
          "true",
          "The job navigation option should be selectable again."
        );

        for (const selected of languages) {
          await evaluate(cdp, `(() => {
            const menu = document.querySelector("#lang");
            menu.value = "${selected.code}";
            menu.dispatchEvent(new Event("change", { bubbles: true }));
          })()`);
          const direction = await evaluate(cdp, `({
            lang: document.documentElement.lang,
            dir: document.documentElement.dir
          })`);
          assert.equal(direction.lang, selected.code, `Selecting ${selected.code} should update the page language.`);
          assert.equal(direction.dir, selected.dir, `Selecting ${selected.code} should update text direction.`);
        }
        console.log("PASS language menu and job-seeker navigation.");

        await evaluate(cdp, `(() => {
          const menu = document.querySelector("#lang");
          menu.value = "en";
          menu.dispatchEvent(new Event("change", { bubbles: true }));
          document.querySelector("#postBtn").click();
          const form = document.querySelector("#form");
          const fields = form.elements;
          fields.category.value = "cafe";
          fields.category.dispatchEvent(new Event("change", { bubbles: true }));
          fields.job_title.value = "Barista";
          fields.area.value = "Salmiya";
          fields.description.value = "Preview-only test listing for the browser smoke test.";
          fields.poster_name.value = "Preview Test Worker";
          fields.whatsapp.value = "91234567";
          fields.age.value = "29";
          fields.can_transfer.value = "ready";
          fields.inKuwait.checked = true;
          form.requestSubmit();
        })()`);
        await evaluate(cdp, `new Promise(resolve => setTimeout(resolve, 100))`, true);
        assert.equal(await evaluate(cdp, `!document.querySelector("#verify").hidden`),
          true, "Preview posting should use the local demo verification flow.");
        await evaluate(cdp, `document.querySelector("#demoVerify").click()`);
        assert.equal(await evaluate(cdp, `!document.querySelector("#done").hidden`),
          true, "Preview posting should complete without a database.");
        await evaluate(cdp, `document.querySelector("#viewAd").click()`);
        assert.match(await evaluate(cdp, `document.querySelector("#list").textContent`),
          /Preview Test Worker/, "The posted preview ad should appear in the local list.");
        await evaluate(cdp, `(() => {
          const remove = document.querySelector("#list [data-remove]");
          remove.click();
          document.querySelector("#list [data-remove]").click();
          const head = document.querySelector("#list .ad .head");
          head.click();
          document.querySelector("#list [data-report]").click();
        })()`);
        assert.doesNotMatch(await evaluate(cdp, `document.querySelector("#list").textContent`),
          /Preview Test Worker/, "Removing a preview ad should remove it from the local list.");
        assert.deepEqual(databaseRequests, [],
          "Posting, reporting, and removing preview ads must not contact Supabase.");
        console.log("PASS preview posting, reporting, and removal stay local.");
      }
    }

    assert.deepEqual(failures, [], `The page should not report JavaScript or console errors:\n${failures.join("\n")}`);
    assert.deepEqual(
      localRequestFailures,
      [],
      `Local page resources should not fail to load:\n${localRequestFailures.join("\n")}`
    );
    assert.deepEqual(databaseRequests, [], `Preview must not make any Supabase requests:\n${databaseRequests.join("\n")}`);
    console.log("PASS preview uses sample ads and made no Supabase requests.");
  } finally {
    cdp?.close();
    await Promise.all([stopProcess(chrome), stopProcess(server)]);
    if (profileDir) rmSync(profileDir, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(`FAIL ${error.stack || error.message}`);
  process.exitCode = 1;
});
