import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api.js";

// Chama fn agora e a cada ms, parando enquanto a aba está escondida.
function usePoll(fn, ms, enabled) {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const run = () => !document.hidden && fnRef.current(controller.signal);
    run();
    const t = setInterval(run, ms);
    document.addEventListener("visibilitychange", run);
    return () => {
      controller.abort();
      clearInterval(t);
      document.removeEventListener("visibilitychange", run);
    };
  }, [ms, enabled]);
}

const EMPTY = { systems: {}, history: {}, storage: {} };

// Tudo sobre as máquinas, por id ("orangepi", "servidor"). Só pede com o dono
// logado, e joga fora o que tinha quando ele sai.
export function useMachines(admin, onExpired) {
  const [data, setData] = useState(EMPTY);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    if (!admin) setData(EMPTY);
  }, [admin]);

  const load = (key, path) => async (signal) => {
    try {
      const { machines } = await api(path, { signal });
      setData((d) => ({ ...d, [key]: machines }));
      setOffline(false);
    } catch (err) {
      if (err.name === "AbortError") return;
      if (err.status === 401) return onExpired();
      console.warn("métricas indisponíveis:", err.message);
      setOffline(true);
    }
  };

  const loadStorage = load("storage", "/api/storage");
  const scanning = Object.values(data.storage).some((s) => s.running);
  usePoll(load("systems", "/api/system"), 10000, admin);
  usePoll(load("history", "/api/history"), 120000, admin);
  usePoll(loadStorage, scanning ? 2000 : 300000, admin);

  const startScan = useCallback(async (machine) => {
    const state = await api(`/api/storage/scan?machine=${encodeURIComponent(machine)}`, { method: "POST" });
    setData((d) => ({ ...d, storage: { ...d.storage, [machine]: state } }));
  }, []);

  return { ...data, offline, startScan };
}

// Discos de uma máquina: o espaço ao vivo (systems) com o que a última
// varredura achou dentro de cada um (storage).
export function disksOf(id, { systems, storage }) {
  const sys = systems[id];
  if (!sys || sys.error) return [];
  // Agente antigo só manda { used, total } do disco principal.
  const disks = sys.disks ?? (sys.disk ? [{ mount: "/", ...sys.disk, free: sys.disk.total - sys.disk.used }] : []);
  return disks.map((d) => ({
    ...d,
    id: `${id}:${d.mount}`,
    machine: id,
    name: d.mount === "/" ? "Sistema" : d.mount.split("/").pop(),
    scan: storage[id]?.disks?.[d.mount] ?? null,
  }));
}
