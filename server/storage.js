// O que está ocupando cada disco (página "Armazenamento"): agenda a varredura
// do scan.js, guarda o último resultado em DATA_DIR/storage.json e responde o
// estado atual. Varrer um disco cheio leva minutos, então roda uma vez por dia
// (STORAGE_SCAN_HOURS; 0 = só no botão "Analisar agora").

import path from "node:path";
import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readFile, writeFile, rename, mkdir } from "node:fs/promises";
import { HAS_HOST, hostPath, listDisks } from "./host.js";
import { dockerRootDir } from "./docker.js";

const DATA_DIR = process.env.DATA_DIR || "./data";
const STORAGE_FILE = path.join(DATA_DIR, "storage.json");
const SCAN_HOURS = Number(process.env.STORAGE_SCAN_HOURS ?? 24);
const SCAN_SCRIPT = fileURLToPath(new URL("./scan.js", import.meta.url));

/** @type {{ at: number, tookMs: number, disks: Record<string, object> } | null} */
let last = null;
/** @type {{ startedAt: number, files: number, mount: string | null } | null} */
let running = null;
let error = null;

function runScan(job) {
  return new Promise((resolve, reject) => {
    const child = fork(SCAN_SCRIPT, { execArgv: [] });
    let result = null;
    child.on("message", (msg) => {
      if (msg.result) result = msg.result;
      else running = { ...running, files: msg.files, mount: msg.mount };
    });
    child.on("error", reject);
    child.on("exit", (code) => (result ? resolve(result) : reject(new Error(`varredura parou no meio (código ${code})`))));
    child.send(job);
  });
}

async function scan() {
  const startedAt = Date.now();
  try {
    const [disks, dockerRoot] = await Promise.all([listDisks(), dockerRootDir()]);
    const result = await runScan({
      root: hostPath("/"),
      dockerRoot,
      disks: disks.map(({ mount, skip, used }) => ({ mount, skip, used })),
    });
    const dockerDisk = disks
      .map((d) => d.mount)
      .filter((m) => m === "/" || dockerRoot === m || dockerRoot.startsWith(`${m}/`))
      .sort((a, b) => b.length - a.length)[0];
    last = { at: Date.now(), tookMs: Date.now() - startedAt, dockerDisk, disks: result };
    error = null;
    await mkdir(DATA_DIR, { recursive: true });
    await writeFile(`${STORAGE_FILE}.tmp`, JSON.stringify(last));
    await rename(`${STORAGE_FILE}.tmp`, STORAGE_FILE);
  } catch (err) {
    console.warn("[rincon-menu-checker] varredura dos discos falhou:", err.message);
    error = err.message;
  } finally {
    running = null;
  }
}

// Começa uma varredura, se já não houver uma andando.
export function startScan() {
  if (HAS_HOST && !running) {
    running = { startedAt: Date.now(), files: 0, mount: null };
    scan();
  }
  return storageState();
}

export function storageState() {
  // Sem o "/" do host montado só daria pra varrer o próprio container.
  return { available: HAS_HOST, running, error, ...(last ?? { at: null, disks: {} }) };
}

export async function scheduleScans() {
  if (!HAS_HOST) return;
  try {
    last = JSON.parse(await readFile(STORAGE_FILE, "utf8"));
  } catch (err) {
    if (err.code !== "ENOENT") console.warn("[rincon-menu-checker] storage.json ilegível:", err.message);
  }
  if (!(SCAN_HOURS > 0)) return;
  const check = () => {
    // Uma falha não fica tentando sem parar: espera o próximo ciclo.
    if (Date.now() - (last?.at ?? 0) > SCAN_HOURS * 3600000) startScan();
  };
  setTimeout(check, 60000); // deixa a máquina terminar de subir antes
  setInterval(check, 3600000);
}
