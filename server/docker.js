// Conversa com o Docker pelo socket: lista de containers (CPU, RAM e disco de
// cada um), quanto o Docker ocupa e as chamadas cruas que o terminal usa.

import http from "node:http";
import { setTimeout as sleep } from "node:timers/promises";

export const DOCKER_SOCKET =
  process.env.DOCKER_SOCKET ||
  (process.platform === "win32" ? "\\\\.\\pipe\\docker_engine" : "/var/run/docker.sock");
// "docker system df" é pesado (varre volumes), então o tamanho em disco de
// cada container é recalculado no máximo a cada 10 min, em segundo plano.
const DF_CACHE_TTL_MS = 10 * 60 * 1000;
// Containers descartáveis do terminal (ver index.js) — não entram na lista.
export const TERMINAL_LABEL = "rincon-menu.terminal";

export function dockerRequest(method, path, body, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : JSON.stringify(body);
    const req = http.request(
      {
        socketPath: DOCKER_SOCKET,
        method,
        path,
        timeout: timeoutMs,
        headers: payload ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) } : {},
      },
      (res) => {
        let data = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          if (res.statusCode < 200 || res.statusCode > 299) {
            let msg = data.trim();
            try {
              msg = JSON.parse(data).message || msg;
            } catch {}
            return reject(new Error(`docker ${path} respondeu ${res.statusCode}${msg ? `: ${msg}` : ""}`));
          }
          if (!data) return resolve(null);
          try {
            resolve(JSON.parse(data));
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error(`docker ${path} demorou demais`)));
    req.on("error", reject);
    req.end(payload);
  });
}

export const dockerGet = (path, timeoutMs) => dockerRequest("GET", path, undefined, timeoutMs);

// Pasta onde o Docker guarda tudo (normalmente /var/lib/docker).
export async function dockerRootDir() {
  try {
    return (await dockerGet("/info")).DockerRootDir || "/var/lib/docker";
  } catch {
    return "/var/lib/docker";
  }
}

// Mesma conta do "docker stats": uso total menos o cache de arquivos inativos.
function containerRam(stats) {
  const mem = stats.memory_stats || {};
  if (!mem.usage) return null;
  const inactive = mem.stats?.total_inactive_file ?? mem.stats?.inactive_file ?? 0; // cgroup v1 ?? v2
  return inactive < mem.usage ? mem.usage - inactive : mem.usage;
}

// % da CPU da máquina inteira (100 = todos os núcleos ocupados), comparando
// com a leitura anterior do mesmo container. Na primeira leitura é null.
/** @type {Map<string, { used: number, system: number }>} */
let lastCpu = new Map();

function containerCpu(id, stats, seen) {
  const used = stats.cpu_stats?.cpu_usage?.total_usage;
  const system = stats.cpu_stats?.system_cpu_usage;
  if (!used || !system) return null;
  const prev = lastCpu.get(id);
  seen.set(id, { used, system });
  if (!prev || system <= prev.system || used < prev.used) return null;
  return Math.min(100, ((used - prev.used) / (system - prev.system)) * 100);
}

const sum = (list, fn) => list.reduce((n, item) => n + Math.max(0, fn(item) || 0), 0);

// O /system/df mudou de formato: até a API 1.51 vinha { LayersSize, Images,
// Containers... }; da 1.52 em diante vem { ImageUsage: { TotalSize,
// Reclaimable, Items } ... } (o verbose=1 traz os Items; versões antigas
// ignoram o parâmetro).
function parseDf(df) {
  const images = df.ImageUsage?.Items ?? df.Images ?? [];
  const containers = df.ContainerUsage?.Items ?? df.Containers ?? [];
  const volumes = df.VolumeUsage?.Items ?? df.Volumes ?? [];
  const cache = df.BuildCacheUsage?.Items ?? df.BuildCache ?? [];

  const volumeSize = new Map(volumes.map((v) => [v.Name, Math.max(0, v.UsageData?.Size ?? 0)]));
  const byId = new Map();
  // Disco do container = imagem + camada gravável + volumes nomeados que ele
  // monta. Pastas do host montadas direto (bind mounts) não entram na conta.
  for (const c of containers) {
    let bytes = c.SizeRootFs || 0;
    for (const m of c.Mounts || []) if (m.Type === "volume") bytes += volumeSize.get(m.Name) || 0;
    byId.set(c.Id, bytes);
  }

  const unused = (v) => (v.UsageData?.RefCount === 0 ? v.UsageData.Size : 0);
  const summary = {
    images: {
      size: df.ImageUsage?.TotalSize ?? df.LayersSize ?? 0,
      // Só o que é exclusivo das imagens sem container (camada dividida com
      // outra imagem não é liberada).
      free: df.ImageUsage?.Reclaimable ?? sum(images, (i) => (i.Containers === 0 ? i.Size - Math.max(0, i.SharedSize) : 0)),
    },
    containers: { size: df.ContainerUsage?.TotalSize ?? sum(containers, (c) => c.SizeRw) },
    volumes: {
      size: df.VolumeUsage?.TotalSize ?? sum(volumes, (v) => v.UsageData?.Size),
      free: df.VolumeUsage?.Reclaimable ?? sum(volumes, unused),
    },
    buildCache: {
      size: df.BuildCacheUsage?.TotalSize ?? sum(cache, (b) => (b.Shared ? 0 : b.Size)),
      free: df.BuildCacheUsage?.Reclaimable ?? sum(cache, (b) => (b.InUse || b.Shared ? 0 : b.Size)),
    },
  };
  return { at: Date.now(), byId, summary };
}

/** @type {ReturnType<typeof parseDf> | null} */
let dfCache = null;
let dfPending = null;

function refreshDf() {
  dfPending ??= dockerGet("/system/df?verbose=1", 120000)
    .then((df) => {
      dfCache = parseDf(df);
    })
    .catch((err) => console.warn("[rincon-menu-checker] docker system df falhou:", err.message))
    .finally(() => {
      dfPending = null;
    });
  return dfPending;
}

async function diskUsage() {
  // Na primeira vez espera um pouco; se demorar, responde sem o disco e ele
  // aparece na próxima consulta.
  if (!dfCache) await Promise.race([refreshDf(), sleep(8000)]);
  else if (Date.now() - dfCache.at > DF_CACHE_TTL_MS) refreshDf();
  return dfCache;
}

// { containers, docker } — containers null se o Docker não responder.
export async function dockerMetrics() {
  try {
    const [list, df] = await Promise.all([dockerGet("/containers/json?all=1"), diskUsage()]);
    const seen = new Map();
    const containers = await Promise.all(
      list
        .filter((c) => !c.Labels?.[TERMINAL_LABEL])
        .map(async (c) => {
          const running = c.State === "running";
          let stats = null;
          if (running) {
            stats = await dockerGet(`/containers/${c.Id}/stats?stream=false&one-shot=true`).catch(() => null);
          }
          return {
            name: (c.Names?.[0] || c.Id.slice(0, 12)).replace(/^\//, ""),
            image: c.Image,
            running,
            state: c.State,
            status: c.Status,
            cpu: stats && containerCpu(c.Id, stats, seen),
            ram: stats && containerRam(stats),
            disk: df?.byId.get(c.Id) ?? null,
          };
        })
    );
    lastCpu = seen;
    containers.sort((a, b) => b.running - a.running || (b.ram ?? 0) - (a.ram ?? 0));
    return { containers, docker: df?.summary ?? null };
  } catch (err) {
    console.warn("[rincon-menu-checker] docker indisponível:", err.message);
    return { containers: null, docker: null };
  }
}
