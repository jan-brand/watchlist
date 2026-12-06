const browserApi = typeof browser !== "undefined" ? browser : chrome;

async function load() {
  const { backendUrl } = await browserApi.storage.local.get(["backendUrl"]);
  document.getElementById("backendUrl").value = backendUrl || "";
}

async function save() {
  const backendUrl = document.getElementById("backendUrl").value.trim().replace(/\/+$/, "");
  const { backendUrl: previousUrl } = await browserApi.storage.local.get(["backendUrl"]);

  await browserApi.storage.local.set({ backendUrl });

  // A login token is only valid for the backend that issued it - if the
  // URL changes, drop any stored session so the popup shows the login
  // screen again instead of sending a stale token to a different server.
  if (previousUrl && previousUrl !== backendUrl) {
    await browserApi.storage.local.remove(["token", "username"]);
  }

  const savedEl = document.getElementById("saved");
  savedEl.style.display = "inline";
  setTimeout(() => (savedEl.style.display = "none"), 2000);
}

document.getElementById("save").addEventListener("click", save);
load();
