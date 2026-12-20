// Chekash Web · Lógica de checkout, auth, confirmación de correo, OTP de recuperación y estados de cuenta.
import {
  captureSessionFromUrlHash,
  edgeGet,
  edgePost,
  fetchUser,
  getStoredSession,
  requestPasswordReset,
  resendSignup,
  rpc,
  signIn,
  signOut,
  signUp,
  updatePassword,
  verifyOtp,
} from "./supabase-client.js";

const $ = (id) => document.getElementById(id);
const PLAN_STORAGE_KEY = "chekash_selected_plan";

function readStoredPlan() {
  try {
    const saved = localStorage.getItem(PLAN_STORAGE_KEY);
    return saved ? normalizePlan(saved) : null;
  } catch {
    return null;
  }
}

function saveSelectedPlan(plan) {
  try {
    localStorage.setItem(PLAN_STORAGE_KEY, normalizePlan(plan));
  } catch {
    // localStorage no disponible
  }
}

function getInitialPlan() {
  const qsPlan = new URLSearchParams(window.location.search).get("plan");
  if (qsPlan) return normalizePlan(qsPlan);
  return readStoredPlan() || "yearly";
}

const state = {
  step: 1,
  selectedPlan: getInitialPlan(),
  config: null,
  session: null,
  user: null,
  entitlement: null,
  pendingEmail: "",
  resendTimer: 0,
  resendInterval: null,
  pollInterval: null,
  showRenewForm: false,
  submitting: false,
  forgotEmail: "",
  recoveryToken: null,
};

function normalizePlan(raw) {
  const v = String(raw || "").toLowerCase();
  if (v === "monthly" || v === "month" || v === "mensual") return "monthly";
  return "yearly";
}

function trackWebEvent(name, meta = {}, dedupeKey = null) {
  try {
    if (typeof window.chkTrack === "function") {
      window.chkTrack(name, meta, dedupeKey);
    }
  } catch {
    // analytics no bloqueante
  }
}

function analyticsPlanKey(plan) {
  return normalizePlan(plan) === "monthly" ? "mensual_30" : "anual_365";
}

function fmtMoney(n) {
  return Number(n || 0).toLocaleString("es-VE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fmtDateTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("es-VE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function fmtDateOnly(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("es-VE", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

function parseAmountInput(raw) {
  const clean = String(raw || "").trim().replace(/\s+/g, "");
  if (!clean) return NaN;
  if (clean.includes(",") && clean.includes(".")) {
    return Number(clean.replace(/\./g, "").replace(",", "."));
  }
  return Number(clean.replace(",", "."));
}

function normalizeErrorMessage(raw, fallback = "No pudimos completar la solicitud. Intenta de nuevo.") {
  const msg = String(raw || "").trim();
  if (!msg) return fallback;
  const lower = msg.toLowerCase();
  if (
    lower.includes("failed to fetch") ||
    lower.includes("load failed") ||
    lower.includes("networkerror") ||
    lower.includes("network request failed") ||
    lower.includes("fetch failed")
  ) {
    return fallback;
  }
  return msg;
}

function showAlert(el, message, type = "error", retryAction = null) {
  if (!el) return;
  clearEl(el);
  if (!message) {
    el.hidden = true;
    el.className = "alert";
    return;
  }
  const cleanMsg = normalizeErrorMessage(message);
  if (typeof retryAction === "function") {
    el.className = `alert alert-${type} alert-with-action`;
    const span = document.createElement("span");
    span.className = "alert-msg";
    span.textContent = cleanMsg;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-outline btn-sm alert-retry-btn";
    btn.textContent = "Reintentar";
    btn.addEventListener("click", async () => {
      setLoadingButton(btn, true, "Reintentando…", "Reintentar");
      try {
        await retryAction();
      } finally {
        if (btn.isConnected) setLoadingButton(btn, false, "", "Reintentar");
      }
    });
    el.appendChild(span);
    el.appendChild(btn);
  } else {
    el.className = `alert alert-${type}`;
    el.textContent = cleanMsg;
  }
  el.hidden = false;
}

function clearEl(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
}

function setLoadingButton(btn, loading, loadingText, defaultText) {
  btn.disabled = loading;
  if (loading) {
    clearEl(btn);
    const sp = document.createElement("span");
    sp.className = "spinner";
    sp.setAttribute("aria-hidden", "true");
    btn.appendChild(sp);
    btn.appendChild(document.createTextNode(" " + loadingText));
  } else {
    btn.textContent = defaultText;
  }
}

function setWizardStep(step, { scroll = true } = {}) {
  const target = step === 3 ? 3 : step === 2 ? 2 : 1;
  state.step = target;

  $("wizard-step-1").hidden = target !== 1;
  $("wizard-step-2").hidden = target !== 2;
  $("wizard-step-3").hidden = target !== 3;

  document.querySelectorAll("[data-step-indicator]").forEach((item) => {
    const n = Number(item.dataset.stepIndicator);
    const badge = item.querySelector("[data-step-badge]");
    if (n < target) {
      item.dataset.state = "done";
      item.removeAttribute("aria-current");
      if (badge) badge.textContent = "✓";
    } else if (n === target) {
      item.dataset.state = "active";
      item.setAttribute("aria-current", "step");
      if (badge) badge.textContent = String(n);
    } else {
      item.dataset.state = "pending";
      item.removeAttribute("aria-current");
      if (badge) badge.textContent = String(n);
    }
  });

  if (scroll) {
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    const anchor = $("wizard-top");
    if (anchor) {
      anchor.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
    } else {
      window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" });
    }
  }
}

function updateHeaderUserUI() {
  const signedIn = Boolean(state.session && state.user);
  $("user-chip").hidden = !signedIn;
  $("btn-logout").hidden = !signedIn;
  if (signedIn) {
    $("user-chip").textContent = state.user.email || "";
  }
  const emailSummary = $("summary-user-email-3");
  if (emailSummary) {
    emailSummary.textContent = signedIn ? `Cuenta: ${state.user.email || ""}` : "";
  }
}

function renderStep1SessionBar() {
  const bar = $("step1-session-bar");
  const msg = $("step1-session-msg");
  const btn = $("btn-step1-status");
  if (!bar || !msg || !btn) return;

  const confirmedUser = Boolean(state.session && state.user?.email_confirmed_at);
  if (!confirmedUser) {
    bar.hidden = true;
    return;
  }

  bar.hidden = false;
  clearEl(msg);
  const email = state.user.email || "";
  const ent = state.entitlement;
  const isPending = ent?.latest_request?.status === "pending";
  const isActive = ent?.is_premium === true;

  msg.appendChild(document.createTextNode("Conectado como "));
  const strong = document.createElement("strong");
  strong.textContent = email;
  msg.appendChild(strong);

  if (isPending) {
    msg.appendChild(document.createTextNode(" · Tienes un pago en revisión."));
    btn.textContent = "Ver estado de mi pago →";
    btn.hidden = false;
  } else if (isActive) {
    msg.appendChild(document.createTextNode(` · Premium activo hasta el ${fmtDateOnly(ent.premium_until)}.`));
    btn.textContent = "Ver mi estado →";
    btn.hidden = false;
  } else {
    msg.appendChild(document.createTextNode(" · Al elegir un plan pasarás directo al paso 3."));
    btn.hidden = true;
  }
}

function showView(name) {
  $("view-loading").hidden = name !== "loading";
  $("view-auth").hidden = name !== "auth";
  $("view-confirm-email").hidden = name !== "confirm";
  $("view-dashboard").hidden = name !== "dashboard";
  updateHeaderUserUI();
}

function updatePlanSummaryBars() {
  const isYearly = state.selectedPlan === "yearly";
  const planName = isYearly ? "Anual · 365 días" : "Mensual · 30 días";
  const plan = state.config?.plans?.[state.selectedPlan];
  const usdText = plan ? `USD ${fmtMoney(plan.price_usd)}` : isYearly ? "USD 19,99" : "USD 2,99";
  const vesText = plan?.price_ves ? ` · ≈ Bs. ${fmtMoney(plan.price_ves)}` : "";
  const fullPrice = `${usdText}${vesText}`;

  const name2 = $("summary-plan-name-2");
  const price2 = $("summary-plan-price-2");
  const name3 = $("summary-plan-name-3");
  const price3 = $("summary-plan-price-3");
  if (name2) name2.textContent = planName;
  if (price2) price2.textContent = fullPrice;
  if (name3) name3.textContent = planName;
  if (price3) price3.textContent = fullPrice;
}

function updatePlanSelectionUI() {
  document.querySelectorAll("[data-plan-select]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.planSelect === state.selectedPlan));
  });
  document.querySelectorAll("[data-plan-card]").forEach((card) => {
    card.classList.toggle("is-selected", card.dataset.planCard === state.selectedPlan);
  });

  const cfg = state.config;
  if (cfg?.plans) {
    const m = cfg.plans.monthly;
    const y = cfg.plans.yearly;
    $("price-usd-monthly").textContent = `USD ${fmtMoney(m.price_usd)} `;
    const smM = document.createElement("small");
    smM.textContent = "/ mes";
    $("price-usd-monthly").appendChild(smM);

    $("price-usd-yearly").textContent = `USD ${fmtMoney(y.price_usd)} `;
    const smY = document.createElement("small");
    smY.textContent = "/ año";
    $("price-usd-yearly").appendChild(smY);

    const eqY = $("price-eq-yearly");
    if (eqY && Number(y.price_usd) > 0) {
      eqY.textContent = `≈ USD ${fmtMoney(Number(y.price_usd) / 12)} / mes`;
    }

    $("price-ves-monthly").textContent = m.price_ves ? `≈ Bs. ${fmtMoney(m.price_ves)}` : "Tasa BCV no disponible";
    $("price-ves-yearly").textContent = y.price_ves ? `≈ Bs. ${fmtMoney(y.price_ves)}` : "Tasa BCV no disponible";

    const selected = state.selectedPlan === "yearly" ? y : m;
    if (selected.price_ves) {
      $("pm-amount").value = Number(selected.price_ves).toFixed(2);
    }
    $("bn-amount").value = Number(selected.price_usd).toFixed(2);
  }

  updatePlanSummaryBars();
  renderPaymentMethodDetails();
}

function fmtShortDateVe(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("es-VE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "America/Caracas",
  });
}

function renderBcvBox() {
  const box = $("bcv-box");
  const bcv = state.config?.bcv;
  if (!bcv || !(bcv.rate_ves > 0)) {
    box.textContent = "No pudimos consultar la tasa BCV en este momento. Intenta recargar en unos minutos.";
    return;
  }
  const sourceLabel =
    bcv.source === "manual"
      ? "Tasa oficial manual"
      : bcv.source === "bcv"
        ? "Tasa BCV oficial"
        : "Tasa BCV vigente";
  const valueDate = bcv.rate_date ? fmtShortDateVe(bcv.rate_date) : "";
  const updated = fmtDateTime(bcv.fetched_at || bcv.rate_date);
  clearEl(box);
  const strong = document.createElement("strong");
  strong.textContent = `${sourceLabel}: Bs. ${fmtMoney(bcv.rate_ves)} / USD`;
  box.appendChild(strong);
  const metaParts = [];
  if (bcv.source === "bcv" && valueDate) {
    metaParts.push(`Fecha valor: ${valueDate}`);
  }
  if (updated) {
    metaParts.push(`Actualizada: ${updated}`);
  }
  if (metaParts.length > 0) {
    const metaSpan = document.createElement("span");
    metaSpan.textContent = metaParts.join(" · ");
    box.appendChild(metaSpan);
  }
}

function makeCopyRow(label, displayValue, copyValue = displayValue) {
  const row = document.createElement("div");
  row.className = "copy-row";

  const left = document.createElement("div");
  const lbl = document.createElement("div");
  lbl.className = "copy-label";
  lbl.textContent = label;
  const val = document.createElement("div");
  val.className = "copy-val mono";
  val.textContent = displayValue;
  left.appendChild(lbl);
  left.appendChild(val);

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "copy-btn";
  btn.textContent = "Copiar";
  btn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(String(copyValue));
      btn.textContent = "¡Copiado!";
      btn.classList.add("copied");
      setTimeout(() => {
        btn.textContent = "Copiar";
        btn.classList.remove("copied");
      }, 1800);
    } catch {
      btn.textContent = "Error";
    }
  });

  row.appendChild(left);
  row.appendChild(btn);
  return row;
}

function renderPaymentMethodDetails() {
  const pmBox = $("pm-details-box");
  const bnBox = $("binance-details-box");
  clearEl(pmBox);
  clearEl(bnBox);

  const methods = state.config?.payment_methods;
  const plan = state.config?.plans?.[state.selectedPlan];
  if (!methods || !plan) return;

  if (methods.pago_movil?.enabled) {
    const pm = methods.pago_movil;
    pmBox.appendChild(makeCopyRow("Banco", `${pm.bank_code} · ${pm.bank_name}`, pm.bank_code));
    pmBox.appendChild(makeCopyRow("Teléfono", pm.phone, pm.phone.replace(/[^0-9]/g, "")));
    pmBox.appendChild(makeCopyRow("Cédula / RIF", pm.id_doc, pm.id_doc));
    pmBox.appendChild(makeCopyRow("Titular", pm.holder, pm.holder));
    if (plan.price_ves) {
      pmBox.appendChild(makeCopyRow("Monto exacto en Bs.", `Bs. ${fmtMoney(plan.price_ves)}`, Number(plan.price_ves).toFixed(2)));
    }
    $("form-pm").hidden = false;
  } else {
    pmBox.textContent = "Pago Móvil no está disponible temporalmente.";
    $("form-pm").hidden = true;
  }

  if (methods.binance?.enabled) {
    const bn = methods.binance;
    bnBox.appendChild(makeCopyRow("Binance UID", bn.pay_id, bn.pay_id));
    bnBox.appendChild(makeCopyRow("Titular", bn.holder, bn.holder));
    bnBox.appendChild(makeCopyRow("Monto exacto en USDT", `${fmtMoney(plan.price_usd)} USDT`, Number(plan.price_usd).toFixed(2)));
    if (bn.network_note) {
      const note = document.createElement("p");
      note.className = "field-hint";
      note.textContent = bn.network_note;
      bnBox.appendChild(note);
    }
    $("form-binance").hidden = false;
  } else {
    bnBox.textContent = "Binance Pay no está disponible temporalmente.";
    $("form-binance").hidden = true;
  }
}

function stopPolling() {
  if (state.pollInterval) {
    clearInterval(state.pollInterval);
    state.pollInterval = null;
  }
}

function startPendingPolling() {
  stopPolling();
  state.pollInterval = setInterval(() => {
    refreshAccountState(true);
  }, 12_000);
}

function makeKvItem(k, v) {
  const row = document.createElement("div");
  row.className = "kv-item";
  const a = document.createElement("span");
  a.textContent = k;
  const b = document.createElement("span");
  b.className = "mono";
  b.textContent = v;
  row.appendChild(a);
  row.appendChild(b);
  return row;
}

function makeSupportNote(prefixText, subjectText) {
  const note = document.createElement("p");
  note.className = "status-support";
  note.appendChild(document.createTextNode(prefixText + " "));
  const link = document.createElement("a");
  link.href = `mailto:appchekash@gmail.com?subject=${encodeURIComponent(subjectText)}`;
  link.textContent = "appchekash@gmail.com";
  note.appendChild(link);
  note.appendChild(document.createTextNode("."));
  return note;
}

function renderDashboard() {
  const ent = state.entitlement;
  const card = $("status-card");
  const checkout = $("checkout-section");
  const divider = $("checkout-divider");
  clearEl(card);

  const latest = ent?.latest_request || null;
  const isActive = ent?.is_premium === true;
  const isPending = latest?.status === "pending";
  const isRejected = latest?.status === "rejected" && !isActive;
  const isExpired = ent?.entitlement_state === "expired" && !isActive;

  if (isPending) {
    startPendingPolling();
    card.hidden = false;
    card.className = "status-hero is-pending";

    const badge = document.createElement("span");
    badge.className = "badge badge-amber";
    badge.textContent = "Pago en revisión";
    const h2 = document.createElement("h2");
    h2.textContent = "Estamos verificando tu comprobante";
    const p = document.createElement("p");
    p.textContent = "Usualmente confirmamos en pocos minutos. Esta pantalla se actualiza sola cada 12 segundos.";

    const kv = document.createElement("div");
    kv.className = "kv-list";
    kv.appendChild(makeKvItem("Plan", latest.plan_type === "yearly" ? "Anual (365 días)" : "Mensual (30 días)"));
    kv.appendChild(makeKvItem("Método", latest.payment_method === "binance" ? "Binance Pay" : "Pago Móvil"));
    kv.appendChild(makeKvItem("Referencia", latest.reference_raw || "—"));
    kv.appendChild(makeKvItem("Reportado", fmtDateTime(latest.created_at)));

    const btnRefresh = document.createElement("button");
    btnRefresh.type = "button";
    btnRefresh.className = "btn btn-outline btn-sm";
    btnRefresh.textContent = "Actualizar estado";
    btnRefresh.addEventListener("click", () => refreshAccountState(false));

    card.appendChild(badge);
    card.appendChild(h2);
    card.appendChild(p);
    card.appendChild(kv);
    card.appendChild(btnRefresh);
    card.appendChild(
      makeSupportNote(
        "Si la validación tarda más de lo habitual, escríbenos con tu referencia a",
        `Validación pendiente Chekash Premium (${latest.reference_raw || ""})`,
      ),
    );

    checkout.hidden = true;
    divider.hidden = true;
    return;
  }

  stopPolling();

  if (isActive) {
    card.hidden = false;
    card.className = "status-hero is-active";

    const badge = document.createElement("span");
    badge.className = "badge badge-lime";
    badge.textContent = "Premium activo";
    const h2 = document.createElement("h2");
    h2.textContent = "Chekash Premium está activo";
    const p = document.createElement("p");
    const planText = ent.plan_type === "yearly" ? "Plan Anual" : "Plan Mensual";
    p.textContent = `${planText} · Vigente hasta el ${fmtDateOnly(ent.premium_until)}.`;

    const steps = document.createElement("div");
    steps.className = "steps-box";
    const stH3 = document.createElement("h3");
    stH3.textContent = "Cómo activarlo en tu teléfono Android";
    const ol = document.createElement("ol");
    [
      "Abre Chekash en tu teléfono Android.",
      "Ve a Ajustes → «¿Ya tienes cuenta? Iniciar sesión».",
      `Ingresa con ${state.user?.email || "tu correo"} y tu contraseña.`,
    ].forEach((t) => {
      const li = document.createElement("li");
      li.textContent = t;
      ol.appendChild(li);
    });
    steps.appendChild(stH3);
    steps.appendChild(ol);

    const actions = document.createElement("div");
    actions.className = "inline-actions";
    actions.style.marginTop = "16px";
    const btnRenew = document.createElement("button");
    btnRenew.type = "button";
    btnRenew.className = "btn btn-outline btn-sm";
    btnRenew.textContent = state.showRenewForm
      ? "Ocultar formulario de renovación"
      : "Renovar por adelantado (sin perder días)";
    btnRenew.addEventListener("click", () => {
      state.showRenewForm = !state.showRenewForm;
      renderDashboard();
    });
    actions.appendChild(btnRenew);

    card.appendChild(badge);
    card.appendChild(h2);
    card.appendChild(p);
    card.appendChild(steps);
    card.appendChild(actions);

    divider.hidden = !state.showRenewForm;
    checkout.hidden = !state.showRenewForm;
    $("checkout-heading").textContent = "Renovar por adelantado";
    $("checkout-subheading").textContent = "Los +30 o +365 días se suman automáticamente a partir de tu fecha de vencimiento actual.";
    return;
  }

  // Sin plan activo / vencido / rechazado
  if (isRejected) {
    card.hidden = false;
    card.className = "status-hero";
    const badge = document.createElement("span");
    badge.className = "badge badge-alert";
    badge.textContent = "Pago rechazado";
    const h2 = document.createElement("h2");
    h2.textContent = "No pudimos aprobar tu último reporte";
    const p = document.createElement("p");
    p.textContent = latest.rejection_reason || "Revisa los datos del comprobante e inténtalo de nuevo.";
    card.appendChild(badge);
    card.appendChild(h2);
    card.appendChild(p);
    card.appendChild(
      makeSupportNote(
        "Si crees que hubo un error o necesitas ayuda con tu comprobante, escríbenos a",
        `Pago rechazado Chekash Premium (${latest.reference_raw || ""})`,
      ),
    );
  } else if (isExpired) {
    card.hidden = false;
    card.className = "status-hero";
    const badge = document.createElement("span");
    badge.className = "badge badge-muted";
    badge.textContent = "Plan vencido";
    const h2 = document.createElement("h2");
    h2.textContent = "Tu Chekash Premium venció";
    const p = document.createElement("p");
    p.textContent = `Venció el ${fmtDateOnly(ent.premium_until)}. Reporta un nuevo pago para reactivarlo al instante.`;
    card.appendChild(badge);
    card.appendChild(h2);
    card.appendChild(p);
  } else {
    card.hidden = true;
  }

  divider.hidden = card.hidden;
  checkout.hidden = false;
  $("checkout-heading").textContent = "Reporta tu pago";
  $("checkout-subheading").textContent = "Realiza el pago con los datos de abajo y envía la referencia para activarte.";

  if (state.config && !state.config.checkout_enabled) {
    checkout.hidden = true;
    showAlert($("dash-alert"), "Los pagos web están temporalmente pausados. Intenta más tarde.", "warn");
  }
}

async function loadCheckoutConfig() {
  try {
    state.config = await edgeGet("checkout-config");
    renderBcvBox();
    updatePlanSelectionUI();
    showAlert($("global-alert"), "");
  } catch (err) {
    const fallbackMsg =
      "No pudimos consultar la tasa BCV en este momento. Puedes continuar con Binance Pay (USDT) o reintentar.";
    const displayMsg = normalizeErrorMessage(err?.message, fallbackMsg);
    showAlert($("global-alert"), displayMsg, "warn", () => loadCheckoutConfig());

    const bcvBox = $("bcv-box");
    if (bcvBox) {
      clearEl(bcvBox);
      const strong = document.createElement("strong");
      strong.textContent = "Tasa BCV no disponible temporalmente";
      bcvBox.appendChild(strong);
      const span = document.createElement("span");
      span.textContent = "Binance Pay en USDT sigue disponible (USD 19,99 anual · USD 2,99 mensual).";
      bcvBox.appendChild(span);
    }
    const vesY = $("price-ves-yearly");
    const vesM = $("price-ves-monthly");
    if (vesY) vesY.textContent = "Tasa BCV pendiente · Disponible en USDT";
    if (vesM) vesM.textContent = "Tasa BCV pendiente · Disponible en USDT";
    const bnAmt = $("bn-amount");
    if (bnAmt && !bnAmt.value) {
      bnAmt.value = state.selectedPlan === "yearly" ? "19.99" : "2.99";
    }
  }
}

async function refreshAccountState(silent = false, { targetStep = null, scroll = true, authVia = null } = {}) {
  if (!state.session) {
    state.user = null;
    state.entitlement = null;
    showView("auth");
    renderStep1SessionBar();
    if (targetStep) setWizardStep(targetStep, { scroll });
    return;
  }
  if (!silent && state.step === 2) showView("loading");

  const user = await fetchUser(state.session.access_token);
  if (!user) {
    state.session = null;
    state.user = null;
    state.entitlement = null;
    showView("auth");
    renderStep1SessionBar();
    if (targetStep) setWizardStep(targetStep, { scroll });
    return;
  }
  state.user = user;
  updateHeaderUserUI();

  if (!user.email_confirmed_at) {
    state.pendingEmail = user.email || "";
    $("confirm-email-target").textContent = state.pendingEmail;
    showView("confirm");
    renderStep1SessionBar();
    setWizardStep(2, { scroll });
    return;
  }

  if (!state.config) {
    await loadCheckoutConfig();
  }
  try {
    state.entitlement = await rpc("get_my_entitlement", { p_device_id: null });
    showAlert($("dash-alert"), "");
  } catch (err) {
    showAlert($("dash-alert"), err.message || "No pudimos consultar el estado de tu cuenta.", "error");
  }
  showView("dashboard");
  renderDashboard();
  renderStep1SessionBar();
  if (targetStep === 3) {
    trackWebEvent("auth_completed", { via: authVia || "session" }, "ac");
  }
  if (targetStep) {
    setWizardStep(targetStep, { scroll });
  }
}

function startResendCooldown() {
  const btn = $("btn-resend-email");
  if (state.resendInterval) clearInterval(state.resendInterval);
  state.resendTimer = 60;
  btn.disabled = true;
  btn.textContent = `Reenviar (${state.resendTimer}s)`;
  state.resendInterval = setInterval(() => {
    state.resendTimer -= 1;
    if (state.resendTimer <= 0) {
      clearInterval(state.resendInterval);
      state.resendInterval = null;
      btn.disabled = false;
      btn.textContent = "Reenviar correo";
    } else {
      btn.textContent = `Reenviar (${state.resendTimer}s)`;
    }
  }, 1000);
}

function setAuthTab(mode) {
  const isReg = mode === "register";
  $("tab-register").setAttribute("aria-selected", String(isReg));
  $("tab-login").setAttribute("aria-selected", String(!isReg));
  $("form-register").hidden = !isReg;
  $("form-login").hidden = isReg;
  $("forgot-panel").hidden = true;
  showAlert($("auth-alert"), "");
}

function setMethodTab(method) {
  const isPm = method === "pago_movil";
  $("tab-pm").setAttribute("aria-selected", String(isPm));
  $("tab-binance").setAttribute("aria-selected", String(!isPm));
  $("panel-pm").hidden = !isPm;
  $("panel-binance").hidden = isPm;
  showAlert($("dash-alert"), "");
}

function isValidNewPassword(password) {
  return password.length >= 8 && /[A-Za-z]/.test(password) && /[0-9]/.test(password);
}

function wireEvents() {
  // Paso 1: Elegir plan y avanzar automáticamente al Paso 2 (o directo al Paso 3 si ya tiene sesión)
  document.querySelectorAll("[data-plan-select]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedPlan = normalizePlan(btn.dataset.planSelect);
      saveSelectedPlan(state.selectedPlan);
      updatePlanSelectionUI();

      if (state.session && state.user?.email_confirmed_at) {
        if (state.entitlement?.is_premium) {
          state.showRenewForm = true;
        }
        showView("dashboard");
        renderDashboard();
        trackWebEvent("auth_completed", { via: "session" }, "ac");
        setWizardStep(3);
      } else if (state.session && state.user && !state.user.email_confirmed_at) {
        showView("confirm");
        setWizardStep(2);
      } else {
        showView("auth");
        setWizardStep(2);
      }
    });
  });

  // Volver al Paso 1 desde "Cambiar plan" o desde el Stepper
  document.querySelectorAll("[data-change-plan], [data-step-goto='1']").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (state.step !== 1) setWizardStep(1);
    });
  });

  // Acceso rápido al estado actual para usuarios con sesión activa en Paso 1
  const btnStep1Status = $("btn-step1-status");
  if (btnStep1Status) {
    btnStep1Status.addEventListener("click", () => {
      showView("dashboard");
      renderDashboard();
      trackWebEvent("auth_completed", { via: "session" }, "ac");
      setWizardStep(3);
    });
  }

  $("tab-register").addEventListener("click", () => setAuthTab("register"));
  $("tab-login").addEventListener("click", () => setAuthTab("login"));
  $("tab-pm").addEventListener("click", () => setMethodTab("pago_movil"));
  $("tab-binance").addEventListener("click", () => setMethodTab("binance"));

  $("btn-logout").addEventListener("click", async () => {
    stopPolling();
    await signOut();
    state.session = null;
    state.user = null;
    state.entitlement = null;
    state.showRenewForm = false;
    await loadCheckoutConfig();
    showView("auth");
    renderStep1SessionBar();
    setWizardStep(1);
  });

  // Registro
  $("form-register").addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = $("reg-email").value.trim();
    const password = $("reg-password").value;
    const confirm = $("reg-password-confirm").value;
    if (!isValidNewPassword(password)) {
      showAlert($("auth-alert"), "La contraseña debe tener al menos 8 caracteres, con letras y números.");
      return;
    }
    if (password !== confirm) {
      showAlert($("auth-alert"), "Las contraseñas no coinciden.");
      $("reg-password-confirm").focus();
      return;
    }
    const btn = $("btn-reg-submit");
    setLoadingButton(btn, true, "Creando cuenta…", "Crear cuenta y continuar");
    showAlert($("auth-alert"), "");
    saveSelectedPlan(state.selectedPlan);
    trackWebEvent("auth_submitted", { mode: "register" }, "as:register");
    try {
      const res = await signUp(email, password);
      state.pendingEmail = email.toLowerCase();
      if (res.session && !res.needsConfirmation) {
        state.session = res.session;
        await refreshAccountState(false, { targetStep: 3, authVia: "register" });
      } else {
        $("confirm-email-target").textContent = state.pendingEmail;
        showView("confirm");
        setWizardStep(2);
        startResendCooldown();
      }
    } catch (err) {
      showAlert($("auth-alert"), err.message);
    } finally {
      setLoadingButton(btn, false, "", "Crear cuenta y continuar");
    }
  });

  // Login
  $("form-login").addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = $("login-email").value.trim();
    const password = $("login-password").value;
    const btn = $("btn-login-submit");
    setLoadingButton(btn, true, "Entrando…", "Iniciar sesión");
    showAlert($("auth-alert"), "");
    saveSelectedPlan(state.selectedPlan);
    trackWebEvent("auth_submitted", { mode: "login" }, "as:login");
    try {
      state.session = await signIn(email, password);
      await refreshAccountState(false, { targetStep: 3, authVia: "login" });
    } catch (err) {
      if (err.message.toLowerCase().includes("confirmado")) {
        state.pendingEmail = email.toLowerCase();
        $("confirm-email-target").textContent = state.pendingEmail;
        showView("confirm");
        setWizardStep(2);
      } else {
        showAlert($("auth-alert"), err.message);
      }
    } finally {
      setLoadingButton(btn, false, "", "Iniciar sesión");
    }
  });

  // Confirmar correo por OTP opcional
  $("form-confirm-otp").addEventListener("submit", async (e) => {
    e.preventDefault();
    const code = $("confirm-otp-input").value.replace(/\s+/g, "").trim();
    if (!code) {
      showAlert($("confirm-alert"), "Escribe el código de verificación o abre el enlace que te llegó por correo.", "warn");
      return;
    }
    const btn = $("btn-confirm-otp");
    setLoadingButton(btn, true, "Verificando…", "Confirmar código");
    showAlert($("confirm-alert"), "");
    try {
      const res = await verifyOtp(state.pendingEmail, code, "signup");
      if (res.session) {
        state.session = res.session;
        await refreshAccountState(false, { targetStep: 3, authVia: "otp" });
      } else {
        showAlert($("confirm-alert"), "Correo confirmado. Ahora inicia sesión con tu contraseña.", "ok");
        setAuthTab("login");
        $("login-email").value = state.pendingEmail;
        showView("auth");
        setWizardStep(2);
      }
    } catch (err) {
      showAlert($("confirm-alert"), err.message);
    } finally {
      setLoadingButton(btn, false, "", "Confirmar código");
    }
  });

  $("btn-resend-email").addEventListener("click", async () => {
    if (!state.pendingEmail || state.resendTimer > 0) return;
    showAlert($("confirm-alert"), "");
    try {
      await resendSignup(state.pendingEmail);
      showAlert($("confirm-alert"), "Correo reenviado. Revisa tu bandeja y Spam.", "ok");
      startResendCooldown();
    } catch (err) {
      showAlert($("confirm-alert"), err.message);
    }
  });

  $("btn-confirm-back-login").addEventListener("click", () => {
    setAuthTab("login");
    if (state.pendingEmail) $("login-email").value = state.pendingEmail;
    showView("auth");
  });

  // Recuperación de contraseña (código OTP por correo)
  $("btn-open-forgot").addEventListener("click", () => {
    $("form-login").hidden = true;
    $("form-register").hidden = true;
    $("auth-tabs").hidden = true;
    $("forgot-panel").hidden = false;
    $("form-forgot-request").hidden = false;
    $("form-forgot-verify").hidden = true;
    $("form-forgot-password").hidden = true;
    $("forgot-email").value = $("login-email").value.trim();
    $("forgot-step-desc").textContent = "Te enviaremos un código de verificación a tu correo.";
    showAlert($("auth-alert"), "");
  });

  $("btn-forgot-back").addEventListener("click", () => {
    $("auth-tabs").hidden = false;
    state.recoveryToken = null;
    setAuthTab("login");
  });

  $("form-forgot-request").addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = $("forgot-email").value.trim();
    const btn = $("btn-forgot-send");
    setLoadingButton(btn, true, "Enviando…", "Enviar código");
    showAlert($("auth-alert"), "");
    try {
      await requestPasswordReset(email);
      state.forgotEmail = email.toLowerCase();
      $("form-forgot-request").hidden = true;
      $("form-forgot-verify").hidden = false;
      $("forgot-step-desc").textContent = `Escribe el código de verificación que enviamos a ${state.forgotEmail}.`;
      showAlert($("auth-alert"), "Código enviado. Revisa tu correo y Spam.", "ok");
    } catch (err) {
      showAlert($("auth-alert"), err.message);
    } finally {
      setLoadingButton(btn, false, "", "Enviar código");
    }
  });

  $("form-forgot-verify").addEventListener("submit", async (e) => {
    e.preventDefault();
    const code = $("forgot-code").value.replace(/\s+/g, "").trim();
    const btn = $("btn-forgot-verify");
    setLoadingButton(btn, true, "Verificando…", "Verificar código");
    showAlert($("auth-alert"), "");
    try {
      const res = await verifyOtp(state.forgotEmail, code, "recovery");
      state.recoveryToken = res.session?.access_token || null;
      state.session = res.session || state.session;
      $("form-forgot-verify").hidden = true;
      $("form-forgot-password").hidden = false;
      $("forgot-step-desc").textContent = "Escribe tu nueva contraseña (mínimo 8 caracteres, letras y números).";
      showAlert($("auth-alert"), "Código verificado.", "ok");
    } catch (err) {
      showAlert($("auth-alert"), err.message);
    } finally {
      setLoadingButton(btn, false, "", "Verificar código");
    }
  });

  $("form-forgot-password").addEventListener("submit", async (e) => {
    e.preventDefault();
    const pass = $("forgot-new-pass").value;
    const confirm = $("forgot-new-pass-confirm").value;
    if (!isValidNewPassword(pass)) {
      showAlert($("auth-alert"), "La contraseña debe tener al menos 8 caracteres, con letras y números.");
      return;
    }
    if (pass !== confirm) {
      showAlert($("auth-alert"), "Las contraseñas no coinciden.");
      $("forgot-new-pass-confirm").focus();
      return;
    }
    const btn = $("btn-forgot-save");
    setLoadingButton(btn, true, "Guardando…", "Guardar nueva contraseña");
    showAlert($("auth-alert"), "");
    try {
      await updatePassword(pass, state.recoveryToken);
      state.recoveryToken = null;
      $("auth-tabs").hidden = false;
      if (state.session) {
        await refreshAccountState(false, { targetStep: 3 });
      } else {
        setAuthTab("login");
        $("login-email").value = state.forgotEmail;
        showAlert($("auth-alert"), "Contraseña actualizada. Ya puedes iniciar sesión.", "ok");
      }
    } catch (err) {
      showAlert($("auth-alert"), err.message);
    } finally {
      setLoadingButton(btn, false, "", "Guardar nueva contraseña");
    }
  });

  // Reporte Pago Móvil
  $("form-pm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (state.submitting) return;
    const bankCode = $("pm-bank").value;
    const phone = $("pm-phone").value.replace(/[^0-9+]/g, "").trim();
    const amount = parseAmountInput($("pm-amount").value);
    const reference = $("pm-ref").value.trim();

    if (!/^[0-9]{4}$/.test(bankCode)) {
      showAlert($("dash-alert"), "Selecciona el banco desde donde hiciste el Pago Móvil.");
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      showAlert($("dash-alert"), "Ingresa el monto exacto que pagaste en Bolívares.");
      return;
    }

    const btn = $("btn-submit-pm");
    state.submitting = true;
    setLoadingButton(btn, true, "Enviando reporte…", "Enviar reporte de Pago Móvil");
    showAlert($("dash-alert"), "");
    try {
      await edgePost("submit-payment", {
        plan_type: state.selectedPlan,
        payment_method: "pago_movil",
        reference,
        reported_amount: amount,
        sender_bank_code: bankCode,
        sender_phone: phone,
        sender_binance_id: null,
      });
      const planKey = analyticsPlanKey(state.selectedPlan);
      trackWebEvent("payment_method_selected", { method: "pago_movil" }, "ms:pago_movil");
      trackWebEvent("payment_reported", { plan: planKey, method: "pago_movil" });
      state.showRenewForm = false;
      $("form-pm").reset();
      await refreshAccountState(true);
      showAlert($("dash-alert"), "¡Reporte enviado! Te activaremos en pocos minutos.", "ok");
    } catch (err) {
      showAlert($("dash-alert"), err.message || "No pudimos enviar tu reporte.");
    } finally {
      state.submitting = false;
      setLoadingButton(btn, false, "", "Enviar reporte de Pago Móvil");
    }
  });

  // Reporte Binance
  $("form-binance").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (state.submitting) return;
    const sender = $("bn-sender").value.trim();
    const amount = parseAmountInput($("bn-amount").value);
    const reference = $("bn-ref").value.trim();

    if (sender.length < 2) {
      showAlert($("dash-alert"), "Escribe tu ID, nickname o correo de Binance.");
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      showAlert($("dash-alert"), "Ingresa el monto enviado en USDT.");
      return;
    }

    const btn = $("btn-submit-bn");
    state.submitting = true;
    setLoadingButton(btn, true, "Enviando reporte…", "Enviar reporte de Binance");
    showAlert($("dash-alert"), "");
    try {
      await edgePost("submit-payment", {
        plan_type: state.selectedPlan,
        payment_method: "binance",
        reference,
        reported_amount: amount,
        sender_bank_code: null,
        sender_phone: null,
        sender_binance_id: sender,
      });
      const planKey = analyticsPlanKey(state.selectedPlan);
      trackWebEvent("payment_method_selected", { method: "binance_pay" }, "ms:binance_pay");
      trackWebEvent("payment_reported", { plan: planKey, method: "binance_pay" });
      state.showRenewForm = false;
      $("form-binance").reset();
      await refreshAccountState(true);
      showAlert($("dash-alert"), "¡Reporte enviado! Te activaremos en pocos minutos.", "ok");
    } catch (err) {
      showAlert($("dash-alert"), err.message || "No pudimos enviar tu reporte.");
    } finally {
      state.submitting = false;
      setLoadingButton(btn, false, "", "Enviar reporte de Binance");
    }
  });
}

async function init() {
  wireEvents();
  updatePlanSelectionUI();
  setWizardStep(1, { scroll: false });

  const captured = await captureSessionFromUrlHash();
  const fromEmailRedirect = Boolean(captured?.session);
  if (fromEmailRedirect) {
    state.session = captured.session;
  } else {
    state.session = getStoredSession();
  }

  await loadCheckoutConfig();
  if (state.session) {
    // Si vuelve desde el enlace de confirmación de correo, avanzar directo al Paso 3 con el plan guardado.
    // Si ya tenía sesión previa y entra desde cero, mostrar Paso 1 con aviso discreto de sesión activa.
    await refreshAccountState(true, {
      targetStep: fromEmailRedirect ? 3 : 1,
      scroll: false,
      authVia: fromEmailRedirect ? "email_link" : "session",
    });
  } else {
    showView("auth");
    setWizardStep(1, { scroll: false });
  }
}

init();
