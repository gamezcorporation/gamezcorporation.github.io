// Chekash Web · Panel Administrativo Avanzado (/admin/)
// Protegido por RPCs admin en Supabase (raw_app_meta_data.role = 'admin').
// Renderizado 100% vía DOM APIs (sin innerHTML) para evitar XSS con datos de usuarios.
import { getStoredSession, rpc, signIn, signOut } from "./supabase-client.js";

const $ = (id) => document.getElementById(id);

const BASE_TITLE = "Chekash Admin — Verificación de pagos";
const AUTO_REFRESH_MS = 30_000;

const VE_BANKS = {
  "0102": "Banco de Venezuela",
  "0104": "Venezolano de Crédito",
  "0105": "Banco Mercantil",
  "0108": "Banco Provincial",
  "0114": "Bancaribe",
  "0115": "Banco Exterior",
  "0128": "Banco Caroní",
  "0134": "Banesco",
  "0137": "Sofitasa",
  "0138": "Banco Plaza",
  "0151": "BFC Banco Fondo Común",
  "0156": "100% Banco",
  "0157": "DelSur",
  "0163": "Banco del Tesoro",
  "0166": "Banco Agrícola",
  "0168": "Bancrecer",
  "0169": "Mi Banco",
  "0171": "Banco Activo",
  "0172": "Bancamiga",
  "0173": "Banco Internacional de Desarrollo",
  "0174": "Banplus",
  "0175": "Banco Digital de los Trabajadores",
  "0177": "BANFANB",
  "0191": "BNC Banco Nacional de Crédito",
};

const state = {
  signedIn: false,
  section: "requests", // requests | users | config | analytics
  statusFilter: "pending", // pending | approved | rejected | all
  methodFilter: "all", // all | pago_movil | binance
  searchQuery: "",
  requests: [],
  filteredRequests: [],
  globalStats: null, // poblado por admin_dashboard_stats() si SQL 025 existe
  entitlements: [],
  entFilter: "active", // active | expired | all
  lastLookupEmail: "",
  configLoaded: false,
  entitlementsLoaded: false,
  analyticsDays: 30,
  analyticsData: null,
  analyticsLoaded: false,
  autoRefresh: false,
  autoTimer: null,
  toastTimer: null,
  deleteModal: {
    active: false,
    busy: false,
    target: null,
    triggerEl: null,
  },
};

const NO_TRACK_KEY = "chk_no_track";

function isBrowserExcludedFromTracking() {
  try {
    return localStorage.getItem(NO_TRACK_KEY) === "1";
  } catch {
    return false;
  }
}

function setBrowserTrackingExcluded(excluded) {
  try {
    localStorage.setItem(NO_TRACK_KEY, excluded ? "1" : "0");
  } catch {
    // localStorage no disponible
  }
  renderTrackingExclusionUI();
}

function ensureAdminExcludedOnSignIn({ force = false } = {}) {
  try {
    const current = localStorage.getItem(NO_TRACK_KEY);
    if (force || current === null) {
      localStorage.setItem(NO_TRACK_KEY, "1");
    }
  } catch {
    // localStorage no disponible
  }
  renderTrackingExclusionUI();
}

function renderTrackingExclusionUI() {
  const pill = $("an-track-pill");
  const status = $("an-track-status");
  const toggle = $("an-track-toggle");
  if (!pill || !status || !toggle) return;
  const excluded = isBrowserExcludedFromTracking();
  pill.classList.toggle("is-testing", !excluded);
  status.textContent = excluded
    ? "Este navegador: excluido del rastreo"
    : "Este navegador: rastreando (modo pruebas)";
  toggle.textContent = excluded ? "Activar pruebas" : "Excluir navegador";
}

// ---------------------------------------------------------------------------
// Utilidades de formato, UI y seguridad
// ---------------------------------------------------------------------------
function clearEl(el) {
  while (el && el.firstChild) el.removeChild(el.firstChild);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function showAlert(msg, type = "error") {
  const box = $("admin-alert");
  if (!msg) {
    box.hidden = true;
    box.textContent = "";
    return;
  }
  box.className = `alert alert-${type}`;
  box.textContent = msg;
  box.hidden = false;
}

function showToast(msg) {
  const toast = $("admin-toast");
  if (!toast) return;
  toast.textContent = msg;
  toast.hidden = false;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 2400);
}

function fmtMoney(n, decimals = 2) {
  const num = Number(n);
  if (!Number.isFinite(num)) return "0,00";
  return num.toLocaleString("es-VE", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function fmtDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? "—"
    : d.toLocaleString("es-VE", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
}

function fmtRelativeTime(iso) {
  if (!iso) return "";
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "";
  const mins = Math.floor(ms / 60_000);
  if (mins < 1) return "hace instantes";
  if (mins < 60) return `hace ${mins} min`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `hace ${hrs} h`;
  const days = Math.floor(hrs / 24);
  return `hace ${days} d`;
}

function fmtBank(code) {
  if (!code) return "—";
  const name = VE_BANKS[code];
  return name ? `${code} · ${name}` : code;
}

function fmtStatusLabel(status) {
  if (status === "approved") return "Aprobada";
  if (status === "rejected") return "Rechazada";
  return "Pendiente";
}

function isMissingRpcError(err) {
  const code = String(err?.data?.code || "");
  const msg = String(err?.message || "").toLowerCase();
  return (
    err?.status === 404 ||
    code === "PGRST202" ||
    msg.includes("could not find the function") ||
    msg.includes("does not exist")
  );
}

function friendlyError(err, fallback = "No pudimos completar la operación.") {
  const msg = String(err?.message || "").trim();
  const lower = msg.toLowerCase();
  if (lower.includes("failed to fetch") || lower.includes("networkerror")) {
    return "No pudimos conectar con Supabase. Revisa tu conexión a internet e inténtalo de nuevo.";
  }
  return msg || fallback;
}

function isAuthDeniedError(err) {
  const msg = String(err?.message || "").toLowerCase();
  return (
    err?.status === 401 ||
    err?.status === 403 ||
    msg.includes("administrador") ||
    msg.includes("forbidden")
  );
}

async function copyText(text, label = "Dato") {
  const val = String(text || "").trim();
  if (!val) return;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(val);
    } else {
      const ta = document.createElement("textarea");
      ta.value = val;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
    showToast(`${label} copiado`);
  } catch {
    showToast("No se pudo copiar al portapapeles");
  }
}

function updateSyncClock() {
  const pill = $("admin-last-sync");
  if (!pill) return;
  const now = new Date();
  pill.textContent = `Sinc. ${now.toLocaleTimeString("es-VE", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`;
  pill.hidden = !state.signedIn;
}

function kvRow(label, value, extraClass = "") {
  const row = el("div", `kv-item${extraClass ? ` ${extraClass}` : ""}`);
  row.appendChild(el("span", "", label));
  row.appendChild(el("span", "mono", value));
  return row;
}

// ---------------------------------------------------------------------------
// Modal de confirmación para eliminar registros (requiere escribir "delete")
// ---------------------------------------------------------------------------
function makeDeleteButton(ariaLabel, onClick) {
  const btn = el("button", "adm-delete-x", "×");
  btn.type = "button";
  btn.setAttribute("aria-label", ariaLabel);
  btn.title = ariaLabel;
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick(btn);
  });
  return btn;
}

function setDeleteModalError(msg) {
  const errEl = $("adm-del-error");
  if (!errEl) return;
  if (!msg) {
    errEl.hidden = true;
    errEl.textContent = "";
    return;
  }
  errEl.textContent = msg;
  errEl.hidden = false;
}

function openDeleteModal({ title, description, rows = [], note = "", confirmLabel = "Eliminar registro", onConfirm, triggerEl = null }) {
  const modal = $("admin-delete-modal");
  const titleEl = $("adm-del-title");
  const descEl = $("adm-del-desc");
  const summaryEl = $("adm-del-summary");
  const noteEl = $("adm-del-note");
  const inputEl = $("adm-del-input");
  const confirmBtn = $("adm-del-confirm");
  const cancelBtn = $("adm-del-cancel");
  const closeBtn = $("adm-del-close");
  if (!modal || !inputEl || !confirmBtn) return;

  state.deleteModal = {
    active: true,
    busy: false,
    target: { onConfirm, confirmLabel },
    triggerEl,
  };

  titleEl.textContent = title || "Eliminar registro";
  descEl.textContent = description || "Esta acción eliminará el registro de forma permanente.";

  clearEl(summaryEl);
  rows.forEach(([label, value]) => {
    summaryEl.appendChild(kvRow(label, value));
  });
  summaryEl.hidden = rows.length === 0;

  if (note) {
    noteEl.textContent = note;
    noteEl.hidden = false;
  } else {
    noteEl.textContent = "";
    noteEl.hidden = true;
  }

  inputEl.value = "";
  inputEl.disabled = false;
  confirmBtn.textContent = confirmLabel;
  confirmBtn.disabled = true;
  cancelBtn.disabled = false;
  closeBtn.disabled = false;
  setDeleteModalError("");

  modal.hidden = false;
  requestAnimationFrame(() => inputEl.focus());
}

function closeDeleteModal({ force = false } = {}) {
  const modal = $("admin-delete-modal");
  if (!modal || modal.hidden) return;
  if (state.deleteModal.busy && !force) return;

  const trigger = state.deleteModal.triggerEl;
  modal.hidden = true;
  state.deleteModal = {
    active: false,
    busy: false,
    target: null,
    triggerEl: null,
  };
  setDeleteModalError("");

  if (trigger && document.body.contains(trigger)) {
    trigger.focus();
  }
}

function openDeleteRequestModal(r, triggerEl) {
  const planLabel = r.plan_type === "yearly" ? "Anual 365d" : "Mensual 30d";
  const methodLabel = r.payment_method === "binance" ? "Binance Pay" : "Pago Móvil";
  const reportedLabel =
    r.payment_method === "pago_movil"
      ? `Bs. ${fmtMoney(r.reported_amount)}`
      : `${fmtMoney(r.reported_amount)} USDT`;

  const note =
    r.status === "approved"
      ? "Nota: este pago ya fue aprobado. Borrarlo lo elimina del historial y de los ingresos; si también deseas borrar la suscripción de prueba, hazlo en «Usuarios Premium»."
      : "";

  openDeleteModal({
    title: "Eliminar solicitud de pago",
    description: "Se eliminará este registro de forma permanente de Supabase. Úsalo para limpiar pruebas o simulacros.",
    rows: [
      ["Correo", r.user_email || "—"],
      ["Referencia", r.reference_raw || "—"],
      ["Plan / Método", `${planLabel} · ${methodLabel}`],
      ["Monto", `$${fmtMoney(r.amount_usd)} · Rep. ${reportedLabel}`],
      ["Estado", fmtStatusLabel(r.status)],
      ["Fecha", fmtDate(r.created_at)],
    ],
    note,
    confirmLabel: "Eliminar solicitud",
    triggerEl,
    onConfirm: async (confirmWord) => {
      await rpc("admin_delete_payment_request", {
        p_request_id: r.id,
        p_confirm: confirmWord,
      });
      closeDeleteModal({ force: true });
      state.analyticsLoaded = false;
      showAlert(`Registro eliminado (${r.user_email || "sin correo"} · Ref. ${r.reference_raw || "—"}).`, "ok");
      showToast("Registro eliminado");
      const tasks = [loadRequests({ silent: true })];
      if (state.lastLookupEmail) {
        tasks.push(lookupUser(state.lastLookupEmail, { keepAlert: true }));
      }
      await Promise.all(tasks);
    },
  });
}

function openDeleteEntitlementModal(item, triggerEl) {
  const planText = item.plan_type === "yearly" ? "Anual (365d)" : "Mensual (30d)";
  const srcText = item.source === "manual_admin" ? "Manual admin" : "Pago Web";
  const statusText = item.is_active
    ? `Activo (${item.days_left} ${Number(item.days_left) === 1 ? "día" : "días"})`
    : "Vencido";

  openDeleteModal({
    title: "Eliminar suscripción web",
    description: "Se eliminará este registro de suscripción de «Usuarios Premium». Úsalo para limpiar pruebas o simulacros.",
    rows: [
      ["Correo", item.user_email || "—"],
      ["Plan / Origen", `${planText} · ${srcText}`],
      ["Estado", statusText],
      ["Vigente hasta", fmtDate(item.premium_until)],
    ],
    note: "Solo elimina el registro de suscripción web (revoca el acceso Premium web si estaba activo). No borra la cuenta del usuario ni su historial de solicitudes.",
    confirmLabel: "Eliminar suscripción",
    triggerEl,
    onConfirm: async (confirmWord) => {
      await rpc("admin_delete_user_entitlement", {
        p_user_id: item.user_id,
        p_confirm: confirmWord,
      });
      closeDeleteModal({ force: true });
      showAlert(`Suscripción web eliminada para ${item.user_email || item.user_id}.`, "ok");
      showToast("Suscripción eliminada");
      const tasks = [loadEntitlements(), fetchGlobalStatsSafe()];
      if (
        state.lastLookupEmail &&
        item.user_email &&
        state.lastLookupEmail.trim().toLowerCase() === item.user_email.trim().toLowerCase()
      ) {
        tasks.push(lookupUser(state.lastLookupEmail, { keepAlert: true }));
      }
      await Promise.all(tasks);
      renderKpis();
    },
  });
}

// ---------------------------------------------------------------------------
// Semáforo automático de diferencia de monto
// ---------------------------------------------------------------------------
function evaluateAmountDelta(r) {
  const reported = Number(r.reported_amount);
  if (r.payment_method === "pago_movil") {
    const expected = Number(r.expected_amount_ves);
    if (!Number.isFinite(expected) || expected <= 0 || !Number.isFinite(reported)) {
      return null;
    }
    const diff = reported - expected;
    const tol = Math.max(1, expected * 0.01);
    if (Math.abs(diff) <= tol) {
      return { tone: "ok", text: "Monto exacto" };
    }
    const sign = diff > 0 ? "+" : "-";
    const tone = diff < -tol ? "bad" : "warn";
    return { tone, text: `${sign}Bs. ${fmtMoney(Math.abs(diff))}` };
  }
  const expectedUsd = Number(r.amount_usd);
  if (!Number.isFinite(expectedUsd) || expectedUsd <= 0 || !Number.isFinite(reported)) {
    return null;
  }
  const diff = reported - expectedUsd;
  if (Math.abs(diff) <= 0.05) {
    return { tone: "ok", text: "Monto exacto" };
  }
  const sign = diff > 0 ? "+" : "-";
  const tone = diff < -0.05 ? "bad" : "warn";
  return { tone, text: `${sign}$${fmtMoney(Math.abs(diff))} USDT` };
}

function buildCustomerMailto(r) {
  const email = String(r.user_email || "").trim();
  if (!email) return null;
  const planName = r.plan_type === "yearly" ? "Anual (365 días)" : "Mensual (30 días)";
  const subject =
    r.status === "rejected"
      ? `Chekash Premium — Revisión de tu pago (Ref. ${r.reference_raw})`
      : `Chekash Premium — Consulta sobre tu comprobante (Ref. ${r.reference_raw})`;
  const body = [
    "Hola,",
    "",
    `Te escribimos desde el equipo de Chekash respecto a tu solicitud del plan ${planName} con referencia ${r.reference_raw}.`,
    "",
    "¿Podrías confirmarnos los datos del comprobante o enviarnos una captura respondiendo a este correo?",
    "",
    "Gracias,",
    "Soporte Chekash (appchekash@gmail.com)",
  ].join("\n");
  return `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

// ---------------------------------------------------------------------------
// Estado de sesión y navegación entre módulos
// ---------------------------------------------------------------------------
function setSignedInUI(signedIn) {
  state.signedIn = signedIn;
  $("admin-login-card").hidden = signedIn;
  $("admin-panel").hidden = !signedIn;
  $("admin-refresh").hidden = !signedIn;
  $("admin-logout").hidden = !signedIn;
  $("admin-autorefresh").hidden = !signedIn;
  $("admin-last-sync").hidden = !signedIn;
  if (!signedIn) {
    setAutoRefresh(false);
    document.title = BASE_TITLE;
  }
}

function setActiveSection(section) {
  state.section = section;
  document.querySelectorAll("[data-section]").forEach((btn) => {
    btn.setAttribute("aria-selected", btn.dataset.section === section ? "true" : "false");
  });
  $("section-requests").hidden = section !== "requests";
  $("section-users").hidden = section !== "users";
  $("section-config").hidden = section !== "config";
  const analyticsSec = $("section-analytics");
  if (analyticsSec) analyticsSec.hidden = section !== "analytics";

  if (section === "users" && !state.entitlementsLoaded) {
    loadEntitlements();
  } else if (section === "config" && !state.configLoaded) {
    loadConfig();
  } else if (section === "analytics") {
    renderTrackingExclusionUI();
    if (!state.analyticsLoaded) loadAnalytics();
  }
}

function setAutoRefresh(enabled) {
  state.autoRefresh = Boolean(enabled);
  const btn = $("admin-autorefresh");
  if (btn) {
    btn.setAttribute("aria-pressed", state.autoRefresh ? "true" : "false");
    btn.textContent = state.autoRefresh ? "Auto 30s: On" : "Auto 30s: Off";
    btn.classList.toggle("btn-autorefresh-on", state.autoRefresh);
  }
  clearInterval(state.autoTimer);
  state.autoTimer = null;
  if (state.autoRefresh && state.signedIn) {
    state.autoTimer = setInterval(() => {
      if (document.visibilityState !== "visible" || !state.signedIn) return;
      if (state.section === "requests") {
        loadRequests({ silent: true });
      }
    }, AUTO_REFRESH_MS);
  }
}

// ---------------------------------------------------------------------------
// KPIs (globales con SQL 025 o fallback inmediato sobre filas cargadas)
// ---------------------------------------------------------------------------
function renderKpis() {
  const stats = state.globalStats;
  const pendingCard = $("kpi-card-pending");
  const navPill = $("nav-pending-badge");

  let pendingCount = 0;
  let approvedCount = 0;
  let usdTotal = 0;
  let vesTotal = 0;

  if (stats) {
    pendingCount = Number(stats.pending_count || 0);
    approvedCount = Number(stats.approved_count || 0);
    usdTotal = Number(stats.approved_usd_total || 0);
    vesTotal = Number(stats.approved_ves_total || 0);

    $("kpi-pending").textContent = String(pendingCount);
    $("kpi-pending-sub").textContent = pendingCount === 1 ? "1 pago esperando revisión" : "Pagos esperando revisión";

    $("kpi-approved").textContent = String(approvedCount);
    $("kpi-approved-sub").textContent = `${Number(stats.active_premium_users || 0)} Premium activos`;

    $("kpi-usd").textContent = `$${fmtMoney(usdTotal)}`;
    $("kpi-usd-sub").textContent = `$${fmtMoney(stats.approved_usd_30d || 0)} últimos 30 días`;

    $("kpi-ves-label").textContent = "Pago Móvil Bs.";
    $("kpi-ves").textContent = `Bs. ${fmtMoney(vesTotal)}`;
    const exp7 = Number(stats.expiring_7d_users || 0);
    $("kpi-ves-sub").textContent = exp7 > 0 ? `${exp7} vencen en ≤ 7 días` : "Total aprobado en Bs.";
  } else {
    // Fallback local (Bloque 1 sin SQL 025 todavía)
    const rows = state.requests;
    pendingCount = rows.filter((r) => r.status === "pending").length;
    const approvedRows = rows.filter((r) => r.status === "approved");
    approvedCount = approvedRows.length;
    usdTotal = approvedRows.reduce((acc, r) => acc + Number(r.amount_usd || 0), 0);
    vesTotal = approvedRows
      .filter((r) => r.payment_method === "pago_movil")
      .reduce((acc, r) => acc + Number(r.reported_amount || 0), 0);

    $("kpi-pending").textContent = state.statusFilter === "pending" || state.statusFilter === "all" ? String(pendingCount) : "—";
    $("kpi-pending-sub").textContent = "En filtro actual";

    $("kpi-approved").textContent = state.statusFilter === "approved" || state.statusFilter === "all" ? String(approvedCount) : "—";
    $("kpi-approved-sub").textContent = "En filtro actual";

    $("kpi-usd").textContent = state.statusFilter === "approved" || state.statusFilter === "all" ? `$${fmtMoney(usdTotal)}` : "—";
    $("kpi-usd-sub").textContent = "Aprobado en vista";

    $("kpi-ves-label").textContent = "Pago Móvil Bs.";
    $("kpi-ves").textContent = state.statusFilter === "approved" || state.statusFilter === "all" ? `Bs. ${fmtMoney(vesTotal)}` : "—";
    $("kpi-ves-sub").textContent = "Aprobado en vista";
  }

  pendingCard.classList.toggle("has-pending", pendingCount > 0);
  if (pendingCount > 0) {
    navPill.textContent = String(pendingCount);
    navPill.hidden = false;
    document.title = `(${pendingCount}) ${BASE_TITLE}`;
  } else {
    navPill.hidden = true;
    document.title = BASE_TITLE;
  }
}

async function fetchGlobalStatsSafe() {
  try {
    const data = await rpc("admin_dashboard_stats", {});
    if (data && typeof data === "object") {
      state.globalStats = data;
    }
  } catch (err) {
    if (isMissingRpcError(err)) {
      state.globalStats = null;
    }
  }
}

// ---------------------------------------------------------------------------
// MÓDULO 1: Solicitudes de pago (carga, búsqueda, filtros, acciones y CSV)
// ---------------------------------------------------------------------------
function applyRequestFilters() {
  const q = state.searchQuery.trim().toLowerCase();
  const method = state.methodFilter;

  state.filteredRequests = state.requests.filter((r) => {
    if (method !== "all" && r.payment_method !== method) return false;
    if (!q) return true;
    const bankName = VE_BANKS[r.sender_bank_code] || "";
    const haystack = [
      r.user_email,
      r.reference_raw,
      r.reference_norm,
      r.sender_phone,
      r.sender_bank_code,
      bankName,
      r.sender_binance_id,
      r.plan_type,
      r.status,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return haystack.includes(q);
  });

  renderRequestList();
}

function renderRequestList() {
  const list = $("admin-list");
  const countEl = $("adm-result-count");
  const exportBtn = $("adm-export-csv");
  clearEl(list);

  const total = state.requests.length;
  const shown = state.filteredRequests.length;
  countEl.textContent =
    shown === total
      ? `${shown} ${shown === 1 ? "solicitud" : "solicitudes"}`
      : `Mostrando ${shown} de ${total}`;
  exportBtn.disabled = shown === 0;

  if (shown === 0) {
    const empty = el("div", "card adm-empty");
    empty.textContent =
      total === 0
        ? "No hay solicitudes en este filtro."
        : "Ninguna solicitud coincide con tu búsqueda o método seleccionado.";
    list.appendChild(empty);
    return;
  }

  state.filteredRequests.forEach((r) => {
    const card = el("article", `admin-req${r.status === "pending" ? " is-pending" : ""}`);

    // Cabecera
    const head = el("div", "admin-req-head");
    const ident = el("div", "adm-req-identity");
    ident.appendChild(el("strong", "adm-req-email", r.user_email || "—"));

    const meta = el("div", "adm-req-meta");
    const planLabel = r.plan_type === "yearly" ? "Anual 365d" : "Mensual 30d";
    meta.appendChild(el("span", "", `${planLabel} · $${fmtMoney(r.amount_usd)}`));
    meta.appendChild(el("span", "", "•"));
    meta.appendChild(el("span", "", r.payment_method === "binance" ? "Binance Pay" : "Pago Móvil"));
    const rel = fmtRelativeTime(r.created_at);
    if (rel) {
      meta.appendChild(el("span", "", "•"));
      meta.appendChild(el("span", "", rel));
    }
    ident.appendChild(meta);

    const badges = el("div", "adm-req-badges");
    const delta = evaluateAmountDelta(r);
    if (delta) {
      badges.appendChild(el("span", `adm-delta adm-delta-${delta.tone} mono`, delta.text));
    }
    const statusBadgeClass =
      r.status === "approved"
        ? "badge badge-lime"
        : r.status === "rejected"
          ? "badge badge-alert"
          : "badge badge-amber";
    badges.appendChild(el("span", statusBadgeClass, fmtStatusLabel(r.status)));
    badges.appendChild(
      makeDeleteButton(`Eliminar solicitud de ${r.user_email || r.reference_raw || "este registro"}`, (btn) =>
        openDeleteRequestModal(r, btn)
      )
    );

    head.appendChild(ident);
    head.appendChild(badges);
    card.appendChild(head);

    // Detalles clave-valor en grid 2 columnas
    const kvBox = el("div", "adm-kv-grid");
    if (r.payment_method === "pago_movil") {
      kvBox.appendChild(
        kvRow("Esperado / Reportado", `Bs. ${fmtMoney(r.expected_amount_ves)} / Bs. ${fmtMoney(r.reported_amount)}`)
      );
      kvBox.appendChild(kvRow("Tasa BCV aplicada", r.bcv_rate_applied ? `Bs. ${fmtMoney(r.bcv_rate_applied, 4)}` : "—"));
      kvBox.appendChild(kvRow("Banco emisor", fmtBank(r.sender_bank_code)));
      kvBox.appendChild(kvRow("Teléfono emisor", r.sender_phone || "—"));
    } else {
      kvBox.appendChild(kvRow("Esperado / Reportado", `$${fmtMoney(r.amount_usd)} / ${fmtMoney(r.reported_amount)} USDT`));
      kvBox.appendChild(kvRow("Emisor Binance", r.sender_binance_id || "—"));
    }
    kvBox.appendChild(kvRow("Referencia", r.reference_raw || "—"));
    kvBox.appendChild(kvRow("Fecha de envío", fmtDate(r.created_at)));
    if (r.granted_until) {
      kvBox.appendChild(kvRow("Premium vigente hasta", fmtDate(r.granted_until)));
    }
    if (r.reviewed_at) {
      kvBox.appendChild(kvRow("Revisado", fmtDate(r.reviewed_at)));
    }
    if (r.rejection_reason) {
      kvBox.appendChild(kvRow("Motivo rechazo", r.rejection_reason, "adm-kv-span"));
    }
    card.appendChild(kvBox);

    // Herramientas rápidas (copiar ref, copiar correo, mailto, inspeccionar usuario)
    const tools = el("div", "adm-req-tools");
    const btnCopyRef = el("button", "adm-tool-btn", "Copiar ref.");
    btnCopyRef.type = "button";
    btnCopyRef.addEventListener("click", () => copyText(r.reference_raw, "Referencia"));
    tools.appendChild(btnCopyRef);

    const btnCopyEmail = el("button", "adm-tool-btn", "Copiar correo");
    btnCopyEmail.type = "button";
    btnCopyEmail.addEventListener("click", () => copyText(r.user_email, "Correo"));
    tools.appendChild(btnCopyEmail);

    const mailHref = buildCustomerMailto(r);
    if (mailHref) {
      const linkMail = el("a", "adm-tool-btn", "Escribir al cliente");
      linkMail.href = mailHref;
      tools.appendChild(linkMail);
    }

    if (r.user_email) {
      const btnInspect = el("button", "adm-tool-btn", "Ver usuario");
      btnInspect.type = "button";
      btnInspect.addEventListener("click", () => {
        setActiveSection("users");
        $("lookup-email").value = r.user_email;
        lookupUser(r.user_email);
      });
      tools.appendChild(btnInspect);
    }
    card.appendChild(tools);

    // Acciones de aprobación / rechazo (solo pendientes)
    if (r.status === "pending") {
      const actions = el("div", "admin-req-actions");
      const daysLabel = r.plan_type === "yearly" ? "+365d" : "+30d";

      // Botón aprobar con confirmación en 2 pasos (evita clics accidentales)
      const btnApprove = el("button", "btn btn-lime btn-sm", `Aprobar (${daysLabel})`);
      btnApprove.type = "button";
      let confirmTimer = null;
      let awaitingConfirm = false;

      const resetApprove = () => {
        awaitingConfirm = false;
        clearTimeout(confirmTimer);
        btnApprove.classList.remove("btn-confirming");
        btnApprove.textContent = `Aprobar (${daysLabel})`;
      };

      btnApprove.addEventListener("click", async () => {
        if (!awaitingConfirm) {
          awaitingConfirm = true;
          btnApprove.classList.add("btn-confirming");
          btnApprove.textContent = `¿Confirmar (${daysLabel})?`;
          confirmTimer = setTimeout(resetApprove, 4500);
          return;
        }
        clearTimeout(confirmTimer);
        awaitingConfirm = false;
        btnApprove.disabled = true;
        btnApprove.classList.remove("btn-confirming");
        btnApprove.textContent = "Aprobando…";
        try {
          await rpc("admin_review_payment_request", {
            p_request_id: r.id,
            p_action: "approve",
            p_rejection_reason: null,
          });
          showAlert(`Pago de ${r.user_email} aprobado (${daysLabel} sumados).`, "ok");
          showToast(`Aprobado ${daysLabel}`);
          await loadRequests();
        } catch (err) {
          showAlert(friendlyError(err));
          btnApprove.disabled = false;
          resetApprove();
        }
      });

      const runReject = async (reason, triggerBtn) => {
        triggerBtn.disabled = true;
        try {
          await rpc("admin_review_payment_request", {
            p_request_id: r.id,
            p_action: "reject",
            p_rejection_reason: reason,
          });
          showAlert(`Pago de ${r.user_email} rechazado.`, "warn");
          showToast("Solicitud rechazada");
          await loadRequests();
        } catch (err) {
          showAlert(friendlyError(err));
          triggerBtn.disabled = false;
        }
      };

      const btnRejectRef = el("button", "btn btn-danger btn-sm", "Rechazar (Ref. no hallada)");
      btnRejectRef.type = "button";
      btnRejectRef.addEventListener("click", () =>
        runReject(
          "No encontramos esa referencia en nuestra cuenta. Verifica los dígitos e inténtalo de nuevo.",
          btnRejectRef
        )
      );

      const btnRejectAmt = el("button", "btn btn-outline btn-sm", "Rechazar (Monto inválido)");
      btnRejectAmt.type = "button";
      btnRejectAmt.addEventListener("click", () =>
        runReject("El monto recibido no coincide con el plan seleccionado.", btnRejectAmt)
      );

      const btnCustomToggle = el("button", "btn btn-outline btn-sm", "Otro motivo…");
      btnCustomToggle.type = "button";

      const rejectDrawer = el("div", "adm-reject-box");
      rejectDrawer.hidden = true;
      const rejectInput = el("input");
      rejectInput.type = "text";
      rejectInput.maxLength = 300;
      rejectInput.placeholder = "Escribe el motivo visible para el usuario (ej. Pago de fecha anterior)…";

      const drawerActions = el("div", "adm-reject-box-actions");
      const btnSendReject = el("button", "btn btn-danger btn-sm", "Confirmar rechazo");
      btnSendReject.type = "button";
      const btnCancelReject = el("button", "btn btn-outline btn-sm", "Cancelar");
      btnCancelReject.type = "button";

      btnSendReject.addEventListener("click", () => {
        const customReason = rejectInput.value.trim();
        if (customReason.length < 5) {
          showAlert("Escribe un motivo claro de al menos 5 caracteres.", "warn");
          rejectInput.focus();
          return;
        }
        runReject(customReason, btnSendReject);
      });
      btnCancelReject.addEventListener("click", () => {
        rejectDrawer.hidden = true;
      });
      btnCustomToggle.addEventListener("click", () => {
        rejectDrawer.hidden = !rejectDrawer.hidden;
        if (!rejectDrawer.hidden) rejectInput.focus();
      });

      drawerActions.appendChild(btnSendReject);
      drawerActions.appendChild(btnCancelReject);
      rejectDrawer.appendChild(rejectInput);
      rejectDrawer.appendChild(drawerActions);

      actions.appendChild(btnApprove);
      actions.appendChild(btnRejectRef);
      actions.appendChild(btnRejectAmt);
      actions.appendChild(btnCustomToggle);
      card.appendChild(actions);
      card.appendChild(rejectDrawer);
    }

    list.appendChild(card);
  });
}

async function loadRequests({ silent = false } = {}) {
  const list = $("admin-list");
  if (!silent) {
    showAlert("");
    clearEl(list);
    list.appendChild(el("div", "card adm-empty", "Cargando solicitudes…"));
  }
  try {
    const [rows] = await Promise.all([
      rpc("admin_list_payment_requests", {
        p_status: state.statusFilter,
        p_limit: 100,
      }),
      fetchGlobalStatsSafe(),
    ]);
    setSignedInUI(true);
    ensureAdminExcludedOnSignIn({ force: false });
    state.requests = Array.isArray(rows) ? rows : [];
    renderKpis();
    applyRequestFilters();
    updateSyncClock();
  } catch (err) {
    if (isAuthDeniedError(err)) {
      setSignedInUI(false);
    }
    showAlert(friendlyError(err, "No pudimos cargar las solicitudes."));
  }
}

// Exportación segura a CSV (UTF-8 BOM para Excel + mitigación de fórmulas)
function sanitizeCsvCell(val) {
  let str = val === null || val === undefined ? "" : String(val);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    str = `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function exportFilteredCsv() {
  if (!state.filteredRequests.length) return;
  const headers = [
    "Fecha",
    "Estado",
    "Correo",
    "Plan",
    "Metodo",
    "Monto_USD",
    "Tasa_BCV",
    "Esperado_Bs",
    "Reportado",
    "Referencia",
    "Banco_Codigo",
    "Banco_Nombre",
    "Telefono",
    "Binance_ID",
    "Dias_Otorgados",
    "Vigente_Hasta",
    "Motivo_Rechazo",
  ];
  const lines = [headers.join(",")];
  state.filteredRequests.forEach((r) => {
    const row = [
      r.created_at || "",
      r.status || "",
      r.user_email || "",
      r.plan_type || "",
      r.payment_method || "",
      r.amount_usd ?? "",
      r.bcv_rate_applied ?? "",
      r.expected_amount_ves ?? "",
      r.reported_amount ?? "",
      r.reference_raw || "",
      r.sender_bank_code || "",
      VE_BANKS[r.sender_bank_code] || "",
      r.sender_phone || "",
      r.sender_binance_id || "",
      r.granted_days ?? "",
      r.granted_until || "",
      r.rejection_reason || "",
    ];
    lines.push(row.map(sanitizeCsvCell).join(","));
  });

  const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const stamp = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `chekash-pagos-${state.statusFilter}-${stamp}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showToast(`CSV exportado (${state.filteredRequests.length} filas)`);
}

// ---------------------------------------------------------------------------
// MÓDULO 2: Usuarios Premium (SQL 025 con degradación elegante)
// ---------------------------------------------------------------------------
function renderLookupResult(data) {
  const box = $("user-lookup-result");
  clearEl(box);
  box.hidden = false;

  if (!data || !data.found) {
    box.appendChild(
      el("p", "adm-count-text", `No existe ninguna cuenta registrada con el correo "${data?.email || state.lastLookupEmail}".`)
    );
    return;
  }

  const ent = data.entitlement;
  const isPremium = Boolean(data.is_premium);

  // Encabezado del usuario
  const header = el("div", "adm-user-header");
  const titleWrap = el("div", "adm-req-identity");
  titleWrap.appendChild(el("strong", "adm-req-email", data.email));
  titleWrap.appendChild(
    el("span", "adm-count-text mono", `ID: ${data.user_id}`)
  );

  const badges = el("div", "adm-req-badges");
  badges.appendChild(
    el(
      "span",
      data.email_confirmed ? "badge badge-lime" : "badge badge-amber",
      data.email_confirmed ? "Correo confirmado" : "Sin confirmar"
    )
  );
  badges.appendChild(
    el(
      "span",
      isPremium ? "badge badge-lime" : "badge badge-alert",
      isPremium ? `Premium activo (${ent?.days_left ?? 0}d)` : "Sin Premium activo"
    )
  );
  header.appendChild(titleWrap);
  header.appendChild(badges);
  box.appendChild(header);

  // Datos de cuenta y plan
  const kvBox = el("div", "adm-kv-grid");
  kvBox.appendChild(kvRow("Cuenta creada", fmtDate(data.created_at)));
  kvBox.appendChild(kvRow("Último inicio de sesión", fmtDate(data.last_sign_in_at)));
  if (ent) {
    kvBox.appendChild(kvRow("Plan registrado", ent.plan_type === "yearly" ? "Anual (365d)" : "Mensual (30d)"));
    kvBox.appendChild(kvRow("Vigente hasta", fmtDate(ent.premium_until)));
    kvBox.appendChild(kvRow("Origen", ent.source === "manual_admin" ? "Activación manual admin" : "Pago Web"));
    kvBox.appendChild(kvRow("Última actualización", fmtDate(ent.updated_at)));
  } else {
    kvBox.appendChild(kvRow("Suscripción Web", "Sin registros previos", "adm-kv-span"));
  }
  box.appendChild(kvBox);

  // Controles de otorgar / extender / revocar días
  const grantBar = el("div", "adm-grant-bar");

  const grantDays = async (days, planType, triggerBtn) => {
    triggerBtn.disabled = true;
    showAlert("");
    try {
      const res = await rpc("admin_grant_manual_premium", {
        p_email: data.email,
        p_days: days,
        p_plan_type: planType,
      });
      showAlert(`Se sumaron +${days} días a ${res.email}. Vigente hasta ${fmtDate(res.premium_until)}.`, "ok");
      showToast(`+${days} días aplicados`);
      await Promise.all([lookupUser(data.email), loadEntitlements(), fetchGlobalStatsSafe()]);
      renderKpis();
    } catch (err) {
      showAlert(friendlyError(err));
      triggerBtn.disabled = false;
    }
  };

  const btn30 = el("button", "btn btn-lime btn-sm", "+30 días (Mensual)");
  btn30.type = "button";
  btn30.addEventListener("click", () => grantDays(30, "monthly", btn30));

  const btn365 = el("button", "btn btn-lime btn-sm", "+365 días (Anual)");
  btn365.type = "button";
  btn365.addEventListener("click", () => grantDays(365, "yearly", btn365));

  const customWrap = el("div", "adm-grant-custom");
  const customInput = el("input");
  customInput.type = "number";
  customInput.min = "1";
  customInput.max = "730";
  customInput.value = "7";
  customInput.className = "mono";
  customInput.setAttribute("aria-label", "Días personalizados");

  const customPlan = el("select");
  customPlan.setAttribute("aria-label", "Tipo de plan");
  const optM = el("option", "", "Mensual");
  optM.value = "monthly";
  const optY = el("option", "", "Anual");
  optY.value = "yearly";
  customPlan.appendChild(optM);
  customPlan.appendChild(optY);

  const btnCustom = el("button", "btn btn-outline btn-sm", "Sumar días");
  btnCustom.type = "button";
  btnCustom.addEventListener("click", () => {
    const days = parseInt(customInput.value, 10);
    if (!Number.isFinite(days) || days < 1 || days > 730) {
      showAlert("Ingresa entre 1 y 730 días.", "warn");
      return;
    }
    grantDays(days, customPlan.value, btnCustom);
  });

  customWrap.appendChild(customInput);
  customWrap.appendChild(customPlan);
  customWrap.appendChild(btnCustom);

  grantBar.appendChild(btn30);
  grantBar.appendChild(btn365);
  grantBar.appendChild(customWrap);

  if (isPremium) {
    const btnRevoke = el("button", "btn btn-danger btn-sm", "Revocar Premium");
    btnRevoke.type = "button";
    let confirmRevoke = false;
    let revokeTimer = null;
    btnRevoke.addEventListener("click", async () => {
      if (!confirmRevoke) {
        confirmRevoke = true;
        btnRevoke.classList.add("btn-confirming");
        btnRevoke.textContent = "¿Confirmar revocación?";
        revokeTimer = setTimeout(() => {
          confirmRevoke = false;
          btnRevoke.classList.remove("btn-confirming");
          btnRevoke.textContent = "Revocar Premium";
        }, 4500);
        return;
      }
      clearTimeout(revokeTimer);
      btnRevoke.disabled = true;
      btnRevoke.classList.remove("btn-confirming");
      try {
        await rpc("admin_revoke_manual_premium", { p_email: data.email });
        showAlert(`Premium web revocado para ${data.email}.`, "warn");
        showToast("Premium revocado");
        await Promise.all([lookupUser(data.email), loadEntitlements(), fetchGlobalStatsSafe()]);
        renderKpis();
      } catch (err) {
        showAlert(friendlyError(err));
        btnRevoke.disabled = false;
      }
    });
    grantBar.appendChild(btnRevoke);
  }

  box.appendChild(grantBar);

  // Últimas solicitudes del usuario
  if (Array.isArray(data.recent_requests) && data.recent_requests.length > 0) {
    box.appendChild(el("div", "adm-fieldset-title", `Últimas solicitudes (${data.recent_requests.length})`));
    const reqList = el("div", "adm-ent-list");
    data.recent_requests.forEach((r) => {
      const row = el("div", "adm-ent-row");
      const left = el("div", "adm-ent-main");
      left.appendChild(
        el(
          "span",
          "adm-ent-email mono",
          `Ref. ${r.reference_raw} · ${r.payment_method === "binance" ? "Binance" : "Pago Móvil"}`
        )
      );
      left.appendChild(
        el(
          "span",
          "adm-ent-sub",
          `${fmtDate(r.created_at)} · $${fmtMoney(r.amount_usd)} · Reportado: ${fmtMoney(r.reported_amount)}`
        )
      );
      const right = el("div", "adm-ent-right");
      const bCls =
        r.status === "approved"
          ? "badge badge-lime"
          : r.status === "rejected"
            ? "badge badge-alert"
            : "badge badge-amber";
      right.appendChild(el("span", bCls, fmtStatusLabel(r.status)));
      right.appendChild(
        makeDeleteButton(`Eliminar solicitud ${r.reference_raw || ""}`.trim(), (btn) =>
          openDeleteRequestModal({ ...r, user_email: data.email }, btn)
        )
      );
      row.appendChild(left);
      row.appendChild(right);
      reqList.appendChild(row);
    });
    box.appendChild(reqList);
  }
}

async function lookupUser(email, { keepAlert = false } = {}) {
  const clean = String(email || "").trim();
  if (!clean) return;
  state.lastLookupEmail = clean;
  const btn = $("lookup-btn");
  btn.disabled = true;
  if (!keepAlert) showAlert("");
  try {
    const data = await rpc("admin_lookup_user", { p_email: clean });
    $("users-sql-banner").hidden = true;
    renderLookupResult(data);
  } catch (err) {
    if (isMissingRpcError(err)) {
      $("users-sql-banner").hidden = false;
      $("user-lookup-result").hidden = true;
    } else {
      showAlert(friendlyError(err, "No pudimos buscar ese usuario."));
    }
  } finally {
    btn.disabled = false;
  }
}

function renderEntitlements() {
  const box = $("entitlements-list");
  clearEl(box);

  const filtered = state.entitlements.filter((item) => {
    if (state.entFilter === "active") return Boolean(item.is_active);
    if (state.entFilter === "expired") return !item.is_active;
    return true;
  });

  if (filtered.length === 0) {
    box.appendChild(el("div", "adm-empty", "No hay usuarios en este filtro."));
    return;
  }

  filtered.forEach((item) => {
    const expiringSoon = item.is_active && Number(item.days_left) <= 7;
    const row = el("div", `adm-ent-row${expiringSoon ? " is-expiring" : ""}`);

    const main = el("div", "adm-ent-main");
    main.appendChild(el("span", "adm-ent-email", item.user_email || "—"));
    const planText = item.plan_type === "yearly" ? "Anual" : "Mensual";
    const srcText = item.source === "manual_admin" ? "Manual" : "Web";
    main.appendChild(
      el("span", "adm-ent-sub", `${planText} (${srcText}) · Hasta ${fmtDate(item.premium_until)}`)
    );

    const right = el("div", "adm-ent-right");
    const badgeClass = !item.is_active
      ? "badge badge-alert"
      : expiringSoon
        ? "badge badge-amber"
        : "badge badge-lime";
    const badgeText = !item.is_active
      ? "Vencido"
      : `${item.days_left} ${Number(item.days_left) === 1 ? "día" : "días"}`;
    right.appendChild(el("span", badgeClass, badgeText));

    const btnManage = el("button", "adm-tool-btn", "Gestionar");
    btnManage.type = "button";
    btnManage.addEventListener("click", () => {
      $("lookup-email").value = item.user_email;
      lookupUser(item.user_email);
      $("user-lookup-form").scrollIntoView({ behavior: "smooth", block: "center" });
    });
    right.appendChild(btnManage);
    right.appendChild(
      makeDeleteButton(`Eliminar suscripción de ${item.user_email || "este usuario"}`, (btn) =>
        openDeleteEntitlementModal(item, btn)
      )
    );

    row.appendChild(main);
    row.appendChild(right);
    box.appendChild(row);
  });
}

async function loadEntitlements() {
  const box = $("entitlements-list");
  clearEl(box);
  box.appendChild(el("div", "adm-empty", "Cargando suscripciones…"));
  try {
    const rows = await rpc("admin_list_active_entitlements", { p_limit: 100 });
    $("users-sql-banner").hidden = true;
    state.entitlements = Array.isArray(rows) ? rows : [];
    state.entitlementsLoaded = true;
    renderEntitlements();
  } catch (err) {
    if (isMissingRpcError(err)) {
      $("users-sql-banner").hidden = false;
      clearEl(box);
      box.appendChild(el("div", "adm-empty", "Requiere ejecutar SQL 025 en Supabase."));
    } else {
      showAlert(friendlyError(err, "No pudimos cargar las suscripciones."));
    }
  }
}

// ---------------------------------------------------------------------------
// MÓDULO 3: Configuración en vivo (SQL 025 con degradación elegante)
// ---------------------------------------------------------------------------
function populateConfigForm(payload) {
  const cfg = payload?.config;
  const bcv = payload?.bcv_cache;
  if (!cfg) return;

  $("cfg-checkout-enabled").checked = Boolean(cfg.checkout_enabled);
  $("cfg-pm-enabled").checked = Boolean(cfg.pago_movil_enabled);
  $("cfg-binance-enabled").checked = Boolean(cfg.binance_enabled);

  $("cfg-monthly-usd").value = cfg.monthly_price_usd ?? "";
  $("cfg-yearly-usd").value = cfg.yearly_price_usd ?? "";
  $("cfg-manual-bcv").value = cfg.manual_bcv_rate ?? "";

  const bankSelect = $("cfg-pm-bank-code");
  if (cfg.pago_movil_bank_code && !Array.from(bankSelect.options).some((o) => o.value === cfg.pago_movil_bank_code)) {
    const extraOpt = el("option", "", `${cfg.pago_movil_bank_code} · ${cfg.pago_movil_bank_name || "Banco"}`);
    extraOpt.value = cfg.pago_movil_bank_code;
    bankSelect.appendChild(extraOpt);
  }
  bankSelect.value = cfg.pago_movil_bank_code || "0102";
  $("cfg-pm-bank-name").value = cfg.pago_movil_bank_name || "";
  $("cfg-pm-phone").value = cfg.pago_movil_phone || "";
  $("cfg-pm-id-doc").value = cfg.pago_movil_id_doc || "";
  $("cfg-pm-holder").value = cfg.pago_movil_holder || "";

  $("cfg-binance-id").value = cfg.binance_pay_id || "";
  $("cfg-binance-email").value = cfg.binance_email || "";
  $("cfg-binance-holder").value = cfg.binance_holder || "";
  $("cfg-binance-note").value = cfg.binance_network_note || "";

  $("cfg-updated-at").textContent = cfg.updated_at ? `Actualizado: ${fmtDate(cfg.updated_at)}` : "";

  const banner = $("cfg-bcv-status");
  clearEl(banner);
  banner.hidden = false;
  const isManual = cfg.manual_bcv_rate !== null && cfg.manual_bcv_rate !== undefined && Number(cfg.manual_bcv_rate) > 0;
  banner.className = `adm-bcv-banner${isManual ? " is-manual" : ""}`;

  const left = el("span");
  if (isManual) {
    left.textContent = `Tasa BCV manual activa: Bs. ${fmtMoney(cfg.manual_bcv_rate, 4)} / USD (anula la tasa automática).`;
  } else if (bcv?.rate_ves) {
    left.textContent = `Tasa BCV automática en caché: Bs. ${fmtMoney(bcv.rate_ves, 4)} / USD (${bcv.source || "bcv"}${bcv.rate_date ? ` · ${bcv.rate_date}` : ""}).`;
  } else {
    left.textContent = "Tasa BCV en modo automático (sin caché registrada aún).";
  }

  const right = el("span", "adm-count-text mono", bcv?.fetched_at ? `Caché: ${fmtDate(bcv.fetched_at)}` : "");
  banner.appendChild(left);
  banner.appendChild(right);
}

async function loadConfig() {
  const saveBtn = $("cfg-save-btn");
  saveBtn.disabled = true;
  try {
    const data = await rpc("admin_get_payment_config", {});
    $("config-sql-banner").hidden = true;
    $("config-card").hidden = false;
    populateConfigForm(data);
    state.configLoaded = true;
    saveBtn.disabled = false;
  } catch (err) {
    if (isMissingRpcError(err)) {
      $("config-sql-banner").hidden = false;
      $("config-card").hidden = true;
    } else {
      showAlert(friendlyError(err, "No pudimos cargar la configuración de cobro."));
      saveBtn.disabled = false;
    }
  }
}

async function saveConfig(e) {
  e.preventDefault();
  showAlert("");
  const saveBtn = $("cfg-save-btn");
  const manualRaw = $("cfg-manual-bcv").value.trim();
  const manualRate = manualRaw === "" ? null : Number(manualRaw);
  if (manualRate !== null && (!Number.isFinite(manualRate) || manualRate <= 0)) {
    showAlert("La tasa BCV manual debe ser un número mayor a 0 o quedar vacía.", "warn");
    return;
  }

  saveBtn.disabled = true;
  saveBtn.textContent = "Guardando…";
  try {
    await rpc("admin_update_payment_config", {
      p_checkout_enabled: $("cfg-checkout-enabled").checked,
      p_monthly_price_usd: Number($("cfg-monthly-usd").value),
      p_yearly_price_usd: Number($("cfg-yearly-usd").value),
      p_pago_movil_enabled: $("cfg-pm-enabled").checked,
      p_pago_movil_bank_code: $("cfg-pm-bank-code").value.trim(),
      p_pago_movil_bank_name: $("cfg-pm-bank-name").value.trim(),
      p_pago_movil_phone: $("cfg-pm-phone").value.trim(),
      p_pago_movil_id_doc: $("cfg-pm-id-doc").value.trim(),
      p_pago_movil_holder: $("cfg-pm-holder").value.trim(),
      p_binance_enabled: $("cfg-binance-enabled").checked,
      p_binance_pay_id: $("cfg-binance-id").value.trim(),
      p_binance_email: $("cfg-binance-email").value.trim() || null,
      p_binance_holder: $("cfg-binance-holder").value.trim(),
      p_binance_network_note: $("cfg-binance-note").value.trim(),
      p_manual_bcv_rate: manualRate,
    });
    showAlert("Configuración guardada. Ya está activa en chekash.com/premium/.", "ok");
    showToast("Configuración guardada");
    await loadConfig();
  } catch (err) {
    showAlert(friendlyError(err, "No pudimos guardar la configuración."));
  } finally {
    saveBtn.disabled = false;
    saveBtn.textContent = "Guardar configuración";
  }
}

// ---------------------------------------------------------------------------
// MÓDULO 4: Analytics sin cookies (get_web_analytics_summary)
// ---------------------------------------------------------------------------
function fmtInt(n) {
  const num = Number(n || 0);
  if (!Number.isFinite(num)) return "0";
  return Math.round(num).toLocaleString("es-VE");
}

function fmtPct(num, den) {
  const a = Number(num || 0);
  const b = Number(den || 0);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= 0) return "0,0 %";
  const pct = Math.min(999.9, (a / b) * 100);
  return `${pct.toLocaleString("es-VE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`;
}

function fmtShortDay(isoDate) {
  const parts = String(isoDate || "").split("-");
  if (parts.length !== 3) return isoDate || "";
  return `${parts[2]}/${parts[1]}`;
}

function renderAnalytics(data) {
  const f = data?.funnel || {};
  const rev = data?.revenue || {};
  const days = Number(data?.days || state.analyticsDays || 30);
  const daysLabel = days === 1 ? "Hoy (America/Caracas)" : `Últimos ${days} días`;

  const home = Number(f.home_sessions || 0);
  const play = Number(f.playstore_clicks || 0);
  const premCta = Number(f.premium_cta_clicks || 0);
  const prem = Number(f.premium_sessions || 0);
  const planSel = Number(f.plan_selected || 0);
  const authSub = Number(f.auth_submitted || 0);
  const authDone = Number(f.auth_completed || 0);
  const methodSel = Number(f.method_selected || 0);
  const reported = Number(f.payment_reported || 0);
  const approved = Number(rev.approved_count || 0);
  const approvedUsd = Number(rev.approved_usd || 0);

  // KPIs
  $("an-kpi-home").textContent = fmtInt(home);
  $("an-kpi-home-sub").textContent = daysLabel;

  $("an-kpi-play").textContent = fmtInt(play);
  $("an-kpi-play-sub").textContent = home > 0 ? `${fmtPct(play, home)} conv. de /` : "Sin visitas aún";

  $("an-kpi-prem").textContent = fmtInt(prem);
  $("an-kpi-prem-sub").textContent =
    premCta > 0 ? `${fmtInt(premCta)} clics CTA desde /` : home > 0 ? `${fmtPct(prem, home)} respecto a /` : "Sesiones wizard";

  $("an-kpi-rep").textContent = fmtInt(reported);
  $("an-kpi-rep-sub").textContent = prem > 0 ? `${fmtPct(reported, prem)} de /premium` : "Reportes enviados";

  $("an-kpi-rev").textContent = `$${fmtMoney(approvedUsd)}`;
  $("an-kpi-rev-sub").textContent = `${fmtInt(approved)} ${approved === 1 ? "pago aprobado" : "pagos aprobados"}`;

  const periodMeta = $("an-period-meta");
  if (periodMeta) {
    periodMeta.textContent =
      data?.from_date && data?.to_date ? `${data.from_date} → ${data.to_date} · VE` : daysLabel;
  }

  // Embudo paso a paso
  const funnelBox = $("an-funnel-list");
  clearEl(funnelBox);

  const renderFunnelGroup = (groupTitle, steps) => {
    funnelBox.appendChild(el("div", "an-funnel-group-label", groupTitle));
    steps.forEach((step) => {
      const row = el("div", `an-funnel-row${step.isRevenue ? " is-revenue" : ""}`);
      const top = el("div", "an-funnel-top");

      const titleWrap = el("div", "an-funnel-title");
      titleWrap.appendChild(el("span", "an-step-tag mono", step.tag));
      titleWrap.appendChild(el("span", "", step.label));

      const nums = el("div", "an-funnel-nums mono");
      nums.appendChild(el("strong", "an-funnel-val", step.displayValue ?? fmtInt(step.count)));

      if (step.rateText) {
        nums.appendChild(el("span", "an-rate-pill", step.rateText));
      }
      if (step.dropPct !== null && step.dropPct !== undefined && step.dropPct > 0) {
        const dropCls = step.dropPct >= 50 ? "an-drop-pill is-high" : "an-drop-pill";
        nums.appendChild(el("span", dropCls, `−${Math.round(step.dropPct)} % caída`));
      }

      top.appendChild(titleWrap);
      top.appendChild(nums);
      row.appendChild(top);

      const track = el("div", "an-bar-track");
      const pctWidth = step.base > 0 ? Math.max(step.count > 0 ? 3 : 0, Math.min(100, (step.count / step.base) * 100)) : 0;
      const fill = el(
        "div",
        `an-bar-fill${step.tone === "play" ? " is-play" : step.isRevenue ? " is-revenue" : ""}`
      );
      fill.style.width = `${pctWidth.toFixed(1)}%`;
      track.appendChild(fill);
      row.appendChild(track);

      funnelBox.appendChild(row);
    });
  };

  const landingBase = Math.max(home, play, premCta, 1);
  renderFunnelGroup("Landing · chekash.com/", [
    {
      tag: "HOME",
      label: "Visitas a /",
      count: home,
      base: landingBase,
      rateText: home > 0 ? "100 %" : "0 %",
    },
    {
      tag: "PLAY",
      label: "Clics a Google Play",
      count: play,
      base: landingBase,
      tone: "play",
      rateText: home > 0 ? `${fmtPct(play, home)} de /` : null,
    },
    {
      tag: "CTA",
      label: "Clics CTA hacia /premium/",
      count: premCta,
      base: landingBase,
      rateText: home > 0 ? `${fmtPct(premCta, home)} de /` : null,
    },
  ]);

  const wizardBase = Math.max(prem, planSel, authSub, authDone, methodSel, reported, approved, 1);
  const dropBetween = (prev, curr) => (prev > 0 && curr < prev ? ((prev - curr) / prev) * 100 : null);

  renderFunnelGroup("Wizard 3 pasos · /premium/ → Pago aprobado", [
    {
      tag: "IN",
      label: "Visitas a /premium/",
      count: prem,
      base: wizardBase,
      rateText: prem > 0 ? "100 %" : "0 %",
    },
    {
      tag: "P1",
      label: "Paso 1 · Plan seleccionado",
      count: planSel,
      base: wizardBase,
      rateText: prem > 0 ? `${fmtPct(planSel, prem)} paso` : null,
      dropPct: dropBetween(prem, planSel),
    },
    {
      tag: "P2",
      label: "Paso 2 · Cuenta enviada (registro / login)",
      count: authSub,
      base: wizardBase,
      rateText: planSel > 0 ? `${fmtPct(authSub, planSel)} paso` : null,
      dropPct: dropBetween(planSel, authSub),
    },
    {
      tag: "OK",
      label: "Paso 2 · Cuenta confirmada",
      count: authDone,
      base: wizardBase,
      rateText: authSub > 0 ? `${fmtPct(authDone, authSub)} paso` : prem > 0 ? `${fmtPct(authDone, prem)} total` : null,
      dropPct: dropBetween(authSub, authDone),
    },
    {
      tag: "P3",
      label: "Paso 3 · Método de pago elegido",
      count: methodSel,
      base: wizardBase,
      rateText: authDone > 0 ? `${fmtPct(methodSel, authDone)} paso` : null,
      dropPct: dropBetween(authDone, methodSel),
    },
    {
      tag: "PAY",
      label: "Paso 3 · Pago reportado",
      count: reported,
      base: wizardBase,
      rateText: methodSel > 0 ? `${fmtPct(reported, methodSel)} paso` : null,
      dropPct: dropBetween(methodSel, reported),
    },
    {
      tag: "USD",
      label: "Pago aprobado real (Supabase)",
      count: approved,
      base: wizardBase,
      isRevenue: true,
      displayValue: `${fmtInt(approved)} · $${fmtMoney(approvedUsd)}`,
      rateText: reported > 0 ? `${fmtPct(approved, reported)} aprob.` : null,
    },
  ]);

  // Top 8 Fuentes
  const srcBox = $("an-sources-box");
  clearEl(srcBox);
  const sources = Array.isArray(data?.sources) ? data.sources : [];
  if (sources.length === 0) {
    srcBox.appendChild(el("div", "adm-empty", "Aún no hay sesiones registradas en este rango."));
  } else {
    const maxSess = Math.max(...sources.map((s) => Number(s.sessions || 0)), 1);
    const table = el("table", "an-src-table");
    const thead = el("thead");
    const hr = el("tr");
    hr.appendChild(el("th", "", "Fuente"));
    hr.appendChild(el("th", "is-num", "Sesiones"));
    hr.appendChild(el("th", "is-num", "Play Store"));
    hr.appendChild(el("th", "is-num", "Pagos"));
    thead.appendChild(hr);
    table.appendChild(thead);

    const tbody = el("tbody");
    sources.forEach((s) => {
      const tr = el("tr");
      const tdName = el("td");
      const wrap = el("div", "an-src-name");
      wrap.appendChild(el("span", "an-src-label mono", s.source || "directo"));
      const mini = el("div", "an-src-mini-track");
      const fill = el("div", "an-src-mini-fill");
      fill.style.width = `${Math.max(4, (Number(s.sessions || 0) / maxSess) * 100).toFixed(1)}%`;
      mini.appendChild(fill);
      wrap.appendChild(mini);
      tdName.appendChild(wrap);

      tr.appendChild(tdName);
      tr.appendChild(el("td", "is-num mono", fmtInt(s.sessions)));
      tr.appendChild(el("td", "is-num mono", fmtInt(s.playstore_clicks)));
      tr.appendChild(el("td", "is-num mono", fmtInt(s.payment_reported)));
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    srcBox.appendChild(table);
  }

  // Splits: Planes y Métodos
  const splitsBox = $("an-splits-box");
  clearEl(splitsBox);

  const renderSplitCard = (title, items) => {
    const block = el("div", "an-split-block");
    const total = items.reduce((acc, it) => acc + Number(it.count || 0), 0);

    const head = el("div", "an-split-head");
    head.appendChild(el("span", "", title));
    head.appendChild(el("span", "adm-count-text mono", `${fmtInt(total)} selec.`));
    block.appendChild(head);

    const bar = el("div", "an-split-bar");
    items.forEach((it) => {
      const seg = el("div", `an-split-seg ${it.cls}`);
      const w = total > 0 ? (Number(it.count || 0) / total) * 100 : 0;
      seg.style.width = `${w.toFixed(1)}%`;
      bar.appendChild(seg);
    });
    block.appendChild(bar);

    const rows = el("div", "an-split-rows");
    items.forEach((it) => {
      const itemEl = el("div", "an-split-item");
      const lbl = el("span", "an-split-item-label");
      const dot = el("i", `an-leg-dot ${it.dotCls}`);
      lbl.appendChild(dot);
      lbl.appendChild(document.createTextNode(it.label));
      const pct = total > 0 ? Math.round((Number(it.count || 0) / total) * 100) : 0;
      itemEl.appendChild(lbl);
      itemEl.appendChild(el("strong", "mono", `${fmtInt(it.count)} (${pct}%)`));
      rows.appendChild(itemEl);
    });
    block.appendChild(rows);
    splitsBox.appendChild(block);
  };

  const plans = data?.plans || {};
  renderSplitCard("Planes elegidos", [
    { label: "Anual 365d", count: Number(plans.anual_365 || 0), cls: "is-a", dotCls: "is-play" },
    { label: "Mensual 30d", count: Number(plans.mensual_30 || 0), cls: "is-b", dotCls: "is-visits" },
  ]);

  const methods = data?.methods || {};
  renderSplitCard("Métodos de pago", [
    { label: "Pago Móvil", count: Number(methods.pago_movil || 0), cls: "is-a", dotCls: "is-play" },
    { label: "Binance Pay", count: Number(methods.binance_pay || 0), cls: "is-c", dotCls: "is-pay" },
  ]);

  // Mini gráfica diaria en barras CSS
  const dailyBox = $("an-daily-box");
  clearEl(dailyBox);
  const daily = Array.isArray(data?.daily) ? data.daily : [];
  if (daily.length === 0) {
    dailyBox.appendChild(el("div", "adm-empty", "Sin serie diaria disponible."));
    return;
  }

  const maxDayVal = Math.max(
    ...daily.map((d) => Math.max(Number(d.visits || 0), Number(d.playstore_clicks || 0), Number(d.payment_reported || 0))),
    1
  );
  const showEveryLabel = daily.length <= 10;

  const scroller = el("div", "an-daily-scroll");
  const chart = el("div", "an-daily-chart");

  daily.forEach((d, idx) => {
    const v = Number(d.visits || 0);
    const ps = Number(d.playstore_clicks || 0);
    const pr = Number(d.payment_reported || 0);

    const col = el("div", "an-day-col");
    col.title = `${d.date} · ${fmtInt(v)} visitas · ${fmtInt(ps)} Play Store · ${fmtInt(pr)} pagos reportados`;

    const bars = el("div", "an-day-bars");
    const addBar = (val, cls) => {
      const b = el("span", `an-day-bar ${cls}${val === 0 ? " is-zero" : ""}`);
      const hPct = val > 0 ? Math.max(8, (val / maxDayVal) * 100) : 2;
      b.style.height = `${hPct.toFixed(1)}%`;
      bars.appendChild(b);
    };
    addBar(v, "is-visits");
    addBar(ps, "is-play");
    if (pr > 0) addBar(pr, "is-pay");
    col.appendChild(bars);

    if (showEveryLabel || idx === 0 || idx === daily.length - 1 || idx === Math.floor(daily.length / 2)) {
      col.appendChild(el("span", "an-day-lbl mono", fmtShortDay(d.date)));
    } else {
      col.appendChild(el("span", "an-day-lbl mono", "·"));
    }

    chart.appendChild(col);
  });

  scroller.appendChild(chart);
  dailyBox.appendChild(scroller);

  const axis = el("div", "an-daily-axis mono");
  const totVisits = daily.reduce((a, d) => a + Number(d.visits || 0), 0);
  const totPlay = daily.reduce((a, d) => a + Number(d.playstore_clicks || 0), 0);
  const totPay = daily.reduce((a, d) => a + Number(d.payment_reported || 0), 0);
  axis.appendChild(el("span", "", `${daily[0].date} → ${daily[daily.length - 1].date}`));
  axis.appendChild(el("span", "", `Suma diaria: ${fmtInt(totVisits)} vis. · ${fmtInt(totPlay)} Play · ${fmtInt(totPay)} pagos`));
  dailyBox.appendChild(axis);
}

async function loadAnalytics() {
  const banner = $("analytics-sql-banner");
  const body = $("analytics-body");
  const btn = $("an-refresh");
  if (btn) btn.disabled = true;
  showAlert("");
  try {
    const data = await rpc("get_web_analytics_summary", { p_days: state.analyticsDays });
    banner.hidden = true;
    body.hidden = false;
    state.analyticsData = data;
    state.analyticsLoaded = true;
    renderAnalytics(data);
    updateSyncClock();
  } catch (err) {
    if (isMissingRpcError(err)) {
      banner.hidden = false;
      body.hidden = true;
    } else {
      if (isAuthDeniedError(err)) setSignedInUI(false);
      showAlert(friendlyError(err, "No pudimos cargar las métricas de Analytics."));
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Listeners
// ---------------------------------------------------------------------------
document.querySelectorAll("[data-section]").forEach((btn) => {
  btn.addEventListener("click", () => setActiveSection(btn.dataset.section));
});

document.querySelectorAll("[data-filter]").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.statusFilter = btn.dataset.filter;
    document.querySelectorAll("[data-filter]").forEach((b) => {
      b.className = b === btn ? "btn btn-lime btn-sm" : "btn btn-outline btn-sm";
    });
    loadRequests();
  });
});

document.querySelectorAll("[data-method]").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.methodFilter = btn.dataset.method;
    document.querySelectorAll("[data-method]").forEach((b) => {
      b.classList.toggle("is-active", b === btn);
    });
    applyRequestFilters();
  });
});

$("adm-search").addEventListener("input", (e) => {
  state.searchQuery = e.target.value;
  $("adm-search-clear").hidden = !state.searchQuery;
  applyRequestFilters();
});

$("adm-search-clear").addEventListener("click", () => {
  $("adm-search").value = "";
  state.searchQuery = "";
  $("adm-search-clear").hidden = true;
  applyRequestFilters();
  $("adm-search").focus();
});

$("adm-export-csv").addEventListener("click", exportFilteredCsv);

$("user-lookup-form").addEventListener("submit", (e) => {
  e.preventDefault();
  lookupUser($("lookup-email").value);
});

document.querySelectorAll("[data-ent-filter]").forEach((btn) => {
  btn.addEventListener("click", () => {
    state.entFilter = btn.dataset.entFilter;
    document.querySelectorAll("[data-ent-filter]").forEach((b) => {
      b.classList.toggle("is-active", b === btn);
    });
    renderEntitlements();
  });
});

$("entitlements-refresh").addEventListener("click", () => loadEntitlements());

$("cfg-pm-bank-code").addEventListener("change", (e) => {
  const bankName = VE_BANKS[e.target.value];
  if (bankName) $("cfg-pm-bank-name").value = bankName;
});

$("cfg-clear-bcv").addEventListener("click", () => {
  $("cfg-manual-bcv").value = "";
  showToast("Modo BCV automático (guarda para aplicar)");
});

$("cfg-reload-btn").addEventListener("click", () => {
  showAlert("");
  loadConfig();
});

$("config-form").addEventListener("submit", saveConfig);

document.querySelectorAll("[data-an-days]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const days = Number(btn.dataset.anDays) || 30;
    state.analyticsDays = days;
    document.querySelectorAll("[data-an-days]").forEach((b) => {
      b.classList.toggle("is-active", b === btn);
    });
    loadAnalytics();
  });
});

const anRefreshBtn = $("an-refresh");
if (anRefreshBtn) {
  anRefreshBtn.addEventListener("click", () => loadAnalytics());
}

const anTrackToggle = $("an-track-toggle");
if (anTrackToggle) {
  anTrackToggle.addEventListener("click", () => {
    const nextExcluded = !isBrowserExcludedFromTracking();
    setBrowserTrackingExcluded(nextExcluded);
    showToast(
      nextExcluded
        ? "Navegador excluido del rastreo (chk_no_track = 1)"
        : "Modo pruebas activo: tus visitas ahora se registrarán"
    );
  });
}

$("admin-login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  showAlert("");
  const btn = $("adm-login-btn");
  btn.disabled = true;
  btn.textContent = "Verificando…";
  try {
    await signIn($("adm-email").value.trim(), $("adm-pass").value);
    state.configLoaded = false;
    state.entitlementsLoaded = false;
    state.analyticsLoaded = false;
    await loadRequests();
    if (state.signedIn) {
      ensureAdminExcludedOnSignIn({ force: true });
    }
  } catch (err) {
    showAlert(friendlyError(err));
  } finally {
    btn.disabled = false;
    btn.textContent = "Entrar al panel";
  }
});

$("admin-autorefresh").addEventListener("click", () => {
  setAutoRefresh(!state.autoRefresh);
  showToast(state.autoRefresh ? "Auto-actualización cada 30s activada" : "Auto-actualización pausada");
});

$("admin-refresh").addEventListener("click", () => {
  if (state.section === "requests") loadRequests();
  else if (state.section === "users") {
    loadEntitlements();
    if (state.lastLookupEmail) lookupUser(state.lastLookupEmail);
  } else if (state.section === "config") {
    loadConfig();
  } else if (state.section === "analytics") {
    loadAnalytics();
  }
});

$("admin-logout").addEventListener("click", async () => {
  closeDeleteModal({ force: true });
  await signOut();
  state.requests = [];
  state.filteredRequests = [];
  state.globalStats = null;
  state.entitlements = [];
  state.configLoaded = false;
  state.entitlementsLoaded = false;
  state.analyticsData = null;
  state.analyticsLoaded = false;
  setSignedInUI(false);
  showAlert("");
});

// Modal de confirmación de eliminación ("delete")
const delModal = $("admin-delete-modal");
const delInput = $("adm-del-input");
const delConfirmBtn = $("adm-del-confirm");
const delCancelBtn = $("adm-del-cancel");
const delCloseBtn = $("adm-del-close");
const delForm = $("adm-del-form");

if (delModal && delInput && delConfirmBtn && delForm) {
  delInput.addEventListener("input", () => {
    const valid = delInput.value.trim().toLowerCase() === "delete";
    delConfirmBtn.disabled = !valid || state.deleteModal.busy;
    setDeleteModalError("");
  });

  delCancelBtn?.addEventListener("click", () => closeDeleteModal());
  delCloseBtn?.addEventListener("click", () => closeDeleteModal());

  delModal.addEventListener("click", (e) => {
    if (e.target === delModal) closeDeleteModal();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.deleteModal.active) {
      e.preventDefault();
      closeDeleteModal();
    }
  });

  delForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (state.deleteModal.busy || !state.deleteModal.target) return;

    const word = delInput.value.trim().toLowerCase();
    if (word !== "delete") {
      setDeleteModalError('Escribe exactamente "delete" para confirmar.');
      delInput.focus();
      return;
    }

    const { onConfirm, confirmLabel } = state.deleteModal.target;
    state.deleteModal.busy = true;
    delInput.disabled = true;
    delConfirmBtn.disabled = true;
    delConfirmBtn.textContent = "Eliminando…";
    if (delCancelBtn) delCancelBtn.disabled = true;
    if (delCloseBtn) delCloseBtn.disabled = true;
    setDeleteModalError("");

    try {
      await onConfirm(word);
    } catch (err) {
      state.deleteModal.busy = false;
      delInput.disabled = false;
      delConfirmBtn.textContent = confirmLabel || "Eliminar registro";
      delConfirmBtn.disabled = delInput.value.trim().toLowerCase() !== "delete";
      if (delCancelBtn) delCancelBtn.disabled = false;
      if (delCloseBtn) delCloseBtn.disabled = false;

      if (isAuthDeniedError(err)) {
        closeDeleteModal({ force: true });
        setSignedInUI(false);
        showAlert(friendlyError(err));
      } else if (isMissingRpcError(err)) {
        setDeleteModalError(
          "Falta ejecutar la migración backend/sql/026_admin_borrar_registros.sql en el SQL Editor de Supabase."
        );
      } else {
        setDeleteModalError(friendlyError(err, "No pudimos eliminar el registro."));
      }
    }
  });
}

// Arranque
renderTrackingExclusionUI();
if (getStoredSession()) {
  loadRequests();
} else {
  setSignedInUI(false);
}
