// Varredura dos discos: anda por todas as pastas somando o que cada tipo de
// arquivo ocupa. Roda num processo separado (quem chama é o storage.js), com
// prioridade mínima, pra não travar o checador nem atrapalhar a máquina.
//
// Só lê nomes, tamanhos e datas — nunca o conteúdo dos arquivos.

import os from "node:os";
import path from "node:path";
import { readdirSync, lstatSync } from "node:fs";
import { setImmediate as yieldLoop } from "node:timers/promises";

export const CATEGORIES = ["video", "image", "audio", "doc", "archive", "docker", "system", "other"];

const EXTENSIONS = {
  video: "mp4 mkv avi mov wmv flv webm m4v mpg mpeg ts m2ts mts vob 3gp ogv rmvb divx",
  image: "jpg jpeg png gif webp heic heif bmp tif tiff raw cr2 cr3 nef arw dng orf rw2 raf psd svg avif jxl xcf ico",
  audio: "mp3 flac wav aac ogg oga m4a m4b opus wma alac aiff ape mid",
  doc: "pdf doc docx xls xlsx ppt pptx odt ods odp rtf txt md csv epub mobi azw3 cbz cbr pages numbers key",
  archive: "zip rar 7z tar gz tgz bz2 xz zst lz4 iso img dmg qcow2 vmdk vdi vhd vhdx ova",
};
const CATEGORY_BY_EXT = new Map(
  Object.entries(EXTENSIONS).flatMap(([cat, exts]) => exts.split(" ").map((e) => [e, CATEGORIES.indexOf(cat)]))
);
const DOCKER = CATEGORIES.indexOf("docker");
const SYSTEM = CATEGORIES.indexOf("system");
const OTHER = CATEGORIES.indexOf("other");

const MAX_DEPTH = 9; // níveis de pasta guardados (a soma considera todos)
const MAX_CHILDREN = 25;
const TOP_FILES = 25; // maiores arquivos guardados por categoria
const MIN_TOP_FILE = 1 << 20;

// Regra de cada região do disco. "fixed": tudo ali é daquela categoria (ícone
// .png do sistema não é foto sua). "fallback": vale a extensão, e o que ela
// não disser cai nessa categoria (vídeo dentro de um volume do Docker é vídeo).
function buildZones(dockerRoot) {
  const zones = new Map();
  for (const p of ["/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/etc", "/boot", "/snap", "/proc", "/sys", "/dev", "/run", "/tmp"]) {
    zones.set(p, { fixed: SYSTEM });
  }
  zones.set("/var", { fallback: SYSTEM });
  zones.set("/var/log", { fixed: SYSTEM });
  zones.set("/var/lib/containerd", { fixed: DOCKER });
  zones.set(dockerRoot, { fixed: DOCKER });
  zones.set(`${dockerRoot}/volumes`, { fallback: DOCKER });
  return zones;
}

function classify(name, dir, size, zone) {
  if (zone.fixed !== undefined) return zone.fixed;
  if (dir === "/" && /^swap/i.test(name)) return SYSTEM;
  const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  const cat = CATEGORY_BY_EXT.get(ext);
  // ".ts" pequeno é código TypeScript, não vídeo.
  if (cat === undefined || (ext === "ts" && size < 5e6)) return zone.fallback;
  return cat;
}

export async function scanDisk({ root, mount, skip, dockerRoot, used }, onProgress = () => {}) {
  const skipSet = new Set(skip);
  const zones = buildZones(dockerRoot);
  const totals = CATEGORIES.map(() => ({ bytes: 0, files: 0 }));
  const top = CATEGORIES.map(() => []);
  const hardlinks = new Set();
  // Pasta pequena demais perto do disco não aparece na lista.
  const minNode = Math.max(20 << 20, used * 0.0005);
  let files = 0;
  let unreadable = 0;
  let dirs = 0;

  function addTop(cat, file) {
    const list = top[cat];
    if (file.size < MIN_TOP_FILE || (list.length === TOP_FILES && file.size <= list.at(-1).size)) return;
    const at = list.findIndex((f) => f.size < file.size);
    list.splice(at === -1 ? list.length : at, 0, file);
    if (list.length > TOP_FILES) list.pop();
  }

  // Devolve { bytes, by (por categoria), children } da pasta.
  async function walk(dir, zone, depth) {
    const by = new Array(CATEGORIES.length).fill(0);
    let bytes = 0;
    const children = [];
    if (++dirs % 200 === 0) {
      onProgress(files);
      await yieldLoop();
    }
    let entries;
    try {
      entries = readdirSync(path.join(root, dir), { withFileTypes: true });
    } catch {
      unreadable++;
      return { bytes, by, children };
    }
    for (const entry of entries) {
      const full = dir === "/" ? `/${entry.name}` : `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (skipSet.has(full)) continue;
        const sub = await walk(full, zones.get(full) ?? zone, depth + 1);
        bytes += sub.bytes;
        for (let i = 0; i < by.length; i++) by[i] += sub.by[i];
        if (depth < MAX_DEPTH && sub.bytes >= minNode) children.push({ name: entry.name, ...sub });
      } else if (entry.isFile()) {
        let st;
        try {
          st = lstatSync(path.join(root, full));
        } catch {
          unreadable++;
          continue;
        }
        // Hardlink: o mesmo arquivo com dois nomes só ocupa uma vez.
        if (st.nlink > 1) {
          if (hardlinks.has(st.ino)) continue;
          hardlinks.add(st.ino);
        }
        // Espaço realmente ocupado, não o tamanho aparente (arquivo esparso).
        const size = st.blocks === undefined ? st.size : st.blocks * 512;
        const cat = classify(entry.name, dir, size, zone);
        files++;
        bytes += size;
        by[cat] += size;
        totals[cat].bytes += size;
        totals[cat].files++;
        addTop(cat, { path: full, size, mtime: Math.round(st.mtimeMs) });
      }
    }
    children.sort((a, b) => b.bytes - a.bytes);
    return { bytes, by, children: children.slice(0, MAX_CHILDREN) };
  }

  // Um disco montado em /mnt/x começa já com a regra da região onde está.
  const startZone =
    [...zones.entries()]
      .filter(([p]) => mount === p || mount.startsWith(`${p}/`))
      .sort((a, b) => b[0].length - a[0].length)[0]?.[1] ?? { fallback: OTHER };

  const slim = ({ name, bytes, by, children }) => ({
    name,
    bytes,
    main: CATEGORIES[by.indexOf(Math.max(...by))],
    ...(children.length ? { children: children.map(slim) } : {}),
  });
  const tree = slim({ name: mount, ...(await walk(mount, startZone, 0)) });

  return {
    categories: Object.fromEntries(CATEGORIES.map((c, i) => [c, totals[i]])),
    tree,
    files: CATEGORIES.flatMap((category, i) => top[i].map((f) => ({ ...f, category }))).sort((a, b) => b.size - a.size),
    fileCount: files,
    unreadable,
  };
}

// Rodando como processo filho: recebe { root, dockerRoot, disks }, avisa o
// progresso e devolve o resultado de cada disco.
if (process.send) {
  process.on("disconnect", () => process.exit());
  process.once("message", async ({ root, dockerRoot, disks }) => {
    try {
      os.setPriority(19);
    } catch {}
    const result = {};
    let done = 0;
    let lastSent = 0;
    for (const disk of disks) {
      const scanned = await scanDisk({ root, dockerRoot, ...disk }, (files) => {
        if (Date.now() - lastSent < 1000) return;
        lastSent = Date.now();
        process.send({ files: done + files, mount: disk.mount });
      });
      done += scanned.fileCount;
      result[disk.mount] = scanned;
    }
    process.send({ result }, () => process.exit());
  });
}
