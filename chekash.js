/* Chekash.com · Interacciones v7 (sin dependencias) */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  /* ---- 1. Tema Claro / Oscuro (Claro por defecto como la app) ---- */
  const root = document.documentElement;
  const savedTheme = localStorage.getItem('chekash-theme');
  if (savedTheme === 'dark' || savedTheme === 'light') {
    root.dataset.theme = savedTheme;
  } else {
    root.dataset.theme = 'light';
  }
  const themeBtn = $('[data-theme-toggle]');
  if (themeBtn) {
    const syncThemeLabel = () => {
      const dark = root.dataset.theme === 'dark';
      themeBtn.setAttribute('aria-label', dark ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro');
      themeBtn.setAttribute('title', dark ? 'Modo claro' : 'Modo oscuro');
    };
    syncThemeLabel();
    themeBtn.addEventListener('click', () => {
      root.classList.add('theme-switching');
      root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
      localStorage.setItem('chekash-theme', root.dataset.theme);
      syncThemeLabel();
      void root.offsetWidth;
      requestAnimationFrame(() => root.classList.remove('theme-switching'));
    });
  }

  /* ---- 2. Menú móvil accesible ---- */
  const navIn = $('.nav-in');
  const toggle = $('.nav-toggle');
  const panel = $('#nav-panel');
  const setMenu = open => {
    if (!navIn || !toggle || !panel) return;
    navIn.dataset.open = String(open);
    toggle.setAttribute('aria-expanded', String(open));
    panel.classList.toggle('open', open);
    panel.inert = !open;
  };
  if (toggle && panel) {
    toggle.addEventListener('click', () => setMenu(navIn.dataset.open !== 'true'));
    $$('a', panel).forEach(a => a.addEventListener('click', () => setMenu(false)));
    document.addEventListener('keydown', e => { if (e.key === 'Escape') setMenu(false); });
  }

  /* ---- 3. Detección iOS + compartir enlace ---- */
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isIOS) document.body.classList.add('is-ios');
  const shareBtn = $('[data-share]');
  if (shareBtn) {
    shareBtn.addEventListener('click', async () => {
      const url = 'https://chekash.com/';
      if (navigator.share) {
        try { await navigator.share({ title: 'Chekash', text: 'Escáner de precios y compras en equipo para Android', url }); return; } catch {}
      }
      try { await navigator.clipboard.writeText(url); shareBtn.textContent = 'Enlace copiado'; } catch {}
    });
  }

  /* ---- 4. Formato de dinero (igual que Money.kt) ---- */
  const fmt = v => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    .replace(/[,.]/g, c => (c === ',' ? '.' : ','));

  let liveRate = 939.32;
  let liveDate = 'Hoy';

  /* ---- 5. Teléfono del Hero interactivo (Dólares / Bolívares + tasa en vivo) ---- */
  const heroItems = [
    { name: 'Harina PAN 1 kg', usd: 1.45 },
    { name: 'Aceite 1 L', usd: 3.10 },
    { name: 'Café 250 g', usd: 3.80 }
  ];
  let heroMode = 'usd';
  const renderHeroPhone = () => {
    const rateEl = $('[data-hero-rate]');
    const dateEl = $('[data-hero-date]');
    if (rateEl) rateEl.textContent = `BCV ${fmt(liveRate)}`;
    if (dateEl) dateEl.textContent = liveDate === 'Hoy' ? 'Tasa del día' : `Actualizado ${liveDate}`;

    const rows = $$('[data-hero-item]');
    rows.forEach((row, idx) => {
      const it = heroItems[idx];
      if (!it) return;
      const bs = it.usd * liveRate;
      const main = $('[data-item-main]', row);
      const sub = $('[data-item-sub]', row);
      if (heroMode === 'usd') {
        if (main) main.textContent = '$' + fmt(it.usd);
        if (sub) sub.textContent = 'Bs. ' + fmt(bs);
      } else {
        if (main) main.textContent = 'Bs. ' + fmt(bs);
        if (sub) sub.textContent = '$' + fmt(it.usd);
      }
    });
    const totalUsd = heroItems.reduce((s, it) => s + it.usd, 0);
    const totalBs = totalUsd * liveRate;
    const big = $('[data-hero-total]');
    const eq = $('[data-hero-eq]');
    if (heroMode === 'usd') {
      if (big) big.textContent = '$' + fmt(totalUsd);
      if (eq) eq.textContent = '≈ Bs. ' + fmt(totalBs);
    } else {
      if (big) big.textContent = 'Bs. ' + fmt(totalBs);
      if (eq) eq.textContent = '≈ $' + fmt(totalUsd);
    }
  };
  $$('[data-hero-cur]').forEach(btn => {
    btn.addEventListener('click', () => {
      heroMode = btn.dataset.heroCur;
      $$('[data-hero-cur]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
      renderHeroPhone();
    });
  });

  /* ---- 6. Simulador interactivo de Compras en equipo (#equipo) ---- */
  const teamExtras = [
    { av: 'A', cls: 'a', who: 'Ana', prod: 'Queso blanco 500 g', price: 2.90, msg: 'Ana: Agregué el queso blanco' },
    { av: 'L', cls: 'b', who: 'Luis', prod: 'Pan de sándwich', price: 2.40, msg: 'Luis: Ya metí el pan al carrito' },
    { av: 'T', cls: 'c', who: 'Tú', prod: 'Pasta corta 1 kg', price: 1.65, msg: 'Tú: Listo, vamos a la caja' }
  ];
  let teamStep = 0;
  const teamBaseTotal = 1.20 + 2.10 + 3.50;
  let teamTotal = teamBaseTotal;
  const simBtn = $('[data-team-sim]');
  const teamRows = $('[data-team-rows]');
  const teamTotalEl = $('[data-team-total]');
  const teamChatEl = $('[data-team-chat]');
  if (simBtn && teamRows && teamTotalEl) {
    simBtn.addEventListener('click', () => {
      if (teamStep >= teamExtras.length) {
        $$('[data-extra]', teamRows).forEach(n => n.remove());
        teamStep = 0;
        teamTotal = teamBaseTotal;
        teamTotalEl.textContent = '$' + fmt(teamTotal);
        if (teamChatEl) teamChatEl.textContent = 'Ana: Ya agarré el arroz';
        simBtn.textContent = '+ Simular escaneo en vivo';
        return;
      }
      const ex = teamExtras[teamStep++];
      const li = document.createElement('li');
      li.className = 'tc-row';
      li.dataset.extra = '1';
      li.innerHTML = `<span class="tc-av ${ex.cls}">${ex.av}</span><span class="tc-who">${ex.who}</span><span class="tc-prod">${ex.prod}</span><span class="tc-price num">$${fmt(ex.price)}</span>`;
      teamRows.appendChild(li);
      teamTotal += ex.price;
      teamTotalEl.textContent = '$' + fmt(teamTotal);
      if (teamChatEl) teamChatEl.textContent = ex.msg;
      simBtn.textContent = teamStep >= teamExtras.length ? 'Reiniciar demo' : '+ Simular otro escaneo';
    });
  }

  /* ---- 7. Interacción en Factura con IA (#factura) ---- */
  $$('[data-ia-link]').forEach(row => {
    const targets = row.dataset.iaLink.split(',');
    const highlight = on => {
      targets.forEach(id => {
        const el = $(`[data-rc="${id}"]`);
        if (el) el.classList.toggle('is-hot', on);
      });
    };
    row.addEventListener('mouseenter', () => highlight(true));
    row.addEventListener('mouseleave', () => highlight(false));
    row.addEventListener('focus', () => highlight(true));
    row.addEventListener('blur', () => highlight(false));
  });

  /* ---- 8. Bento interactivo: Por kilo ---- */
  const kiloPricePerKg = 6.40;
  let kiloGrams = 500;
  const renderKilo = () => {
    const usd = (kiloPricePerKg * kiloGrams) / 1000;
    const bs = usd * liveRate;
    const uEl = $('[data-kilo-usd]');
    const bEl = $('[data-kilo-bs]');
    const dEl = $('[data-kilo-desc]');
    if (uEl) uEl.textContent = '$' + fmt(usd);
    if (bEl) bEl.textContent = '≈ Bs. ' + fmt(bs);
    if (dEl) dEl.textContent = `${kiloGrams >= 1000 ? '1 kg' : kiloGrams + ' g'} × $${fmt(kiloPricePerKg)} / kg`;
  };
  $$('[data-kilo-g]').forEach(btn => {
    btn.addEventListener('click', () => {
      kiloGrams = Number(btn.dataset.kiloG);
      $$('[data-kilo-g]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
      renderKilo();
    });
  });

  /* ---- 9. Bento interactivo: Presupuesto con topes rápidos ---- */
  const spent = 34.20;
  let budgetCap = 50;
  const renderBudget = () => {
    const pct = Math.min(100, Math.round((spent / budgetCap) * 100));
    const rem = budgetCap - spent;
    const fill = $('[data-budget-fill]');
    const stat = $('[data-budget-stat]');
    const capEl = $('[data-budget-cap]');
    if (capEl) capEl.textContent = '$' + budgetCap;
    if (fill) {
      fill.style.width = pct + '%';
      fill.classList.toggle('over', rem < 0);
      fill.classList.toggle('warn', rem >= 0 && pct >= 80);
    }
    if (stat) {
      stat.textContent = rem >= 0
        ? `Te quedan $${fmt(rem)} (${pct} % usado)`
        : `Te pasaste por $${fmt(Math.abs(rem))}`;
    }
  };
  $$('[data-cap]').forEach(btn => {
    btn.addEventListener('click', () => {
      budgetCap = Number(btn.dataset.cap);
      $$('[data-cap]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
      renderBudget();
    });
  });

  /* ---- 10. Selector de Planes Anual / Mensual ---- */
  const planPrice = $('[data-plan-price]');
  const planPer = $('[data-plan-per]');
  const planNote = $('[data-plan-note]');
  const planSave = $('[data-plan-save]');
  $$('[data-plan]').forEach(btn => {
    btn.addEventListener('click', () => {
      const yearly = btn.dataset.plan === 'year';
      $$('[data-plan]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
      if (planPrice) planPrice.textContent = yearly ? '19,99' : '2,99';
      if (planPer) planPer.textContent = yearly ? '/ año' : '/ mes';
      if (planNote) planNote.textContent = yearly
        ? '≈ USD 1,67 al mes · se cobra una vez al año'
        : 'Se cobra cada mes · cancelas cuando quieras';
      if (planSave) planSave.textContent = yearly
        ? 'Ahorras 44 % frente al plan mensual'
        : 'Con el plan anual ahorras 44 %';
    });
  });

  /* ---- 11. Escuchar tasas en vivo de calculadora.js ---- */
  window.addEventListener('chekash:rates', e => {
    if (e.detail && e.detail.usd > 0) {
      liveRate = e.detail.usd;
      if (e.detail.fecha) liveDate = e.detail.fecha;
      renderHeroPhone();
      renderKilo();
    }
  });

  /* ---- 12. Barra fija móvil al salir del Hero ---- */
  const heroCta = $('[data-hero-cta]');
  const mobBar = $('[data-mob-bar]');
  if (heroCta && mobBar && 'IntersectionObserver' in window) {
    new IntersectionObserver(entries => {
      mobBar.classList.toggle('show', !entries[0].isIntersecting);
    }, { threshold: 0.1 }).observe(heroCta);
  }

  renderHeroPhone();
  renderKilo();
  renderBudget();
})();
