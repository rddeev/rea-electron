const fs = require("fs");

const USAGE = [
  "uso: node scripts/asar_search.js <arquivo.asar> <padrao> [--regex] [--ext <.js,.json>] [--max <n>] [--json]",
  "",
  "Busca um padrao em todas as entradas de texto do archive sem extrair.",
  "Saida por achado: entry, linha, preview truncado.",
  "",
  "  --regex    padrao e RegExp (senao, substring literal)",
  "  --ext      filtra extensoes (ex: .js,.json,.html)",
  "  --max      maximo de achados (padrao 100)",
  "  --json     saida JSON completa",
  "",
  "exit 0 = busca executou, 1 = falha de leitura, 2 = uso incorreto"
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
    if (pickle !== 4) throw new Error("pickle invalido: " + pickle + " (nao e asar?)");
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
    return { fd, fileSize: stat.size, dataBase: 8 + headerSize, header };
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

function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) line += 1;
  return line;
}

function previewAt(text, index) {
  let start = index;
  while (start > 0 && text.charCodeAt(start - 1) !== 10) start -= 1;
  let end = index;
  while (end < text.length && text.charCodeAt(end) !== 10) end += 1;
  let slice = text.slice(start, end);
  if (slice.length > 160) slice = slice.slice(0, 160) + "...";
  return slice;
}

function main(argv) {
  let filePath = null;
  let pattern = null;
  let useRegex = false;
  let extFilter = null;
  let max = 100;
  let asJson = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--regex") useRegex = true;
    else if (a === "--json") asJson = true;
    else if (a === "--ext") {
      extFilter = argv[++i];
      if (!extFilter) return 2;
    } else if (a === "--max") {
      max = Number(argv[++i]);
      if (!Number.isFinite(max) || max <= 0) return 2;
    } else if (a === "--help" || a === "-h") {
      console.log(USAGE);
      return 0;
    } else if (filePath === null) filePath = a;
    else if (pattern === null) pattern = a;
    else return 2;
  }
  if (!filePath || pattern === null) {
    console.error(USAGE);
    return 2;
  }
  let matcher;
  if (useRegex) {
    try {
      matcher = new RegExp(pattern, "g");
    } catch (e) {
      console.error("regex invalida: " + e.message);
      return 2;
    }
  }
  const exts = extFilter ? extFilter.split(",").map((s) => s.trim().toLowerCase()) : null;
  const archive = openArchive(filePath);
  try {
    const entries = [];
    walkFiles(archive.header, (entry) => entries.push(entry));
    const findings = [];
    const skippedBinary = [];
    const readErrors = [];
    let scanned = 0;
    for (const entry of entries) {
      if (findings.length >= max) break;
      if (entry.unpacked || entry.link) continue;
      if (exts && !exts.some((ext) => entry.path.toLowerCase().endsWith(ext))) continue;
      let buf;
      try {
        buf = readEntry(archive, entry);
      } catch (e) {
        readErrors.push(entry.path + ": " + e.message);
        continue;
      }
      if (!buf) continue;
      const nullAt = buf.indexOf(0);
      if (nullAt !== -1 && nullAt < Math.min(buf.length, 4096)) {
        skippedBinary.push(entry.path);
        continue;
      }
      scanned += 1;
      const text = buf.toString("utf8");
      if (useRegex) {
        matcher.lastIndex = 0;
        let m;
        while ((m = matcher.exec(text)) !== null && findings.length < max) {
          findings.push({ entry: entry.path, line: lineOf(text, m.index), match: m[0].slice(0, 160), preview: previewAt(text, m.index) });
          if (m[0].length === 0) matcher.lastIndex += 1;
        }
      } else {
        let idx = text.indexOf(pattern);
        while (idx !== -1 && findings.length < max) {
          findings.push({ entry: entry.path, line: lineOf(text, idx), preview: previewAt(text, idx) });
          idx = text.indexOf(pattern, idx + pattern.length);
        }
      }
    }
    const report = {
      archive: filePath,
      pattern,
      regex: useRegex,
      entriesScanned: scanned,
      entriesSkippedBinary: skippedBinary.length,
      readErrors,
      found: findings.length,
      findings
    };
    if (asJson) console.log(JSON.stringify(report, null, 2));
    else {
      console.log("archive: " + filePath);
      console.log("padrao: " + pattern + (useRegex ? " (regex)" : " (literal)"));
      console.log("entries escaneados: " + scanned + "  binarios pulados: " + skippedBinary.length + "  erros: " + readErrors.length);
      console.log("achados: " + findings.length);
      for (const f of findings) console.log("  " + f.entry + ":" + f.line + "  " + (f.preview || f.match || ""));
      for (const e of readErrors) console.log("  [erro] " + e);
    }
    return readErrors.length > 0 && findings.length === 0 ? 1 : 0;
  } finally {
    fs.closeSync(archive.fd);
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
