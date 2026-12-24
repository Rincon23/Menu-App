import React, { useRef, useState } from "react";
import { usageByCategory } from "./categories.js";
import { formatBytes, formatPercent } from "./format.js";

export const usageLevel = (pct) => (pct >= 90 ? "high" : pct >= 75 ? "mid" : "low");
export const tempLevel = ({ value, warn, crit }) => (value >= crit ? "high" : value >= warn ? "mid" : "low");
export const TEMP_WORD = { low: "normal", mid: "quente", high: "muito quente" };

export const hottestCpu = (sys) =>
  (sys.temps ?? []).filter((t) => t.kind === "cpu").reduce((a, b) => (a && a.value >= b.value ? a : b), null);

// Medidor redondo: pct de 0 a 100 no arco, o valor escrito no meio.
export function Ring({ label, pct, text, level }) {
  const r = 27;
  const len = 2 * Math.PI * r;
  return (
    <div className={`ring ${level}`}>
      <svg viewBox="0 0 64 64" role="img" aria-label={`${label}: ${text}`}>
        <circle className="ring-track" cx="32" cy="32" r={r} />
        {pct > 0 && (
          <circle
            className="ring-fill"
            cx="32"
            cy="32"
            r={r}
            strokeDasharray={`${(Math.min(100, pct) / 100) * len} ${len}`}
            transform="rotate(-90 32 32)"
          />
        )}
        <text x="32" y="32" dy="0.36em" textAnchor="middle">{text}</text>
      </svg>
      <span>{label}</span>
    </div>
  );
}

export function Bar({ pct, level = "low" }) {
  return (
    <span className={`bar ${level}`}>
      <span style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
    </span>
  );
}

// Temperatura com o estado escrito, não só pela cor.
export function TempBadge({ temp }) {
  const level = tempLevel(temp);
  return (
    <span className={`temp-badge ${level}`} title={`atenção a partir de ${temp.warn}°C, crítico em ${temp.crit}°C`}>
      <i aria-hidden="true" />
      {Math.round(temp.value)}°C{level !== "low" && ` · ${TEMP_WORD[level]}`}
    </span>
  );
}

// Barra do disco dividida por tipo de arquivo; o trilho vazio é o espaço
// livre. A alta (página Armazenamento) mostra % dentro dos blocos em que cabe
// e detalhe ao passar o mouse; a fina é só o resumo.
export function DiskBar({ disk, tall = false, active = null }) {
  const [tip, setTip] = useState(null);
  const ref = useRef(null);
  const parts = usageByCategory(disk)?.filter((c) => c.bytes / disk.total > 0.002);
  if (!parts) return <Bar pct={(disk.used / disk.total) * 100} level={usageLevel((disk.used / disk.total) * 100)} />;

  // Blocos medidos antes de apagar arquivos podem somar mais que o disco.
  const whole = Math.max(disk.total, parts.reduce((n, c) => n + c.bytes, 0));
  const show = (part) => (e) => {
    const box = ref.current.getBoundingClientRect();
    const seg = e.currentTarget.getBoundingClientRect();
    setTip({ part, x: Math.min(box.width - 80, Math.max(80, seg.left + seg.width / 2 - box.left)) });
  };
  const summary = parts.map((c) => `${c.label} ${formatBytes(c.bytes)}`).join(", ");

  if (!tall) {
    return (
      <span className="disk-bar" role="img" aria-label={summary}>
        {parts.map((c) => (
          <span key={c.id} style={{ width: `${(c.bytes / whole) * 100}%`, background: c.color }} />
        ))}
      </span>
    );
  }
  return (
    <div className="disk-bar-wrap" ref={ref}>
      <div className="disk-bar tall" role="group" aria-label={`Uso por tipo de arquivo: ${summary}`}>
        {parts.map((c) => {
          const share = (c.bytes / whole) * 100;
          return (
            <span
              key={c.id}
              className={active && active !== c.id ? "dim" : ""}
              style={{ width: `${share}%`, background: c.color }}
              tabIndex={0}
              aria-label={`${c.label}: ${formatBytes(c.bytes)}, ${formatPercent(c.bytes, disk.total)} do disco`}
              onPointerEnter={show(c)}
              onPointerLeave={() => setTip(null)}
              onFocus={show(c)}
              onBlur={() => setTip(null)}
            >
              {share > 6 && <b className={c.id === "doc" ? "dark-ink" : ""}>{formatPercent(c.bytes, disk.total)}</b>}
            </span>
          );
        })}
      </div>
      {tip && (
        <div className="tooltip" style={{ left: tip.x }} role="status">
          <strong>{formatBytes(tip.part.bytes)}</strong>
          <span><i style={{ background: tip.part.color }} />{tip.part.label} · {formatPercent(tip.part.bytes, disk.total)} do disco</span>
        </div>
      )}
    </div>
  );
}

// Máquina sem métricas: o motivo e, se for o caso, o que rodar pra resolver.
export function MachineError({ sys, label }) {
  if (!sys) return <p className="muted">carregando…</p>;
  if (sys.outdated || (!sys.error && !sys.cpu)) return <OutdatedAgent label={label} />;
  return <p className="warn-text">{sys.error}</p>;
}

export function OutdatedAgent({ label }) {
  return (
    <div className="hint">
      <p>O agente desta máquina ainda é a versão antiga. Atualize no {label}, na pasta Menu-App:</p>
      <code>git pull && docker compose -f docker-compose.agent.yml up -d --build</code>
    </div>
  );
}
