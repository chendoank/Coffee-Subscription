/* ============================================================
   Data Store — localStorage persistence matching
   COFFEE SUBSCRIPTION DB (Subscribers & Claims tables)
   ============================================================ */
window.CoffeeApp = window.CoffeeApp || {};

(function (App) {
  const STORAGE_KEY = 'coffee_subscription_db_v1';
  const SETTINGS_KEY = 'coffee_subscription_settings_v1';

  const SUBSCRIBER_HEADERS = [
    'Subscriber_ID',
    'Name',
    'Phone_Number',
    'Subscription-Plan',
    'Start_Date',
    'End_Date',
    'Status',
  ];

  const CLAIM_HEADERS = [
    'Claim_ID',
    'Subscriber_ID',
    'Claim_DateTime',
    'Claim_Date',
    'Drink_Choice',
  ];

  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch {
      return fallback;
    }
  }

  function saveJSON(key, data) {
    try {
      localStorage.setItem(key, JSON.stringify(data));
    } catch (e) {
      console.error('Failed to persist data:', e);
    }
  }

  function normalizeSubscriber(row) {
    const plan = App.formulas.PLANS.includes(row['Subscription-Plan'])
      ? row['Subscription-Plan']
      : '';
    const startDate = row.Start_Date || App.formulas.todayISO();
    const endDate = App.formulas.computeEndDate(plan, startDate);
    return {
      Subscriber_ID: String(row.Subscriber_ID || App.formulas.uniqueId()).trim(),
      Name: String(row.Name || '').trim(),
      Phone_Number: String(row.Phone_Number || '').trim(),
      'Subscription-Plan': plan,
      Start_Date: startDate,
      End_Date: endDate,
      Status: App.formulas.computeStatus(endDate),
    };
  }

  function normalizeClaim(row) {
    const dt = row.Claim_DateTime || App.formulas.nowISO();
    const date = row.Claim_Date || (String(dt).slice(0, 10) || App.formulas.todayISO());
    return {
      Claim_ID: String(row.Claim_ID || App.formulas.uniqueId()).trim(),
      Subscriber_ID: String(row.Subscriber_ID || '').trim(),
      Claim_DateTime: dt,
      Claim_Date: date,
      Drink_Choice: App.formulas.DRINKS.includes(row.Drink_Choice)
        ? row.Drink_Choice
        : row.Drink_Choice || '',
    };
  }

  const initialDb = loadJSON(STORAGE_KEY, { subscribers: [], claims: [] });
  const state = {
    subscribers: Array.isArray(initialDb.subscribers)
      ? initialDb.subscribers.map(normalizeSubscriber)
      : [],
    claims: Array.isArray(initialDb.claims)
      ? initialDb.claims.map(normalizeClaim)
      : [],
    settings: loadJSON(SETTINGS_KEY, {
      Search_Keyword: '',
      'Country Option': 'Indonesia',
      'Language Option': 'English',
      userEmail: 'cnjackly@gmail.com',
      userName: 'Jack Chen',
    }),
  };

  function persist() {
    saveJSON(STORAGE_KEY, {
      subscribers: state.subscribers,
      claims: state.claims,
    });
  }

  function persistSettings() {
    saveJSON(SETTINGS_KEY, state.settings);
  }

  function getSubscribersComputed() {
    return state.subscribers.map((s) =>
      App.formulas.computeSubscriber(s, state.claims)
    );
  }

  function getSubscriberById(id) {
    const raw = state.subscribers.find((s) => s.Subscriber_ID === id);
    if (!raw) return null;
    return App.formulas.computeSubscriber(raw, state.claims);
  }

  function getSubscriberLabel(id) {
    const sub = state.subscribers.find((s) => s.Subscriber_ID === id);
    if (!sub) return id || '';
    return sub.Name || sub.Subscriber_ID;
  }

  function getClaims() {
    return state.claims.slice();
  }

  function getClaimById(id) {
    return state.claims.find((c) => c.Claim_ID === id) || null;
  }

  function addSubscriber(data) {
    const rec = normalizeSubscriber(data);
    if (!rec.Subscriber_ID) throw new Error('Subscriber_ID is required.');
    if (state.subscribers.some((s) => s.Subscriber_ID === rec.Subscriber_ID)) {
      throw new Error(`Subscriber_ID "${rec.Subscriber_ID}" already exists.`);
    }
    state.subscribers.push(rec);
    persist();
    return App.formulas.computeSubscriber(rec, state.claims);
  }

  function updateSubscriber(originalId, data) {
    const idx = state.subscribers.findIndex((s) => s.Subscriber_ID === originalId);
    if (idx === -1) throw new Error('Subscriber not found.');
    const rec = normalizeSubscriber({ ...state.subscribers[idx], ...data });
    if (!rec.Subscriber_ID) throw new Error('Subscriber_ID is required.');
    if (
      rec.Subscriber_ID !== originalId &&
      state.subscribers.some((s) => s.Subscriber_ID === rec.Subscriber_ID)
    ) {
      throw new Error(`Subscriber_ID "${rec.Subscriber_ID}" already exists.`);
    }
    state.subscribers[idx] = rec;
    // Maintain Ref integrity if key changed
    if (rec.Subscriber_ID !== originalId) {
      state.claims = state.claims.map((c) =>
        c.Subscriber_ID === originalId
          ? { ...c, Subscriber_ID: rec.Subscriber_ID }
          : c
      );
    }
    persist();
    return App.formulas.computeSubscriber(rec, state.claims);
  }

  /**
   * Delete subscribers (cascade deletes Claims because Claims.Subscriber_ID IsAPartOf = true!)
   */
  function deleteSubscribers(ids) {
    const idSet = new Set(Array.isArray(ids) ? ids : [ids]);
    state.subscribers = state.subscribers.filter((s) => !idSet.has(s.Subscriber_ID));
    state.claims = state.claims.filter((c) => !idSet.has(c.Subscriber_ID));
    persist();
  }

  function addClaim(data) {
    const rec = normalizeClaim(data);
    if (!rec.Claim_ID) throw new Error('Claim_ID is required.');
    if (!App.formulas.DRINKS.includes(rec.Drink_Choice)) {
      throw new Error('Drink_Choice is required and must be a valid drink.');
    }
    if (state.claims.some((c) => c.Claim_ID === rec.Claim_ID)) {
      throw new Error(`Claim_ID "${rec.Claim_ID}" already exists.`);
    }
    state.claims.push(rec);
    persist();
    return rec;
  }

  function updateClaim(originalId, data) {
    const idx = state.claims.findIndex((c) => c.Claim_ID === originalId);
    if (idx === -1) throw new Error('Claim not found.');
    const rec = normalizeClaim({ ...state.claims[idx], ...data });
    if (!rec.Claim_ID) throw new Error('Claim_ID is required.');
    if (!App.formulas.DRINKS.includes(rec.Drink_Choice)) {
      throw new Error('Drink_Choice is required and must be a valid drink.');
    }
    if (
      rec.Claim_ID !== originalId &&
      state.claims.some((c) => c.Claim_ID === rec.Claim_ID)
    ) {
      throw new Error(`Claim_ID "${rec.Claim_ID}" already exists.`);
    }
    state.claims[idx] = rec;
    persist();
    return rec;
  }

  function deleteClaims(ids) {
    const idSet = new Set(Array.isArray(ids) ? ids : [ids]);
    state.claims = state.claims.filter((c) => !idSet.has(c.Claim_ID));
    persist();
  }

  function loadSampleData() {
    const today = App.formulas.todayISO();
    const d10 = App.formulas.addDays(today, -10);
    const d45 = App.formulas.addDays(today, -45);
    const d2 = App.formulas.addDays(today, -2);
    const d1 = App.formulas.addDays(today, -1);

    const subs = [
      {
        Subscriber_ID: 'a41e8b20',
        Name: 'Maya Pratama',
        Phone_Number: '0812-3456-7890',
        'Subscription-Plan': '1 Month',
        Start_Date: d10,
      },
      {
        Subscriber_ID: 'c933414d',
        Name: 'Budi Santoso',
        Phone_Number: '0813-9876-5432',
        'Subscription-Plan': '3 Months',
        Start_Date: d2,
      },
      {
        Subscriber_ID: '7f20d61a',
        Name: 'Siti Rahma',
        Phone_Number: '0856-1122-3344',
        'Subscription-Plan': '1 Month',
        Start_Date: d45,
      },
    ].map(normalizeSubscriber);

    const claims = [
      {
        Claim_ID: 'e108ab4c',
        Subscriber_ID: 'a41e8b20',
        Claim_DateTime: `${today}T08:42:15`,
        Claim_Date: today,
        Drink_Choice: 'Cafe Latte',
      },
      {
        Claim_ID: '9c34fe12',
        Subscriber_ID: 'a41e8b20',
        Claim_DateTime: `${d1}T09:15:30`,
        Claim_Date: d1,
        Drink_Choice: 'Americano',
      },
      {
        Claim_ID: '5b72dc89',
        Subscriber_ID: 'c933414d',
        Claim_DateTime: `${d1}T14:20:05`,
        Claim_Date: d1,
        Drink_Choice: 'Cappucino',
      },
      {
        Claim_ID: '2d91aa60',
        Subscriber_ID: '7f20d61a',
        Claim_DateTime: `${App.formulas.addDays(today, -20)}T10:05:44`,
        Claim_Date: App.formulas.addDays(today, -20),
        Drink_Choice: 'Americano',
      },
    ].map(normalizeClaim);

    state.subscribers = subs;
    state.claims = claims;
    persist();
  }

  function clearAllData() {
    state.subscribers = [];
    state.claims = [];
    persist();
  }

  function exportAllJSON() {
    const computedSubs = getSubscribersComputed().map((s) => ({
      Subscriber_ID: s.Subscriber_ID,
      Name: s.Name,
      Phone_Number: s.Phone_Number,
      'Subscription-Plan': s['Subscription-Plan'],
      Start_Date: s.Start_Date,
      End_Date: s.End_Date,
      Status: s.Status,
    }));
    return JSON.stringify(
      {
        app: 'COFFEE SUBSCRIPTION',
        version: '1.000058',
        exportedAt: App.formulas.nowISO(),
        Subscribers: computedSubs,
        Claims: state.claims,
      },
      null,
      2
    );
  }

  function importAllJSON(jsonText) {
    const parsed = JSON.parse(jsonText);
    const subs = parsed.Subscribers || parsed.subscribers || [];
    const claims = parsed.Claims || parsed.claims || [];
    if (!Array.isArray(subs) || !Array.isArray(claims)) {
      throw new Error('JSON must contain Subscribers and Claims arrays.');
    }
    state.subscribers = subs.map(normalizeSubscriber);
    state.claims = claims.map(normalizeClaim);
    persist();
  }

  function refreshComputed() {
    state.subscribers = state.subscribers.map(normalizeSubscriber);
    state.claims = state.claims.map(normalizeClaim);
    persist();
  }

  function updateSettings(patch) {
    state.settings = { ...state.settings, ...patch };
    persistSettings();
  }

  App.store = {
    SUBSCRIBER_HEADERS,
    CLAIM_HEADERS,
    getSubscribersComputed,
    getSubscriberById,
    getSubscriberLabel,
    getClaims,
    getClaimById,
    addSubscriber,
    updateSubscriber,
    deleteSubscribers,
    addClaim,
    updateClaim,
    deleteClaims,
    loadSampleData,
    clearAllData,
    exportAllJSON,
    importAllJSON,
    refreshComputed,
    getSettings: () => ({ ...state.settings }),
    updateSettings,
  };
})(window.CoffeeApp);
