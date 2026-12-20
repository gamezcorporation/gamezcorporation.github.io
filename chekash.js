/* Chekash.com · Interacciones v9 (sin dependencias) */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  /* ---- 1. Menú móvil accesible ---- */
  const navIn = $('.topbar-in');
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

  /* ---- 5. Teléfono del Hero interactivo + animación coreografiada producto por producto ---- */
  const heroCatalog = [
    { name: 'Harina PAN 1 kg', tag: 'HARINA P.A.N. 1 KG', usd: 1.45, scale: false },
    { name: 'Aceite 1 L', tag: 'ACEITE VEGETAL 1 L', usd: 3.10, scale: false },
    { name: 'Queso Guayanes', tag: 'QUESO GUAYANES KG', usd: 2.65, scale: true, weight: '0,555 kg', perKgUsd: 4.77 },
    { name: 'Café 250 g', tag: 'CAFÉ MOLIDO 250 G', usd: 3.80, scale: false }
  ];
  let heroMode = 'usd';
  let scannedCount = 1; // arranca con 1 producto ya escaneado y sumado (Harina PAN)
  let activeStep = 0;   // índice del producto actual en el visor (0..3)
  let displayedTotalUsd = heroCatalog[0].usd;
  let totalAnimFrame = 0;
  let demoTimers = [];
  let heroPaused = false;
  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const vfEl = $('[data-hero-vf]');
  const vfStageEl = $('[data-vf-stage]');
  const vfTagEl = $('[data-vf-tag]');
  const vfNameEl = $('[data-vf-name]');
  const vfMetaEl = $('[data-vf-meta]');
  const vfPriceEl = $('[data-vf-price]');
  const vfToastTxtEl = $('[data-vf-toast-txt]');
  const heroListEl = $('[data-hero-list]');
  const heroCountEl = $('[data-hero-count]');
  const heroTotalEl = $('[data-hero-total]');
  const heroEqEl = $('[data-hero-eq]');
  const heroTotalBox = $('[data-hero-total-box]');
  const demoStepBtns = $$('[data-demo-step]');

  const fmtPrice = usd => heroMode === 'usd' ? '$' + fmt(usd) : 'Bs. ' + fmt(usd * liveRate);
  const fmtSub = usd => heroMode === 'usd' ? 'Bs. ' + fmt(usd * liveRate) : '$' + fmt(usd);

  const paintTotal = usd => {
    const bs = usd * liveRate;
    if (heroMode === 'usd') {
      if (heroTotalEl) heroTotalEl.textContent = '$' + fmt(usd);
      if (heroEqEl) heroEqEl.textContent = '≈ Bs. ' + fmt(bs);
    } else {
      if (heroTotalEl) heroTotalEl.textContent = 'Bs. ' + fmt(bs);
      if (heroEqEl) heroEqEl.textContent = '≈ $' + fmt(usd);
    }
  };

  const animateTotalTo = targetUsd => {
    cancelAnimationFrame(totalAnimFrame);
    if (reducedMotion) {
      displayedTotalUsd = targetUsd;
      paintTotal(targetUsd);
      return;
    }
    const startUsd = displayedTotalUsd;
    const t0 = performance.now();
    const dur = 380;
    const tick = now => {
      const p = Math.min(1, (now - t0) / dur);
      const ease = 1 - Math.pow(1 - p, 3);
      displayedTotalUsd = startUsd + (targetUsd - startUsd) * ease;
      paintTotal(displayedTotalUsd);
      if (p < 1) totalAnimFrame = requestAnimationFrame(tick);
      else displayedTotalUsd = targetUsd;
    };
    totalAnimFrame = requestAnimationFrame(tick);
  };

  const renderViewfinderTag = idx => {
    const it = heroCatalog[idx];
    if (!it) return;
    if (vfNameEl) vfNameEl.textContent = it.tag;
    if (vfPriceEl) vfPriceEl.textContent = fmtPrice(it.usd);
    if (vfToastTxtEl) vfToastTxtEl.textContent = '+' + fmtPrice(it.usd);
    if (vfMetaEl) {
      if (it.scale) {
        const pk = heroMode === 'usd' ? '$' + fmt(it.perKgUsd) + '/kg' : 'Bs. ' + fmt(it.perKgUsd * liveRate) + '/kg';
        vfMetaEl.innerHTML = `<span>PESO ${it.weight}</span><span>${pk}</span>`;
        vfMetaEl.hidden = false;
      } else {
        vfMetaEl.hidden = true;
      }
    }
    if (vfTagEl) vfTagEl.classList.toggle('is-scale', Boolean(it.scale));
    demoStepBtns.forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.demoStep) === idx)));
  };

  const renderHeroList = (animateNewest = false) => {
    if (!heroListEl) return;
    const items = heroCatalog.slice(0, scannedCount);
    if (heroCountEl) {
      heroCountEl.textContent = scannedCount === 0
        ? 'Apunta un precio'
        : `${scannedCount} ${scannedCount === 1 ? 'producto' : 'productos'}`;
    }
    // Mantiene siempre 3 filas visibles como máximo (cero saltos de altura del teléfono)
    const visible = items.slice(-3);
    const newestIdx = visible.length - 1;
    if (!visible.length) {
      heroListEl.innerHTML = `<div class="app-empty"><span class="app-empty-ic"><svg class="i"><use href="#i-camera"/></svg></span><span>Escaneando el primer producto…</span></div>`;
      return;
    }
    heroListEl.innerHTML = visible.map((it, i) => {
      const isNew = i === newestIdx;
      return `<div class="app-item${isNew ? ' hi' : ''}${isNew && animateNewest ? ' is-pop' : ''}">
        <span class="app-item-ck"><svg class="i"><use href="#i-check"/></svg></span>
        <div class="app-item-t"><b>${it.name}</b><small class="num">${fmtSub(it.usd)}</small></div>
        <span class="app-item-p num">${fmtPrice(it.usd)}</span>
      </div>`;
    }).join('');
  };

  const renderHeroPhone = () => {
    const rateEl = $('[data-hero-rate]');
    const dateEl = $('[data-hero-date]');
    if (rateEl) rateEl.textContent = `BCV ${fmt(liveRate)}`;
    if (dateEl) dateEl.textContent = liveDate === 'Hoy' ? 'Tasa del día' : `Actualizado ${liveDate}`;
    renderViewfinderTag(activeStep);
    renderHeroList(false);
    const targetUsd = heroCatalog.slice(0, scannedCount).reduce((s, it) => s + it.usd, 0);
    displayedTotalUsd = targetUsd;
    paintTotal(targetUsd);
  };

  const clearDemoTimers = () => {
    demoTimers.forEach(id => clearTimeout(id));
    demoTimers = [];
  };
  const later = (ms, fn) => { const id = setTimeout(fn, ms); demoTimers.push(id); };

  const setVfState = state => {
    if (!vfEl) return;
    vfEl.dataset.state = state;
  };

  const runScanStep = (idx, userTriggered = false) => {
    clearDemoTimers();
    activeStep = idx;
    if (reducedMotion) {
      scannedCount = idx + 1;
      renderViewfinderTag(idx);
      if (vfStageEl) {
        vfStageEl.classList.remove('out');
        vfStageEl.classList.add('in');
      }
      setVfState('lock');
      renderHeroList(false);
      const targetUsd = heroCatalog.slice(0, scannedCount).reduce((s, it) => s + it.usd, 0);
      displayedTotalUsd = targetUsd;
      paintTotal(targetUsd);
      return;
    }
    if (heroPaused && !userTriggered) return;
    if (idx === 0 && scannedCount >= heroCatalog.length) {
      scannedCount = 1;
      renderHeroList(false);
      animateTotalTo(heroCatalog[0].usd);
    }
    renderViewfinderTag(idx);

    // Fase 1: entra la etiqueta del producto al visor
    setVfState('enter');
    if (vfStageEl) {
      vfStageEl.classList.remove('in', 'out');
      void vfStageEl.offsetWidth;
      vfStageEl.classList.add('in');
    }

    // Fase 2: el láser escanea la etiqueta
    later(280, () => setVfState('scan'));

    // Fase 3: encuadre se fija en verde Chekash sobre el precio
    later(980, () => setVfState('lock'));

    // Fase 4: el producto entra en "Compra de hoy" y el Total rueda suavemente
    later(1380, () => {
      setVfState('added');
      scannedCount = Math.max(1, idx + 1);
      renderHeroList(true);
      const targetUsd = heroCatalog.slice(0, scannedCount).reduce((s, it) => s + it.usd, 0);
      animateTotalTo(targetUsd);
      if (heroTotalBox) {
        heroTotalBox.classList.remove('pulse');
        void heroTotalBox.offsetWidth;
        heroTotalBox.classList.add('pulse');
      }
    });

    // Fase 5: sale la etiqueta hacia la izquierda y entra el siguiente producto
    const holdMs = idx === heroCatalog.length - 1 ? 3700 : 2750;
    later(holdMs, () => {
      if (heroPaused) return;
      if (vfStageEl) {
        vfStageEl.classList.remove('in');
        vfStageEl.classList.add('out');
      }
      setVfState('idle');
    });

    later(holdMs + 340, () => {
      if (heroPaused) return;
      const next = (idx + 1) % heroCatalog.length;
      runScanStep(next);
    });
  };

  demoStepBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.demoStep) || 0;
      scannedCount = idx === 0 ? 1 : idx;
      const baseUsd = heroCatalog.slice(0, scannedCount).reduce((s, it) => s + it.usd, 0);
      displayedTotalUsd = baseUsd;
      renderHeroList(false);
      paintTotal(baseUsd);
      runScanStep(idx, true);
    });
  });

  $$('[data-hero-cur]').forEach(btn => {
    btn.addEventListener('click', () => {
      heroMode = btn.dataset.heroCur;
      $$('[data-hero-cur]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
      renderHeroPhone();
    });
  });

  const startHeroDemo = () => {
    activeStep = 0;
    scannedCount = 1;
    displayedTotalUsd = heroCatalog[0].usd;
    renderHeroPhone();
    if (vfStageEl) {
      vfStageEl.classList.remove('out');
      vfStageEl.classList.add('in');
    }
    setVfState('lock');
    if (reducedMotion) return;
    later(1600, () => {
      if (!heroPaused) runScanStep(1);
    });
  };

  const heroDevice = $('.device-frame');
  if (heroDevice && !reducedMotion && 'IntersectionObserver' in window) {
    new IntersectionObserver(entries => {
      const visible = entries[0].isIntersecting;
      heroDevice.classList.toggle('is-offscreen', !visible);
      if (!visible) {
        heroPaused = true;
        clearDemoTimers();
      } else if (heroPaused) {
        heroPaused = false;
        later(600, () => {
          if (!heroPaused) runScanStep((activeStep + 1) % heroCatalog.length);
        });
      }
    }, { threshold: 0.15 }).observe(heroDevice);
  }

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
      li.className = 'st-row';
      li.dataset.extra = '1';
      li.innerHTML = `<span class="st-av ${ex.cls}">${ex.av}</span><span class="st-who">${ex.who}</span><span class="st-prod">${ex.prod}</span><span class="st-price mono">$${fmt(ex.price)}</span>`;
      teamRows.appendChild(li);
      teamTotal += ex.price;
      teamTotalEl.textContent = '$' + fmt(teamTotal);
      if (teamChatEl) teamChatEl.textContent = ex.msg;
      simBtn.textContent = teamStep >= teamExtras.length ? 'Reiniciar demo' : '+ Simular otro escaneo';
    });
  }

  /* ---- 7. Interacción en Factura con IA (#factura) ---- */
  const clearRcHot = () => $$('[data-rc]').forEach(el => el.classList.remove('is-hot'));
  $$('[data-ia-link]').forEach(row => {
    const targets = row.dataset.iaLink.split(',');
    const highlight = on => {
      if (on) clearRcHot();
      targets.forEach(id => {
        const el = $(`[data-rc="${id}"]`);
        if (el) el.classList.toggle('is-hot', on);
      });
    };
    row.addEventListener('mouseenter', () => highlight(true));
    row.addEventListener('mouseleave', () => highlight(false));
    row.addEventListener('focus', () => highlight(true));
    row.addEventListener('blur', () => highlight(false));
    row.addEventListener('click', () => highlight(true));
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
      fill.style.transform = `scaleX(${Math.max(0.02, pct / 100)})`;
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
  const planVes = $('[data-plan-ves]');
  const planCta = $('[data-plan-cta]');
  let planYearly = true;
  const renderPlanVes = () => {
    if (!planVes) return;
    const usd = planYearly ? 19.99 : 2.99;
    planVes.textContent = liveRate > 0 ? `≈ Bs. ${fmt(usd * liveRate)} a tasa BCV` : '';
  };
  $$('[data-plan]').forEach(btn => {
    btn.addEventListener('click', () => {
      planYearly = btn.dataset.plan === 'year';
      $$('[data-plan]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
      if (planPrice) planPrice.textContent = planYearly ? '19,99' : '2,99';
      if (planPer) planPer.textContent = planYearly ? '/ año' : '/ mes';
      if (planNote) planNote.textContent = planYearly
        ? '≈ USD 1,67 al mes · pago único por 365 días'
        : 'Pago único por 30 días · sin renovación automática';
      if (planSave) planSave.textContent = planYearly
        ? 'Ahorras 44 % frente al plan mensual'
        : 'Con el plan anual ahorras 44 %';
      if (planCta) planCta.setAttribute('href', planYearly ? 'premium/?plan=yearly' : 'premium/?plan=monthly');
      renderPlanVes();
    });
  });

  /* ---- 11. Escuchar tasas en vivo de calculadora.js ---- */
  window.addEventListener('chekash:rates', e => {
    if (e.detail && e.detail.usd > 0) {
      liveRate = e.detail.usd;
      if (e.detail.fecha) liveDate = e.detail.fecha;
      renderHeroPhone();
      renderKilo();
      renderPlanVes();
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

  /* ---- 13. Revelado sutil al scroll (una sola vez, GPU-only transform + opacity) ---- */
  if (!reducedMotion && 'IntersectionObserver' in window) {
    const groups = [
      '#escaner .fl-row',
      '#equipo .shared-ticket, #equipo .team-copy',
      '#factura .receipt-sheet, #factura .audit-verdict',
      '#calculadora .calc-info, #calculadora .pc-wrap',
      '#privacidad .privacy-ledger li',
      '#planes .plan-col',
      '#preguntas .faq-ledger'
    ];
    const targets = [];
    groups.forEach(sel => {
      $$(sel).forEach((el, idx) => {
        el.classList.add('reveal-item');
        el.style.setProperty('--reveal-delay', `${Math.min(idx, 3) * 60}ms`);
        targets.push(el);
      });
    });
    const revealObs = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-visible');
        revealObs.unobserve(entry.target);
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    targets.forEach(el => revealObs.observe(el));
  }

  startHeroDemo();
  renderKilo();
  renderBudget();
  renderPlanVes();
})();
