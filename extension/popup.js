// Firefox WebExtension popup script: search the user's self-hosted backend
// (which itself proxies TMDb) and let the user add a result to their
// watchlist with one click.

const browserApi = typeof browser !== "undefined" ? browser : chrome;

const statusEl = document.getElementById("status");
const resultsEl = document.getElementById("results");

async function getConfig() {
  const { backendUrl, apiKey } = await browserApi.storage.local.get(["backendUrl", "apiKey"]);
  return { backendUrl: (backendUrl || "").replace(/\/+$/, ""), apiKey: apiKey || "" };
}

async function apiFetch(path, options = {}) {
  const { backendUrl, apiKey } = await getConfig();
  if (!backendUrl || !apiKey) {
    throw new Error("NOT_CONFIGURED");
  }
  const res = await fetch(backendUrl + path, {
    ...options,
    headers: { "Content-Type": "application/json", "X-API-Key": apiKey, ...(options.headers || {}) },
  });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      detail = body.detail || detail;
    } catch (_) {}
    throw new Error(detail);
  }
  return res.json();
}

function renderResult(item) {
  const div = document.createElement("div");
  div.className = "result";
  div.innerHTML = `
    ${item.poster_url ? `<img src="${item.poster_url}">` : `<div style="width:36px;height:54px;background:#2a2e37;border-radius:4px;"></div>`}
    <div class="meta">
      <div class="title">${item.title}${item.year ? ` (${item.year})` : ""}</div>
      <div class="sub">${item.media_type === "movie" ? "Film" : "Serie"}</div>
    </div>
    <button>+ Watchlist</button>
  `;
  const btn = div.querySelector("button");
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
      btn.textContent = "+ Watchlist";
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
    statusEl.textContent = "Fehler: " + e.message;
  }
}

async function init() {
  const { backendUrl, apiKey } = await getConfig();
  const configured = Boolean(backendUrl && apiKey);
  document.getElementById("not-configured").style.display = configured ? "none" : "block";
  document.getElementById("main").style.display = configured ? "block" : "none";

  if (configured) {
    document.getElementById("open-watchlist").href = backendUrl + "/";
  }

  document.getElementById("open-options").addEventListener("click", (e) => {
    e.preventDefault();
    browserApi.runtime.openOptionsPage();
  });
  document.getElementById("open-watchlist").addEventListener("click", (e) => {
    if (!configured) e.preventDefault();
  });

  document.getElementById("search-btn").addEventListener("click", doSearch);
  document.getElementById("query").addEventListener("keydown", (e) => {
    if (e.key === "Enter") doSearch();
  });

  // If the popup was opened via the "Zur Watchlist hinzufuegen" context-menu
  // action with a pre-filled search term (see background.js), search right away.
  const { pendingQuery } = await browserApi.storage.local.get("pendingQuery");
  if (pendingQuery) {
    document.getElementById("query").value = pendingQuery;
    await browserApi.storage.local.remove("pendingQuery");
    if (configured) doSearch();
  }
}

init();
