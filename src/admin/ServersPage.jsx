import React, { useState } from "react";
import { ArrowDown, ArrowUp, Cpu, HardDrive, MemoryStick, Network, SquareTerminal, Thermometer } from "lucide-react";
import { formatBytes, formatRate, formatTemp, formatUptime } from "./format.js";
import { disksOf } from "./useMachines.js";
import { Bar, DiskBar, MachineError, TEMP_WORD, TempBadge, hottestCpu, tempLevel, usageLevel } from "./ui.jsx";
import LineChart from "./LineChart.jsx";

const TEMP_SERIES = [
  { key: "cpuTemp", label: "CPU", color: "var(--cat-video)" },
  { key: "diskTemp", label: "Disco mais quente", color: "var(--cat-image)" },
];
const USAGE_SERIES = [
  { key: "cpu", label: "CPU", color: "var(--cat-video)" },
  { key: "ram", label: "RAM", color: "var(--cat-image)" },
];

export default function ServersPage({ machines, data, onTerminal }) {
  return machines.map((m) => (
    <Machine
      key={m.id}
      machine={m}
      sys={data.systems[m.id]}
      history={data.history[m.id]}
      disks={disksOf(m.id, data)}
      onTerminal={onTerminal}
    />
  ));
}

function Machine({ machine, sys, history, disks, onTerminal }) {
  const Icon = machine.icon;
  const host = sys?.host;
  return (
    <section className="card machine" aria-label={machine.label}>
      <header className="machine-head">
        <span className="machine-icon"><Icon size={22} strokeWidth={1.75} /></span>
        <div>
          <h2>{machine.label}</h2>
          {host && <p className="muted">{[host.board ?? host.name, host.os, `ligado há ${formatUptime(host.uptime)}`].filter(Boolean).join(" · ")}</p>}
        </div>
        <button className="btn" onClick={() => onTerminal(machine.id)}>
          <SquareTerminal size={14} /> terminal
        </button>
      </header>
      {sys?.cpu ? <MachineBody sys={sys} history={history} disks={disks} /> : <MachineError sys={sys} label={machine.label} />}
    </section>
  );
}

function Tile({ icon: Icon, label, value, status, level, children }) {
  return (
    <div className="tile-stat">
      <p className="tile-label"><Icon size={14} aria-hidden="true" />{label}</p>
      <p className="tile-value">
        {value}
        {status && <span className={`status-word ${level}`}>{status}</span>}
      </p>
      {children}
    </div>
  );
}

function MachineBody({ sys, history, disks }) {
  const temp = hottestCpu(sys);
  const level = temp ? tempLevel(temp) : "low";
  const ram = (sys.ram.used / sys.ram.total) * 100;
  const cpu = sys.cpu.pct ?? 0;
  const points = history?.points ?? [];
  return (
    <>
      <div className="stat-row">
        <Tile icon={Thermometer} label="Temperatura" value={formatTemp(temp?.value)} status={temp && TEMP_WORD[level]} level={level}>
          <p className="muted">{temp ? `atenção em ${temp.warn}°C, crítico em ${temp.crit}°C` : "nenhum sensor de CPU encontrado"}</p>
          {sys.fans?.map((f) => <p className="muted" key={f.label}>{f.label}: {f.rpm.toLocaleString("pt-BR")} rpm</p>)}
        </Tile>
        <Tile icon={Cpu} label="CPU" value={sys.cpu.pct == null ? "—" : `${Math.round(cpu)}%`}>
          <div className="cores" role="img" aria-label={`Uso por núcleo: ${sys.cpu.cores.map((c) => `${c}%`).join(", ")}`}>
            {sys.cpu.cores.map((c, i) => (
              <span key={i} title={`núcleo ${i + 1}: ${c}%`} className={usageLevel(c)}><i style={{ height: `${Math.max(4, c)}%` }} /></span>
            ))}
          </div>
          <p className="muted ellipsis" title={sys.host.cpuModel ?? ""}>carga {sys.cpu.load[0].toLocaleString("pt-BR", { maximumFractionDigits: 2 })} · {sys.host.cpuModel ?? `${sys.cpu.cores.length} núcleos`}</p>
        </Tile>
        <Tile icon={MemoryStick} label="Memória RAM" value={`${Math.round(ram)}%`}>
          <Bar pct={ram} level={usageLevel(ram)} />
          <p className="muted">
            {formatBytes(sys.ram.used)} de {formatBytes(sys.ram.total)}
            {sys.swap && ` · swap ${formatBytes(sys.swap.used)}`}
          </p>
        </Tile>
        <Tile icon={Network} label="Rede" value={sys.net ? <span className="net"><ArrowDown size={16} aria-label="recebendo" />{formatRate(sys.net.rx)}</span> : "—"}>
          {sys.net && (
            <>
              <p className="net-up"><ArrowUp size={14} aria-label="enviando" />{formatRate(sys.net.tx)}</p>
              <p className="muted">desde que ligou: {formatBytes(sys.net.rxTotal)} ↓ {formatBytes(sys.net.txTotal)} ↑</p>
            </>
          )}
        </Tile>
      </div>

      <div className="split">
        <div className="panel">
          <h4>Sensores de temperatura</h4>
          {sys.temps.length === 0 && <p className="muted">nenhum sensor encontrado nesta máquina</p>}
          {sys.temps.map((t) => (
            <div className="sensor" key={t.id}>
              <span className="ellipsis" title={t.label}>{t.label}</span>
              <Bar pct={(t.value / t.crit) * 100} level={tempLevel(t)} />
              <TempBadge temp={t} />
            </div>
          ))}
        </div>
        <div className="panel">
          <h4>Discos</h4>
          {disks.map((d) => (
            <a key={d.id} className="disk-row" href={`#/armazenamento/${encodeURIComponent(d.id)}`} title={d.model ?? ""}>
              <span className="disk-row-top">
                <HardDrive size={14} aria-hidden="true" />
                <span className="ellipsis">{d.name} <small>{[d.type, d.mount].filter(Boolean).join(" · ")}</small></span>
                {d.temp && <TempBadge temp={d.temp} />}
              </span>
              <DiskBar disk={d} />
              <small>{formatBytes(d.free)} livres de {formatBytes(d.total)}</small>
            </a>
          ))}
        </div>
      </div>

      <div className="split">
        <div className="panel">
          <LineChart title="Temperatura nas últimas 24 h" points={points} stepMs={history?.stepMs} series={TEMP_SERIES} unit="°C" />
        </div>
        <div className="panel">
          <LineChart title="Uso nas últimas 24 h" points={points} stepMs={history?.stepMs} series={USAGE_SERIES} unit="%" domain={[0, 100]} />
        </div>
      </div>

      {sys.containers ? <Containers list={sys.containers} /> : <p className="muted">Docker não respondeu.</p>}
    </>
  );
}

const COLUMNS = [
  { key: "cpu", label: "CPU", format: (v) => (v == null ? "—" : `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`) },
  { key: "ram", label: "RAM", format: formatBytes },
  { key: "disk", label: "Disco", format: formatBytes },
];

function Containers({ list }) {
  const [sort, setSort] = useState("ram");
  const rows = [...list].sort((a, b) => (b[sort] ?? -1) - (a[sort] ?? -1));
  const running = list.filter((c) => c.running !== false).length;
  return (
    <div className="panel">
      <h4>
        Containers <small>{running} rodando{running < list.length && `, ${list.length - running} parado${list.length - running > 1 ? "s" : ""}`}</small>
      </h4>
      <div className="table-scroll">
        <table className="containers-table">
          <thead>
            <tr>
              <th>nome</th>
              <th className="hide-sm">estado</th>
              {COLUMNS.map((c) => (
                <th key={c.key} aria-sort={sort === c.key ? "descending" : "none"}>
                  <button onClick={() => setSort(c.key)} title={`Ordenar por ${c.label}`}>{c.label}{sort === c.key && " ↓"}</button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.name} className={c.running === false ? "stopped" : ""}>
                <td title={c.image}>{c.name}</td>
                <td className="hide-sm">{c.running === false ? "parado" : "rodando"} <small>{c.status}</small></td>
                {COLUMNS.map((col) => <td key={col.key}>{col.format(c[col.key])}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
