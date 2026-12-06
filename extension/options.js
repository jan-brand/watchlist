const browserApi = typeof browser !== "undefined" ? browser : chrome;

async function load() {
  const { backendUrl, apiKey } = await browserApi.storage.local.get(["backendUrl", "apiKey"]);
  document.getElementById("backendUrl").value = backendUrl || "";
  document.getElementById("apiKey").value = apiKey || "";
}

async function save() {
  const backendUrl = document.getElementById("backendUrl").value.trim().replace(/\/+$/, "");
  const apiKey = document.getElementById("apiKey").value.trim();
  await browserApi.storage.local.set({ backendUrl, apiKey });
  const savedEl = document.getElementById("saved");
  savedEl.style.display = "inline";
  setTimeout(() => (savedEl.style.display = "none"), 2000);
}

document.getElementById("save").addEventListener("click", save);
load();
