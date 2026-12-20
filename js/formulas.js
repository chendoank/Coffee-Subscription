/* ============================================================
   AppSheet Expression Engine — Coffee Subscription
   Replicates every AppSheet formula & initial value verbatim
   ============================================================ */
window.CoffeeApp = window.CoffeeApp || {};

(function (App) {
  /**
   * AppSheet UNIQUEID() — 8-character lowercase hex ID (e.g. "c933414d")
   */
  function uniqueId() {
    if (window.crypto && window.crypto.getRandomValues) {
      const bytes = new Uint8Array(4);
      window.crypto.getRandomValues(bytes);
      return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    }
    return Math.floor(Math.random() * 0xffffffff)
      .toString(16)
      .padStart(8, '0');
  }

  /**
   * AppSheet TODAY() — local calendar date as "YYYY-MM-DD"
   */
  function todayISO() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  /**
   * AppSheet NOW() — local datetime as "YYYY-MM-DDTHH:mm:ss"
   */
  function nowISO() {
    const d = new Date();
    const datePart = todayISO();
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    return `${datePart}T${hh}:${mm}:${ss}`;
  }

  /**
   * Parse "YYYY-MM-DD" strictly as local midnight (no UTC shift bugs)
   */
  function parseLocalDate(isoDate) {
    if (!isoDate || typeof isoDate !== 'string') return null;
    const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]) - 1;
    const day = Number(match[3]);
    const dt = new Date(year, month, day, 0, 0, 0, 0);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }

  /**
   * Add integer days to an ISO date string "YYYY-MM-DD"
   */
  function addDays(isoDate, days) {
    const dt = parseLocalDate(isoDate);
    if (!dt) return '';
    dt.setDate(dt.getDate() + days);
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  /**
   * Format date in AppSheet UseLongDateFormat style: "December 19, 2026"
   */
  function formatLongDate(isoDate) {
    const dt = parseLocalDate(isoDate);
    if (!dt) return '';
    return dt.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  }

  /**
   * Format DateTime with seconds (IgnoreSeconds: false, UseLongDateFormat: false)
   * e.g. "12/19/2026 9:13:05 PM"
   */
  function formatDateTime(isoDateTime) {
    if (!isoDateTime) return '';
    const dt = new Date(isoDateTime);
    if (Number.isNaN(dt.getTime())) return String(isoDateTime);
    const dateStr = dt.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    });
    const timeStr = dt.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    });
    return `${dateStr} ${timeStr}`;
  }

  /**
   * Subscribers[End_Date] App formula:
   * =IFS(
   *   [Subscription-Plan] = "1 Month", [Start_Date] + 30,
   *   [Subscription-Plan] = "3 Months", [Start_Date] + 90
   * )
   */
  function computeEndDate(plan, startDate) {
    if (!startDate) return '';
    if (plan === '1 Month') return addDays(startDate, 30);
    if (plan === '3 Months') return addDays(startDate, 90);
    return '';
  }

  /**
   * Subscribers[Status] App formula:
   * =IF([End_Date] >= TODAY(), "Active", "Expired")
   */
  function computeStatus(endDate) {
    if (!endDate) return 'Expired';
    return endDate >= todayISO() ? 'Active' : 'Expired';
  }

  /**
   * Subscribers[Days_Remaining] Virtual Column App formula:
   * =MAX(LIST(0, HOUR([End_Date] - TODAY()) / 24))
   */
  function computeDaysRemaining(endDate) {
    const end = parseLocalDate(endDate);
    const today = parseLocalDate(todayISO());
    if (!end || !today) return 0;
    const days = Math.round((end.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
    return Math.max(0, days);
  }

  /**
   * Subscribers[Related Claims] Virtual Column App formula:
   * REF_ROWS("Claims", "Subscriber_ID")
   */
  function computeRelatedClaims(subscriberId, claims) {
    if (!subscriberId) return [];
    return claims.filter((c) => c.Subscriber_ID === subscriberId);
  }

  /**
   * Subscribers[Claimed_Today] Virtual Column App formula:
   * =IN(TODAY(), SELECT(Claims[Claim_Date], [Subscriber_ID] = [_THISROW].[Subscriber_ID]))
   */
  function computeClaimedToday(subscriberId, claims) {
    const today = todayISO();
    return claims.some(
      (c) => c.Subscriber_ID === subscriberId && c.Claim_Date === today
    );
  }

  /**
   * Hydrate a Subscriber record with all computed & virtual columns
   */
  function computeSubscriber(raw, claims) {
    const endDate = computeEndDate(raw['Subscription-Plan'], raw.Start_Date);
    const status = computeStatus(endDate);
    const relatedClaims = computeRelatedClaims(raw.Subscriber_ID, claims);
    const claimedToday = computeClaimedToday(raw.Subscriber_ID, claims);
    const daysRemaining = computeDaysRemaining(endDate);
    return {
      ...raw,
      End_Date: endDate,
      Status: status,
      Claimed_Today: claimedToday,
      'Related Claims': relatedClaims,
      Days_Remaining: daysRemaining,
    };
  }

  /**
   * Action condition: Claim Drink
   * =AND([Status] = "Active", NOT([Claimed_Today]))
   */
  function canClaimDrink(computedSub) {
    return computedSub.Status === 'Active' && !computedSub.Claimed_Today;
  }

  /**
   * Build CSV text matching COFFEE SUBSCRIPTION DB column headers
   */
  function toCSV(headers, rows) {
    const esc = (val) => {
      const str = val == null ? '' : String(val);
      if (/[",\n\r]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };
    const lines = [headers.map(esc).join(',')];
    rows.forEach((row) => {
      lines.push(headers.map((h) => esc(row[h])).join(','));
    });
    return lines.join('\r\n');
  }

  App.formulas = {
    PLANS: ['1 Month', '3 Months'],
    DRINKS: ['Americano', 'Cafe Latte', 'Cappucino'], // Exact AppSheet spelling
    uniqueId,
    todayISO,
    nowISO,
    parseLocalDate,
    addDays,
    formatLongDate,
    formatDateTime,
    computeEndDate,
    computeStatus,
    computeDaysRemaining,
    computeRelatedClaims,
    computeClaimedToday,
    computeSubscriber,
    canClaimDrink,
    toCSV,
  };
})(window.CoffeeApp);
