// Firefox WebExtension popup script: log in to the user's self-hosted
// backend with their personal account, then search it (which itself
// proxies TMDb) and let them add a result to their own watchlist.
//
// Auth uses a bearer token (returned by POST /api/login and stored in
// browser.storage.local), sent as "Authorization: Bearer <token>" on every
// request - not a cookie, since a moz-extension:// background/popup
// context can't reliably rely on cross-site cookies being sent/kept.

const browserApi = typeof browser !== "undefined" ? browser : chrome;

const statusEl = document.getElementById("status");
const resultsEl = document.getElementById("results");

async function getConfig() {
  const { backendUrl, token, username } = await browserApi.storage.local.get([
    "backendUrl",
    "token",
    "username",
  ]);
  return { backendUrl: (backendUrl || "").replace(/\/+$/, ""), token: token || "", username: username || "" };
}

async function apiFetch(path, options = {}) {
  const { backendUrl, token } = await getConfig();
  if (!backendUrl) throw new Error("NOT_CONFIGURED");

  const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const res = await fetch(backendUrl + path, { ...options, headers });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      detail = body.detail || detail;
    } catch (_) {}
    const err = new Error(detail);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

function renderResult(item) {
  // Built with createElement/textContent rather than innerHTML, since
  // item.title/etc. come from the (potentially untrusted-content-bearing)
  // TMDb search results and must never be interpreted as markup.
  const div = document.createElement("div");
  div.className = "result";

  const top = document.createElement("div");
  top.className = "result-top";

  let poster;
  if (item.poster_url) {
    poster = document.createElement("img");
    poster.src = item.poster_url;
  } else {
    poster = document.createElement("div");
    poster.style.cssText = "width:60px;height:90px;background:var(--placeholder-bg);border-radius:3px;flex-shrink:0;";
  }

  const meta = document.createElement("div");
  meta.className = "meta";

  const titleEl = document.createElement("div");
  titleEl.className = "title";
  titleEl.textContent = item.title + (item.year ? ` (${item.year})` : "");

  const subEl = document.createElement("div");
  subEl.className = "sub";
  subEl.textContent = item.media_type === "movie" ? "Film" : "Serie";

  meta.appendChild(titleEl);
  meta.appendChild(subEl);

  const btn = document.createElement("button");
  btn.className = "add-btn";

  top.appendChild(poster);
  top.appendChild(meta);
  div.appendChild(top);
  div.appendChild(btn);

  // Der Server markiert Treffer, die schon auf der eigenen Popcornliste
  // stehen (/api/search liefert in_watchlist mit) - dann gleich als
  // erledigt anzeigen statt einen klickbaren Button zu rendern, der eh nur
  // denselben, schon vorhandenen Eintrag zurueckgeben wuerde.
  if (item.in_watchlist) {
    btn.textContent = "Bereits in der Popcornliste";
    btn.classList.add("added");
    btn.disabled = true;
    return div;
  }

  btn.textContent = "Hinzufuegen";

  btn.addEventListener("click", async () => {
    btn.disabled = true;
    btn.textContent = "...";
    try {
      await apiFetch("/api/watchlist", {
        method: "POST",
        body: JSON.stringify({ tmdb_id: item.tmdb_id, media_type: item.media_type }),
      });
      btn.textContent = "✓ Hinzugefuegt";
      btn.classList.add("added");
    } catch (e) {
      btn.disabled = false;
      btn.textContent = "Hinzufuegen";
      statusEl.textContent = "Fehler: " + e.message;
    }
  });
  return div;
}

async function doSearch() {
  const q = document.getElementById("query").value.trim();
  if (q.length < 2) return;
  statusEl.textContent = "Suche...";
  resultsEl.innerHTML = "";
  try {
    const items = await apiFetch("/api/search?q=" + encodeURIComponent(q));
    statusEl.textContent = items.length === 0 ? "Keine Treffer." : "";
    for (const item of items) resultsEl.appendChild(renderResult(item));
  } catch (e) {
    if (e.status === 401) { showState("login"); return; }
    statusEl.textContent = "Fehler: " + e.message;
  }
}

// Set when a password check succeeds but the account also has 2FA enabled
// (POST /api/login then returns requires_totp instead of a token) - holds
// the short-lived pending_token until it's exchanged for a real session
// via POST /api/login/totp, or the popup is closed (nothing to persist:
// the user just logs in again next time).
let pendingTotpToken = null;

function showState(state) {
  document.getElementById("not-configured").style.display = state === "not-configured" ? "block" : "none";
  document.getElementById("login-form").style.display = state === "login" ? "flex" : "none";
  document.getElementById("totp-form").style.display = state === "totp" ? "flex" : "none";
  document.getElementById("main").style.display = state === "main" ? "block" : "none";
}

async function doLogin() {
  const username = document.getElementById("login-username").value.trim();
  const password = document.getElementById("login-password").value;
  const errEl = document.getElementById("login-error");
  errEl.textContent = "";
  try {
    const result = await apiFetch("/api/login", { method: "POST", body: JSON.stringify({ username, password }) });
    document.getElementById("login-password").value = "";
    if (result.requires_totp) {
      pendingTotpToken = result.pending_token;
      document.getElementById("totp-code").value = "";
      document.getElementById("totp-error").textContent = "";
      showState("totp");
      document.getElementById("totp-code").focus();
      return;
    }
    await browserApi.storage.local.set({ token: result.token, username: result.username });
    await enterMain(result.username);
  } catch (e) {
    errEl.textContent = e.message || "Login fehlgeschlagen.";
  }
}

async function doLoginTotp() {
  const code = document.getElementById("totp-code").value.trim();
  const errEl = document.getElementById("totp-error");
  errEl.textContent = "";
  try {
    const result = await apiFetch("/api/login/totp", {
      method: "POST",
      body: JSON.stringify({ pending_token: pendingTotpToken, code }),
    });
    pendingTotpToken = null;
    await browserApi.storage.local.set({ token: result.token, username: result.username });
    await enterMain(result.username);
  } catch (e) {
    errEl.textContent = e.message || "Code falsch.";
  }
}

function backToLoginFromTotp() {
  pendingTotpToken = null;
  document.getElementById("totp-error").textContent = "";
  showState("login");
}

async function doLogout() {
  try {
    await apiFetch("/api/logout", { method: "POST" });
  } catch (e) {
    // ignore network errors on logout - we clear the local token regardless
  }
  pendingTotpToken = null;
  await browserApi.storage.local.remove(["token", "username"]);
  showState("login");
}

async function enterMain(username) {
  const { backendUrl } = await getConfig();
  document.getElementById("current-user").textContent = username ? `(${username})` : "";
  // Immer als eigenes Flex-Element behandeln (nie direkt an "Watchlist"
  // anschliessend), damit garantiert sichtbarer Abstand bleibt, auch falls
  // der umgebende h2 aus irgendeinem Grund mal nicht als Flex-Container
  // gerendert wird (z.B. sehr alte Firefox-Versionen ohne volle CSS-
  // Unterstuetzung fuer verschachtelte Flex-Kontexte in Popups).
  document.getElementById("open-watchlist").href = backendUrl + "/";
  showState("main");

  // If the popup was opened via the "Zur Watchlist hinzufuegen" context-menu
  // action with a pre-filled search term (see background.js), search right away.
  const { pendingQuery } = await browserApi.storage.local.get("pendingQuery");
  if (pendingQuery) {
    document.getElementById("query").value = pendingQuery;
    await browserApi.storage.local.remove("pendingQuery");
    doSearch();
  }
}

async function init() {
  document.getElementById("open-options").addEventListener("click", (e) => {
    e.preventDefault();
    browserApi.runtime.openOptionsPage();
  });

  const { backendUrl, token, username } = await getConfig();

  if (!backendUrl) {
    showState("not-configured");
    return;
  }

  if (!token) {
    showState("login");
    return;
  }

  // Validate the stored token still works (e.g. backend wasn't restarted,
  // account wasn't deleted) before showing the main screen.
  try {
    const me = await apiFetch("/api/me");
    await enterMain(me.username || username);
  } catch (e) {
    await browserApi.storage.local.remove(["token", "username"]);
    showState("login");
  }
}

document.getElementById("login-btn").addEventListener("click", doLogin);
document.getElementById("login-password").addEventListener("keydown", (e) => {
  if (e.key === "Enter") doLogin();
});
document.getElementById("login-username").addEventListener("keydown", (e) => {
  if (e.key === "Enter") doLogin();
});
document.getElementById("totp-btn").addEventListener("click", doLoginTotp);
document.getElementById("totp-back-btn").addEventListener("click", backToLoginFromTotp);
document.getElementById("totp-code").addEventListener("keydown", (e) => {
  if (e.key === "Enter") doLoginTotp();
});
document.getElementById("logout-link").addEventListener("click", doLogout);
document.getElementById("search-btn").addEventListener("click", doSearch);
document.getElementById("query").addEventListener("keydown", (e) => {
  if (e.key === "Enter") doSearch();
});

init();
