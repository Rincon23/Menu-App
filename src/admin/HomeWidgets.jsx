import React from "react";
import { ArrowDown, ArrowUp, ChevronRight, HardDrive } from "lucide-react";
import { formatBytes, formatRate, formatTemp, formatUptime } from "./format.js";
import { disksOf } from "./useMachines.js";
import { DiskBar, MachineError, Ring, TEMP_WORD, TempBadge, hottestCpu, tempLevel, usageLevel } from "./ui.jsx";

// Coluna da esquerda do início: relógio, estado de cada máquina e discos.
export default function HomeWidgets({ machines, data, now, greeting, summary }) {
  const disks = machines.flatMap((m) => disksOf(m.id, data).map((d) => ({ ...d, machineLabel: m.label })));
  return (
    <>
      <section className="card widget clock-widget">
        <p className="clock-time">{now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</p>
        <p className="clock-date">{now.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" })}</p>
        <p className="muted">{greeting} {summary}</p>
      </section>

      {machines.map((m) => (
        <MachineWidget key={m.id} machine={m} sys={data.systems[m.id]} />
      ))}

      {disks.length > 0 && (
        <section className="card widget">
          <a className="widget-head" href="#/armazenamento">
            <h3>Armazenamento</h3>
            <ChevronRight size={16} />
          </a>
          {disks.map((d) => (
            <a key={d.id} className="disk-row" href={`#/armazenamento/${encodeURIComponent(d.id)}`}>
              <span className="disk-row-top">
                <HardDrive size={14} aria-hidden="true" />
                <span className="ellipsis">{d.name} <small>{d.machineLabel}</small></span>
                {d.temp && <TempBadge temp={d.temp} />}
              </span>
              <DiskBar disk={d} />
              <small>{formatBytes(d.free)} livres de {formatBytes(d.total)}</small>
            </a>
          ))}
        </section>
      )}
    </>
  );
}

function MachineWidget({ machine, sys }) {
  if (!sys?.cpu) {
    return (
      <section className="card widget">
        <div className="widget-head"><h3>{machine.label}</h3></div>
        <MachineError sys={sys} label={machine.label} />
      </section>
    );
  }
  const temp = hottestCpu(sys);
  const ram = (sys.ram.used / sys.ram.total) * 100;
  const level = temp ? tempLevel(temp) : null;
  return (
    <section className="card widget">
      <a className="widget-head" href="#/servidores">
        <h3>{machine.label}</h3>
        {level && level !== "low" && <span className={`status-word ${level}`}>{TEMP_WORD[level]}</span>}
        <ChevronRight size={16} />
      </a>
      <div className="rings">
        <Ring label="Temperatura" pct={temp?.value ?? 0} text={formatTemp(temp?.value)} level={level ?? "low"} />
        <Ring label="CPU" pct={sys.cpu.pct ?? 0} text={sys.cpu.pct == null ? "—" : `${Math.round(sys.cpu.pct)}%`} level={usageLevel(sys.cpu.pct ?? 0)} />
        <Ring label="RAM" pct={ram} text={`${Math.round(ram)}%`} level={usageLevel(ram)} />
      </div>
      <p className="widget-foot">
        {sys.net && (
          <span title="Rede agora">
            <ArrowDown size={12} aria-label="recebendo" />{formatRate(sys.net.rx)}
            <ArrowUp size={12} aria-label="enviando" />{formatRate(sys.net.tx)}
          </span>
        )}
        <span>ligado há {formatUptime(sys.host.uptime)}</span>
      </p>
    </section>
  );
}
