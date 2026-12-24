import { Film, Image, Music, FileText, Archive, Box, Settings, File } from "lucide-react";

// Tipos de arquivo que o scan.js do servidor separa. A cor é do tipo, não da
// posição: vídeo é sempre azul. A ordem também é fixa — foi escolhida pra
// cores vizinhas na barra não se confundirem (inclusive pra daltônicos).
export const CATEGORIES = [
  { id: "video", label: "Vídeos", icon: Film },
  { id: "image", label: "Imagens", icon: Image },
  { id: "audio", label: "Músicas e áudio", icon: Music },
  { id: "doc", label: "Documentos", icon: FileText },
  { id: "archive", label: "Compactados e ISOs", icon: Archive },
  { id: "docker", label: "Docker", icon: Box },
  { id: "system", label: "Sistema", icon: Settings },
  { id: "other", label: "Outros", icon: File },
].map((c) => ({ ...c, color: `var(--cat-${c.id})` }));

export const categoryById = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));

// Quanto cada tipo ocupa num disco. O que o disco diz estar em uso e a
// varredura não achou (metadados, arquivo criado depois...) entra em "Outros".
export function usageByCategory(disk) {
  if (!disk.scan) return null;
  const found = CATEGORIES.reduce((n, c) => n + (disk.scan.categories[c.id]?.bytes ?? 0), 0);
  const missing = Math.max(0, disk.used - found);
  return CATEGORIES.map((c) => {
    const { bytes = 0, files = 0 } = disk.scan.categories[c.id] ?? {};
    return { ...c, bytes: c.id === "other" ? bytes + missing : bytes, files };
  });
}
