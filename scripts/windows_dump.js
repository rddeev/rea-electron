(() => {
  const electron = require("electron");
  const { BrowserWindow } = electron;
  if (!BrowserWindow || typeof BrowserWindow.getAllWindows !== "function") {
    return { error: "BrowserWindow indisponivel - rode no contexto NODE (main) via cdp_eval.js --file" };
  }
  const windows = BrowserWindow.getAllWindows().map((w) => {
    const out = { id: null, title: null, url: null, visible: false, bounds: null, type: null, partition: null, osPid: null };
    try {
      out.id = w.id;
    } catch (e) {
    }
    try {
      out.title = w.getTitle();
    } catch (e) {
      out.title = "<erro>";
    }
    try {
      out.visible = w.isVisible();
    } catch (e) {
    }
    try {
      out.bounds = w.getBounds();
    } catch (e) {
    }
    try {
      out.url = w.webContents.getURL();
    } catch (e) {
      out.url = "<erro>";
    }
    try {
      out.type = w.webContents.getType();
    } catch (e) {
    }
    try {
      out.partition = w.webContents.session && w.webContents.session.partition ? w.webContents.session.partition : null;
    } catch (e) {
    }
    try {
      out.osPid = w.webContents.getOSProcessId();
    } catch (e) {
    }
    return out;
  });
  const result = {
    windows: windows.length,
    list: windows,
    note: "webPreferences nao e exposto pela API publica - leia do bundle estatico com bundle_scan.js"
  };
  console.log(JSON.stringify(result, null, 2));
  return result;
})();
