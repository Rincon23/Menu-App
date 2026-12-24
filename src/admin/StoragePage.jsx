import React, { useEffect, useRef, useState } from "react";
import { ChevronRight, Folder, HardDrive, RefreshCw } from "lucide-react";
import { formatBytes, formatCount, formatDate, formatPercent, timeAgo } from "./format.js";
import { disksOf } from "./useMachines.js";
import { categoryById, usageByCategory } from "./categories.js";
import { DiskBar, MachineError, OutdatedAgent, TempBadge } from "./ui.jsx";

// O que está pesando em cada disco, tipo o "Armazenamento" do Google Drive:
// escolhe o disco em cima, vê a divisão por tipo, as pastas e os arquivos.
export default function StoragePage({ machines, data, selected, onScan }) {
  const disks = machines.flatMap((m) => disksOf(m.id, data).map((d) => ({ ...d, machineLabel: m.label })));
  const disk = disks.find((d) => d.id === selected) ?? disks[0];
  const total = disks.reduce((n, d) => n + d.total, 0);
  const used = disks.reduce((n, d) => n + d.used, 0);
  const pickerRef = useRef(null);
  // No celular a lista de discos desliza: traz o escolhido pra vista.
  useEffect(() => {
    const picker = pickerRef.current;
    const card = picker?.querySelector(".active");
    if (card) picker.scrollLeft = card.offsetLeft - picker.offsetLeft - (picker.clientWidth - card.clientWidth) / 2;
  }, [disk?.id]);
  const broken = machines.filter((m) => !disks.some((d) => d.machine === m.id));

  return (
    <>
      <header className="page-head">
        <h1>Armazenamento</h1>
        {disks.length > 0 && (
          <p className="muted">{formatBytes(used)} usados de {formatBytes(total)}, somando {disks.length} {disks.length === 1 ? "disco" : "discos"}</p>
        )}
      </header>

      <nav className="disk-picker" aria-label="Discos" ref={pickerRef}>
        {disks.map((d) => (
          <a
            key={d.id}
            className={`card disk-card ${d.id === disk.id ? "active" : ""}`}
            href={`#/armazenamento/${encodeURIComponent(d.id)}`}
            aria-current={d.id === disk.id}
          >
            <span className="disk-row-top">
              <HardDrive size={16} aria-hidden="true" />
              <strong className="ellipsis">{d.name}</strong>
              {d.temp && <TempBadge temp={d.temp} />}
            </span>
            <small className="ellipsis">{[d.machineLabel, d.type, d.mount].filter(Boolean).join(" · ")}</small>
            <DiskBar disk={d} />
            <small>{formatBytes(d.free)} livres de {formatBytes(d.total)}</small>
          </a>
        ))}
      </nav>

      {broken.map((m) => (
        <section className="card" key={m.id}>
          <h3>{m.label}</h3>
          <MachineError sys={data.systems[m.id]} label={m.label} />
        </section>
      ))}

      {disk && (
        <DiskDetail
          key={disk.id}
          disk={disk}
          storage={data.storage[disk.machine]}
          docker={data.systems[disk.machine]?.docker}
          onScan={() => onScan(disk.machine)}
        />
      )}
    </>
  );
}

function DiskDetail({ disk, storage, docker, onScan }) {
  const [filter, setFilter] = useState(null);
  const usage = usageByCategory(disk);
  const toggle = (id) => setFilter((f) => (f === id ? null : id));
  return (
    <section className="card disk-detail">
      <header className="disk-detail-head">
        <div>
          <p className="muted">{disk.name} · {disk.machineLabel}{disk.model && ` · ${disk.model}`}</p>
          <p className="hero">{formatBytes(disk.used)} <small>de {formatBytes(disk.total)} usados ({formatPercent(disk.used, disk.total)})</small></p>
        </div>
        <ScanStatus storage={storage} label={disk.machineLabel} onScan={onScan} />
      </header>

      {!usage && (
        <>
          <DiskBar disk={disk} />
          {storage?.available && <p className="muted">A divisão por tipo de arquivo aparece aqui depois da primeira análise.</p>}
        </>
      )}
      {usage && (
        <>
          <DiskBar disk={disk} tall active={filter} />
          <ul className="cat-list">
            {usage.filter((c) => c.bytes > 0).map((c) => (
              <li key={c.id}>
                <button className={filter === c.id ? "active" : ""} aria-pressed={filter === c.id} onClick={() => toggle(c.id)}>
                  <span className="swatch" style={{ background: c.color }}><c.icon size={15} aria-hidden="true" /></span>
                  <span className="cat-name">{c.label}<small>{formatCount(c.files)} {c.files === 1 ? "arquivo" : "arquivos"}</small></span>
                  <span className="cat-size">{formatBytes(c.bytes)}<small>{formatPercent(c.bytes, disk.total)}</small></span>
                </button>
              </li>
            ))}
            <li className="cat-free">
              <span className="swatch free" />
              <span className="cat-name">Livre</span>
              <span className="cat-size">{formatBytes(disk.free)}<small>{formatPercent(disk.free, disk.total)}</small></span>
            </li>
          </ul>
          <div className="split">
            <FolderBrowser tree={disk.scan.tree} mount={disk.mount} />
            <BigFiles files={disk.scan.files} filter={filter} onClear={() => setFilter(null)} />
          </div>
          {docker && storage.dockerDisk === disk.mount && <DockerSpace docker={docker} />}
          {disk.scan.unreadable > 0 && (
            <p className="muted">{formatCount(disk.scan.unreadable)} itens não puderam ser lidos e entram em "Outros".</p>
          )}
        </>
      )}
    </section>
  );
}

function ScanStatus({ storage, label, onScan }) {
  const [error, setError] = useState("");
  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => setError(""), 6000);
    return () => clearTimeout(t);
  }, [error]);

  if (!storage) return null;
  if (storage.outdated) return <OutdatedAgent label={label} />;
  if (storage.error && !storage.disks) return <p className="warn-text">{storage.error}</p>;
  if (!storage.available) {
    return (
      <div className="hint">
        <p>Falta o checador do {label} enxergar os discos. Baixe o docker-compose novo e recrie os containers (ele monta a raiz da máquina em /host, só leitura).</p>
      </div>
    );
  }
  const { running, at } = storage;
  return (
    <div className="scan-status">
      <p className="muted" role="status">
        {running
          ? `analisando${running.mount ? ` ${running.mount}` : ""}… ${formatCount(running.files)} arquivos`
          : at ? `analisado ${timeAgo(at)}` : "ainda não analisado"}
      </p>
      <button className="btn" disabled={!!running} onClick={() => onScan().catch((err) => setError(err.message))}>
        <RefreshCw size={13} className={running ? "spin" : ""} /> analisar agora
      </button>
      {(error || storage.error) && <p className="warn-text">{error || storage.error}</p>}
    </div>
  );
}

// Navega pelas pastas mais pesadas. A varredura guarda só as grandes; o resto
// da pasta aparece somado na última linha.
function FolderBrowser({ tree, mount }) {
  const [trail, setTrail] = useState([]);
  let folder = tree;
  const crumbs = [{ name: mount, depth: 0 }];
  for (const name of trail) {
    const next = folder.children?.find((c) => c.name === name);
    if (!next) break;
    folder = next;
    crumbs.push({ name, depth: crumbs.length });
  }
  const children = folder.children ?? [];
  const rest = folder.bytes - children.reduce((n, c) => n + c.bytes, 0);
  const biggest = Math.max(1, rest, ...children.map((c) => c.bytes));
  return (
    <div className="panel">
      <h4>Pastas mais pesadas</h4>
      <nav className="crumbs" aria-label="Pasta atual">
        {crumbs.map((c, i) => (
          <React.Fragment key={c.depth}>
            {i > 0 && <ChevronRight size={12} aria-hidden="true" />}
            <button disabled={i === crumbs.length - 1} onClick={() => setTrail(trail.slice(0, c.depth))}>{c.name}</button>
          </React.Fragment>
        ))}
        <span className="muted">{formatBytes(folder.bytes)}</span>
      </nav>
      <ul className="folders">
        {children.map((c) => {
          const cat = categoryById[c.main];
          return (
            <li key={c.name}>
              <button disabled={!c.children} onClick={() => setTrail([...crumbs.slice(1).map((b) => b.name), c.name])} title={`Principalmente: ${cat.label.toLowerCase()}`}>
                <Folder size={15} aria-hidden="true" style={{ color: cat.color }} />
                <span className="ellipsis">{c.name}</span>
                <span className="folder-size">{formatBytes(c.bytes)}</span>
                {c.children ? <ChevronRight size={14} aria-hidden="true" /> : <i />}
                <span className="bar plain"><span style={{ width: `${(c.bytes / biggest) * 100}%` }} /></span>
              </button>
            </li>
          );
        })}
        {rest > 0 && (
          <li className="folder-rest">
            <span>{children.length ? "arquivos soltos e pastas menores" : "arquivos e pastas pequenas"}</span>
            <span className="folder-size">{formatBytes(rest)}</span>
          </li>
        )}
      </ul>
    </div>
  );
}

function BigFiles({ files, filter, onClear }) {
  const shown = files.filter((f) => !filter || f.category === filter).slice(0, 25);
  return (
    <div className="panel">
      <h4>
        Maiores arquivos
        {filter && <button className="link-btn" onClick={onClear}>só “{categoryById[filter].label}” · limpar</button>}
      </h4>
      {shown.length === 0 && <p className="muted">nenhum arquivo grande {filter ? "deste tipo" : "neste disco"}</p>}
      <ul className="files">
        {shown.map((f) => {
          const cat = categoryById[f.category];
          const cut = f.path.lastIndexOf("/");
          return (
            <li key={f.path} title={f.path}>
              <span className="swatch" style={{ background: cat.color }}><cat.icon size={13} aria-label={cat.label} /></span>
              <span className="file-name"><span className="ellipsis">{f.path.slice(cut + 1)}</span><small className="ellipsis">{f.path.slice(0, cut) || "/"}</small></span>
              <span className="cat-size">{formatBytes(f.size)}<small>{formatDate(f.mtime)}</small></span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const DOCKER_PARTS = [
  ["images", "Imagens"],
  ["volumes", "Volumes (dados dos apps)"],
  ["buildCache", "Cache de build"],
  ["containers", "Camada dos containers"],
];

function DockerSpace({ docker }) {
  // Volume sem container pode ter dado importante: não conta como "liberável".
  const free = (docker.images.free ?? 0) + (docker.buildCache.free ?? 0);
  return (
    <div className="panel">
      <h4>Dentro do Docker</h4>
      <dl className="docker-parts">
        {DOCKER_PARTS.map(([key, label]) => (
          <div key={key}>
            <dt>{label}</dt>
            <dd>{formatBytes(docker[key].size)}{key !== "volumes" && docker[key].free > 0 && <small>{formatBytes(docker[key].free)} sem uso</small>}</dd>
          </div>
        ))}
      </dl>
      {free > 2 ** 30 && (
        <p className="muted">
          Dá pra liberar até {formatBytes(free)} de imagens e cache sem uso com <code>docker image prune -a</code> e <code>docker builder prune</code>.
        </p>
      )}
    </div>
  );
}
