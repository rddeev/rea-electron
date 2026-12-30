const fs = require("fs");
const path = require("path");

const USAGE = [
  "uso: node scripts/sourcemap_resolve.js <bundle.js> <linha> [--col <n>] [--map <arquivo.map>] [--content]",
  "",
  "Resolve uma posicao do bundle minificado para o arquivo-fonte original",
  "atraves do source map (externo ou inline base64).",
  "",
  "  --col      coluna na linha do bundle (padrao 0)",
  "  --map      arquivo .map explicito (senao, segue sourceMappingURL no bundle)",
  "  --content  inclui o sourceContent original (se o map tiver)",
  "",
  "exit 0 = resolveu, 1 = map ausente/ilegivel, 2 = uso incorreto"
].join("\n");

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function decodeVlqSegment(segment) {
  const values = [];
  let shift = 0;
  let value = 0;
  for (let i = 0; i < segment.length; i++) {
    const digit = B64.indexOf(segment[i]);
    if (digit === -1) throw new Error("char VLQ invalido: " + segment[i]);
    const cont = (digit & 32) !== 0;
    value += (digit & 31) << shift;
    if (cont) {
      shift += 5;
      continue;
    }
    const negative = (value & 1) === 1;
    value >>= 1;
    values.push(negative ? (value === 0 ? -0x80000000 : -value) : value);
    shift = 0;
    value = 0;
  }
  return values;
}

function parseMappings(mappings) {
  const lines = [];
  let srcIdx = 0;
  let srcLine = 0;
  let srcCol = 0;
  let nameIdx = 0;
  const rawLines = mappings.split(";");
  for (let lineNo = 0; lineNo < rawLines.length; lineNo++) {
    const raw = rawLines[lineNo];
    const segments = [];
    if (raw.length > 0) {
      let genCol = 0;
      for (const seg of raw.split(",")) {
        if (seg.length === 0) continue;
        const fields = decodeVlqSegment(seg);
        genCol += fields[0];
        let source = null;
        let originalLine = null;
        let originalCol = null;
        let name = null;
        if (fields.length >= 4) {
          srcIdx += fields[1];
          srcLine += fields[2];
          srcCol += fields[3];
          source = srcIdx;
          originalLine = srcLine;
          originalCol = srcCol;
          if (fields.length >= 5) {
            nameIdx += fields[4];
            name = nameIdx;
          }
        }
        segments.push({ genCol, source, originalLine, originalCol, name });
      }
    }
    lines.push(segments);
  }
  return lines;
}

function findSourceUrl(bundleText) {
  const re = /\/\/[#@]\s*sourceMappingURL=(\S+)\s*$/;
  const m = re.exec(bundleText.slice(-4096));
  if (m) return m[1];
  const re2 = /\/\*[#@]\s*sourceMappingURL=(\S+)\s*\*[/]/;
  const m2 = re2.exec(bundleText.slice(-4096));
  return m2 ? m2[1] : null;
}

function loadMap(bundlePath, explicitMap) {
  if (explicitMap) {
    if (!fs.existsSync(explicitMap)) throw new Error("map nao encontrado: " + explicitMap);
    return { map: JSON.parse(fs.readFileSync(explicitMap, "utf8")), origin: explicitMap };
  }
  const bundleText = fs.readFileSync(bundlePath, "utf8");
  const url = findSourceUrl(bundleText);
  if (!url) throw new Error("nenhum sourceMappingURL no fim de " + bundlePath);
  if (url.startsWith("data:")) {
    const comma = url.indexOf(",");
    if (comma === -1) throw new Error("data URI malformed");
    const meta = url.slice(0, comma);
    const payload = url.slice(comma + 1);
    const text = meta.includes(";base64") ? Buffer.from(payload, "base64").toString("utf8") : decodeURIComponent(payload);
    return { map: JSON.parse(text), origin: "inline" };
  }
  const resolved = path.resolve(path.dirname(bundlePath), url);
  if (!fs.existsSync(resolved)) throw new Error("map referenciado nao encontrado: " + resolved + " (sourceMappingURL=" + url + ")");
  return { map: JSON.parse(fs.readFileSync(resolved, "utf8")), origin: resolved };
}

function main(argv) {
  let bundlePath = null;
  let line = null;
  let col = 0;
  let explicitMap = null;
  let withContent = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--col") {
      col = Number(argv[++i]);
      if (!Number.isFinite(col) || col < 0) return 2;
    } else if (a === "--map") {
      explicitMap = argv[++i];
      if (!explicitMap) return 2;
    } else if (a === "--content") withContent = true;
    else if (a === "--help" || a === "-h") {
      console.log(USAGE);
      return 0;
    } else if (bundlePath === null) bundlePath = a;
    else if (line === null) line = Number(a);
    else return 2;
  }
  if (!bundlePath || !Number.isFinite(line) || line <= 0) {
    console.error(USAGE);
    return 2;
  }
  let loaded;
  try {
    loaded = loadMap(bundlePath, explicitMap);
  } catch (e) {
    console.error("erro: " + e.message);
    return 1;
  }
  const map = loaded.map;
  if (!Array.isArray(map.sources) || typeof map.mappings !== "string") {
    console.error("erro: map sem sources/mappings (" + loaded.origin + ")");
    return 1;
  }
  const decoded = parseMappings(map.mappings);
  const targetIdx = line - 1;
  if (targetIdx >= decoded.length) {
    console.error("erro: linha " + line + " fora do mapa (map cobre " + decoded.length + " linhas de gerador)");
    return 1;
  }
  let chosen = null;
  for (let i = targetIdx; i >= 0 && !chosen; i--) {
    const segments = decoded[i];
    for (let j = segments.length - 1; j >= 0; j--) {
      const seg = segments[j];
      if (seg.source === null) continue;
      if (i === targetIdx && seg.genCol > col) continue;
      chosen = { genLine: i + 1, genCol: seg.genCol, seg };
      break;
    }
  }
  if (!chosen) {
    console.log(JSON.stringify({ bundle: bundlePath, line, map: loaded.origin, found: false, reason: "nenhum mapping anterior com fonte" }, null, 2));
    return 1;
  }
  const seg = chosen.seg;
  const out = {
    bundle: bundlePath,
    bundleLine: line,
    bundleCol: col,
    mappedAt: { line: chosen.genLine, col: chosen.genCol },
    map: loaded.origin,
    source: map.sources[seg.source],
    originalLine: seg.originalLine !== null ? seg.originalLine + 1 : null,
    originalCol: seg.originalCol
  };
  if (map.names && seg.name !== null) out.name = map.names[seg.name];
  if (withContent && Array.isArray(map.sourcesContent) && map.sourcesContent[seg.source]) {
    out.sourceContent = map.sourcesContent[seg.source];
  }
  console.log(JSON.stringify(out, null, 2));
  return 0;
}

let exitCode;
try {
  exitCode = main(process.argv.slice(2));
} catch (e) {
  console.error("erro: " + e.message);
  exitCode = 1;
}
process.exitCode = exitCode;
