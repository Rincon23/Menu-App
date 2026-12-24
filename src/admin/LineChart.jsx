import React, { useEffect, useRef, useState } from "react";
import { formatHour } from "./format.js";

const H = 170;
const PAD = { top: 10, right: 12, bottom: 22, left: 38 };
const MIN = 60000;
const X_STEPS = [5, 10, 30, 60, 120, 180, 360].map((m) => m * MIN);

// Linhas no tempo com um eixo só. points: [{ t, <key>: número | null }];
// series: [{ key, label, color }]. Passe o mouse (ou use as setas) pra ver os
// valores; "tabela" mostra os mesmos números em texto.
export default function LineChart({ title, points, stepMs, series, unit, domain }) {
  const boxRef = useRef(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState(null);
  const [table, setTable] = useState(false);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(boxRef.current);
    return () => observer.disconnect();
  }, []);

  const used = series.filter((s) => points.some((p) => p[s.key] != null));
  const ready = points.length > 1 && used.length > 0;

  let chart = null;
  if (ready && width > 0) {
    const values = points.flatMap((p) => used.map((s) => p[s.key]).filter((v) => v != null));
    const [y0, y1] = domain ?? [Math.floor((Math.min(...values) - 3) / 10) * 10, Math.ceil((Math.max(...values) + 3) / 10) * 10];
    const t1 = points.at(-1).t;
    const t0 = Math.min(points[0].t, t1 - 30 * MIN);
    const x = (t) => PAD.left + ((t - t0) / (t1 - t0)) * (width - PAD.left - PAD.right);
    const y = (v) => PAD.top + (1 - (v - y0) / (y1 - y0)) * (H - PAD.top - PAD.bottom);

    const yStep = (y1 - y0) / 10 > 5 ? 25 : (y1 - y0) / 10 > 3 ? 20 : 10;
    const yTicks = [];
    for (let v = y0; v <= y1; v += yStep) yTicks.push(v);
    const maxTicks = Math.max(2, Math.floor((width - PAD.left) / 70));
    const xStep = X_STEPS.find((s) => (t1 - t0) / s <= maxTicks) ?? X_STEPS.at(-1);
    const offset = new Date(t0).getTimezoneOffset() * MIN;
    const xTicks = [];
    for (let t = Math.ceil((t0 - offset) / xStep) * xStep + offset; t <= t1; t += xStep) xTicks.push(t);

    // Linha interrompida onde faltou leitura (máquina desligada, sem sensor).
    const line = (key) => {
      let d = "";
      let prev = null;
      for (const p of points) {
        if (p[key] == null) continue;
        d += `${prev !== null && p.t - prev <= stepMs * 3 ? "L" : "M"}${x(p.t).toFixed(1)},${y(p[key]).toFixed(1)}`;
        prev = p.t;
      }
      return d;
    };
    const nearest = (px) => {
      const t = t0 + ((px - PAD.left) / (width - PAD.left - PAD.right)) * (t1 - t0);
      return points.reduce((best, p, i) => (Math.abs(p.t - t) < Math.abs(points[best].t - t) ? i : best), 0);
    };
    const point = hover === null ? null : points[Math.min(hover, points.length - 1)];

    chart = (
      <>
        <svg
          width={width}
          height={H}
          tabIndex={0}
          role="img"
          aria-label={`${title}, de ${formatHour(points[0].t)} a ${formatHour(t1)}. Use as setas pra ler os valores.`}
          onPointerMove={(e) => setHover(nearest(e.clientX - e.currentTarget.getBoundingClientRect().left))}
          onPointerLeave={() => setHover(null)}
          onFocus={() => setHover((h) => h ?? points.length - 1)}
          onBlur={() => setHover(null)}
          onKeyDown={(e) => {
            const dir = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
            if (!dir) return;
            e.preventDefault();
            setHover((h) => Math.min(points.length - 1, Math.max(0, (h ?? points.length - 1) + dir)));
          }}
        >
          {yTicks.map((v) => (
            <g key={v}>
              <line className="gridline" x1={PAD.left} x2={width - PAD.right} y1={y(v)} y2={y(v)} />
              <text className="tick" x={PAD.left - 7} y={y(v)} dy="0.35em" textAnchor="end">{v}{unit === "%" ? "%" : "°"}</text>
            </g>
          ))}
          {xTicks.map((t) => (
            <text key={t} className="tick" x={x(t)} y={H - 6} textAnchor={x(t) > width - 30 ? "end" : "middle"}>{formatHour(t)}</text>
          ))}
          {used.map((s) => (
            <path key={s.key} d={line(s.key)} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          ))}
          {point && (
            <g>
              <line className="crosshair" x1={x(point.t)} x2={x(point.t)} y1={PAD.top} y2={H - PAD.bottom} />
              {used.map((s) => point[s.key] != null && (
                <circle key={s.key} className="dot" cx={x(point.t)} cy={y(point[s.key])} r="4.5" fill={s.color} />
              ))}
            </g>
          )}
        </svg>
        {point && (
          // Do lado da linha com mais espaço, pra não tapar o ponto.
          <div className={`tooltip chart-tip ${x(point.t) > width / 2 ? "to-left" : ""}`} style={{ left: x(point.t) }}>
            <span>{formatHour(point.t)}</span>
            {used.map((s) => (
              <span key={s.key}>
                <i className="line-key" style={{ background: s.color }} />
                <strong>{point[s.key] == null ? "—" : `${point[s.key].toLocaleString("pt-BR")}${unit}`}</strong> {s.label}
              </span>
            ))}
          </div>
        )}
      </>
    );
  }

  return (
    <div className="chart">
      <div className="chart-head">
        <h4>{title}</h4>
        {used.length > 1 && (
          <span className="legend">
            {used.map((s) => (
              <span key={s.key}><i className="line-key" style={{ background: s.color }} />{s.label}</span>
            ))}
          </span>
        )}
        {ready && (
          <button className="link-btn" onClick={() => setTable((v) => !v)} aria-pressed={table}>
            {table ? "gráfico" : "tabela"}
          </button>
        )}
      </div>
      <div className="chart-box" ref={boxRef}>
        {!ready && <p className="muted chart-empty">{points.length > 1 ? "nenhum sensor encontrado" : "juntando as primeiras leituras…"}</p>}
        {ready && !table && chart}
        {ready && table && (
          <div className="chart-table">
            <table>
              <thead>
                <tr><th>hora</th>{used.map((s) => <th key={s.key}>{s.label}</th>)}</tr>
              </thead>
              <tbody>
                {[...points].reverse().map((p) => (
                  <tr key={p.t}>
                    <td>{formatHour(p.t)}</td>
                    {used.map((s) => <td key={s.key}>{p[s.key] == null ? "—" : `${p[s.key].toLocaleString("pt-BR")}${unit}`}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
