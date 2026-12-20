window.CoffeeApp = window.CoffeeApp || {};

(function (App) {
  const CLIENT_ID =
    '1028190537421-fv6cgogtup9f4u9l81j426oi1808i4vu.apps.googleusercontent.com';
  const SPREADSHEET_ID = '13vGZaZip0lINeC1bi4D2wZiJOReiV8fzMCtgpUWxR3Q';
  const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
  const SCOPE = [
    SHEETS_SCOPE,
    'https://www.googleapis.com/auth/userinfo.profile',
    'https://www.googleapis.com/auth/userinfo.email',
  ].join(' ');
  const SHEETS_API = 'https://sheets.googleapis.com/v4/spreadsheets';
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

  let token = '';
  let tokenExpiresAt = 0;
  let user = null;
  let authorizationPending = null;
  let sheets = {};
  let onAuthExpired = null;

  function createAuthExpiredError(message) {
    const err = new Error(message || 'Your Google session expired. Please sign in again.');
    err.code = 'AUTH_EXPIRED';
    return err;
  }

  function hasValidToken() {
    return Boolean(token) && Date.now() < tokenExpiresAt;
  }

  function clearSession() {
    token = '';
    tokenExpiresAt = 0;
    user = null;
    sheets = {};
  }

  function handleAuthExpired(message) {
    clearSession();
    if (typeof onAuthExpired === 'function') {
      onAuthExpired(message || 'Your Google session expired. Please sign in again.');
    }
  }

  function setAuthExpiredHandler(handler) {
    onAuthExpired = typeof handler === 'function' ? handler : null;
  }

  function getAuthClient(callback) {
    if (!window.google || !window.google.accounts || !window.google.accounts.oauth2) {
      throw new Error('Google sign-in is still loading. Please try again in a moment.');
    }
    return window.google.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID,
      scope: SCOPE,
      include_granted_scopes: true,
      callback,
    });
  }

  function authorize(options = {}) {
    if (hasValidToken()) return Promise.resolve(user);
    if (token && !hasValidToken()) clearSession();
    if (authorizationPending) return authorizationPending;

    const promptMode = options.prompt !== undefined ? options.prompt : 'consent';

    authorizationPending = new Promise((resolve, reject) => {
      try {
        const client = getAuthClient(async (response) => {
          if (response.error || !response.access_token) {
            reject(new Error(response.error_description || response.error || 'Google sign-in failed.'));
            return;
          }
          const grantedScopes = String(response.scope || '').split(/\s+/).filter(Boolean);
          if (!grantedScopes.includes(SHEETS_SCOPE)) {
            reject(
              new Error(
                `Google did not grant the Sheets permission. Granted scopes: ${grantedScopes.join(', ') || 'none reported'}. Check that this OAuth client belongs to the project where the Sheets scope was added, then sign in again.`
              )
            );
            return;
          }
          token = response.access_token;
          const expiresInSec = Number(response.expires_in) || 3600;
          // Refresh/expire 60 seconds early so requests don't fail right at the edge
          tokenExpiresAt = Date.now() + Math.max(60, expiresInSec - 60) * 1000;
          try {
            const profile = await request('https://www.googleapis.com/oauth2/v3/userinfo');
            user = { name: profile.name || profile.email || 'Google user', email: profile.email || '' };
            await initializeSheet();
            resolve(user);
          } catch (error) {
            signOut();
            reject(error);
          }
        });
        client.requestAccessToken({ prompt: promptMode });
      } catch (error) {
        reject(error);
      }
    }).finally(() => {
      authorizationPending = null;
    });

    return authorizationPending;
  }

  function signOut() {
    if (token && window.google && window.google.accounts) {
      window.google.accounts.oauth2.revoke(token, () => {});
    }
    clearSession();
  }

  async function request(url, options = {}) {
    if (!hasValidToken()) {
      const msg = 'Your Google session expired. Please sign in again.';
      handleAuthExpired(msg);
      throw createAuthExpiredError(msg);
    }
    const response = await fetch(url, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(options.headers || {}),
      },
    });
    if (response.status === 401) {
      const msg = 'Your Google session expired. Please sign in again.';
      handleAuthExpired(msg);
      throw createAuthExpiredError(msg);
    }
    const result = response.status === 204 ? null : await response.json();
    if (!response.ok) {
      const message = result && result.error && result.error.message;
      const endpoint = new URL(url).pathname;
      throw new Error(
        `${message || `Google API request failed (${response.status}).`} (${endpoint})`
      );
    }
    return result;
  }

  function valuesUrl(range, suffix = '') {
    const encodedRange = encodeURIComponent(range);
    return `${SHEETS_API}/${SPREADSHEET_ID}/values/${encodedRange}${suffix}`;
  }

  async function initializeSheet() {
    const metadata = await request(
      `${SHEETS_API}/${SPREADSHEET_ID}?fields=sheets.properties(sheetId,title)`
    );
    sheets = Object.fromEntries(
      (metadata.sheets || []).map(({ properties }) => [properties.title, properties.sheetId])
    );
    const addRequests = [];
    for (const [title, headers] of [
      ['Subscribers', SUBSCRIBER_HEADERS],
      ['Claims', CLAIM_HEADERS],
    ]) {
      if (sheets[title] === undefined) {
        addRequests.push({ addSheet: { properties: { title } } });
      }
    }
    if (addRequests.length) {
      const created = await request(`${SHEETS_API}/${SPREADSHEET_ID}:batchUpdate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requests: addRequests }),
      });
      for (const reply of created.replies || []) {
        const properties = reply.addSheet && reply.addSheet.properties;
        if (properties) sheets[properties.title] = properties.sheetId;
      }
    }
    for (const [title, headers] of [
      ['Subscribers', SUBSCRIBER_HEADERS],
      ['Claims', CLAIM_HEADERS],
    ]) {
      const result = await request(valuesUrl(`${title}!A1:Z1`));
      const row = (result.values || [])[0];
      if (!row || row.length === 0 || row.every((cell) => !cell)) {
        await writeValues(`${title}!A1`, [headers]);
      } else if (headers.some((header, index) => row[index] !== header)) {
        throw new Error(
          `The ${title} tab has unexpected column headers. Keep its existing data unchanged and make sure row 1 matches: ${headers.join(', ')}`
        );
      }
    }
  }

  async function readRows(title, headers) {
    const result = await request(valuesUrl(`${title}!A:Z`));
    return (result.values || [])
      .slice(1)
      .filter((row) => row.some((value) => value !== ''))
      .map((row) => Object.fromEntries(headers.map((header, index) => [header, row[index] || ''])));
  }

  async function readDatabase() {
    const [subscribers, claims] = await Promise.all([
      readRows('Subscribers', SUBSCRIBER_HEADERS),
      readRows('Claims', CLAIM_HEADERS),
    ]);
    return { subscribers, claims };
  }

  async function writeValues(range, values) {
    return request(valuesUrl(range, '?valueInputOption=RAW'), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ values }),
    });
  }

  async function appendRow(title, row) {
    const headers = title === 'Subscribers' ? SUBSCRIBER_HEADERS : CLAIM_HEADERS;
    return request(valuesUrl(`${title}!A:${String.fromCharCode(64 + headers.length)}`, ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ values: [headers.map((header) => row[header] || '')] }),
    });
  }

  async function rowNumberForId(title, id) {
    const result = await request(valuesUrl(`${title}!A:A`));
    const index = (result.values || []).findIndex((row, rowIndex) => rowIndex > 0 && row[0] === id);
    return index < 0 ? null : index + 1;
  }

  async function updateRow(title, id, row) {
    const rowNumber = await rowNumberForId(title, id);
    if (rowNumber === null) throw new Error(`${title.slice(0, -1)} not found in the shared sheet.`);
    const headers = title === 'Subscribers' ? SUBSCRIBER_HEADERS : CLAIM_HEADERS;
    await writeValues(`${title}!A${rowNumber}`, [headers.map((header) => row[header] || '')]);
  }

  async function deleteRows(title, ids) {
    if (!ids.length) return;
    const rows = await request(valuesUrl(`${title}!A:A`));
    const targetIds = new Set(ids);
    const indices = (rows.values || [])
      .map((row, rowIndex) => ({ id: row[0], rowIndex }))
      .filter(({ id, rowIndex }) => rowIndex > 0 && targetIds.has(id))
      .map(({ rowIndex }) => rowIndex)
      .sort((a, b) => b - a);
    if (!indices.length) return;
    await request(`${SHEETS_API}/${SPREADSHEET_ID}:batchUpdate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requests: indices.map((rowIndex) => ({
          deleteDimension: {
            range: {
              sheetId: sheets[title],
              dimension: 'ROWS',
              startIndex: rowIndex,
              endIndex: rowIndex + 1,
            },
          },
        })),
      }),
    });
  }

  async function replaceDatabase(database) {
    await Promise.all([
      clearRows('Subscribers', SUBSCRIBER_HEADERS),
      clearRows('Claims', CLAIM_HEADERS),
    ]);
    const writes = [];
    if (database.subscribers.length) {
      writes.push(writeValues('Subscribers!A2', database.subscribers.map((row) => SUBSCRIBER_HEADERS.map((header) => row[header] || ''))));
    }
    if (database.claims.length) {
      writes.push(writeValues('Claims!A2', database.claims.map((row) => CLAIM_HEADERS.map((header) => row[header] || ''))));
    }
    await Promise.all(writes);
  }

  async function clearRows(title, headers) {
    await request(`${valuesUrl(`${title}!A2:${String.fromCharCode(64 + headers.length)}`)}:clear`, {
      method: 'POST',
    });
  }

  App.googleSheets = {
    authorize,
    signOut,
    setAuthExpiredHandler,
    isAuthorized: hasValidToken,
    getUser: () => user,
    getTokenExpiresAt: () => tokenExpiresAt,
    readDatabase,
    appendRow,
    updateRow,
    deleteRows,
    replaceDatabase,
  };
})(window.CoffeeApp);
