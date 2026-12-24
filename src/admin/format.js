const num = (v, digits = 0) => v.toLocaleString("pt-BR", { maximumFractionDigits: digits });

export function formatBytes(bytes) {
  if (bytes == null) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${num(v, i === 4 ? 2 : i >= 2 && v < 100 ? 1 : 0)} ${units[i]}`;
}

export const formatRate = (bytesPerSec) => (bytesPerSec == null ? "—" : `${formatBytes(bytesPerSec)}/s`);
export const formatTemp = (celsius) => (celsius == null ? "—" : `${Math.round(celsius)}°C`);
export const formatCount = (n) => num(n);

export function formatPercent(part, whole) {
  if (!whole) return "0%";
  const pct = (part / whole) * 100;
  return pct > 0 && pct < 1 ? "<1%" : `${Math.round(pct)}%`;
}

export function formatUptime(seconds) {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  if (days) return `${days} ${days === 1 ? "dia" : "dias"}${hours && days < 10 ? ` e ${hours} h` : ""}`;
  return hours ? `${hours} h ${Math.floor((seconds % 3600) / 60)} min` : `${Math.floor(seconds / 60)} min`;
}

export function timeAgo(ms) {
  const min = Math.round((Date.now() - ms) / 60000);
  if (min < 1) return "agora mesmo";
  if (min < 60) return `há ${min} min`;
  const hours = Math.round(min / 60);
  if (hours < 48) return `há ${hours} h`;
  return `há ${Math.round(hours / 24)} dias`;
}

export const formatDate = (ms) => new Date(ms).toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" });
export const formatHour = (ms) => new Date(ms).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
