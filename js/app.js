/* ============================================================
   GRAY LAB — Coffee Subscription (Modern Minimal UI)
   100% functional parity with AppSheet COFFEESUBSCRIPTION-132958979
   ============================================================ */
window.CoffeeApp = window.CoffeeApp || {};

(function (App) {
  const { icons, formulas, store } = App;

  const nav = {
    view: 'Subscribers', // Starting view
    params: {},
    history: [],
    searchQuery: '',
    statusFilter: 'all', // all | ready | claimed | expired
    layoutMode: 'cards', // cards | table
    multiSelect: false,
    selectedIds: new Set(),
    collapsedGroups: new Set(),
    modal: null,
    formDraft: null,
    formError: '',
    authError: '',
    connecting: false,
    saving: false,
    modalBusy: false,
    lastSyncedAt: 0,
    autoSyncing: false,
    transitionDir: 'tab', // 'tab' | 'forward' | 'back' | null
    logoSrc: 'assets/logo.png',
  };

  let toastTimer = null;

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getInitials(name) {
    const clean = String(name || '').trim();
    if (!clean) return '•';
    const parts = clean.split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return clean.slice(0, 2).toUpperCase();
  }

  function getPlanTotalDays(plan) {
    if (plan === '3 Months') return 90;
    if (plan === '1 Month') return 30;
    return 30;
  }

  function getProgressPct(sub) {
    if (sub.Status !== 'Active') return 0;
    const total = getPlanTotalDays(sub['Subscription-Plan']);
    return Math.max(4, Math.min(100, Math.round((sub.Days_Remaining / total) * 100)));
  }

  function renderLogo() {
    if (nav.logoSrc) {
      return `<img class="app-logo-img" src="${escapeHtml(nav.logoSrc)}" alt="Gray Lab" />`;
    }
    return icons.logo;
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.remove('visible');
    }, 2300);
  }

  function navigate(view, params = {}, options = {}) {
    const { pushHistory = true, resetModes = true, direction = 'forward' } = options;
    if (pushHistory) {
      nav.history.push({ view: nav.view, params: nav.params });
    }
    nav.view = view;
    nav.params = params;
    nav.transitionDir = direction;
    if (resetModes) {
      nav.multiSelect = false;
      nav.selectedIds.clear();
    }
    nav.formError = '';
    if (view === 'New Subscription' || view === 'Subscribers_Form') {
      initSubscriberDraft(params.mode === 'edit' ? params.id : null);
    } else if (view === 'Claims_Form') {
      initClaimDraft(params.mode === 'edit' ? params.id : null, params.prefill || {});
    } else {
      nav.formDraft = null;
    }
    render();
    const scrollEl = document.querySelector('.main-scroll');
    if (scrollEl) scrollEl.scrollTop = 0;
  }

  function switchTab(tabView) {
    nav.history = [];
    nav.searchQuery = '';
    nav.multiSelect = false;
    nav.selectedIds.clear();
    navigate(tabView, tabView === 'New Subscription' ? { mode: 'add' } : {}, {
      pushHistory: false,
      resetModes: true,
      direction: 'tab',
    });
  }

  function goBack() {
    const prev = nav.history.pop();
    if (prev) {
      navigate(prev.view, prev.params, {
        pushHistory: false,
        resetModes: true,
        direction: 'back',
      });
    } else {
      switchTab('Subscribers');
    }
  }

  function initSubscriberDraft(editId) {
    if (editId) {
      const existing = store.getSubscriberById(editId);
      if (existing) {
        nav.formDraft = {
          mode: 'edit',
          originalId: existing.Subscriber_ID,
          Subscriber_ID: existing.Subscriber_ID,
          Name: existing.Name || '',
          Phone_Number: existing.Phone_Number || '',
          'Subscription-Plan': existing['Subscription-Plan'] || '',
          Start_Date: existing.Start_Date || formulas.todayISO(),
        };
        return;
      }
    }
    nav.formDraft = {
      mode: 'add',
      originalId: null,
      Subscriber_ID: formulas.uniqueId(),
      Name: '',
      Phone_Number: '',
      'Subscription-Plan': '1 Month',
      Start_Date: formulas.todayISO(),
    };
  }

  function initClaimDraft(editId, prefill = {}) {
    if (editId) {
      const existing = store.getClaimById(editId);
      if (existing) {
        nav.formDraft = {
          mode: 'edit',
          originalId: existing.Claim_ID,
          Claim_ID: existing.Claim_ID,
          Subscriber_ID: existing.Subscriber_ID || '',
          Claim_DateTime: existing.Claim_DateTime || formulas.nowISO(),
          Claim_Date: existing.Claim_Date || formulas.todayISO(),
          Drink_Choice: existing.Drink_Choice || '',
        };
        return;
      }
    }
    nav.formDraft = {
      mode: 'add',
      originalId: null,
      Claim_ID: formulas.uniqueId(),
      Subscriber_ID: prefill.Subscriber_ID || '',
      Claim_DateTime: formulas.nowISO(),
      Claim_Date: formulas.todayISO(),
      Drink_Choice: prefill.Drink_Choice || '',
    };
  }

  function filterSubscribers(list) {
    let result = list;
    if (nav.statusFilter === 'ready') {
      result = result.filter((s) => formulas.canClaimDrink(s));
    } else if (nav.statusFilter === 'claimed') {
      result = result.filter((s) => s.Claimed_Today);
    } else if (nav.statusFilter === 'expired') {
      result = result.filter((s) => s.Status === 'Expired');
    }

    const q = nav.searchQuery.trim().toLowerCase();
    if (!q) return result;
    return result.filter((s) =>
      [
        s.Subscriber_ID,
        s.Name,
        s.Phone_Number,
        s['Subscription-Plan'],
        s.Start_Date,
        formulas.formatLongDate(s.Start_Date),
        s.End_Date,
        formulas.formatLongDate(s.End_Date),
        s.Status,
      ]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }

  function filterClaims(list) {
    const q = nav.searchQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter((c) => {
      const subName = store.getSubscriberLabel(c.Subscriber_ID);
      return [
        c.Claim_ID,
        c.Subscriber_ID,
        subName,
        c.Claim_DateTime,
        formulas.formatDateTime(c.Claim_DateTime),
        c.Claim_Date,
        formulas.formatLongDate(c.Claim_Date),
        c.Drink_Choice,
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }

  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 500);
  }

  /* ------------------------------------------------------------
     Navigation Chrome: Desktop Sidebar + Mobile Topbar + Floating Pill Nav
     ------------------------------------------------------------ */
  function renderSidebar() {
    const subs = store.getSubscribersComputed();
    const claims = store.getClaims();
    const settings = store.getSettings();
    const initial = (settings.userName || settings.userEmail || 'C').charAt(0).toUpperCase();

    const activeView =
      nav.view === 'Subscribers_Detail' || nav.view === 'Subscribers_Form'
        ? 'Subscribers'
        : nav.view === 'Claims_Detail' || nav.view === 'Claims_Form'
          ? 'Claims'
          : nav.view;

    return `
      <aside class="sidebar" aria-label="Sidebar navigation">
        <div class="sidebar-brand">
          <div class="brand-logo-wrap">${renderLogo()}</div>
          <div class="brand-text">
            <span class="brand-name">Gray Lab</span>
            <span class="brand-sub">Coffee Subscription</span>
          </div>
        </div>

        <button class="sidebar-cta" data-action="add-subscriber">
          ${icons.plus}
          <span>New Subscription</span>
        </button>

        <nav class="sidebar-nav">
          <div class="nav-section-label">Workspace</div>
          <button class="side-link ${activeView === 'Subscribers' ? 'active' : ''}" data-action="nav-tab" data-tab="Subscribers">
            <span class="side-link-left">${icons.users}<span>Subscribers</span></span>
            <span class="side-count">${subs.length}</span>
          </button>
          <button class="side-link ${activeView === 'Claims' ? 'active' : ''}" data-action="nav-tab" data-tab="Claims">
            <span class="side-link-left">${icons.checkCircle}<span>Claims</span></span>
            <span class="side-count">${claims.length}</span>
          </button>
          <button class="side-link ${activeView === 'Claim History' ? 'active' : ''}" data-action="nav-tab" data-tab="Claim History">
            <span class="side-link-left">${icons.history}<span>Claim History</span></span>
          </button>

          <div class="nav-section-label" style="margin-top:12px">System</div>
          <button class="side-link ${activeView === 'Settings' ? 'active' : ''}" data-action="nav-tab" data-tab="Settings">
            <span class="side-link-left">${icons.settings}<span>Settings</span></span>
          </button>
          <button class="side-link" data-action="open-about">
            <span class="side-link-left">${icons.info}<span>About App</span></span>
          </button>
        </nav>

        <div class="sidebar-footer">
          <div class="sidebar-user">
            <div class="avatar">${escapeHtml(initial)}</div>
            <div class="user-meta">
              <div class="user-name">${escapeHtml(App.googleSheets.getUser().name || settings.userName || 'User')}</div>
              <div class="user-email">${escapeHtml(App.googleSheets.getUser().email || settings.userEmail || '')}</div>
            </div>
          </div>
          <button class="btn btn-ghost btn-sm" data-action="google-sign-out" style="width:100%;margin-top:10px">Sign out</button>
        </div>
      </aside>
    `;
  }

  function renderMobileTopbar() {
    return `
      <div class="mobile-topbar">
        <div class="mobile-brand">
          <div class="brand-logo-wrap">${renderLogo()}</div>
          <span class="mobile-brand-name">Coffee Subscription</span>
        </div>
        <button class="btn btn-primary btn-sm" data-action="add-subscriber">
          ${icons.plus}
          <span>Add</span>
        </button>
      </div>
    `;
  }

  function renderMobileNav() {
    const activeView =
      nav.view === 'Subscribers_Detail' || nav.view === 'Subscribers_Form'
        ? 'Subscribers'
        : nav.view === 'Claims_Detail' || nav.view === 'Claims_Form'
          ? 'Claims'
          : nav.view;

    const tabs = [
      { id: 'Subscribers', label: 'Members', icon: icons.users },
      { id: 'Claims', label: 'Claims', icon: icons.checkCircle },
      { id: 'Claim History', label: 'History', icon: icons.history },
      { id: 'Settings', label: 'Settings', icon: icons.settings },
    ];

    return `
      <nav class="mobile-nav" aria-label="Bottom navigation">
        ${tabs
          .map(
            (t) => `
          <button class="mob-tab ${activeView === t.id ? 'active' : ''}" data-action="nav-tab" data-tab="${escapeHtml(t.id)}">
            ${t.icon}
            <span>${escapeHtml(t.label)}</span>
          </button>
        `
          )
          .join('')}
      </nav>
    `;
  }

  function renderBulkBar() {
    if (!nav.multiSelect) return '';
    const count = nav.selectedIds.size;
    return `
      <div class="bulk-bar">
        <span><strong>${count}</strong> selected</span>
        <div class="bulk-bar-actions">
          <button class="btn btn-ghost btn-sm" data-action="cancel-multiselect">Cancel</button>
          <button class="btn btn-danger btn-sm" data-action="bulk-delete" ${count === 0 ? 'disabled style="opacity:0.4;pointer-events:none"' : ''}>
            ${icons.trash}<span>Delete</span>
          </button>
        </div>
      </div>
    `;
  }

  /* ------------------------------------------------------------
     View 1: Subscribers (KPI strip + filter pills + modern cards / table toggle)
     ------------------------------------------------------------ */
  function renderSubscribersView() {
    const allSubs = store.getSubscribersComputed();
    const activeCount = allSubs.filter((s) => s.Status === 'Active').length;
    const readyCount = allSubs.filter((s) => formulas.canClaimDrink(s)).length;
    const claimedTodayCount = allSubs.filter((s) => s.Claimed_Today).length;

    const headerHtml = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Subscribers</h1>
          <div class="page-subtitle">${allSubs.length} total member${allSubs.length === 1 ? '' : 's'}</div>
        </div>
        <div class="page-actions">
          <button class="btn-icon ${nav.multiSelect ? 'active' : ''}" data-action="toggle-multiselect" title="Select multiple" aria-label="Select multiple">
            ${icons.multiSelect}
          </button>
          <button class="btn-icon" id="btn-sync" data-action="sync" title="Recalculate & sync" aria-label="Sync">
            ${icons.sync}
          </button>
          <button class="btn btn-primary" data-action="add-subscriber">
            ${icons.plus}<span>New Subscription</span>
          </button>
        </div>
      </div>
    `;

    const statsHtml = `
      <div class="stats-grid">
        <button class="stat-card clickable" style="--i:0" data-action="set-status-filter" data-filter="all">
          <div class="stat-label"><span>Active</span><span class="stat-dot green"></span></div>
          <div class="stat-value">${activeCount}</div>
        </button>
        <button class="stat-card clickable" style="--i:1" data-action="set-status-filter" data-filter="ready">
          <div class="stat-label"><span>Ready to Claim</span><span class="stat-dot crema"></span></div>
          <div class="stat-value">${readyCount}</div>
        </button>
        <button class="stat-card clickable" style="--i:2" data-action="set-status-filter" data-filter="claimed">
          <div class="stat-label"><span>Claimed Today</span><span class="stat-dot blue"></span></div>
          <div class="stat-value">${claimedTodayCount}</div>
        </button>
      </div>
    `;

    if (allSubs.length === 0) {
      return `
        <div class="content-wrap">
          ${headerHtml}
          ${statsHtml}
          <div class="empty-state">
            <div class="empty-icon">${icons.coffeeTogo}</div>
            <div class="empty-title">No subscribers yet</div>
            <div class="empty-desc">Add your first member to start tracking plans and daily drink claims, or load sample data to explore.</div>
            <div class="empty-actions">
              <button class="btn btn-primary" data-action="add-subscriber">${icons.userPlus}<span>New Subscription</span></button>
              <button class="btn" data-action="load-sample">Load Sample Data</button>
            </div>
          </div>
        </div>
      `;
    }

    const toolbarHtml = `
      <div class="toolbar">
        <div class="search-box">
          ${icons.search}
          <input id="search-input" type="search" placeholder="Search name, phone, plan, or ID..." value="${escapeHtml(nav.searchQuery)}" autocomplete="off" />
          ${
            nav.searchQuery
              ? `<button class="search-clear" data-action="clear-search" aria-label="Clear search">${icons.close}</button>`
              : ''
          }
        </div>
        <div class="toolbar-right">
          <div class="segmented" role="group" aria-label="Filter subscribers">
            ${[
              { id: 'all', label: 'All' },
              { id: 'ready', label: 'Ready' },
              { id: 'claimed', label: 'Claimed' },
              { id: 'expired', label: 'Expired' },
            ]
              .map(
                (f) => `
              <button class="seg-btn ${nav.statusFilter === f.id ? 'active' : ''}" data-action="set-status-filter" data-filter="${f.id}">
                ${f.label}
              </button>
            `
              )
              .join('')}
          </div>
          <div class="segmented" role="group" aria-label="Layout view">
            <button class="seg-btn ${nav.layoutMode === 'cards' ? 'active' : ''}" data-action="set-layout" data-layout="cards" title="Card list" aria-label="Card list">
              ${icons.layoutList}
            </button>
            <button class="seg-btn ${nav.layoutMode === 'table' ? 'active' : ''}" data-action="set-layout" data-layout="table" title="Table view" aria-label="Table view">
              ${icons.table}
            </button>
          </div>
        </div>
      </div>
    `;

    const filtered = filterSubscribers(allSubs);
    let listHtml = '';

    if (filtered.length === 0) {
      listHtml = `
        <div class="empty-state" style="padding:40px 20px">
          <div class="empty-title">No matching subscribers</div>
          <div class="empty-desc">Try a different search term or reset your filter.</div>
          <div class="empty-actions">
            <button class="btn" data-action="reset-filters">Reset filters</button>
          </div>
        </div>
      `;
    } else {
      // Sort: Name ASC, Status ASC (matching AppSheet)
      const sorted = filtered.slice().sort((a, b) => {
        const cmp = (a.Name || '').localeCompare(b.Name || '');
        if (cmp !== 0) return cmp;
        return (a.Status || '').localeCompare(b.Status || '');
      });

      // Group by: Status ASC with COUNT
      const groupMap = new Map();
      sorted.forEach((s) => {
        const g = s.Status || 'Expired';
        if (!groupMap.has(g)) groupMap.set(g, []);
        groupMap.get(g).push(s);
      });
      const groupKeys = Array.from(groupMap.keys()).sort((a, b) => a.localeCompare(b));

      if (nav.layoutMode === 'table') {
        listHtml = groupKeys
          .map((gKey) => {
            const rows = groupMap.get(gKey);
            const collapsed = nav.collapsedGroups.has(gKey);
            return `
              <div class="group-block">
                <button class="group-heading" data-action="toggle-group" data-group="${escapeHtml(gKey)}">
                  ${collapsed ? icons.chevronRight : icons.chevronDown}
                  <span>${escapeHtml(gKey)}</span>
                  <span class="group-count">${rows.length}</span>
                </button>
                ${
                  collapsed
                    ? ''
                    : `
                  <div class="table-card">
                    <div class="table-scroll">
                      <table class="data-table">
                        <thead>
                          <tr>
                            ${nav.multiSelect ? '<th style="width:40px"></th>' : ''}
                            <th>Name</th>
                            <th>Phone_Number</th>
                            <th>Claimed_Today</th>
                            <th>Subscription-Plan</th>
                            <th>End_Date</th>
                            <th>Days_Remaining</th>
                            <th>Claims</th>
                            <th style="text-align:right">Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          ${rows
                            .map((s) => {
                              const selected = nav.selectedIds.has(s.Subscriber_ID);
                              const canClaim = formulas.canClaimDrink(s);
                              return `
                              <tr class="${selected ? 'selected' : ''}" data-action="open-subscriber" data-id="${escapeHtml(s.Subscriber_ID)}">
                                ${
                                  nav.multiSelect
                                    ? `<td data-stop="true"><input type="checkbox" class="row-checkbox" data-action="toggle-select" data-id="${escapeHtml(s.Subscriber_ID)}" ${selected ? 'checked' : ''} /></td>`
                                    : ''
                                }
                                <td style="font-weight:600">${escapeHtml(s.Name || s.Subscriber_ID)}</td>
                                <td style="color:var(--text-secondary)">${escapeHtml(s.Phone_Number || '—')}</td>
                                <td><span class="pill ${s.Claimed_Today ? 'pill-claimed' : 'pill-plan'}">${s.Claimed_Today ? 'YES' : 'NO'}</span></td>
                                <td><span class="pill pill-plan">${escapeHtml(s['Subscription-Plan'] || '—')}</span></td>
                                <td style="color:var(--text-secondary)">${escapeHtml(formulas.formatLongDate(s.End_Date) || '—')}</td>
                                <td class="num">${s.Days_Remaining}</td>
                                <td class="num">${s['Related Claims'].length}</td>
                                <td style="text-align:right" data-stop="true">
                                  ${
                                    canClaim
                                      ? `<button class="btn btn-crema btn-sm" data-action="claim-drink" data-id="${escapeHtml(s.Subscriber_ID)}">${icons.coffeeTogo}<span>Claim</span></button>`
                                      : `<span class="mono">${escapeHtml(s.Subscriber_ID)}</span>`
                                  }
                                </td>
                              </tr>
                            `;
                            })
                            .join('')}
                        </tbody>
                      </table>
                    </div>
                  </div>
                `
                }
              </div>
            `;
          })
          .join('');
      } else {
        listHtml = groupKeys
          .map((gKey) => {
            const rows = groupMap.get(gKey);
            const collapsed = nav.collapsedGroups.has(gKey);
            return `
              <div class="group-block">
                <button class="group-heading" data-action="toggle-group" data-group="${escapeHtml(gKey)}">
                  ${collapsed ? icons.chevronRight : icons.chevronDown}
                  <span>${escapeHtml(gKey)}</span>
                  <span class="group-count">${rows.length}</span>
                </button>
                ${
                  collapsed
                    ? ''
                    : `
                  <div class="card-list">
                    ${rows
                      .map((s, idx) => {
                        const selected = nav.selectedIds.has(s.Subscriber_ID);
                        const canClaim = formulas.canClaimDrink(s);
                        const pct = getProgressPct(s);
                        const animIdx = Math.min(idx, 8);
                        return `
                        <div class="list-card ${selected ? 'selected' : ''}" style="--i:${animIdx}" data-action="open-subscriber" data-id="${escapeHtml(s.Subscriber_ID)}">
                          <div class="list-card-left">
                            ${
                              nav.multiSelect
                                ? `<input type="checkbox" class="row-checkbox" data-stop="true" data-action="toggle-select" data-id="${escapeHtml(s.Subscriber_ID)}" ${selected ? 'checked' : ''} />`
                                : `<div class="avatar">${escapeHtml(getInitials(s.Name || s.Subscriber_ID))}</div>`
                            }
                            <div class="list-card-info">
                              <div class="list-card-title-row">
                                <span class="list-card-title">${escapeHtml(s.Name || s.Subscriber_ID)}</span>
                                <span class="pill ${s.Status === 'Active' ? 'pill-active' : 'pill-expired'}">
                                  <span class="pill-dot"></span>${escapeHtml(s.Status)}
                                </span>
                                ${
                                  s.Claimed_Today
                                    ? `<span class="pill pill-claimed">Claimed Today</span>`
                                    : ''
                                }
                              </div>
                              <div class="list-card-meta">
                                ${s.Phone_Number ? `<span>${escapeHtml(s.Phone_Number)}</span><span class="meta-sep">•</span>` : ''}
                                <span>${escapeHtml(s['Subscription-Plan'] || 'No plan')}</span>
                                <span class="meta-sep">•</span>
                                <span>${s['Related Claims'].length} claim${s['Related Claims'].length === 1 ? '' : 's'}</span>
                              </div>
                            </div>
                          </div>
                          <div class="list-card-right">
                            <div class="days-block">
                              <span class="days-label">${s.Days_Remaining} day${s.Days_Remaining === 1 ? '' : 's'} left</span>
                              <div class="progress-track">
                                <div class="progress-fill ${s.Status === 'Active' ? '' : 'expired'}" style="width:${pct}%"></div>
                              </div>
                            </div>
                            ${
                              canClaim && !nav.multiSelect
                                ? `<button class="btn btn-crema btn-sm" data-stop="true" data-action="claim-drink" data-id="${escapeHtml(s.Subscriber_ID)}">${icons.coffeeTogo}<span>Claim</span></button>`
                                : ''
                            }
                          </div>
                        </div>
                      `;
                      })
                      .join('')}
                  </div>
                `
                }
              </div>
            `;
          })
          .join('');
      }
    }

    return `
      <div class="content-wrap">
        ${headerHtml}
        ${statsHtml}
        ${toolbarHtml}
        ${renderBulkBar()}
        ${listHtml}
      </div>
    `;
  }

  /* ------------------------------------------------------------
     View 2 & 3: Claims (ASC) & Claim History (DESC)
     ------------------------------------------------------------ */
  function renderClaimsView(isHistory) {
    const allClaims = store.getClaims();
    const title = isHistory ? 'Claim History' : 'Claims';
    const subtitle = isHistory
      ? `${allClaims.length} recorded · newest first`
      : `${allClaims.length} recorded · oldest first`;

    const headerHtml = `
      <div class="page-header">
        <div>
          <h1 class="page-title">${title}</h1>
          <div class="page-subtitle">${subtitle}</div>
        </div>
        <div class="page-actions">
          <button class="btn-icon ${nav.multiSelect ? 'active' : ''}" data-action="toggle-multiselect" title="Select multiple" aria-label="Select multiple">
            ${icons.multiSelect}
          </button>
          <button class="btn-icon" id="btn-sync" data-action="sync" title="Sync" aria-label="Sync">
            ${icons.sync}
          </button>
        </div>
      </div>
    `;

    if (allClaims.length === 0) {
      return `
        <div class="content-wrap">
          ${headerHtml}
          <div class="empty-state">
            <div class="empty-icon">${icons.checkCircle}</div>
            <div class="empty-title">No claims recorded</div>
            <div class="empty-desc">Tap <strong>Claim</strong> on any Active subscriber who hasn't claimed today to log their drink.</div>
            <div class="empty-actions">
              <button class="btn" data-action="nav-tab" data-tab="Subscribers">Go to Subscribers</button>
            </div>
          </div>
        </div>
      `;
    }

    const toolbarHtml = `
      <div class="toolbar">
        <div class="search-box">
          ${icons.search}
          <input id="search-input" type="search" placeholder="Search drink, subscriber, date, or ID..." value="${escapeHtml(nav.searchQuery)}" autocomplete="off" />
          ${
            nav.searchQuery
              ? `<button class="search-clear" data-action="clear-search" aria-label="Clear search">${icons.close}</button>`
              : ''
          }
        </div>
        <div class="toolbar-right">
          <div class="segmented" role="group" aria-label="Sort claims">
            <button class="seg-btn ${!isHistory ? 'active' : ''}" data-action="nav-tab" data-tab="Claims">Oldest First</button>
            <button class="seg-btn ${isHistory ? 'active' : ''}" data-action="nav-tab" data-tab="Claim History">Newest First</button>
          </div>
        </div>
      </div>
    `;

    const filtered = filterClaims(allClaims);
    const sorted = filtered.slice().sort((a, b) => {
      const cmp = (a.Claim_DateTime || '').localeCompare(b.Claim_DateTime || '');
      return isHistory ? -cmp : cmp;
    });

    const listHtml =
      sorted.length === 0
        ? `
        <div class="empty-state" style="padding:40px 20px">
          <div class="empty-title">No matching claims</div>
          <button class="btn" data-action="clear-search">Clear search</button>
        </div>
      `
        : `
        <div class="card-list">
          ${sorted
            .map((c, idx) => {
              const subName = store.getSubscriberLabel(c.Subscriber_ID);
              const selected = nav.selectedIds.has(c.Claim_ID);
              const animIdx = Math.min(idx, 8);
              return `
              <div class="list-card ${selected ? 'selected' : ''}" style="--i:${animIdx}" data-action="open-claim" data-id="${escapeHtml(c.Claim_ID)}">
                <div class="list-card-left">
                  ${
                    nav.multiSelect
                      ? `<input type="checkbox" class="row-checkbox" data-stop="true" data-action="toggle-select" data-id="${escapeHtml(c.Claim_ID)}" ${selected ? 'checked' : ''} />`
                      : `<div class="drink-tile">${icons.coffeeTogo}</div>`
                  }
                  <div class="list-card-info">
                    <div class="list-card-title-row">
                      <span class="list-card-title">${escapeHtml(c.Drink_Choice || 'Drink')}</span>
                      <button class="ref-link" data-stop="true" data-action="open-subscriber" data-id="${escapeHtml(c.Subscriber_ID)}">
                        <span>${escapeHtml(subName || '—')}</span>
                        ${icons.arrowUpRight}
                      </button>
                    </div>
                    <div class="list-card-meta">
                      <span>${escapeHtml(formulas.formatDateTime(c.Claim_DateTime))}</span>
                      <span class="meta-sep">•</span>
                      <span class="mono">${escapeHtml(c.Claim_ID)}</span>
                    </div>
                  </div>
                </div>
                <div class="list-card-right">
                  <span class="pill pill-plan">${escapeHtml(formulas.formatLongDate(c.Claim_Date) || '—')}</span>
                </div>
              </div>
            `;
            })
            .join('')}
        </div>
      `;

    return `
      <div class="content-wrap">
        ${headerHtml}
        ${toolbarHtml}
        ${renderBulkBar()}
        ${listHtml}
      </div>
    `;
  }

  /* ------------------------------------------------------------
     Detail View: Subscribers_Detail
     ------------------------------------------------------------ */
  function renderSubscriberDetail() {
    const sub = store.getSubscriberById(nav.params.id);
    if (!sub) {
      return `
        <div class="content-wrap narrow">
          <div class="empty-state">
            <div class="empty-title">Subscriber not found</div>
            <button class="btn" data-action="nav-tab" data-tab="Subscribers">Back to Subscribers</button>
          </div>
        </div>
      `;
    }

    const canClaim = formulas.canClaimDrink(sub);
    const pct = getProgressPct(sub);
    const related = sub['Related Claims']
      .slice()
      .sort((a, b) => (b.Claim_DateTime || '').localeCompare(a.Claim_DateTime || ''));

    return `
      <div class="content-wrap narrow">
        <div class="page-header" style="margin-bottom:16px">
          <div class="page-header-left">
            <button class="btn-icon" data-action="back" title="Back" aria-label="Back">${icons.back}</button>
            <div>
              <div class="page-subtitle" style="margin-top:0">Subscriber Details</div>
            </div>
          </div>
          <div class="page-actions">
            <button class="btn" data-action="edit-current-sub">${icons.edit}<span>Edit</span></button>
            <button class="btn btn-danger" data-action="delete-current-sub">${icons.trash}<span>Delete</span></button>
          </div>
        </div>

        <div class="hero-card">
          <div class="hero-top">
            <div class="hero-identity">
              <div class="avatar lg">${escapeHtml(getInitials(sub.Name || sub.Subscriber_ID))}</div>
              <div>
                <h1 class="hero-name">${escapeHtml(sub.Name || sub.Subscriber_ID)}</h1>
                <div class="hero-sub">
                  <span class="pill ${sub.Status === 'Active' ? 'pill-active' : 'pill-expired'}">
                    <span class="pill-dot"></span>${escapeHtml(sub.Status)}
                  </span>
                  <span class="pill ${sub.Claimed_Today ? 'pill-claimed' : 'pill-plan'}">
                    ${sub.Claimed_Today ? 'Claimed Today' : 'Not Claimed Today'}
                  </span>
                </div>
              </div>
            </div>
            ${
              canClaim
                ? `<button class="btn btn-primary" data-action="claim-drink" data-id="${escapeHtml(sub.Subscriber_ID)}">${icons.coffeeTogo}<span>Claim Drink</span></button>`
                : ''
            }
          </div>

          <div class="hero-progress">
            <div class="hero-progress-top">
              <span>${escapeHtml(sub['Subscription-Plan'] || 'No plan selected')}</span>
              <strong>${sub.Days_Remaining} day${sub.Days_Remaining === 1 ? '' : 's'} remaining</strong>
            </div>
            <div class="progress-track">
              <div class="progress-fill ${sub.Status === 'Active' ? '' : 'expired'}" style="width:${pct}%"></div>
            </div>
          </div>
        </div>

        <div class="meta-grid">
          <div class="meta-cell">
            <div class="meta-cell-label">Phone Number</div>
            <div class="meta-cell-value">${escapeHtml(sub.Phone_Number || '—')}</div>
          </div>
          <div class="meta-cell">
            <div class="meta-cell-label">Subscriber ID</div>
            <div class="meta-cell-value mono" style="font-size:13.5px;color:var(--text-primary)">${escapeHtml(sub.Subscriber_ID)}</div>
          </div>
          <div class="meta-cell">
            <div class="meta-cell-label">Start Date</div>
            <div class="meta-cell-value">${escapeHtml(formulas.formatLongDate(sub.Start_Date) || '—')}</div>
          </div>
          <div class="meta-cell">
            <div class="meta-cell-label">End Date</div>
            <div class="meta-cell-value">${escapeHtml(formulas.formatLongDate(sub.End_Date) || '—')}</div>
          </div>
        </div>

        <div class="section-card">
          <div class="section-card-head">
            <span>Related Claims</span>
            <span class="group-count">${related.length}</span>
          </div>
          ${
            related.length === 0
              ? `<div class="section-empty">No claims recorded for this subscriber yet.</div>`
              : related
                  .map(
                    (c) => `
                  <div class="section-row" data-action="open-claim" data-id="${escapeHtml(c.Claim_ID)}">
                    <div class="list-card-left">
                      <div class="drink-tile" style="width:32px;height:32px;border-radius:8px">${icons.coffeeTogo}</div>
                      <div>
                        <div style="font-weight:600;font-size:14px">${escapeHtml(c.Drink_Choice || '—')}</div>
                        <div style="font-size:12px;color:var(--text-muted)">${escapeHtml(formulas.formatDateTime(c.Claim_DateTime))}</div>
                      </div>
                    </div>
                    <span class="mono">${escapeHtml(c.Claim_ID)}</span>
                  </div>
                `
                  )
                  .join('')
          }
        </div>
      </div>
    `;
  }

  /* ------------------------------------------------------------
     Detail View: Claims_Detail
     ------------------------------------------------------------ */
  function renderClaimDetail() {
    const claim = store.getClaimById(nav.params.id);
    if (!claim) {
      return `
        <div class="content-wrap narrow">
          <div class="empty-state">
            <div class="empty-title">Claim not found</div>
            <button class="btn" data-action="nav-tab" data-tab="Claims">Back to Claims</button>
          </div>
        </div>
      `;
    }
    const subLabel = store.getSubscriberLabel(claim.Subscriber_ID);

    return `
      <div class="content-wrap narrow">
        <div class="page-header" style="margin-bottom:16px">
          <div class="page-header-left">
            <button class="btn-icon" data-action="back" title="Back" aria-label="Back">${icons.back}</button>
            <div class="page-subtitle" style="margin-top:0">Claim Receipt</div>
          </div>
          <div class="page-actions">
            <button class="btn" data-action="edit-current-claim">${icons.edit}<span>Edit</span></button>
            <button class="btn btn-danger" data-action="delete-current-claim">${icons.trash}<span>Delete</span></button>
          </div>
        </div>

        <div class="hero-card">
          <div class="hero-identity">
            <div class="drink-tile" style="width:48px;height:48px;border-radius:14px">${icons.coffeeTogo}</div>
            <div>
              <h1 class="hero-name">${escapeHtml(claim.Drink_Choice || 'Drink Claim')}</h1>
              <div class="hero-sub">
                <span class="mono">${escapeHtml(claim.Claim_ID)}</span>
              </div>
            </div>
          </div>
        </div>

        <div class="meta-grid">
          <div class="meta-cell">
            <div class="meta-cell-label">Subscriber</div>
            <div class="meta-cell-value">
              <button class="ref-link" data-action="open-subscriber" data-id="${escapeHtml(claim.Subscriber_ID)}">
                <span>${escapeHtml(subLabel || '—')}</span>
                ${icons.arrowUpRight}
              </button>
            </div>
          </div>
          <div class="meta-cell">
            <div class="meta-cell-label">Drink Choice</div>
            <div class="meta-cell-value">${escapeHtml(claim.Drink_Choice || '—')}</div>
          </div>
          <div class="meta-cell">
            <div class="meta-cell-label">Claim Date</div>
            <div class="meta-cell-value">${escapeHtml(formulas.formatLongDate(claim.Claim_Date) || '—')}</div>
          </div>
          <div class="meta-cell">
            <div class="meta-cell-label">Claim Date &amp; Time</div>
            <div class="meta-cell-value">${escapeHtml(formulas.formatDateTime(claim.Claim_DateTime) || '—')}</div>
          </div>
        </div>
      </div>
    `;
  }

  /* ------------------------------------------------------------
     Form: New Subscription / Edit Subscriber
     ------------------------------------------------------------ */
  function renderSubscriberForm() {
    const d = nav.formDraft;
    if (!d) return '';
    const isEdit = d.mode === 'edit';
    const preview = formulas.computeSubscriber(
      {
        Subscriber_ID: d.Subscriber_ID,
        Name: d.Name,
        Phone_Number: d.Phone_Number,
        'Subscription-Plan': d['Subscription-Plan'],
        Start_Date: d.Start_Date,
      },
      store.getClaims()
    );

    return `
      <div class="content-wrap narrow">
        <div class="page-header" style="margin-bottom:16px">
          <div class="page-header-left">
            <button class="btn-icon" data-action="cancel-form" title="Back" aria-label="Back">${icons.back}</button>
            <div>
              <h1 class="page-title">${isEdit ? 'Edit Subscriber' : 'New Subscription'}</h1>
              <div class="page-subtitle">End date and status calculate automatically.</div>
            </div>
          </div>
        </div>

        <div class="form-card">
          <form id="subscriber-form" novalidate>
            <div class="form-grid">
              <div class="form-field">
                <label class="form-label" for="sub-name"><span>Name</span></label>
                <input id="sub-name" name="Name" class="form-input" type="text" value="${escapeHtml(d.Name)}" placeholder="Customer name" />
              </div>

              <div class="form-field">
                <label class="form-label" for="sub-phone"><span>Phone Number</span></label>
                <input id="sub-phone" name="Phone_Number" class="form-input" type="tel" value="${escapeHtml(d.Phone_Number)}" placeholder="e.g. 0812-3456-7890" />
              </div>

              <div class="form-field span-2">
                <label class="form-label"><span>Subscription Plan</span></label>
                <div class="choice-grid">
                  <button type="button" class="choice-card ${d['Subscription-Plan'] === '1 Month' ? 'active' : ''}" data-action="select-plan" data-value="1 Month">
                    <span class="choice-card-title">1 Month</span>
                    <span class="choice-card-sub">30 days from start date</span>
                  </button>
                  <button type="button" class="choice-card ${d['Subscription-Plan'] === '3 Months' ? 'active' : ''}" data-action="select-plan" data-value="3 Months">
                    <span class="choice-card-title">3 Months</span>
                    <span class="choice-card-sub">90 days from start date</span>
                  </button>
                </div>
              </div>

              <div class="form-field span-2">
                <label class="form-label" for="sub-start">
                  <span>Start Date</span>
                  <span class="form-hint">Default: Today</span>
                </label>
                <input id="sub-start" name="Start_Date" class="form-input" type="date" value="${escapeHtml(d.Start_Date)}" />
              </div>
            </div>

            <div class="summary-strip">
              <div>
                <div class="summary-item-label">End Date</div>
                <div id="live-end-date" class="summary-item-value">${escapeHtml(formulas.formatLongDate(preview.End_Date) || '—')}</div>
              </div>
              <div>
                <div class="summary-item-label">Status</div>
                <div id="live-status" class="summary-item-value" style="color:${preview.Status === 'Active' ? 'var(--green)' : 'var(--red)'}">
                  ${escapeHtml(preview.Status)}
                </div>
              </div>
              <div>
                <div class="summary-item-label">Days Left</div>
                <div id="live-days" class="summary-item-value">${preview.Days_Remaining}</div>
              </div>
            </div>

            <details class="advanced-toggle">
              <summary class="advanced-summary">
                <span>Record details (Subscriber_ID)</span>
                <span class="mono">${escapeHtml(d.Subscriber_ID)}</span>
              </summary>
              <div class="advanced-body">
                <div class="form-field" style="margin-bottom:0">
                  <label class="form-label" for="sub-id">
                    <span>Subscriber_ID *</span>
                    <span class="form-hint">UNIQUEID()</span>
                  </label>
                  <input id="sub-id" name="Subscriber_ID" class="form-input mono" style="color:var(--text-primary);font-size:13.5px" type="text" required value="${escapeHtml(d.Subscriber_ID)}" />
                </div>
              </div>
            </details>

            ${nav.formError ? `<div class="form-error">${escapeHtml(nav.formError)}</div>` : ''}

            <div class="form-actions">
              <button type="button" class="btn btn-ghost" data-action="cancel-form" ${nav.saving ? 'disabled' : ''}>Cancel</button>
              <button type="button" class="btn btn-primary" data-action="save-form" ${nav.saving ? 'disabled' : ''}>${nav.saving ? 'Saving…' : isEdit ? 'Save Changes' : 'Create Subscription'}</button>
            </div>
          </form>
        </div>
      </div>
    `;
  }

  /* ------------------------------------------------------------
     Form: Claim Drink / Edit Claim
     Exact AppSheet Drink_Choice enum: ["Americano", "Cafe Latte", "Cappucino"]
     ------------------------------------------------------------ */
  function renderClaimForm() {
    const d = nav.formDraft;
    if (!d) return '';
    const isEdit = d.mode === 'edit';
    const subs = store.getSubscribersComputed().sort((a, b) =>
      (a.Name || a.Subscriber_ID).localeCompare(b.Name || b.Subscriber_ID)
    );
    const dtValue = String(d.Claim_DateTime || '').slice(0, 19);

    return `
      <div class="content-wrap narrow">
        <div class="page-header" style="margin-bottom:16px">
          <div class="page-header-left">
            <button class="btn-icon" data-action="cancel-form" title="Back" aria-label="Back">${icons.back}</button>
            <div>
              <h1 class="page-title">${isEdit ? 'Edit Claim' : 'Claim Drink'}</h1>
              <div class="page-subtitle">Choose a drink and confirm the claim record.</div>
            </div>
          </div>
        </div>

        <div class="form-card">
          <form id="claim-form" novalidate>
            <div class="form-field">
              <label class="form-label" for="claim-sub"><span>Subscriber</span></label>
              <select id="claim-sub" name="Subscriber_ID" class="form-select">
                <option value="">Select subscriber...</option>
                ${subs
                  .map(
                    (s) => `
                  <option value="${escapeHtml(s.Subscriber_ID)}" ${d.Subscriber_ID === s.Subscriber_ID ? 'selected' : ''}>
                    ${escapeHtml(s.Name || s.Subscriber_ID)} (${escapeHtml(s.Status)})
                  </option>
                `
                  )
                  .join('')}
              </select>
            </div>

            <div class="form-field">
              <label class="form-label"><span>Drink Choice *</span></label>
              <div class="choice-grid cols-3" role="group" aria-label="Drink choice, required" aria-required="true">
                ${formulas.DRINKS.map(
                  (drink) => `
                  <button type="button" class="choice-card ${d.Drink_Choice === drink ? 'active' : ''}" data-action="select-drink" data-value="${escapeHtml(drink)}">
                    <span class="choice-card-title">${escapeHtml(drink)}</span>
                    <span class="choice-card-sub">Single cup</span>
                  </button>
                `
                ).join('')}
              </div>
            </div>

            <div class="form-grid">
              <div class="form-field">
                <label class="form-label" for="claim-date"><span>Claim Date</span></label>
                <input id="claim-date" name="Claim_Date" class="form-input" type="date" value="${escapeHtml(d.Claim_Date)}" />
              </div>
              <div class="form-field">
                <label class="form-label" for="claim-dt"><span>Date &amp; Time</span></label>
                <input id="claim-dt" name="Claim_DateTime" class="form-input" type="datetime-local" step="1" value="${escapeHtml(dtValue)}" />
              </div>
            </div>

            <details class="advanced-toggle">
              <summary class="advanced-summary">
                <span>Record details (Claim_ID)</span>
                <span class="mono">${escapeHtml(d.Claim_ID)}</span>
              </summary>
              <div class="advanced-body">
                <div class="form-field" style="margin-bottom:0">
                  <label class="form-label" for="claim-id">
                    <span>Claim_ID *</span>
                    <span class="form-hint">UNIQUEID()</span>
                  </label>
                  <input id="claim-id" name="Claim_ID" class="form-input mono" style="color:var(--text-primary);font-size:13.5px" type="text" required value="${escapeHtml(d.Claim_ID)}" />
                </div>
              </div>
            </details>

            ${nav.formError ? `<div class="form-error">${escapeHtml(nav.formError)}</div>` : ''}

            <div class="form-actions">
              <button type="button" class="btn btn-ghost" data-action="cancel-form" ${nav.saving ? 'disabled' : ''}>Cancel</button>
              <button type="button" class="btn btn-primary" data-action="save-form" ${nav.saving ? 'disabled' : ''}>${nav.saving ? 'Saving…' : isEdit ? 'Save Changes' : 'Confirm Claim'}</button>
            </div>
          </form>
        </div>
      </div>
    `;
  }

  /* ------------------------------------------------------------
     Settings View
     ------------------------------------------------------------ */
  function renderSettingsView() {
    const subsCount = store.getSubscribersComputed().length;
    const claimsCount = store.getClaims().length;
    const settings = store.getSettings();
    const gUser = App.googleSheets.getUser();
    const lastSyncText = nav.lastSyncedAt
      ? new Date(nav.lastSyncedAt).toLocaleTimeString('en-US', {
          hour: 'numeric',
          minute: '2-digit',
          second: '2-digit',
        })
      : 'Not synced yet';

    return `
      <div class="content-wrap narrow">
        <div class="page-header">
          <div>
            <h1 class="page-title">Settings</h1>
            <div class="page-subtitle">Manage shared records, backups, and account.</div>
          </div>
        </div>

        <div class="settings-stack">
          <div class="settings-card">
            <div class="settings-title">Google Account</div>
            <div class="settings-desc">
              Signed in as <strong>${escapeHtml((gUser && gUser.name) || settings.userName || 'Google user')}</strong>${(gUser && gUser.email) || settings.userEmail ? ` (${escapeHtml((gUser && gUser.email) || settings.userEmail)})` : ''}.<br/>
              Last synced: <strong>${escapeHtml(lastSyncText)}</strong>
            </div>
            <div class="btn-row">
              <button class="btn" data-action="sync">${icons.sync}<span>Sync Now</span></button>
              <button class="btn btn-danger" data-action="google-sign-out">Sign out</button>
            </div>
          </div>

          <div class="settings-card">
            <div class="settings-title">Data &amp; Export</div>
            <div class="settings-desc">
              Storing <strong>${subsCount}</strong> subscriber${subsCount === 1 ? '' : 's'} and <strong>${claimsCount}</strong> claim${claimsCount === 1 ? '' : 's'} in the shared private Google Sheet.
            </div>
            <div class="btn-row">
              <button class="btn" data-action="export-subs-csv">${icons.download}<span>Subscribers CSV</span></button>
              <button class="btn" data-action="export-claims-csv">${icons.download}<span>Claims CSV</span></button>
              <button class="btn" data-action="export-json">${icons.download}<span>Backup JSON</span></button>
              <button class="btn" data-action="import-json">${icons.upload}<span>Restore JSON</span></button>
              <input id="import-json-input" type="file" accept=".json,application/json" style="display:none" />
            </div>
          </div>

          <div class="settings-card">
            <div class="settings-title">Sample Data &amp; Reset</div>
            <div class="settings-desc">
              Replace the shared sheet with example data, or remove all shared subscriber and claim records.
            </div>
            <div class="btn-row">
              <button class="btn" data-action="load-sample">Load Sample Data</button>
              <button class="btn btn-danger" data-action="clear-all-data">${icons.trash}<span>Clear All Data</span></button>
            </div>
          </div>

          <div class="settings-card">
            <div class="settings-title">Profile</div>
            <div class="form-grid" style="margin-top:12px">
              <div class="form-field">
                <label class="form-label" for="set-name"><span>Display Name</span></label>
                <input id="set-name" class="form-input" type="text" value="${escapeHtml(settings.userName || '')}" />
              </div>
              <div class="form-field">
                <label class="form-label" for="set-email"><span>Email</span></label>
                <input id="set-email" class="form-input" type="email" value="${escapeHtml(settings.userEmail || '')}" />
              </div>
            </div>
            <div style="margin-top:14px">
              <button class="btn btn-primary" data-action="save-settings">Save Profile</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  /* ------------------------------------------------------------
     Modal
     ------------------------------------------------------------ */
  function renderModal() {
    if (!nav.modal) return '';
    const m = nav.modal;
    return `
      <div class="modal-backdrop" data-action="modal-backdrop">
        <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="modal-title">
          <div id="modal-title" class="modal-head">${escapeHtml(m.title)}</div>
          <div class="modal-body">${m.bodyHtml}</div>
          <div class="modal-actions">
            ${
              m.cancelLabel !== null
                ? `<button class="btn btn-ghost" data-action="modal-cancel" ${nav.modalBusy ? 'disabled' : ''}>${escapeHtml(m.cancelLabel || 'Cancel')}</button>`
                : ''
            }
            <button class="btn ${m.danger ? 'btn-danger' : 'btn-primary'}" data-action="modal-confirm" ${nav.modalBusy ? 'disabled' : ''}>
              ${nav.modalBusy ? 'Working…' : escapeHtml(m.confirmLabel || 'OK')}
            </button>
          </div>
        </div>
      </div>
    `;
  }

  function openModal(config) {
    nav.modal = config;
    document.getElementById('modal-root').innerHTML = renderModal();
  }

  function openErrorModal(title, error) {
    if (error && error.code === 'AUTH_EXPIRED') return;
    openModal({
      title,
      bodyHtml: escapeHtml(error && error.message ? error.message : 'The operation failed. Please try again.'),
      cancelLabel: null,
      confirmLabel: 'Close',
      onConfirm: closeModal,
    });
  }

  function closeModal() {
    nav.modal = null;
    nav.modalBusy = false;
    document.getElementById('modal-root').innerHTML = '';
  }

  /* ------------------------------------------------------------
     Main Render
     ------------------------------------------------------------ */
  function render() {
    if (!App.googleSheets.isAuthorized() || !store.isSharedReady()) {
      document.getElementById('app').innerHTML = `
        <main class="content-wrap narrow auth-wrap" style="margin:12vh auto 0">
          <div class="form-card" style="padding:32px">
            <div class="sidebar-brand" style="margin-bottom:24px">
              <div class="brand-logo-wrap">${renderLogo()}</div>
              <div class="brand-text">
                <span class="brand-name">Gray Lab</span>
                <span class="brand-sub">Coffee Subscription</span>
              </div>
            </div>
            <h1 class="page-title">Shared subscription database</h1>
            <p class="page-subtitle" style="margin:12px 0 24px">
              Sign in with a Google account that has access to the private subscriber and claims sheet.
            </p>
            ${nav.authError ? `<div class="form-error">${escapeHtml(nav.authError)}</div>` : ''}
            <button class="btn btn-primary" data-action="google-sign-in" ${nav.connecting ? 'disabled' : ''}>
              ${nav.connecting ? 'Connecting…' : 'Sign in with Google'}
            </button>
          </div>
        </main>
      `;
      document.getElementById('modal-root').innerHTML = '';
      return;
    }

    let viewHtml = '';
    if (nav.view === 'Subscribers') viewHtml = renderSubscribersView();
    else if (nav.view === 'Claims') viewHtml = renderClaimsView(false);
    else if (nav.view === 'Claim History') viewHtml = renderClaimsView(true);
    else if (nav.view === 'Subscribers_Detail') viewHtml = renderSubscriberDetail();
    else if (nav.view === 'Claims_Detail') viewHtml = renderClaimDetail();
    else if (nav.view === 'New Subscription' || nav.view === 'Subscribers_Form')
      viewHtml = renderSubscriberForm();
    else if (nav.view === 'Claims_Form') viewHtml = renderClaimForm();
    else if (nav.view === 'Settings') viewHtml = renderSettingsView();

    const animClass = nav.transitionDir ? `anim-${nav.transitionDir}` : '';
    nav.transitionDir = null;

    document.getElementById('app').innerHTML = `
      ${renderSidebar()}
      <div class="workspace">
        ${renderMobileTopbar()}
        <main class="main-scroll ${animClass}">
          ${viewHtml}
        </main>
        ${renderMobileNav()}
      </div>
    `;

    document.getElementById('modal-root').innerHTML = renderModal();

    if (nav.searchQuery) {
      const si = document.getElementById('search-input');
      if (si && document.activeElement !== si) {
        // Keep focus restored only when typing (handled in handleInput)
      }
    }
  }

  /* ------------------------------------------------------------
     Save Handlers
     ------------------------------------------------------------ */
  async function saveCurrentForm() {
    if (!nav.formDraft || nav.saving) return;
    if (nav.view === 'New Subscription' || nav.view === 'Subscribers_Form') {
      const d = nav.formDraft;
      if (!String(d.Subscriber_ID || '').trim()) {
        nav.formError = 'Subscriber_ID is required.';
        render();
        return;
      }
      nav.saving = true;
      nav.formError = '';
      render();
      try {
        if (d.mode === 'edit') {
          await store.updateSubscriber(d.originalId, d);
          nav.lastSyncedAt = Date.now();
          nav.saving = false;
          showToast('Subscriber updated');
          goBack();
        } else {
          await store.addSubscriber(d);
          nav.lastSyncedAt = Date.now();
          nav.saving = false;
          showToast('Subscription created');
          if (nav.history.length > 0) goBack();
          else switchTab('Subscribers');
        }
      } catch (err) {
        nav.saving = false;
        if (err && err.code === 'AUTH_EXPIRED') return;
        nav.formError = err.message || 'Could not save subscriber.';
        render();
      }
    } else if (nav.view === 'Claims_Form') {
      const d = nav.formDraft;
      if (!formulas.DRINKS.includes(d.Drink_Choice)) {
        nav.formError = 'Choose a drink before saving the claim.';
        render();
        return;
      }
      if (!String(d.Claim_ID || '').trim()) {
        nav.formError = 'Claim_ID is required.';
        render();
        return;
      }
      nav.saving = true;
      nav.formError = '';
      render();
      try {
        if (d.mode === 'edit') {
          await store.updateClaim(d.originalId, d);
          nav.lastSyncedAt = Date.now();
          nav.saving = false;
          showToast('Claim updated');
          goBack();
        } else {
          await store.addClaim(d);
          nav.lastSyncedAt = Date.now();
          nav.saving = false;
          showToast('Drink claimed');
          goBack();
        }
      } catch (err) {
        nav.saving = false;
        if (err && err.code === 'AUTH_EXPIRED') return;
        nav.formError = err.message || 'Could not save claim.';
        render();
      }
    }
  }

  /* ------------------------------------------------------------
     Event Delegation
     ------------------------------------------------------------ */
  async function handleClick(e) {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    if (el.dataset.stop === 'true') e.stopPropagation();

    const action = el.dataset.action;

    switch (action) {
      case 'google-sign-in':
        nav.connecting = true;
        nav.authError = '';
        render();
        try {
          const user = await App.googleSheets.authorize();
          const counts = store.loadSharedDatabase(await App.googleSheets.readDatabase());
          nav.lastSyncedAt = Date.now();
          nav.transitionDir = 'tab';
          store.updateSettings({ userName: user.name, userEmail: user.email });
          nav.connecting = false;
          render();
          if (counts.sharedSubscribers === 0 && counts.sharedClaims === 0 &&
              (counts.legacySubscribers > 0 || counts.legacyClaims > 0)) {
            openModal({
              title: 'Import this browser’s existing data?',
              bodyHtml: `The shared sheet is empty. This browser has <strong>${counts.legacySubscribers}</strong> subscriber${counts.legacySubscribers === 1 ? '' : 's'} and <strong>${counts.legacyClaims}</strong> claim${counts.legacyClaims === 1 ? '' : 's'} saved locally. Import them into the shared sheet?`,
              cancelLabel: 'Not now',
              confirmLabel: 'Import Data',
              onConfirm: async () => {
                try {
                  await store.importLegacyDatabase();
                  closeModal();
                  showToast('Existing data imported to the shared sheet');
                  render();
                } catch (error) {
                  closeModal();
                  openErrorModal('Import Failed', error);
                }
              },
            });
          }
        } catch (error) {
          nav.connecting = false;
          nav.authError = error.message || 'Could not connect to Google Sheets.';
          render();
        }
        break;
      case 'google-sign-out':
        App.googleSheets.signOut();
        store.resetSharedState();
        nav.history = [];
        nav.saving = false;
        nav.modalBusy = false;
        nav.lastSyncedAt = 0;
        nav.authError = '';
        render();
        break;
      case 'nav-tab':
        switchTab(el.dataset.tab);
        break;
      case 'back':
        goBack();
        break;
      case 'set-status-filter':
        nav.statusFilter = el.dataset.filter || 'all';
        render();
        break;
      case 'set-layout':
        nav.layoutMode = el.dataset.layout === 'table' ? 'table' : 'cards';
        render();
        break;
      case 'reset-filters':
        nav.statusFilter = 'all';
        nav.searchQuery = '';
        render();
        break;
      case 'clear-search':
        nav.searchQuery = '';
        render();
        break;
      case 'toggle-multiselect':
        nav.multiSelect = !nav.multiSelect;
        if (!nav.multiSelect) nav.selectedIds.clear();
        render();
        break;
      case 'cancel-multiselect':
        nav.multiSelect = false;
        nav.selectedIds.clear();
        render();
        break;
      case 'toggle-select': {
        e.stopPropagation();
        const id = el.dataset.id;
        if (nav.selectedIds.has(id)) nav.selectedIds.delete(id);
        else nav.selectedIds.add(id);
        render();
        break;
      }
      case 'sync': {
        const btn = document.getElementById('btn-sync');
        if (btn) btn.classList.add('spinning');
        try {
          await store.refreshComputed();
          nav.lastSyncedAt = Date.now();
          render();
          showToast('Synced');
        } catch (error) {
          openErrorModal('Sync Failed', error);
        }
        break;
      }
      case 'toggle-group': {
        const g = el.dataset.group;
        if (nav.collapsedGroups.has(g)) nav.collapsedGroups.delete(g);
        else nav.collapsedGroups.add(g);
        render();
        break;
      }
      case 'add-subscriber':
        navigate('Subscribers_Form', { mode: 'add' });
        break;
      case 'open-subscriber': {
        const id = el.dataset.id;
        if (nav.multiSelect && nav.view === 'Subscribers') {
          if (nav.selectedIds.has(id)) nav.selectedIds.delete(id);
          else nav.selectedIds.add(id);
          render();
        } else {
          navigate('Subscribers_Detail', { id });
        }
        break;
      }
      case 'open-claim': {
        const id = el.dataset.id;
        if (nav.multiSelect && (nav.view === 'Claims' || nav.view === 'Claim History')) {
          if (nav.selectedIds.has(id)) nav.selectedIds.delete(id);
          else nav.selectedIds.add(id);
          render();
        } else {
          navigate('Claims_Detail', { id });
        }
        break;
      }
      case 'edit-current-sub':
        navigate('Subscribers_Form', { mode: 'edit', id: nav.params.id });
        break;
      case 'edit-current-claim':
        navigate('Claims_Form', { mode: 'edit', id: nav.params.id });
        break;
      case 'select-plan':
        if (nav.formDraft) {
          const val = el.dataset.value;
          nav.formDraft['Subscription-Plan'] =
            nav.formDraft['Subscription-Plan'] === val ? '' : val;
          render();
        }
        break;
      case 'select-drink':
        if (nav.formDraft) {
          nav.formDraft.Drink_Choice = el.dataset.value;
          nav.formError = '';
          render();
        }
        break;
      case 'cancel-form':
        if (nav.view === 'New Subscription' && nav.history.length === 0) {
          switchTab('Subscribers');
        } else {
          goBack();
        }
        break;
      case 'save-form':
        saveCurrentForm();
        break;
      case 'claim-drink': {
        const subId = el.dataset.id;
        const sub = store.getSubscriberById(subId);
        if (!sub || !formulas.canClaimDrink(sub)) return;
        openModal({
          title: 'Claim Now?',
          bodyHtml: `Record a drink claim today for <strong>${escapeHtml(sub.Name || sub.Subscriber_ID)}</strong>?`,
          cancelLabel: 'No',
          confirmLabel: 'Yes',
          onConfirm: async () => {
            closeModal();
            navigate('Claims_Form', {
              mode: 'add',
              prefill: { Subscriber_ID: sub.Subscriber_ID },
            });
          },
        });
        break;
      }
      case 'delete-current-sub': {
        const sub = store.getSubscriberById(nav.params.id);
        if (!sub) return;
        const relCount = sub['Related Claims'].length;
        openModal({
          title: 'Delete Subscriber?',
          bodyHtml:
            relCount > 0
              ? `Delete <strong>${escapeHtml(sub.Name || sub.Subscriber_ID)}</strong>? This will also delete <strong>${relCount}</strong> related claim${relCount === 1 ? '' : 's'}.`
              : `Delete <strong>${escapeHtml(sub.Name || sub.Subscriber_ID)}</strong>?`,
          cancelLabel: 'Cancel',
          confirmLabel: 'Delete',
          danger: true,
          onConfirm: async () => {
            try {
              await store.deleteSubscribers([sub.Subscriber_ID]);
              closeModal();
              showToast('Subscriber deleted');
              switchTab('Subscribers');
            } catch (error) {
              closeModal();
              openErrorModal('Delete Failed', error);
            }
          },
        });
        break;
      }
      case 'delete-current-claim': {
        const claim = store.getClaimById(nav.params.id);
        if (!claim) return;
        openModal({
          title: 'Delete Claim?',
          bodyHtml: `Delete claim <code>${escapeHtml(claim.Claim_ID)}</code> (${escapeHtml(claim.Drink_Choice || 'no drink selected')})?`,
          cancelLabel: 'Cancel',
          confirmLabel: 'Delete',
          danger: true,
          onConfirm: async () => {
            try {
              await store.deleteClaims([claim.Claim_ID]);
              closeModal();
              showToast('Claim deleted');
              goBack();
            } catch (error) {
              closeModal();
              openErrorModal('Delete Failed', error);
            }
          },
        });
        break;
      }
      case 'bulk-delete': {
        const ids = Array.from(nav.selectedIds);
        if (ids.length === 0) return;
        const isSubs = nav.view === 'Subscribers';
        openModal({
          title: `Delete ${ids.length} item${ids.length === 1 ? '' : 's'}?`,
          bodyHtml: isSubs
            ? `Delete <strong>${ids.length}</strong> subscriber${ids.length === 1 ? '' : 's'} and any related claims?`
            : `Delete <strong>${ids.length}</strong> claim${ids.length === 1 ? '' : 's'}?`,
          cancelLabel: 'Cancel',
          confirmLabel: 'Delete',
          danger: true,
          onConfirm: async () => {
            try {
              if (isSubs) await store.deleteSubscribers(ids);
              else await store.deleteClaims(ids);
              nav.selectedIds.clear();
              nav.multiSelect = false;
              closeModal();
              showToast(`Deleted ${ids.length} item${ids.length === 1 ? '' : 's'}`);
              render();
            } catch (error) {
              closeModal();
              openErrorModal('Delete Failed', error);
            }
          },
        });
        break;
      }
      case 'load-sample':
        openModal({
          title: 'Replace shared data with sample data?',
          bodyHtml: 'This will replace the shared sheet’s current subscribers and claims with examples.',
          cancelLabel: 'Cancel',
          confirmLabel: 'Replace Data',
          danger: true,
          onConfirm: async () => {
            try {
              await store.loadSampleData();
              closeModal();
              showToast('Sample data loaded');
              if (nav.view === 'Settings') render();
              else switchTab('Subscribers');
            } catch (error) {
              closeModal();
              openErrorModal('Could Not Load Sample Data', error);
            }
          },
        });
        break;
      case 'clear-all-data':
        openModal({
          title: 'Clear all data?',
          bodyHtml: 'This removes all subscribers and claims from the shared Google Sheet for every authorized user.',
          cancelLabel: 'Cancel',
          confirmLabel: 'Clear All',
          danger: true,
          onConfirm: async () => {
            try {
              await store.clearAllData();
              closeModal();
              showToast('All data cleared');
              render();
            } catch (error) {
              closeModal();
              openErrorModal('Could Not Clear Data', error);
            }
          },
        });
        break;
      case 'export-subs-csv': {
        const rows = store.getSubscribersComputed();
        downloadFile(
          'Subscribers.csv',
          formulas.toCSV(store.SUBSCRIBER_HEADERS, rows),
          'text/csv;charset=utf-8'
        );
        showToast('Exported Subscribers.csv');
        break;
      }
      case 'export-claims-csv': {
        const rows = store.getClaims();
        downloadFile(
          'Claims.csv',
          formulas.toCSV(store.CLAIM_HEADERS, rows),
          'text/csv;charset=utf-8'
        );
        showToast('Exported Claims.csv');
        break;
      }
      case 'export-json':
        downloadFile(
          'coffee-subscription-backup.json',
          store.exportAllJSON(),
          'application/json'
        );
        showToast('Backup JSON downloaded');
        break;
      case 'import-json': {
        const input = document.getElementById('import-json-input');
        if (input) input.click();
        break;
      }
      case 'save-settings': {
        const userName = (document.getElementById('set-name') || {}).value || '';
        const userEmail = (document.getElementById('set-email') || {}).value || '';
        store.updateSettings({ userName: userName.trim(), userEmail: userEmail.trim() });
        showToast('Profile saved');
        render();
        break;
      }
      case 'open-about':
        openModal({
          title: 'Gray Lab — Coffee Subscription',
          bodyHtml: `
            <p>Modern minimal web app matching your AppSheet <strong>COFFEE SUBSCRIPTION</strong> logic (<code>v1.000058</code>).</p>
            <ul class="schema-list">
              <li><strong>Tables:</strong> <code>Subscribers</code> &amp; <code>Claims</code></li>
              <li><strong>Plans:</strong> <code>1 Month</code> (+30d), <code>3 Months</code> (+90d)</li>
              <li><strong>Drinks:</strong> <code>Americano</code>, <code>Cafe Latte</code>, <code>Cappucino</code></li>
              <li><strong>Rule:</strong> <code>Claim Drink</code> enabled only when Active &amp; unclaimed today</li>
            </ul>
          `,
          cancelLabel: null,
          confirmLabel: 'Close',
          onConfirm: closeModal,
        });
        break;
      case 'modal-cancel':
        if (!nav.modalBusy) closeModal();
        break;
      case 'modal-confirm':
        if (nav.modalBusy) break;
        if (nav.modal && typeof nav.modal.onConfirm === 'function') {
          nav.modalBusy = true;
          document.getElementById('modal-root').innerHTML = renderModal();
          try {
            await nav.modal.onConfirm();
          } finally {
            nav.modalBusy = false;
            if (nav.modal) {
              document.getElementById('modal-root').innerHTML = renderModal();
            }
          }
        } else {
          closeModal();
        }
        break;
      case 'modal-backdrop':
        if (e.target === el) closeModal();
        break;
    }
  }

  function handleInput(e) {
    const t = e.target;
    if (t.id === 'search-input') {
      const pos = t.selectionStart;
      nav.searchQuery = t.value;
      render();
      const si = document.getElementById('search-input');
      if (si) {
        si.focus();
        if (typeof pos === 'number') si.setSelectionRange(pos, pos);
      }
      return;
    }
    if (!nav.formDraft) return;
    if (t.name && Object.prototype.hasOwnProperty.call(nav.formDraft, t.name)) {
      nav.formDraft[t.name] = t.value;
      if (t.id === 'sub-start') {
        const preview = formulas.computeSubscriber(
          {
            Subscriber_ID: nav.formDraft.Subscriber_ID,
            Name: nav.formDraft.Name,
            Phone_Number: nav.formDraft.Phone_Number,
            'Subscription-Plan': nav.formDraft['Subscription-Plan'],
            Start_Date: nav.formDraft.Start_Date,
          },
          store.getClaims()
        );
        const endEl = document.getElementById('live-end-date');
        const statusEl = document.getElementById('live-status');
        const daysEl = document.getElementById('live-days');
        if (endEl) endEl.textContent = formulas.formatLongDate(preview.End_Date) || '—';
        if (statusEl) {
          statusEl.textContent = preview.Status;
          statusEl.style.color =
            preview.Status === 'Active' ? 'var(--green)' : 'var(--red)';
        }
        if (daysEl) daysEl.textContent = String(preview.Days_Remaining);
      }
    }
  }

  function handleChange(e) {
    const t = e.target;
    if (t.id === 'import-json-input' && t.files && t.files[0]) {
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const backupText = String(reader.result);
          const backup = JSON.parse(backupText);
          const subscribers = backup.Subscribers || backup.subscribers || [];
          const claims = backup.Claims || backup.claims || [];
          if (!Array.isArray(subscribers) || !Array.isArray(claims)) {
            throw new Error('JSON must contain Subscribers and Claims arrays.');
          }
          openModal({
            title: 'Replace shared data with this backup?',
            bodyHtml: `This will replace the shared sheet’s current records with <strong>${subscribers.length}</strong> subscriber${subscribers.length === 1 ? '' : 's'} and <strong>${claims.length}</strong> claim${claims.length === 1 ? '' : 's'}.`,
            cancelLabel: 'Cancel',
            confirmLabel: 'Replace Data',
            danger: true,
            onConfirm: async () => {
              try {
                await store.importAllJSON(backupText);
                closeModal();
                showToast('Backup restored');
                render();
              } catch (error) {
                closeModal();
                openErrorModal('Import Failed', error);
              }
            },
          });
        } catch (err) {
          openErrorModal('Import Failed', err);
        }
      };
      reader.readAsText(t.files[0]);
      t.value = '';
      return;
    }
    if (nav.formDraft && t.name && Object.prototype.hasOwnProperty.call(nav.formDraft, t.name)) {
      nav.formDraft[t.name] = t.value;
    }
  }

  function handleKeyDown(e) {
    if (e.key === 'Escape' && nav.modal) closeModal();
  }

  function probeLocalLogo() {
    const img = new Image();
    img.onerror = () => {
      nav.logoSrc = null;
      render();
    };
    img.src = 'assets/logo.png';
  }

  async function handleVisibilityChange() {
    if (document.visibilityState !== 'visible') return;
    if (!App.googleSheets.isAuthorized() || !store.isSharedReady()) return;
    if (nav.saving || nav.autoSyncing || nav.formDraft || nav.modal || nav.multiSelect) return;
    if (Date.now() - nav.lastSyncedAt < 10000) return;
    nav.autoSyncing = true;
    try {
      await store.refreshComputed();
      nav.lastSyncedAt = Date.now();
      render();
    } catch (error) {
      if (error && error.code === 'AUTH_EXPIRED') return;
      console.warn('Background auto-sync skipped:', error);
    } finally {
      nav.autoSyncing = false;
    }
  }

  function init() {
    App.googleSheets.setAuthExpiredHandler((message) => {
      store.resetSharedState();
      nav.saving = false;
      nav.modalBusy = false;
      nav.modal = null;
      nav.formDraft = null;
      nav.formError = '';
      nav.authError = message || 'Your Google session expired. Please sign in again.';
      render();
    });
    document.addEventListener('click', (event) => {
      handleClick(event).catch((error) => openErrorModal('Operation Failed', error));
    });
    document.addEventListener('input', handleInput);
    document.addEventListener('change', handleChange);
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    render();
    probeLocalLogo();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window.CoffeeApp);
