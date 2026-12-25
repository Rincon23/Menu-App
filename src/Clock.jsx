import React from "react";

// Hora e data, iguais antes e depois do login.
export default function Clock({ now }) {
  return (
    <div className="clock">
      <p className="clock-time">{now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</p>
      <p className="clock-date">{now.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" })}</p>
    </div>
  );
}
