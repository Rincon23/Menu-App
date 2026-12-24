import React, { useState, useEffect, useRef, useMemo, lazy, Suspense } from "react";
import {
  Search, Star, Moon, Sun, KeyRound, Box, RefreshCw, GitBranch,
  ExternalLink, Cpu, Server, Globe, Pin, Film, Cloud, Wallet, Video,
  Briefcase, Home, Database, HardDrive, Monitor,
  Music, Image, Camera, Mail, Calendar, Newspaper, BookOpen, Gamepad2,
  Code, Bot, Shield, Link, LogIn, LogOut, Pencil, Eye, EyeOff,
  Plus, X, Trash2, SquareTerminal, LayoutGrid,
} from "lucide-react";
import { api } from "./api.js";
import { useMachines } from "./admin/useMachines.js";
import "./casa.css";

// Só quem está logado baixa o painel (e o xterm.js, quando abre o terminal).
const TerminalPanel = lazy(() => import("./TerminalPanel.jsx"));
const HomeWidgets = lazy(() => import("./admin/HomeWidgets.jsx"));
const ServersPage = lazy(() => import("./admin/ServersPage.jsx"));
const StoragePage = lazy(() => import("./admin/StoragePage.jsx"));

// Ícones que dá pra usar nos links — o layout salvo guarda só o nome.
const ICONS = {
  Globe, Box, RefreshCw, GitBranch, KeyRound, Wallet, Film, Cloud, Video,
  Briefcase, Cpu, Server, Home, Database, HardDrive, Monitor, Music, Image,
  Camera, Mail, Calendar, Newspaper, BookOpen, Gamepad2, Code, Bot, Shield, Link,
};

// Pergunta o status dos serviços pro checador no servidor (/api/status).
// O back-end dá um curl em cada URL: se voltar a página de erro 1033 do
// Cloudflare Tunnel (ou erro de rede) = fora do ar; qualquer outra coisa = no ar.
// Vai pelo servidor porque o navegador não lê o corpo de respostas cross-origin.
async function fetchStatuses(apps, signal) {
  const res = await fetch("/api/status", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ targets: apps.map((a) => ({ id: a.id, url: a.url })) }),
    signal,
  });
  if (!res.ok) throw new Error(`checador respondeu ${res.status}`);
  const data = await res.json();
  return data.statuses || {};
}

// Último layout recebido fica no navegador, pra página abrir já na ordem
// certa, sem esperar o /api/links. Os links ocultos ficam de fora: este
// navegador pode ser aberto depois por alguém sem login.
const LAYOUT_KEY = "rincon-menu-layout";
// Marca que a última visita foi logada, pra já abrir no painel em vez de
// piscar a página pública. Não dá acesso a nada: quem decide é o /api/me.
const ADMIN_KEY = "rincon-menu-admin";

function cachedLayout() {
  try {
    const groups = JSON.parse(localStorage.getItem(LAYOUT_KEY));
    if (Array.isArray(groups) && groups.every((g) => Array.isArray(g.apps))) return groups;
  } catch {}
  return [];
}

function wasAdmin() {
  try {
    return localStorage.getItem(ADMIN_KEY) === "1";
  } catch {
    return false;
  }
}

const VIEWS = [
  { id: "inicio", label: "Início", icon: LayoutGrid },
  { id: "servidores", label: "Servidores", icon: Server },
  { id: "armazenamento", label: "Armazenamento", icon: HardDrive },
];

// Páginas do painel, pelo endereço: #/, #/servidores e
// #/armazenamento/<máquina:disco>.
function parseRoute() {
  const [, view, arg] = location.hash.split("/");
  const known = VIEWS.some((v) => v.id === view);
  let selected = null;
  try {
    selected = arg ? decodeURIComponent(arg) : null;
  } catch {}
  return { view: known ? view : "inicio", selected };
}

// Tira o app de onde está e põe no lugar do alvo (ou no fim do grupo, sem
// alvo). Arrastando pra frente ele fica depois do alvo, pra trás fica antes.
function moveApp(groups, appId, toGroupId, targetId = null) {
  const app = groups.flatMap((g) => g.apps).find((a) => a.id === appId);
  const dest = groups.find((g) => g.id === toGroupId);
  if (!app || !dest || appId === targetId) return groups;
  const index = targetId ? dest.apps.findIndex((a) => a.id === targetId) : dest.apps.length;
  return groups.map((g) => {
    const apps = g.apps.filter((a) => a.id !== appId);
    if (g.id === toGroupId) apps.splice(index === -1 ? apps.length : index, 0, app);
    return { ...g, apps };
  });
}

function updateApp(groups, appId, fn) {
  return groups.map((g) => ({ ...g, apps: g.apps.flatMap((a) => (a.id === appId ? fn(a) : [a])) }));
}

function newAppId(name) {
  const slug = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  return `${slug || "link"}-${Math.random().toString(36).slice(2, 6)}`;
}

function greeting(hour) {
  if (hour < 5) return "Boa madrugada.";
  if (hour < 12) return "Bom dia.";
  if (hour < 18) return "Boa tarde.";
  return "Boa noite.";
}

function AppIcon({ app }) {
  const Icon = ICONS[app.icon] ?? Globe;
  return (
    <span className="app-icon-fallback" style={{ background: app.accent + "22", color: app.accent }}>
      <Icon size={20} strokeWidth={1.75} />
    </span>
  );
}

const STATUS_LABEL = {
  checking: "Verificando...",
  online: "Online",
  offline: "Offline",
  unknown: "Não foi possível verificar",
};

// Botão dentro do card (que é um link): não deixa o clique abrir o link.
function cardAction(fn) {
  return (e) => {
    e.preventDefault();
    e.stopPropagation();
    fn();
  };
}

function FavButton({ app, isFav, onToggleFav }) {
  return (
    <button
      className={`fav-btn ${isFav ? "active" : ""}`}
      onClick={cardAction(() => onToggleFav(app.id))}
      aria-label={isFav ? "Remover dos favoritos" : "Adicionar aos favoritos"}
    >
      <Star size={15} fill={isFav ? "currentColor" : "none"} strokeWidth={1.75} />
    </button>
  );
}

// Card da página pública.
function AppCard({ app, isFav, onToggleFav, status = "checking" }) {
  return (
    <a
      href={app.url}
      target="_blank"
      rel="noopener noreferrer"
      className="app-card"
      style={{ "--accent": app.accent, "--accent-glow": app.accent + "33" }}
    >
      <div className="app-card-top">
        <AppIcon app={app} />
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span className={`status-dot ${status}`} title={STATUS_LABEL[status]} />
          <FavButton app={app} isFav={isFav} onToggleFav={onToggleFav} />
        </div>
      </div>
      <div>
        <p className="app-name">{app.name}</p>
        <p className="app-desc">{app.desc}</p>
      </div>
      <span className="app-domain">
        <ExternalLink size={11} />
        {app.domain}
      </span>
    </a>
  );
}

// Card de quem está logado: só o ícone e o nome, como no CasaOS. No modo
// edição (edit != null) dá pra arrastar e mostra os botões de ocultar e editar
// no lugar da estrela.
function AppTile({ app, isFav, onToggleFav, status = "checking", edit }) {
  const Icon = ICONS[app.icon] ?? Globe;
  return (
    <a
      href={app.url}
      target="_blank"
      rel="noopener noreferrer"
      className={`app-tile ${edit ? "editable" : ""} ${app.hidden ? "is-hidden" : ""} ${edit?.dragging ? "dragging" : ""}`}
      style={{ "--accent": app.accent }}
      title={[app.desc, app.domain].filter(Boolean).join("\n")}
      draggable={edit ? true : undefined}
      onDragStart={edit?.onDragStart}
      onDragEnter={edit?.onDragEnter}
    >
      <span className={`status-dot ${status}`} title={STATUS_LABEL[status]} />
      <span className="app-tile-actions">
        {edit ? (
          <>
            <button
              className="fav-btn"
              onClick={cardAction(edit.onToggleHidden)}
              title={app.hidden ? "Mostrar" : "Ocultar"}
              aria-label={app.hidden ? `Mostrar ${app.name}` : `Ocultar ${app.name}`}
            >
              {app.hidden ? <EyeOff size={15} strokeWidth={1.75} /> : <Eye size={15} strokeWidth={1.75} />}
            </button>
            <button className="fav-btn" onClick={cardAction(edit.onEdit)} title="Editar" aria-label={`Editar ${app.name}`}>
              <Pencil size={14} strokeWidth={1.75} />
            </button>
          </>
        ) : (
          <FavButton app={app} isFav={isFav} onToggleFav={onToggleFav} />
        )}
      </span>
      <span className="app-tile-icon"><Icon size={30} strokeWidth={1.75} /></span>
      <span className="app-tile-name ellipsis">{app.name}</span>
    </a>
  );
}

function Dialog({ title, onClose, children }) {
  return (
    <div
      className="overlay"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title}>
        <div className="dialog-head">
          <span className="section-title">{title.toUpperCase()}</span>
          <button className="theme-btn" onClick={onClose} aria-label="Fechar">
            <X size={15} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

// totp: o checador pede também o código de 2 fatores (ADMIN_TOTP_SECRET).
function LoginDialog({ totp, onClose, onLoggedIn }) {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/api/login", { method: "POST", body: { password, code } });
      onLoggedIn();
    } catch (err) {
      setError(err.message);
      setCode("");
      setBusy(false);
    }
  }

  return (
    <Dialog title="Entrar" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label className="field">
          <span>senha</span>
          <input
            className="search-input"
            type="password"
            autoComplete="current-password"
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {totp && (
          <label className="field">
            <span>código do autenticador (2FA)</span>
            <input
              className="search-input"
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="000000"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            />
          </label>
        )}
        {error && <p className="form-error">{error}</p>}
        <div className="form-actions">
          <button className="btn primary" disabled={busy || !password || (totp && code.length !== 6)}>
            {busy ? "entrando..." : "entrar"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

// Adicionar (app == null) ou editar um link.
function AppDialog({ groups, groupId, app, onSave, onDelete, onClose }) {
  const [form, setForm] = useState(() => ({
    name: app?.name ?? "",
    desc: app?.desc ?? "",
    url: app?.url ?? "https://",
    groupId,
    icon: app?.icon ?? "Globe",
    accent: app?.accent ?? "#3B6FE0",
  }));
  const [error, setError] = useState("");
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  function submit(e) {
    e.preventDefault();
    let url;
    try {
      url = new URL(form.url.trim());
    } catch {
      return setError("URL inválida");
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") return setError("a URL precisa começar com http:// ou https://");
    onSave(
      {
        ...app,
        id: app?.id ?? newAppId(form.name),
        name: form.name.trim(),
        desc: form.desc.trim(),
        url: url.href,
        domain: url.hostname,
        icon: form.icon,
        accent: form.accent,
      },
      form.groupId
    );
  }

  return (
    <Dialog title={app ? "Editar link" : "Adicionar link"} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <label className="field">
          <span>nome</span>
          <input className="search-input" required maxLength={80} autoFocus value={form.name} onChange={set("name")} />
        </label>
        <label className="field">
          <span>descrição</span>
          <input className="search-input" maxLength={200} value={form.desc} onChange={set("desc")} />
        </label>
        <label className="field">
          <span>url</span>
          <input className="search-input" required maxLength={2000} value={form.url} onChange={set("url")} />
        </label>
        <div className="field-row">
          <label className="field">
            <span>seção</span>
            <select className="search-input" value={form.groupId} onChange={set("groupId")}>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>{g.label}</option>
              ))}
            </select>
          </label>
          <label className="field color-field">
            <span>cor</span>
            <input type="color" value={form.accent} onChange={set("accent")} />
          </label>
        </div>
        <div className="field">
          <span>ícone</span>
          <div className="icon-picker">
            {Object.entries(ICONS).map(([name, Icon]) => (
              <button
                type="button"
                key={name}
                className={form.icon === name ? "active" : ""}
                onClick={() => setForm((f) => ({ ...f, icon: name }))}
                aria-label={name}
                aria-pressed={form.icon === name}
              >
                <Icon size={16} strokeWidth={1.75} />
              </button>
            ))}
          </div>
        </div>
        {error && <p className="form-error">{error}</p>}
        <div className="form-actions">
          {app && (
            <button type="button" className="btn danger" onClick={onDelete}>
              <Trash2 size={13} /> excluir
            </button>
          )}
          <button className="btn primary">salvar</button>
        </div>
      </form>
    </Dialog>
  );
}

export default function RinconMenu() {
  const [theme, setTheme] = useState("dark");
  const [now, setNow] = useState(new Date());
  const [query, setQuery] = useState("");
  const [favorites, setFavorites] = useState(() => new Set());
  const [loaded, setLoaded] = useState(false);
  const [statuses, setStatuses] = useState({});
  const [groups, setGroups] = useState(cachedLayout);
  const [me, setMe] = useState(() => ({ admin: wasAdmin(), loginEnabled: false, totp: false, terminals: [] }));
  const [route, setRoute] = useState(parseRoute);
  const [editing, setEditing] = useState(false);
  const [dragId, setDragId] = useState(null);
  // { type: "login" } | { type: "app", groupId, app? }
  const [dialog, setDialog] = useState(null);
  const [terminal, setTerminal] = useState(null);
  const [notice, setNotice] = useState("");
  const searchRef = useRef(null);
  const groupsRef = useRef(groups);
  groupsRef.current = groups;
  const dragStartRef = useRef(null);
  const reduceMotion = useMemo(
    () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    []
  );

  const allApps = useMemo(() => groups.flatMap((g) => g.apps), [groups]);
  const appsRef = useRef(allApps);
  appsRef.current = allApps;
  // Só refaz a checagem de status quando muda a lista de URLs (não a ordem).
  const statusKey = allApps.map((a) => `${a.id} ${a.url}`).sort().join("\n");

  // Máquinas (métricas, histórico, discos) — só pede alguma coisa logado.
  const data = useMachines(me.admin, () => loadSession());

  useEffect(() => {
    try {
      const visible = groups.map((g) => ({ ...g, apps: g.apps.filter((a) => !a.hidden) }));
      localStorage.setItem(LAYOUT_KEY, JSON.stringify(visible));
    } catch {}
  }, [groups]);

  useEffect(() => {
    const onHash = () => setRoute(parseRoute());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(""), 5000);
    return () => clearTimeout(t);
  }, [notice]);

  // Quem sou eu (logado?) e o layout salvo. Roda de novo depois de entrar/sair,
  // porque logado o layout vem com os links ocultos.
  async function loadSession(signal) {
    try {
      const [session, links] = await Promise.all([api("/api/me", { signal }), api("/api/links", { signal })]);
      setMe(session);
      setGroups(links.groups);
      if (!session.admin) setEditing(false);
      try {
        session.admin ? localStorage.setItem(ADMIN_KEY, "1") : localStorage.removeItem(ADMIN_KEY);
      } catch {}
    } catch (err) {
      if (err.name !== "AbortError") console.warn("checador indisponível:", err.message);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    loadSession(controller.signal);
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const raf = requestAnimationFrame(() => setLoaded(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    async function runChecks() {
      const allApps = appsRef.current;
      setStatuses((prev) => {
        const next = { ...prev };
        for (const app of allApps) if (!next[app.id]) next[app.id] = "checking";
        return next;
      });
      try {
        const result = await fetchStatuses(allApps, controller.signal);
        setStatuses(() => {
          const next = {};
          for (const app of allApps) next[app.id] = result[app.id] || "unknown";
          return next;
        });
      } catch (err) {
        if (err.name === "AbortError") return;
        console.warn("checador de status indisponível:", err.message);
        // Mantém o último status conhecido; só marca "unknown" o que nunca
        // chegou a ser verificado (assim um tropeço passageiro não zera tudo).
        setStatuses((prev) => {
          const next = { ...prev };
          for (const app of allApps) {
            if (!next[app.id] || next[app.id] === "checking") next[app.id] = "unknown";
          }
          return next;
        });
      }
    }

    runChecks();
    const t = setInterval(runChecks, 60000);
    return () => {
      controller.abort();
      clearInterval(t);
    };
  }, [statusKey]);

  useEffect(() => {
    function onKey(e) {
      if (e.key === "/" ) {
        const tag = document.activeElement?.tagName;
        if (tag !== "INPUT" && tag !== "TEXTAREA") {
          e.preventDefault();
          searchRef.current?.focus();
        }
      }
      if (e.key === "Escape") {
        searchRef.current?.blur();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function toggleFavorite(id) {
    setFavorites((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  async function logout() {
    await api("/api/logout", { method: "POST" }).catch(() => {});
    setMe((m) => ({ ...m, admin: false, terminals: [] }));
    setEditing(false);
    setTerminal(null);
    location.hash = "";
    loadSession();
  }

  // Mostra na hora e salva no servidor; se falhar, avisa e recarrega o que
  // está salvo lá.
  async function persist(next) {
    setGroups(next);
    try {
      await api("/api/links", { method: "PUT", body: { groups: next } });
    } catch (err) {
      setNotice(`Não salvou: ${err.message}`);
      loadSession();
    }
  }

  function saveApp(app, groupId) {
    const from = groups.find((g) => g.apps.some((a) => a.id === app.id));
    let next = from
      ? updateApp(groups, app.id, () => [app])
      : groups.map((g) => (g.id === groupId ? { ...g, apps: [...g.apps, app] } : g));
    if (from && from.id !== groupId) next = moveApp(next, app.id, groupId);
    persist(next);
    setDialog(null);
  }

  function deleteApp(app) {
    if (!window.confirm(`Excluir "${app.name}"? (pra só esconder, use o olho)`)) return;
    persist(updateApp(groups, app.id, () => []));
    setDialog(null);
  }

  // Arrastar: o card muda de lugar ao passar por cima dos outros (ou do "+"
  // no fim de uma seção) e o layout é salvo ao soltar.
  function dragTo(groupId, targetId) {
    if (dragId) setGroups((g) => moveApp(g, dragId, groupId, targetId));
  }

  function endDrag() {
    setDragId(null);
    if (JSON.stringify(dragStartRef.current) !== JSON.stringify(groupsRef.current)) persist(groupsRef.current);
  }

  function editProps(app, groupId) {
    return {
      dragging: dragId === app.id,
      onDragStart: (e) => {
        dragStartRef.current = groups;
        setDragId(app.id);
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", app.name);
        // Listener nativo, não o onDragEnd do React: quando o card muda de
        // seção o React troca o elemento, e o dragend do original (que saiu
        // da página) não chega mais no React.
        e.currentTarget.addEventListener("dragend", endDrag, { once: true });
      },
      onDragEnter: () => dragTo(groupId, app.id),
      onToggleHidden: () => persist(updateApp(groups, app.id, (a) => [{ ...a, hidden: !a.hidden }])),
      onEdit: () => setDialog({ type: "app", groupId, app }),
    };
  }

  const q = query.trim().toLowerCase();
  const matches = (app) =>
    (editing || !app.hidden) &&
    (!q || app.name.toLowerCase().includes(q) || app.desc.toLowerCase().includes(q));

  const filteredGroups = groups.map((g) => ({
    ...g,
    apps: g.apps.filter(matches),
  })).filter((g) => g.apps.length > 0 || editing);

  const pinned = allApps.filter((a) => favorites.has(a.id) && matches(a));

  const visibleApps = allApps.filter((a) => !a.hidden);
  const totalVisible = filteredGroups.reduce((n, g) => n + g.apps.length, 0);
  const onlineCount = visibleApps.filter((a) => statuses[a.id] === "online").length;
  const timeStr = now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const Card = me.admin ? AppTile : AppCard;
  const gridClass = me.admin ? "tiles" : "grid";
  const sectionTitle = (label) => (me.admin ? label : label.toUpperCase());
  // As máquinas são as seções com métricas; nome e ícone vêm da seção.
  const machines = me.terminals.map((id) => {
    const group = groups.find((g) => g.id === id);
    return { id, label: group?.label ?? id, icon: ICONS[group?.icon] ?? Server };
  });

  const themeButton = (
    <button
      className="theme-btn"
      onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
      aria-label={theme === "dark" ? "Ativar tema claro" : "Ativar tema escuro"}
    >
      {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
    </button>
  );

  // Busca + seções de links: a mesma lista nas duas telas, com outro card.
  const apps = (
    <>
      <div className="search-wrap">
        <input
          ref={searchRef}
          className="search-input"
          type="text"
          placeholder="buscar serviço..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Buscar aplicativo"
        />
        <Search size={15} className="search-icon" />
        {!query && <span className="search-hint">/</span>}
      </div>

      {editing && (
        <p className="edit-hint">
          modo edição · arraste os ícones pra mudar a ordem (ou de seção) · <Eye size={12} /> oculta pra quem não
          está logado · <Pencil size={12} /> edita · <Plus size={12} /> adiciona — tudo salva na hora
        </p>
      )}

      {query && totalVisible === 0 && !editing && (
        <div className="empty-state">nenhum serviço encontrado para "{query}"</div>
      )}

      {pinned.length > 0 && !editing && (
        <div className="section">
          <div className="section-head">
            <Pin size={13} />
            <span className="section-title">{sectionTitle("Fixados")}</span>
            <span className="count-badge">{pinned.length}</span>
            <div className="section-line" />
          </div>
          <div className={gridClass}>
            {pinned.map((app) => (
              <Card key={app.id} app={app} isFav={favorites.has(app.id)} onToggleFav={toggleFavorite} status={statuses[app.id]} />
            ))}
          </div>
        </div>
      )}

      {filteredGroups.map((group) => {
        const GroupIcon = ICONS[group.icon] ?? Globe;
        return (
          <div className="section" key={group.id}>
            <div className="section-head">
              <GroupIcon size={13} />
              <span className="section-title">{sectionTitle(group.label)}</span>
              <span className="count-badge">{group.apps.length}</span>
              <div className="section-line" />
              {me.terminals.includes(group.id) && (
                <button
                  className="containers-btn"
                  onClick={() => setTerminal(group.id)}
                  title="Abrir terminal"
                  aria-label={`Abrir terminal — ${group.label}`}
                >
                  <SquareTerminal size={12} />
                  terminal
                </button>
              )}
            </div>
            <div className={gridClass}>
              {group.apps.map((app) => (
                <Card
                  key={app.id}
                  app={app}
                  isFav={favorites.has(app.id)}
                  onToggleFav={toggleFavorite}
                  status={statuses[app.id]}
                  edit={editing ? editProps(app, group.id) : null}
                />
              ))}
              {editing && (
                <button
                  className="add-card"
                  onClick={() => setDialog({ type: "app", groupId: group.id })}
                  onDragEnter={() => dragTo(group.id, null)}
                >
                  <Plus size={18} />
                  adicionar link
                </button>
              )}
            </div>
          </div>
        );
      })}
    </>
  );

  return (
    <div
      className={`rincon-root ${theme} ${me.admin ? "casa" : ""} ${reduceMotion ? "reduce-motion" : ""}`}
      data-theme={theme}
      // Durante o arraste a página toda aceita o "soltar" (senão o Firefox
      // tenta abrir o link arrastado).
      onDragOver={(e) => dragId && e.preventDefault()}
      onDrop={(e) => dragId && e.preventDefault()}
    >
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600;700&family=IBM+Plex+Mono:wght@400;500&display=swap');

        .rincon-root {
          --bg: #090c10;
          --bg-2: #0d1218;
          --panel: rgba(255,255,255,0.035);
          --panel-border: rgba(255,255,255,0.08);
          --panel-hover-border: rgba(255,255,255,0.16);
          --text: #edeff4;
          --text-muted: #838ca0;
          --text-faint: #545c6e;
          --online: #34d399;
          --shadow: 0 20px 50px -20px rgba(0,0,0,0.6);
          font-family: 'IBM Plex Sans', -apple-system, sans-serif;
          background: radial-gradient(120% 140% at 15% -10%, #131a24 0%, var(--bg) 45%), var(--bg);
          color: var(--text);
          min-height: 100vh;
          width: 100%;
          box-sizing: border-box;
          padding: 56px 28px 40px;
          position: relative;
          overflow-x: hidden;
        }
        .rincon-root.light {
          --bg: #ffffff;
          --bg-2: #a3a3a3;
          --panel: rgba(20,20,20,0.03);
          --panel-border: rgba(20,20,20,0.09);
          --panel-hover-border: rgba(20,20,20,0.2);
          --text: #16181d;
          --text-muted: #6b7284;
          --text-faint: #9aa0ae;
          --shadow: 0 20px 40px -24px rgba(20,20,30,0.25);
          background: radial-gradient(120% 140% at 15% -10%, #c4c4c4 0%, var(--bg) 55%), var(--bg);
        }
        .rincon-root * { box-sizing: border-box; }
        .rincon-shell {
          max-width: 1080px;
          margin: 0 auto;
          opacity: 0;
          transform: translateY(14px);
          transition: opacity 0.7s ease, transform 0.7s ease;
        }
        .rincon-shell.in { opacity: 1; transform: translateY(0); }
        .rincon-root.reduce-motion .rincon-shell { transition: none; }

        .topbar {
          display: flex;
          align-items: center;
          justify-content: space-between;
          font-family: 'IBM Plex Mono', monospace;
          font-size: 13px;
          color: var(--text-muted);
          margin-bottom: 46px;
          letter-spacing: 0.01em;
        }
        .prompt { color: var(--text); }
        .prompt .caret { color: var(--online); }
        .topbar-right { display: flex; align-items: center; gap: 18px; }
        .clock { color: var(--text-muted); }
        .theme-btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 30px; height: 30px;
          border-radius: 7px;
          border: 1px solid var(--panel-border);
          background: var(--panel);
          color: var(--text-muted);
          cursor: pointer;
          transition: border-color 0.2s ease, color 0.2s ease;
        }
        .theme-btn:hover { color: var(--text); border-color: var(--panel-hover-border); }
        .theme-btn:focus-visible, .search-input:focus-visible, .app-card:focus-visible, .fav-btn:focus-visible {
          outline: 2px solid var(--online);
          outline-offset: 2px;
        }

        .greeting {
          font-size: 30px;
          font-weight: 600;
          letter-spacing: -0.01em;
          margin: 0 0 6px;
        }
        .greeting-sub {
          font-size: 14.5px;
          color: var(--text-muted);
          margin: 0 0 34px;
        }
        .greeting-sub .count { color: var(--online); font-family: 'IBM Plex Mono', monospace; }

        .search-wrap {
          position: relative;
          margin-bottom: 40px;
        }
        .search-input {
          width: 100%;
          background: var(--panel);
          border: 1px solid var(--panel-border);
          border-radius: 10px;
          padding: 13px 46px 13px 16px;
          color: var(--text);
          font-family: 'IBM Plex Mono', monospace;
          font-size: 13.5px;
          transition: border-color 0.2s ease, background 0.2s ease;
        }
        .search-input::placeholder { color: var(--text-faint); }
        .search-input:focus { border-color: var(--panel-hover-border); background: var(--bg-2); outline: none; }
        .search-icon { position: absolute; right: 44px; top: 50%; transform: translateY(-50%); color: var(--text-faint); pointer-events: none; }
        .search-hint {
          position: absolute; right: 14px; top: 50%; transform: translateY(-50%);
          font-family: 'IBM Plex Mono', monospace; font-size: 11px; color: var(--text-faint);
          border: 1px solid var(--panel-border); border-radius: 5px; padding: 2px 6px;
          pointer-events: none;
        }

        .section { margin-bottom: 38px; }
        .section-head {
          display: flex;
          align-items: center;
          gap: 8px;
          margin-bottom: 14px;
          color: var(--text-muted);
        }
        .section-head .count-badge {
          font-family: 'IBM Plex Mono', monospace;
          font-size: 11px;
          color: var(--text-faint);
        }
        .section-title {
          font-family: 'IBM Plex Mono', monospace;
          font-size: 12px;
          letter-spacing: 0.02em;
          color: var(--text-muted);
        }
        .section-line {
          flex: 1;
          min-width: 24px;
          height: 1px;
          background: var(--panel-border);
        }

        .containers-btn {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          font-family: 'IBM Plex Mono', monospace;
          font-size: 11px;
          color: var(--text-muted);
          background: var(--panel);
          border: 1px solid var(--panel-border);
          border-radius: 6px;
          padding: 3px 7px;
          cursor: pointer;
          transition: border-color 0.2s ease, color 0.2s ease;
        }
        .containers-btn:hover { color: var(--text); border-color: var(--panel-hover-border); }
        .containers-btn:focus-visible { outline: 2px solid var(--online); outline-offset: 2px; }

        .grid {
          display: grid;
          grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
          gap: 14px;
        }

        .app-card {
          position: relative;
          display: flex;
          flex-direction: column;
          gap: 14px;
          background: var(--panel);
          border: 1px solid var(--panel-border);
          border-radius: 12px;
          padding: 18px 18px 16px;
          text-decoration: none;
          color: var(--text);
          backdrop-filter: blur(14px);
          overflow: hidden;
          transition: transform 0.22s ease, border-color 0.22s ease, box-shadow 0.22s ease;
        }
        .app-card::before {
          content: "";
          position: absolute;
          left: 0; top: 0; bottom: 0;
          width: 3px;
          background: var(--accent);
          opacity: 0.7;
        }
        .app-card:hover, .app-card:focus-visible {
          transform: translateY(-3px);
          border-color: var(--panel-hover-border);
          box-shadow: var(--shadow), 0 0 0 1px var(--accent-glow) inset;
        }
        .rincon-root.reduce-motion .app-card { transition: none; }
        .rincon-root.reduce-motion .app-card:hover { transform: none; }

        .app-card-top {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
        }
        .app-icon-fallback {
          width: 30px; height: 30px;
          border-radius: 7px;
          display: flex; align-items: center; justify-content: center;
        }
        .status-dot {
          width: 7px; height: 7px;
          border-radius: 50%;
          background: var(--online);
          margin-top: 4px;
          box-shadow: 0 0 0 3px rgba(52,211,153,0.15);
        }
        .status-dot.offline {
          background: #f87171;
          box-shadow: 0 0 0 3px rgba(248,113,113,0.15);
        }
        .status-dot.checking {
          background: var(--text-faint);
          box-shadow: 0 0 0 3px rgba(120,120,120,0.12);
        }
        .status-dot.unknown {
          background: #fbbf24;
          box-shadow: 0 0 0 3px rgba(251,191,36,0.15);
        }
        .rincon-root:not(.reduce-motion) .status-dot.online,
        .rincon-root:not(.reduce-motion) .status-dot.checking { animation: pulse 2.6s ease-in-out infinite; }
        @keyframes pulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.45; }
        }

        .app-name { font-size: 15px; font-weight: 600; margin: 0; }
        .app-desc { font-size: 12.5px; color: var(--text-muted); margin: 0; line-height: 1.4; }
        .app-domain {
          font-family: 'IBM Plex Mono', monospace;
          font-size: 11px;
          color: var(--text-faint);
          display: flex;
          align-items: center;
          gap: 5px;
          margin-top: auto;
        }

        .fav-btn {
          background: none; border: none; cursor: pointer;
          color: var(--text-faint);
          display: flex; align-items: center; justify-content: center;
          padding: 2px;
          transition: color 0.2s ease, transform 0.15s ease;
        }
        .fav-btn:hover { color: #fbbf24; transform: scale(1.12); }
        .fav-btn.active { color: #fbbf24; }

        .empty-state {
          padding: 30px 4px;
          color: var(--text-muted);
          font-size: 13.5px;
          font-family: 'IBM Plex Mono', monospace;
        }

        .footer {
          margin-top: 20px;
          font-family: 'IBM Plex Mono', monospace;
          font-size: 11.5px;
          color: var(--text-faint);
          display: flex;
          justify-content: space-between;
        }

        /* --- logado: modo edição, diálogos e terminal --- */
        .theme-btn.active { color: var(--online); border-color: var(--online); }
        .edit-hint {
          font-family: 'IBM Plex Mono', monospace;
          font-size: 12px;
          color: var(--text-muted);
          margin: -24px 0 30px;
          line-height: 1.7;
        }
        .edit-hint svg { vertical-align: -2px; }
        .add-card {
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 8px;
          min-height: 132px;
          border: 1px dashed var(--panel-border);
          border-radius: 12px;
          background: none;
          color: var(--text-faint);
          font-family: 'IBM Plex Mono', monospace;
          font-size: 12px;
          cursor: pointer;
          transition: border-color 0.2s ease, color 0.2s ease;
        }
        .add-card:hover { color: var(--text); border-color: var(--panel-hover-border); }
        .add-card:focus-visible, .btn:focus-visible, .icon-picker button:focus-visible {
          outline: 2px solid var(--online);
          outline-offset: 2px;
        }

        .overlay {
          position: fixed;
          inset: 0;
          z-index: 50;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 16px;
          background: rgba(0,0,0,0.55);
          backdrop-filter: blur(4px);
        }
        .dialog {
          width: 100%;
          max-width: 440px;
          max-height: 100%;
          overflow-y: auto;
          background: var(--bg);
          border: 1px solid var(--panel-border);
          border-radius: 12px;
          padding: 16px 18px 18px;
          box-shadow: var(--shadow);
        }
        .dialog-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 14px; }
        .form { display: flex; flex-direction: column; gap: 12px; }
        .field { display: flex; flex-direction: column; gap: 5px; flex: 1; min-width: 0; }
        .field > span { font-family: 'IBM Plex Mono', monospace; font-size: 11px; color: var(--text-faint); }
        .field .search-input { padding: 9px 12px; }
        .field-row { display: flex; gap: 12px; }
        .color-field { flex: 0 0 auto; }
        .color-field input {
          width: 52px; height: 37px;
          padding: 3px;
          border: 1px solid var(--panel-border);
          border-radius: 10px;
          background: var(--panel);
          cursor: pointer;
        }
        .icon-picker { display: grid; grid-template-columns: repeat(auto-fill, minmax(34px, 1fr)); gap: 6px; }
        .icon-picker button {
          height: 34px;
          display: flex; align-items: center; justify-content: center;
          border: 1px solid var(--panel-border);
          border-radius: 7px;
          background: var(--panel);
          color: var(--text-muted);
          cursor: pointer;
        }
        .icon-picker button.active { color: var(--online); border-color: var(--online); }
        .form-error { margin: 0; font-size: 12.5px; color: #f87171; }
        .form-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 4px; }
        .btn {
          display: inline-flex; align-items: center; gap: 6px;
          font-family: 'IBM Plex Mono', monospace;
          font-size: 12.5px;
          padding: 8px 14px;
          border-radius: 8px;
          border: 1px solid var(--panel-border);
          background: var(--panel);
          color: var(--text);
          cursor: pointer;
        }
        .btn:disabled { opacity: 0.5; cursor: default; }
        .btn.primary { background: var(--online); border-color: var(--online); color: #06281c; font-weight: 500; }
        .btn.danger { color: #f87171; margin-right: auto; }

        .term-panel {
          width: 100%;
          max-width: 1100px;
          height: min(80vh, 720px);
          display: flex;
          flex-direction: column;
          background: #090c10;
          border: 1px solid rgba(255,255,255,0.12);
          border-radius: 12px;
          overflow: hidden;
          box-shadow: var(--shadow);
        }
        .term-head {
          display: flex; align-items: center; justify-content: space-between;
          padding: 8px 10px 8px 14px;
          font-family: 'IBM Plex Mono', monospace;
          font-size: 13px;
          color: #edeff4;
          border-bottom: 1px solid rgba(255,255,255,0.08);
        }
        .term-head .prompt { color: inherit; }
        .term-box { flex: 1; min-height: 0; padding: 8px 4px 4px 10px; }

        .notice {
          position: fixed;
          left: 50%; bottom: 22px;
          transform: translateX(-50%);
          z-index: 60;
          max-width: calc(100% - 32px);
          padding: 10px 14px;
          border-radius: 9px;
          border: 1px solid rgba(248,113,113,0.4);
          background: var(--bg);
          color: #f87171;
          font-family: 'IBM Plex Mono', monospace;
          font-size: 12.5px;
          box-shadow: var(--shadow);
        }

        @media (max-width: 640px) {
          .rincon-root { padding: 36px 18px 30px; }
          .greeting { font-size: 25px; }
          .grid { grid-template-columns: 1fr; }
        }
      `}</style>

      {me.admin ? (
        <div className="casa-shell">
          <header className="casa-top">
            <nav className="casa-nav" aria-label="Páginas">
              {VIEWS.map(({ id, label, icon: Icon }) => (
                <a
                  key={id}
                  href={id === "inicio" ? "#/" : `#/${id}`}
                  className={route.view === id ? "active" : ""}
                  aria-current={route.view === id ? "page" : undefined}
                >
                  <Icon size={16} aria-hidden="true" />{label}
                </a>
              ))}
            </nav>
            <div className="casa-actions">
              {route.view === "inicio" && (
                <button
                  className={`theme-btn ${editing ? "active" : ""}`}
                  onClick={() => setEditing((v) => !v)}
                  aria-pressed={editing}
                  aria-label={editing ? "Sair do modo edição" : "Editar links"}
                  title={editing ? "Sair do modo edição" : "Editar links"}
                >
                  <Pencil size={15} />
                </button>
              )}
              {themeButton}
              <button className="theme-btn" onClick={logout} aria-label="Sair" title="Sair">
                <LogOut size={15} />
              </button>
            </div>
          </header>

          {data.offline && <p className="offline-note warn-text">Sem contato com o checador: os números abaixo podem estar velhos.</p>}

          <Suspense fallback={null}>
            {route.view === "inicio" && (
              <div className="casa-home">
                <aside>
                  <HomeWidgets
                    machines={machines}
                    data={data}
                    now={now}
                    greeting={greeting(now.getHours())}
                    summary={`${onlineCount} de ${visibleApps.length} serviços no ar.`}
                  />
                </aside>
                <main>{apps}</main>
              </div>
            )}
            {route.view === "servidores" && <ServersPage machines={machines} data={data} onTerminal={setTerminal} />}
            {route.view === "armazenamento" && (
              <StoragePage machines={machines} data={data} selected={route.selected} onScan={data.startScan} />
            )}
          </Suspense>
        </div>
      ) : (
        <div className={`rincon-shell ${loaded ? "in" : ""}`}>
          <div className="topbar">
            <span className="prompt">menuapp@rincon<span className="caret">:~$</span></span>
            <div className="topbar-right">
              <span className="clock">{timeStr}</span>
              <button className="theme-btn" onClick={() => setDialog({ type: "login" })} aria-label="Entrar" title="Entrar">
                <LogIn size={15} />
              </button>
              {themeButton}
            </div>
          </div>

          <h1 className="greeting">{greeting(now.getHours())}</h1>
          <p className="greeting-sub">
            <span className="count">{onlineCount}</span>/{visibleApps.length} sites no ar
          </p>

          {apps}

          <div className="footer">
            <span>Rincon · Painel Pessoal</span>
            <span>{now.getFullYear()}</span>
          </div>
        </div>
      )}

      {dialog?.type === "login" && (
        <LoginDialog
          totp={me.totp}
          onClose={() => setDialog(null)}
          onLoggedIn={() => {
            setDialog(null);
            loadSession();
          }}
        />
      )}
      {dialog?.type === "app" && (
        <AppDialog
          groups={groups}
          groupId={dialog.groupId}
          app={dialog.app}
          onSave={saveApp}
          onDelete={() => deleteApp(dialog.app)}
          onClose={() => setDialog(null)}
        />
      )}
      {terminal && (
        <Suspense fallback={null}>
          <TerminalPanel
            machine={terminal}
            label={groups.find((g) => g.id === terminal)?.label ?? terminal}
            onClose={() => setTerminal(null)}
          />
        </Suspense>
      )}
      {notice && <div className="notice" role="status">{notice}</div>}
    </div>
  );
}
