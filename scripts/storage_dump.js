(() => {
  const preview = (value) => {
    let text;
    try {
      text = JSON.stringify(value);
    } catch (e) {
      text = String(value);
    }
    if (text === undefined) text = String(value);
    if (text.length > 300) text = text.slice(0, 300) + "...";
    return text;
  };

  const dumpStorage = (storage, label) => {
    const rows = [];
    try {
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        rows.push({ key, value: preview(storage.getItem(key)) });
      }
    } catch (e) {
      return { error: e.name + ": " + e.message };
    }
    return { label, count: rows.length, rows };
  };

  const openDb = (name, version) =>
    new Promise((resolve) => {
      let req;
      try {
        req = indexedDB.open(name, version);
      } catch (e) {
        resolve({ name, error: e.name + ": " + e.message });
        return;
      }
      const timer = setTimeout(() => {
        try {
          req.abort();
        } catch (e) {
        }
        resolve({ name, error: "timeout abrindo o database" });
      }, 5000);
      req.onsuccess = () => {
        clearTimeout(timer);
        const db = req.result;
        const stores = [];
        let tx;
        try {
          tx = db.transaction(Array.from(db.objectStoreNames), "readonly");
        } catch (e) {
          db.close();
          resolve({ name, version: db.version, stores: [], error: "transacao: " + e.message });
          return;
        }
        let pending = 0;
        const done = () => {
          pending -= 1;
          if (pending <= 0) {
            db.close();
            resolve({ name, version: db.version, stores });
          }
        };
        for (const storeName of Array.from(db.objectStoreNames)) {
          pending += 1;
          try {
            const store = tx.objectStore(storeName);
            const countReq = store.count();
            countReq.onsuccess = () => {
              stores.push({ name: storeName, records: countReq.result, keyPath: store.keyPath || null, autoIncrement: !!store.autoIncrement });
              done();
            };
            countReq.onerror = () => {
              stores.push({ name: storeName, records: null, error: "count falhou" });
              done();
            };
          } catch (e) {
            stores.push({ name: storeName, records: null, error: e.message });
            done();
          }
        }
        if (pending === 0) {
          db.close();
          resolve({ name, version: db.version, stores });
        }
      };
      req.onerror = () => {
        clearTimeout(timer);
        resolve({ name, error: "open falhou: " + (req.error && req.error.name) });
      };
      req.onblocked = () => {
        clearTimeout(timer);
        resolve({ name, error: "open bloqueado por outra conexao" });
      };
    });

  const run = async () => {
    const out = { origin: location.origin, href: location.href };
    out.localStorage = dumpStorage(window.localStorage, "localStorage");
    out.sessionStorage = dumpStorage(window.sessionStorage, "sessionStorage");
    out.indexedDB = [];
    try {
      if (typeof indexedDB.databases === "function") {
        const dbs = await indexedDB.databases();
        for (const desc of dbs) {
          out.indexedDB.push(await openDb(desc.name, desc.version));
        }
      } else {
        out.indexedDB.push({ error: "indexedDB.databases() indisponivel neste runtime" });
      }
    } catch (e) {
      out.indexedDB.push({ error: e.name + ": " + e.message });
    }
    console.log(JSON.stringify(out, null, 2));
    return out;
  };

  window.__storageDump = run();
  return window.__storageDump;
})();
