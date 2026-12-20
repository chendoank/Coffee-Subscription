/* ============================================================
   Shared Google Sheets data store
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
    subscribers: [],
    claims: [],
    legacyDatabase: {
      subscribers: Array.isArray(initialDb.subscribers)
        ? initialDb.subscribers.map(normalizeSubscriber)
        : [],
      claims: Array.isArray(initialDb.claims)
        ? initialDb.claims.map(normalizeClaim)
        : [],
    },
    sharedReady: false,
    settings: loadJSON(SETTINGS_KEY, {
      Search_Keyword: '',
      'Country Option': 'Indonesia',
      'Language Option': 'English',
      userEmail: 'cnjackly@gmail.com',
      userName: 'Jack Chen',
    }),
  };

  function persistSettings() {
    saveJSON(SETTINGS_KEY, state.settings);
  }

  function getSubscribersComputed() {
    return state.subscribers.map((s) =>
      App.formulas.computeSubscriber(s, state.claims)
    );
  }

  function loadSharedDatabase(database) {
    state.subscribers = database.subscribers.map(normalizeSubscriber);
    state.claims = database.claims.map(normalizeClaim);
    state.sharedReady = true;
    return {
      sharedSubscribers: state.subscribers.length,
      sharedClaims: state.claims.length,
      legacySubscribers: state.legacyDatabase.subscribers.length,
      legacyClaims: state.legacyDatabase.claims.length,
    };
  }

  async function importLegacyDatabase() {
    const database = {
      subscribers: state.legacyDatabase.subscribers,
      claims: state.legacyDatabase.claims,
    };
    await App.googleSheets.replaceDatabase(database);
    state.subscribers = database.subscribers.slice();
    state.claims = database.claims.slice();
    state.legacyDatabase = { subscribers: [], claims: [] };
    saveJSON(STORAGE_KEY, { subscribers: [], claims: [] });
  }

  async function reloadSharedDatabase() {
    const database = await App.googleSheets.readDatabase();
    state.subscribers = database.subscribers.map(normalizeSubscriber);
    state.claims = database.claims.map(normalizeClaim);
    state.sharedReady = true;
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

  async function addSubscriber(data) {
    const rec = normalizeSubscriber(data);
    if (!rec.Subscriber_ID) throw new Error('Subscriber_ID is required.');
    if (state.subscribers.some((s) => s.Subscriber_ID === rec.Subscriber_ID)) {
      throw new Error(`Subscriber_ID "${rec.Subscriber_ID}" already exists.`);
    }
    await App.googleSheets.appendRow('Subscribers', rec);
    state.subscribers.push(rec);
    return App.formulas.computeSubscriber(rec, state.claims);
  }

  async function updateSubscriber(originalId, data) {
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
    await App.googleSheets.updateRow('Subscribers', originalId, rec);
    if (rec.Subscriber_ID !== originalId) {
      const remoteDb = await App.googleSheets.readDatabase();
      const relatedClaims = remoteDb.claims.filter((c) => c.Subscriber_ID === originalId);
      await Promise.all(relatedClaims.map((claim) =>
        App.googleSheets.updateRow('Claims', claim.Claim_ID, {
          ...claim,
          Subscriber_ID: rec.Subscriber_ID,
        })
      ));
      state.claims = state.claims.map((c) =>
        c.Subscriber_ID === originalId
          ? { ...c, Subscriber_ID: rec.Subscriber_ID }
          : c
      );
    }
    state.subscribers[idx] = rec;
    return App.formulas.computeSubscriber(rec, state.claims);
  }

  /**
   * Delete subscribers (cascade deletes Claims because Claims.Subscriber_ID IsAPartOf = true!)
   */
  async function deleteSubscribers(ids) {
    const idSet = new Set(Array.isArray(ids) ? ids : [ids]);
    const remoteDb = await App.googleSheets.readDatabase();
    const claimIds = remoteDb.claims
      .filter((claim) => idSet.has(claim.Subscriber_ID))
      .map((claim) => claim.Claim_ID);
    await App.googleSheets.deleteRows('Claims', claimIds);
    await App.googleSheets.deleteRows('Subscribers', Array.from(idSet));
    await reloadSharedDatabase();
  }

  async function addClaim(data) {
    const rec = normalizeClaim(data);
    if (!rec.Claim_ID) throw new Error('Claim_ID is required.');
    if (!App.formulas.DRINKS.includes(rec.Drink_Choice)) {
      throw new Error('Drink_Choice is required and must be a valid drink.');
    }
    if (state.claims.some((c) => c.Claim_ID === rec.Claim_ID)) {
      throw new Error(`Claim_ID "${rec.Claim_ID}" already exists.`);
    }
    await App.googleSheets.appendRow('Claims', rec);
    state.claims.push(rec);
    return rec;
  }

  async function updateClaim(originalId, data) {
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
    await App.googleSheets.updateRow('Claims', originalId, rec);
    state.claims[idx] = rec;
    return rec;
  }

  async function deleteClaims(ids) {
    const idSet = new Set(Array.isArray(ids) ? ids : [ids]);
    await App.googleSheets.deleteRows('Claims', Array.from(idSet));
    await reloadSharedDatabase();
  }

  async function loadSampleData() {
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

    await App.googleSheets.replaceDatabase({ subscribers: subs, claims });
    state.subscribers = subs;
    state.claims = claims;
  }

  async function clearAllData() {
    await App.googleSheets.replaceDatabase({ subscribers: [], claims: [] });
    state.subscribers = [];
    state.claims = [];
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

  async function importAllJSON(jsonText) {
    const parsed = JSON.parse(jsonText);
    const subs = parsed.Subscribers || parsed.subscribers || [];
    const claims = parsed.Claims || parsed.claims || [];
    if (!Array.isArray(subs) || !Array.isArray(claims)) {
      throw new Error('JSON must contain Subscribers and Claims arrays.');
    }
    const database = {
      subscribers: subs.map(normalizeSubscriber),
      claims: claims.map(normalizeClaim),
    };
    await App.googleSheets.replaceDatabase(database);
    state.subscribers = database.subscribers;
    state.claims = database.claims;
  }

  async function refreshComputed() {
    await reloadSharedDatabase();
    state.subscribers = state.subscribers.map(normalizeSubscriber);
    state.claims = state.claims.map(normalizeClaim);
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
    loadSharedDatabase,
    reloadSharedDatabase,
    importLegacyDatabase,
    getLegacyDataCounts: () => ({
      subscribers: state.legacyDatabase.subscribers.length,
      claims: state.legacyDatabase.claims.length,
    }),
    clearLegacyDatabase: () => {
      state.legacyDatabase = { subscribers: [], claims: [] };
      saveJSON(STORAGE_KEY, { subscribers: [], claims: [] });
    },
    isSharedReady: () => state.sharedReady,
    resetSharedState: () => {
      state.subscribers = [];
      state.claims = [];
      state.sharedReady = false;
    },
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
