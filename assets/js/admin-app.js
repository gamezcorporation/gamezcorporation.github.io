// Chekash Web · Panel mínimo /admin/ protegido por RPC admin en Supabase (raw_app_meta_data.role = 'admin').
import { getStoredSession, rpc, signIn, signOut } from "./supabase-client.js";

const $ = (id) => document.getElementById(id);
let currentFilter = "pending";

function showAlert(msg, type = "error") {
  const el = $("admin-alert");
  if (!msg) {
    el.hidden = true;
    el.textContent = "";
    return;
  }
  el.className = `alert alert-${type}`;
  el.textContent = msg;
  el.hidden = false;
}

function clearEl(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
}

function fmtMoney(n) {
  return Number(n || 0).toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("es-VE");
}

function kv(label, value) {
  const row = document.createElement("div");
  row.className = "kv-item";
  const a = document.createElement("span");
  a.textContent = label;
  const b = document.createElement("span");
  b.className = "mono";
  b.textContent = value;
  row.appendChild(a);
  row.appendChild(b);
  return row;
}

function setSignedInUI(signedIn) {
  $("admin-login-card").hidden = signedIn;
  $("admin-panel").hidden = !signedIn;
  $("admin-refresh").hidden = !signedIn;
  $("admin-logout").hidden = !signedIn;
}

async function loadRequests() {
  const list = $("admin-list");
  clearEl(list);
  showAlert("");
  try {
    const rows = await rpc("admin_list_payment_requests", {
      p_status: currentFilter,
      p_limit: 50,
    });
    setSignedInUI(true);
    if (!Array.isArray(rows) || rows.length === 0) {
      const empty = document.createElement("div");
      empty.className = "card";
      empty.textContent = "No hay solicitudes en este filtro.";
      list.appendChild(empty);
      return;
    }

    rows.forEach((r) => {
      const card = document.createElement("article");
      card.className = "admin-req";

      const head = document.createElement("div");
      head.className = "admin-req-head";
      const email = document.createElement("strong");
      email.textContent = r.user_email || "—";
      const badge = document.createElement("span");
      badge.className = r.status === "approved" ? "badge badge-lime" : r.status === "rejected" ? "badge badge-alert" : "badge badge-amber";
      badge.textContent = r.status;
      head.appendChild(email);
      head.appendChild(badge);
      card.appendChild(head);

      const kvBox = document.createElement("div");
      kvBox.className = "kv-list";
      kvBox.style.margin = "0";
      kvBox.appendChild(kv("Plan", `${r.plan_type === "yearly" ? "Anual (365d)" : "Mensual (30d)"} · $${fmtMoney(r.amount_usd)}`));
      kvBox.appendChild(kv("Método", r.payment_method === "binance" ? "Binance Pay" : "Pago Móvil"));
      if (r.payment_method === "pago_movil") {
        kvBox.appendChild(kv("Esperado / Reportado", `Bs. ${fmtMoney(r.expected_amount_ves)} / Bs. ${fmtMoney(r.reported_amount)}`));
        kvBox.appendChild(kv("Banco / Teléfono", `${r.sender_bank_code || "—"} · ${r.sender_phone || "—"}`));
      } else {
        kvBox.appendChild(kv("Reportado USDT", `${fmtMoney(r.reported_amount)} USDT`));
        kvBox.appendChild(kv("Emisor Binance", r.sender_binance_id || "—"));
      }
      kvBox.appendChild(kv("Referencia", `${r.reference_raw} (${r.reference_norm})`));
      kvBox.appendChild(kv("Fecha", fmtDate(r.created_at)));
      if (r.rejection_reason) kvBox.appendChild(kv("Motivo rechazo", r.rejection_reason));
      if (r.granted_until) kvBox.appendChild(kv("Vigente hasta", fmtDate(r.granted_until)));
      card.appendChild(kvBox);

      if (r.status === "pending") {
        const actions = document.createElement("div");
        actions.className = "admin-req-actions";

        const btnApprove = document.createElement("button");
        btnApprove.type = "button";
        btnApprove.className = "btn btn-lime btn-sm";
        btnApprove.textContent = r.plan_type === "yearly" ? "Aprobar (+365d)" : "Aprobar (+30d)";
        btnApprove.addEventListener("click", async () => {
          btnApprove.disabled = true;
          try {
            await rpc("admin_review_payment_request", {
              p_request_id: r.id,
              p_action: "approve",
              p_rejection_reason: null,
            });
            showAlert("Pago aprobado y días sumados.", "ok");
            await loadRequests();
          } catch (err) {
            showAlert(err.message);
            btnApprove.disabled = false;
          }
        });

        const btnRejectRef = document.createElement("button");
        btnRejectRef.type = "button";
        btnRejectRef.className = "btn btn-danger btn-sm";
        btnRejectRef.textContent = "Rechazar (Ref. no hallada)";
        btnRejectRef.addEventListener("click", async () => {
          btnRejectRef.disabled = true;
          try {
            await rpc("admin_review_payment_request", {
              p_request_id: r.id,
              p_action: "reject",
              p_rejection_reason: "No encontramos esa referencia en nuestra cuenta. Verifica los dígitos e inténtalo de nuevo.",
            });
            showAlert("Pago rechazado.", "warn");
            await loadRequests();
          } catch (err) {
            showAlert(err.message);
            btnRejectRef.disabled = false;
          }
        });

        const btnRejectAmt = document.createElement("button");
        btnRejectAmt.type = "button";
        btnRejectAmt.className = "btn btn-outline btn-sm";
        btnRejectAmt.textContent = "Rechazar (Monto inválido)";
        btnRejectAmt.addEventListener("click", async () => {
          btnRejectAmt.disabled = true;
          try {
            await rpc("admin_review_payment_request", {
              p_request_id: r.id,
              p_action: "reject",
              p_rejection_reason: "El monto recibido no coincide con el plan seleccionado.",
            });
            showAlert("Pago rechazado.", "warn");
            await loadRequests();
          } catch (err) {
            showAlert(err.message);
            btnRejectAmt.disabled = false;
          }
        });

        actions.appendChild(btnApprove);
        actions.appendChild(btnRejectRef);
        actions.appendChild(btnRejectAmt);
        card.appendChild(actions);
      }

      list.appendChild(card);
    });
  } catch (err) {
    if (err.status === 401 || err.status === 403 || String(err.message).toLowerCase().includes("administrador")) {
      setSignedInUI(false);
    }
    showAlert(err.message || "No pudimos cargar las solicitudes.");
  }
}

document.querySelectorAll("[data-filter]").forEach((btn) => {
  btn.addEventListener("click", () => {
    currentFilter = btn.dataset.filter;
    document.querySelectorAll("[data-filter]").forEach((b) => {
      b.className = b === btn ? "btn btn-lime btn-sm" : "btn btn-outline btn-sm";
    });
    loadRequests();
  });
});

$("admin-login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  showAlert("");
  try {
    await signIn($("adm-email").value.trim(), $("adm-pass").value);
    await loadRequests();
  } catch (err) {
    showAlert(err.message);
  }
});

$("admin-refresh").addEventListener("click", () => loadRequests());
$("admin-logout").addEventListener("click", async () => {
  await signOut();
  setSignedInUI(false);
  showAlert("");
});

if (getStoredSession()) {
  loadRequests();
} else {
  setSignedInUI(false);
}
