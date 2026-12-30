const fs = require("fs");
const crypto = require("crypto");

const USAGE = [
  "uso: node scripts/asar_diff.js <a.asar> <b.asar> [--json] [--out <arquivo>]",
  "",
  "Compara dois archives ASAR: entries so-em-a, so-em-b, alterados, iguais.",
  "Alterado = size ou sha256 da entry difere.",
  "",
  "exit 0 = comparou, 1 = falha de leitura, 2 = uso incorreto"
].join("\n");

function openArchive(filePath) {
  if (!fs.existsSync(filePath)) throw new Error("arquivo nao encontrado: " + filePath);
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) throw new Error("nao e arquivo: " + filePath);
  const fd = fs.openSync(filePath, "r");
  try {
    const head = Buffer.alloc(8);
    fs.readSync(fd, head, 0, 8, 0);
    const pickle = head.readUInt32LE(0);
    if (pickle !== 4) throw new Error("pickle invalido: " + pickle + " (nao e asar?): " + filePath);
    const headerSize = head.readUInt32LE(4);
    if (headerSize < 8 || 8 + headerSize > stat.size) throw new Error("header size invalido: " + headerSize);
    const block = Buffer.alloc(headerSize);
    fs.readSync(fd, block, 0, headerSize, 8);
    const payloadSize = block.readUInt32LE(0);
    const jsonLength = block.readUInt32LE(4);
    if (jsonLength < 2 || jsonLength + 8 > headerSize || jsonLength > payloadSize) {
      throw new Error("json length invalido: " + jsonLength);
    }
    const header = JSON.parse(block.toString("utf8", 8, 8 + jsonLength));
    if (!header || typeof header.files !== "object") throw new Error("header sem campo files");
    return { fd, filePath, fileSize: stat.size, dataBase: 8 + headerSize, header };
  } catch (e) {
    fs.closeSync(fd);
    throw e;
  }
}

function walkFiles(header, callback) {
  const visit = (node, prefix) => {
    if (node.files) {
      for (const name of Object.keys(node.files)) visit(node.files[name], prefix ? prefix + "/" + name : name);
      return;
    }
    callback({ path: prefix, size: node.size, offset: node.offset, unpacked: !!node.unpacked, link: node.link || null });
  };
  for (const name of Object.keys(header.files)) visit(header.files[name], name);
}

function readEntry(archive, entry) {
  if (entry.unpacked || entry.link) return null;
  const size = Number(entry.size);
  const offset = Number(entry.offset);
  if (!Number.isFinite(size) || !Number.isFinite(offset) || size < 0 || offset < 0) return null;
  const start = archive.dataBase + offset;
  if (start + size > archive.fileSize) return null;
  const buf = Buffer.alloc(size);
  if (size > 0) fs.readSync(archive.fd, buf, 0, size, start);
  return buf;
}

function entrySha(archive, entry) {
  const buf = readEntry(archive, entry);
  if (!buf) return null;
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function inventory(archive) {
  const map = new Map();
  walkFiles(archive.header, (entry) => {
    map.set(entry.path, {
      path: entry.path,
      size: entry.size !== undefined ? Number(entry.size) : null,
      unpacked: entry.unpacked,
      link: entry.link
    });
  });
  return map;
}

function main(argv) {
  let aPath = null;
  let bPath = null;
  let asJson = false;
  let outPath = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") asJson = true;
    else if (a === "--out") {
      outPath = argv[++i];
      if (!outPath) return 2;
    } else if (a === "--help" || a === "-h") {
      console.log(USAGE);
      return 0;
    } else if (aPath === null) aPath = a;
    else if (bPath === null) bPath = a;
    else return 2;
  }
  if (!aPath || !bPath) {
    console.error(USAGE);
    return 2;
  }
  const archA = openArchive(aPath);
  let archB;
  try {
    archB = openArchive(bPath);
  } catch (e) {
    fs.closeSync(archA.fd);
    throw e;
  }
  try {
    const invA = inventory(archA);
    const invB = inventory(archB);
    const onlyA = [];
    const onlyB = [];
    const changed = [];
    let unchanged = 0;
    for (const [path, ea] of invA) {
      const eb = invB.get(path);
      if (!eb) {
        onlyA.push({ path, size: ea.size });
        continue;
      }
      if (ea.size !== eb.size || ea.unpacked !== eb.unpacked || ea.link !== eb.link) {
        changed.push({ path, reason: "size/flags", a: { size: ea.size, unpacked: ea.unpacked, link: ea.link }, b: { size: eb.size, unpacked: eb.unpacked, link: eb.link } });
        continue;
      }
      if (ea.unpacked || ea.link) {
        unchanged += 1;
        continue;
      }
      const shaA = entrySha(archA, ea);
      const shaB = entrySha(archB, eb);
      if (shaA !== shaB) {
        changed.push({ path, reason: "content", a: { size: ea.size, sha256: shaA }, b: { size: eb.size, sha256: shaB } });
      } else {
        unchanged += 1;
      }
    }
    for (const [path, eb] of invB) {
      if (!invA.has(path)) onlyB.push({ path, size: eb.size });
    }
    const report = {
      a: aPath,
      b: bPath,
      entriesA: invA.size,
      entriesB: invB.size,
      onlyInA: onlyA.length,
      onlyInB: onlyB.length,
      changed: changed.length,
      unchanged,
      diff: { onlyInA: onlyA, onlyInB: onlyB, changed }
    };
    const json = JSON.stringify(report, null, 2);
    if (outPath) {
      fs.writeFileSync(outPath, json);
      console.log(JSON.stringify({ written: outPath, onlyInA: onlyA.length, onlyInB: onlyB.length, changed: changed.length, unchanged }));
    } else if (asJson) {
      console.log(json);
    } else {
      console.log("a: " + aPath + "  entries: " + invA.size);
      console.log("b: " + bPath + "  entries: " + invB.size);
      console.log("so-em-a: " + onlyA.length + "  so-em-b: " + onlyB.length + "  alterados: " + changed.length + "  iguais: " + unchanged);
      for (const e of onlyA.slice(0, 30)) console.log("  [so-em-a] " + e.path + " (" + e.size + " bytes)");
      for (const e of onlyB.slice(0, 30)) console.log("  [so-em-b] " + e.path + " (" + e.size + " bytes)");
      for (const e of changed.slice(0, 30)) console.log("  [mudou] " + e.path + " (" + e.reason + ")");
      if (onlyA.length > 30 || onlyB.length > 30 || changed.length > 30) console.log("  ... use --json para a lista completa");
    }
    return 0;
  } finally {
    fs.closeSync(archA.fd);
    fs.closeSync(archB.fd);
  }
}

let exitCode;
try {
  exitCode = main(process.argv.slice(2));
} catch (e) {
  console.error("erro: " + e.message);
  exitCode = 1;
}
process.exitCode = exitCode;
