// Métricas da máquina (não do container): CPU, RAM, temperaturas, discos,
// rede e o histórico das últimas 24h.
//
// O docker-compose monta o "/" da máquina em /host, só leitura. É por ali que
// dá pra ver os outros discos (/host/mnt/...), a rede do host
// (/host/proc/1/net/dev) e os sensores (/host/sys/class/hwmon). Sem essa
// montagem ainda funciona, só que mostrando apenas CPU, RAM, os sensores e o
// disco onde o Docker mora.

import os from "node:os";
import path from "node:path";
import { existsSync } from "node:fs";
import { readFile, readdir, realpath, statfs } from "node:fs/promises";

const HOST_ROOT = process.env.HOST_ROOT || "/host";
export const HAS_HOST = existsSync(path.join(HOST_ROOT, "proc/1"));
export const hostPath = (p) => (HAS_HOST ? path.join(HOST_ROOT, p) : p);

const DISK_PATH = process.env.DISK_PATH || "/";
const SAMPLE_MS = 5000;
const DISK_TEMP_MS = 60000;
const SENSOR_RESCAN_MS = 5 * 60 * 1000;
const HISTORY_STEP_MS = 2 * 60 * 1000;
const HISTORY_MS = 24 * 60 * 60 * 1000;
const MIN_DISK_BYTES = 2 ** 30;

const readText = (p) => readFile(p, "utf8").then((s) => s.replace(/\0/g, "").trim(), () => null);
const list = (p) => readdir(p).catch(() => []);

// --- CPU e rede (diferença entre duas leituras) ------------------------------

let lastCpuTimes = null;
let cpuNow = { pct: null, cores: [] };

function sampleCpu() {
  const times = os.cpus().map(({ times: t }) => ({ idle: t.idle, total: t.user + t.nice + t.sys + t.irq + t.idle }));
  if (lastCpuTimes?.length === times.length) {
    const delta = times.map((t, i) => ({ idle: t.idle - lastCpuTimes[i].idle, total: t.total - lastCpuTimes[i].total }));
    const pct = ({ idle, total }) => (total > 0 ? Math.min(100, Math.max(0, (1 - idle / total) * 100)) : 0);
    const all = delta.reduce((a, d) => ({ idle: a.idle + d.idle, total: a.total + d.total }), { idle: 0, total: 0 });
    cpuNow = { pct: pct(all), cores: delta.map((d) => Math.round(pct(d))) };
  }
  lastCpuTimes = times;
}

// Só as placas de verdade: túneis, bridges do Docker e afins contariam o
// mesmo tráfego duas vezes.
const VIRTUAL_NIC_RE = /^(lo|veth|docker|br|virbr|tailscale|wg|tun|tap|cni|flannel|cali|kube|dummy|bond|vmnet|zt|ifb|sit|ip)|\./;

let lastNet = null;
let netNow = null;

async function sampleNet() {
  // Sem o /host, o /proc/1 seria o do próprio container.
  const text = HAS_HOST ? await readText(hostPath("/proc/1/net/dev")) : null;
  if (!text) return;
  let rxTotal = 0;
  let txTotal = 0;
  for (const line of text.split("\n")) {
    const m = /^\s*([^\s:]+):\s*(.+)$/.exec(line);
    if (!m || VIRTUAL_NIC_RE.test(m[1])) continue;
    const f = m[2].trim().split(/\s+/).map(Number);
    rxTotal += f[0] || 0;
    txTotal += f[8] || 0;
  }
  const at = Date.now();
  if (lastNet && at > lastNet.at) {
    const rate = (now, before) => Math.max(0, now - before) / ((at - lastNet.at) / 1000);
    netNow = { rx: rate(rxTotal, lastNet.rxTotal), tx: rate(txTotal, lastNet.txTotal), rxTotal, txTotal };
  }
  lastNet = { at, rxTotal, txTotal };
}

// --- Temperaturas ------------------------------------------------------------
// Duas fontes no Linux: /sys/class/hwmon (PC, NVMe, HD com o módulo drivetemp)
// e /sys/class/thermal (placas ARM). O nome cru do sensor vira um rótulo
// legível e um tipo (cpu, gpu, disk, board, other), que decide os limites.

const LIMITS = {
  cpu: [70, 85],
  gpu: [75, 90],
  nvme: [65, 80],
  disk: [50, 60],
  board: [75, 95],
  other: [75, 90],
};

const normalize = (name) => name.toLowerCase().replace(/[-\s]+/g, "_").replace(/_?(thermal_zone|thermal|zone)/, "");

// null = sensor que não interessa (repetido ou sem ligação com nada real).
function describeSensor(rawName, label) {
  const name = normalize(rawName);
  if (name === "coretemp") {
    if (/^package/i.test(label)) return { kind: "cpu", label: "CPU" };
    return { kind: "cpu", label: "CPU", core: true };
  }
  if (name === "k10temp" || name === "zenpower") return /^t(ctl|die)$/i.test(label) ? { kind: "cpu", label: "CPU" } : null;
  if (name === "x86_pkg_temp") return { kind: "cpu", label: "CPU", core: true };
  if (/^(cpu|cpu_?0|cpu_?0_\d)$/.test(name)) return { kind: "cpu", label: "CPU" };
  // Cópia da leitura do núcleo que o kernel usa só pra frear a CPU (Allwinner).
  if (/_idle$/.test(name)) return null;
  if (/^(soc|package)$/.test(name)) return { kind: "cpu", label: "Chip (SoC)" };
  if (name === "cpub") return { kind: "cpu", label: "Núcleos rápidos" };
  if (name === "cpul") return { kind: "cpu", label: "Núcleos econômicos" };
  if (/^big_?core/.test(name)) return { kind: "cpu", label: `Núcleos rápidos ${name.replace(/\D/g, "")}`.trim() };
  if (/^little_?core/.test(name)) return { kind: "cpu", label: "Núcleos econômicos" };
  if (/^cpu/.test(name)) return { kind: "cpu", label: `CPU ${name.replace(/^cpu_?/, "")}` };
  if (name === "amdgpu") return /^edge$/i.test(label) ? { kind: "gpu", label: "GPU" } : null;
  if (/^(gpu|nouveau|radeon|panfrost|i915)/.test(name)) return { kind: "gpu", label: "GPU" };
  if (name === "npu") return { kind: "other", label: "NPU" };
  if (name === "ddr") return { kind: "other", label: "Memória" };
  if (name === "skin") return { kind: "board", label: "Superfície da placa" };
  if (name === "ve") return { kind: "other", label: "Decodificador de vídeo" };
  if (name === "center") return { kind: "other", label: "Centro do chip" };
  if (name === "nvme") return !label || /^composite$/i.test(label) ? { kind: "nvme", label: "NVMe" } : null;
  if (name === "drivetemp") return { kind: "disk", label: "Disco" };
  if (name === "acpitz") return { kind: "board", label: "Placa-mãe" };
  if (/^pch/.test(name)) return { kind: "board", label: "Chipset" };
  if (/^(jc42|spd5118)/.test(name)) return { kind: "board", label: "Memória RAM" };
  if (/^(iwlwifi|mt7|ath|rtw)/.test(name)) return { kind: "other", label: "Wi-Fi" };
  if (/^(r81|igb|igc|e1000)/.test(name)) return { kind: "other", label: "Placa de rede" };
  if (/^(nct|it8|f71|w83|asus)/.test(name)) {
    return /^(systin|motherboard|mb)/i.test(label) ? { kind: "board", label: "Placa-mãe" } : null;
  }
  if (/^bat/.test(name)) return null;
  return { kind: "other", label: label || rawName };
}

// De qual disco é o sensor ("sda", "nvme0n1"), pra ligar com a lista de discos.
async function sensorDevice(dir, kind) {
  if (kind === "disk") return (await list(`${dir}/device/block`))[0] ?? null;
  const isNamespace = (n) => /^nvme\d+n\d+$/.test(n);
  const direct = (await list(`${dir}/device`)).find(isNamespace);
  if (direct) return direct;
  for (const ctrl of await list(`${dir}/device/nvme`)) {
    const ns = (await list(`${dir}/device/nvme/${ctrl}`)).find(isNamespace);
    if (ns) return ns;
  }
  return null;
}

async function discoverSensors() {
  const temps = [];
  const fans = [];
  const seen = new Set();
  const base = hostPath("/sys/class/hwmon");
  for (const hw of await list(base)) {
    const dir = `${base}/${hw}`;
    const name = await readText(`${dir}/name`);
    if (!name) continue;
    seen.add(normalize(name));
    for (const file of await list(dir)) {
      const m = /^(temp|fan)(\d+)_input$/.exec(file);
      if (!m) continue;
      const label = (await readText(`${dir}/${m[1]}${m[2]}_label`)) ?? "";
      if (m[1] === "fan") {
        fans.push({ file: `${dir}/${file}`, label: label || `Ventoinha ${m[2]}` });
        continue;
      }
      const info = describeSensor(name, label);
      if (!info) continue;
      const sensor = { id: `${hw}-${m[2]}`, file: `${dir}/${file}`, ...info };
      if (info.kind === "nvme" || info.kind === "disk") {
        sensor.device = await sensorDevice(dir, info.kind);
        const model = (await readText(`${dir}/device/model`)) ?? (sensor.device && (await diskInfo(sensor.device)).model);
        if (model) sensor.label = model;
      }
      temps.push(sensor);
    }
  }
  const zones = hostPath("/sys/class/thermal");
  for (const zone of await list(zones)) {
    if (!zone.startsWith("thermal_zone")) continue;
    const type = await readText(`${zones}/${zone}/type`);
    // O kernel costuma repetir a zona térmica no hwmon.
    if (!type || seen.has(normalize(type))) continue;
    const info = describeSensor(type, "");
    if (info) temps.push({ id: zone, file: `${zones}/${zone}/temp`, ...info });
  }
  // Com a temperatura do pacote, a de cada núcleo é redundante.
  const hasPackage = temps.some((t) => t.kind === "cpu" && !t.core);
  return { temps: hasPackage ? temps.filter((t) => !t.core) : temps, fans };
}

let sensors = null;
let sensorsAt = 0;
let tempsNow = [];
let fansNow = [];
/** @type {Map<string, { at: number, value: number | null }>} */
const diskTemps = new Map();

async function readTemp(sensor) {
  // HD: ler a cada poucos segundos pode impedir o disco de dormir.
  const isDisk = sensor.kind === "disk";
  const hit = isDisk && diskTemps.get(sensor.id);
  if (hit && Date.now() - hit.at < DISK_TEMP_MS) return hit.value;
  const raw = Number((await readText(sensor.file)) || NaN);
  const celsius = Math.abs(raw) >= 1000 ? raw / 1000 : raw;
  const value = celsius > 0 && celsius < 150 ? Math.round(celsius * 10) / 10 : null;
  if (isDisk) diskTemps.set(sensor.id, { at: Date.now(), value });
  return value;
}

async function sampleTemps() {
  if (!sensors || Date.now() - sensorsAt > SENSOR_RESCAN_MS) {
    sensors = await discoverSensors();
    sensorsAt = Date.now();
  }
  const read = await Promise.all(sensors.temps.map(async (s) => ({ ...s, value: await readTemp(s) })));
  let temps = read.filter((t) => t.value !== null);
  const cores = temps.filter((t) => t.core);
  if (cores.length > 1) {
    const top = cores.reduce((a, b) => (b.value > a.value ? b : a));
    temps = temps.filter((t) => !t.core || t === top);
  }
  tempsNow = temps.map(({ id, kind, label, value, device }) => ({
    id,
    kind: kind === "nvme" ? "disk" : kind,
    label,
    value,
    warn: LIMITS[kind][0],
    crit: LIMITS[kind][1],
    ...(device ? { device } : {}),
  }));
  const fans = await Promise.all(sensors.fans.map(async (f) => ({ label: f.label, rpm: Number(await readText(f.file)) || 0 })));
  fansNow = fans.filter((f) => f.rpm > 0);
}

const hottest = (kind) => {
  const values = tempsNow.filter((t) => t.kind === kind).map((t) => t.value);
  return values.length ? Math.max(...values) : null;
};

// --- Histórico ---------------------------------------------------------------
// Um ponto a cada 2 min por 24h, só na memória (reiniciou o container, zera).
// Uso é a média do intervalo; temperatura é o pico.

/** @type {{ t: number, n: number, cpu: number, ram: number, cpuTemp: number | null, diskTemp: number | null }[]} */
const history = [];

const maxOf = (a, b) => (a === null ? b : b === null ? a : Math.max(a, b));

function record() {
  if (cpuNow.pct === null) return;
  const t = Math.floor(Date.now() / HISTORY_STEP_MS) * HISTORY_STEP_MS;
  let point = history.at(-1);
  if (point?.t !== t) {
    point = { t, n: 0, cpu: 0, ram: 0, cpuTemp: null, diskTemp: null };
    history.push(point);
    while (history[0].t < t - HISTORY_MS) history.shift();
  }
  point.n++;
  point.cpu += (cpuNow.pct - point.cpu) / point.n;
  point.ram += ((1 - os.freemem() / os.totalmem()) * 100 - point.ram) / point.n;
  point.cpuTemp = maxOf(point.cpuTemp, hottest("cpu"));
  point.diskTemp = maxOf(point.diskTemp, hottest("disk"));
}

export function hostHistory() {
  const round = (v) => (v === null ? null : Math.round(v * 10) / 10);
  return {
    stepMs: HISTORY_STEP_MS,
    points: history.map((p) => ({
      t: p.t,
      cpu: round(p.cpu),
      ram: round(p.ram),
      cpuTemp: p.cpuTemp,
      diskTemp: p.diskTemp,
    })),
  };
}

async function sample() {
  try {
    sampleCpu();
    await Promise.all([sampleNet(), sampleTemps()]);
    record();
  } catch (err) {
    console.warn("[rincon-menu-checker] leitura de métricas falhou:", err.message);
  }
}

export async function startSampling() {
  await sample();
  setTimeout(sample, 1000); // já dá CPU e rede sem esperar o primeiro intervalo
  setInterval(sample, SAMPLE_MS);
}

// --- Discos ------------------------------------------------------------------

const REAL_FS = new Set([
  "ext2", "ext3", "ext4", "xfs", "btrfs", "f2fs", "zfs", "bcachefs", "jfs", "reiserfs",
  "vfat", "exfat", "ntfs", "ntfs3", "fuseblk", "hfsplus",
]);

const unescapeMount = (s) => s.replace(/\\(\d{3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)));

// Todas as montagens do host. Formato da linha (man proc_pid_mountinfo):
// "36 35 8:1 /raiz /ponto/de/montagem rw,... opcionais - ext4 /dev/sda1 rw,..."
async function hostMounts() {
  const text = HAS_HOST ? await readText(hostPath("/proc/1/mountinfo")) : null;
  if (!text) return [];
  return text.split("\n").flatMap((line) => {
    const [left, right] = line.split(" - ");
    if (!right) return [];
    const f = left.split(" ");
    const [fs, source] = right.split(" ");
    return [{ dev: f[2], root: unescapeMount(f[3]), mount: unescapeMount(f[4]), fs, source: unescapeMount(source) }];
  });
}

// Disco físico por trás de uma partição ("sda1", "8:1", "dm-0") — modelo e tipo.
/** @type {Map<string, { name: string | null, type: string | null, model: string | null }>} */
const diskInfoCache = new Map();

async function diskInfo(ref, depth = 0) {
  if (diskInfoCache.has(ref)) return diskInfoCache.get(ref);
  let info = { name: null, type: null, model: null };
  try {
    let dir = await realpath(hostPath(ref.includes(":") ? `/sys/dev/block/${ref}` : `/sys/class/block/${ref}`));
    // LVM / LUKS: segue até o disco de baixo.
    const slave = (await list(`${dir}/slaves`))[0];
    if (slave && depth < 4) {
      info = await diskInfo(slave, depth + 1);
    } else {
      if (existsSync(`${dir}/partition`)) dir = path.dirname(dir);
      const name = path.basename(dir);
      let type = (await readText(`${dir}/queue/rotational`)) === "1" ? "HD" : "SSD";
      if (name.startsWith("nvme")) type = "NVMe";
      if (name.startsWith("mmcblk")) type = (await readText(`${dir}/device/type`)) === "MMC" ? "eMMC" : "Cartão SD";
      info = { name, type, model: (await readText(`${dir}/device/model`)) ?? (await readText(`${dir}/device/name`)) };
    }
  } catch {}
  diskInfoCache.set(ref, info);
  return info;
}

async function diskSpace(mount) {
  const s = await statfs(mount);
  return { used: (s.blocks - s.bfree) * s.bsize, total: s.blocks * s.bsize, free: s.bavail * s.bsize };
}

// Um item por sistema de arquivos de verdade, com as montagens que ficam
// dentro dele e a varredura precisa pular (outros discos, bind mounts, os
// "merged" do Docker...).
export async function listDisks() {
  const mounts = await hostMounts();
  const byDevice = new Map();
  for (const m of mounts) {
    if (!REAL_FS.has(m.fs) || /^\/dev\/(loop|zram)/.test(m.source) || /^\/(boot|snap|efi)(\/|$)/.test(m.mount)) continue;
    // Cada subvolume btrfs tem um "dev" próprio; a origem é a mesma.
    const key = m.fs === "btrfs" ? m.source : m.dev;
    byDevice.set(key, [...(byDevice.get(key) ?? []), m]);
  }

  const disks = [];
  for (const group of byDevice.values()) {
    // Bind mount aponta pra uma subpasta (root != "/"): a montagem principal é
    // a da raiz, e a mais curta se houver mais de uma.
    const main = [...group].sort(
      (a, b) => (b.root === "/") - (a.root === "/") || a.mount.length - b.mount.length
    );
    if (group[0].fs === "btrfs") main.sort((a, b) => a.mount.length - b.mount.length);
    const { mount, fs, source, dev, root } = main[0];

    const inside = mounts.filter((m) => m.mount !== mount && m.mount.startsWith(mount === "/" ? "/" : `${mount}/`));
    // Subvolumes btrfs do mesmo disco entram na varredura, uma vez cada.
    const roots = new Set([root]);
    const skip = inside
      .filter((m) => {
        if (fs !== "btrfs" || m.source !== source || roots.has(m.root)) return true;
        roots.add(m.root);
        return false;
      })
      .map((m) => m.mount);

    try {
      const space = await diskSpace(hostPath(mount));
      if (space.total < MIN_DISK_BYTES) continue; // partição de boot, recuperação...
      const info = await diskInfo(dev.startsWith("0:") ? path.basename(source) : dev);
      const sensor = info.name && tempsNow.find((t) => t.device === info.name);
      disks.push({
        mount,
        fs,
        ...space,
        type: info.type,
        model: info.model,
        temp: sensor ? { value: sensor.value, warn: sensor.warn, crit: sensor.crit } : null,
        skip,
      });
    } catch (err) {
      console.warn(`[rincon-menu-checker] disco ${mount} ilegível:`, err.message);
    }
  }
  if (!disks.length) {
    // Sem o /host montado: só o disco onde o Docker mora.
    disks.push({ mount: "/", fs: null, ...(await diskSpace(DISK_PATH)), type: null, model: null, temp: null, skip: [] });
  }
  return disks.sort((a, b) => (b.mount === "/") - (a.mount === "/") || b.total - a.total);
}

// --- Tudo junto --------------------------------------------------------------

let identity = null;

async function hostIdentity() {
  if (identity) return identity;
  const osRelease = HAS_HOST ? await readText(hostPath("/etc/os-release")) : null;
  // ARM: nome da placa no device tree; PC: nome que o fabricante gravou na BIOS.
  const dmi = await Promise.all(["sys_vendor", "product_name"].map((f) => readText(hostPath(`/sys/class/dmi/id/${f}`))));
  const models = [...new Set(os.cpus().map((c) => c.model.trim()))].filter((m) => m && m !== "unknown");
  identity = {
    name: HAS_HOST ? await readText(hostPath("/etc/hostname")) : null,
    os: /^PRETTY_NAME="?([^"\n]+)/m.exec(osRelease ?? "")?.[1] ?? null,
    kernel: os.release(),
    arch: os.arch(),
    board:
      // Algumas placas só têm o código do chip aqui ("sun60iw2"): não diz nada.
      (await readText(hostPath("/sys/firmware/devicetree/base/model")))?.replace(/^sun\d+iw\d+$/, "") ||
      dmi.filter((v) => v && !/to be filled|default string|system product name/i.test(v)).join(" ") ||
      null,
    cpuModel: models.join(" + ") || null,
  };
  return identity;
}

async function readSwap() {
  const mem = (await readText("/proc/meminfo")) ?? "";
  const kb = (key) => Number(new RegExp(`^${key}:\\s+(\\d+)`, "m").exec(mem)?.[1] ?? 0) * 1024;
  const total = kb("SwapTotal");
  return total ? { used: total - kb("SwapFree"), total } : null;
}

export async function hostMetrics() {
  const total = os.totalmem();
  const [host, swap, disks] = await Promise.all([
    hostIdentity(),
    readSwap(),
    listDisks().catch((err) => {
      console.warn("[rincon-menu-checker] discos ilegíveis:", err.message);
      return [];
    }),
  ]);
  return {
    host: { ...host, uptime: os.uptime() },
    cpu: { ...cpuNow, load: os.loadavg(), temp: hottest("cpu") },
    ram: { used: total - os.freemem(), total },
    swap,
    temps: tempsNow,
    fans: fansNow,
    net: netNow,
    disks: disks.map(({ skip, ...d }) => d),
  };
}
