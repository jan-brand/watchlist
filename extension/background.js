// Background script: adds a right-click context-menu entry on desktop
// Firefox ("<Auswahl> fuer Popcornliste suchen") so you can select a title on
// any page and jump straight into the popup's search prefilled with it.
//
// Firefox for Android has no right-click / context-menu surface, so this is
// a desktop-only convenience; the popup search still works fine on mobile,
// it just has to be typed there directly. Everything here is wrapped so a
// missing contextMenus API (e.g. on a future/odd Android build) never
// breaks the rest of the extension.

const browserApi = typeof browser !== "undefined" ? browser : chrome;

if (browserApi.contextMenus) {
  try {
    browserApi.contextMenus.create({
      id: "add-selection-to-watchlist",
      title: 'Nach "%s" fuer Popcornliste suchen',
      contexts: ["selection"],
    });
  } catch (e) {
    // contextMenus not available in this environment - ignore.
  }

  browserApi.contextMenus.onClicked.addListener(async (info) => {
    if (info.menuItemId !== "add-selection-to-watchlist" || !info.selectionText) return;

    await browserApi.storage.local.set({ pendingQuery: info.selectionText.trim() });

    // Try to open the popup programmatically. Supported on recent desktop
    // Firefox; if it's not available here, the stored pendingQuery is still
    // picked up the next time the user clicks the toolbar icon themselves.
    try {
      if (browserApi.action && browserApi.action.openPopup) {
        await browserApi.action.openPopup();
      }
    } catch (e) {
      // Fall back silently - pendingQuery will be used on next manual open.
    }
  });
}
