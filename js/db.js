// ============================================================
//  db.js  –  Self-contained SQL bridge client for the standalone
//  Ride Sheet Report. Deliberately NOT imported from ../js/database.js —
//  this tool is its own standalone project (own folder, own Live Server
//  workspace), so it carries its own copy of exactly the bridge plumbing
//  and query functions it needs instead of reaching outside its folder.
//  Keep this in sync by hand if the equivalent logic in js/database.js
//  changes (host URLs, bridgeQuery's error handling, or the shape of any
//  of the queries copied below).
// ============================================================

// ---- Bridge configuration ----
// Same host selection as js/database.js: localhost or the site root is local
// dev, "test" anywhere in the URL is the test environment, everything else is
// production. Local dev and test both use the test bridge/database.
const TEST_BRIDGE_URL = 'https://signup.ebcrides.org/test-bridge/api/query';
const PROD_BRIDGE_URL = 'https://signup.ebcrides.org/bridge/api/query';

export const test =
    location.hostname === 'localhost' || location.pathname === '/' || location.href.includes('test');
const BRIDGE_URL = test ? TEST_BRIDGE_URL : PROD_BRIDGE_URL;

// ---- Bridge error type ----
export class BridgeError extends Error {
    constructor(message, code = 'BRIDGE_ERROR') {
        super(message);
        this.name = 'BridgeError';
        this.code = code;
    }
}

// ---- SQL status banner ----
// Drives #bridge-warning in rideSheets/index.html — same persistent-banner
// idea as the main app's updateSqlStatus, just talking to this page's own
// elements directly instead of going through a shared ui.js registry.
const bridgeWarningEl = document.getElementById('bridge-warning');
const bridgeWarningMessageEl = document.getElementById('bridge-warning-message');

export function updateSqlStatus(isConnected, message) {
    if (!bridgeWarningEl) return;
    if (isConnected) {
        bridgeWarningEl.classList.add('hidden');
    } else {
        if (bridgeWarningMessageEl) bridgeWarningMessageEl.textContent = message;
        bridgeWarningEl.classList.remove('hidden');
    }
}

// ---- Low-level bridge fetch ----
// Faithful copy of js/database.js's bridgeQuery — same three-stage error
// handling (network failure, unreadable response, non-ok/success:false).
export async function bridgeQuery(query) {
    const body = typeof query === 'string' ? { query } : { query: query.sql, params: query.params };

    let res;
    try {
        res = await fetch(BRIDGE_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
    } catch (networkErr) {
        const err = new BridgeError(
            'Could not reach the local SQL bridge. Is your Python server running?',
            'BRIDGE_UNREACHABLE'
        );
        updateSqlStatus(false, err.message);
        throw err;
    }

    let payload;
    try {
        payload = await res.json();
    } catch (parseErr) {
        const err = new BridgeError(`Bridge returned an unreadable response (HTTP ${res.status}).`, 'INVALID_RESPONSE');
        updateSqlStatus(false, err.message);
        throw err;
    }

    if (!res.ok || payload?.success === false) {
        const err = new BridgeError(
            payload?.error || `Bridge error (HTTP ${res.status})`,
            payload?.error_code || 'BRIDGE_ERROR'
        );
        updateSqlStatus(false, err.message);
        throw err;
    }

    updateSqlStatus(true, 'Bridge Connected');
    return payload;
}

// ---- fetchDatabaseName ----
// For the test banner: which database the bridge is actually talking to.
export async function fetchDatabaseName() {
    try {
        const result = await bridgeQuery('SELECT DATABASE() AS db_name');
        return (result.success && result.data?.[0]?.db_name) || null;
    } catch (err) {
        console.error('fetchDatabaseName error:', err);
        return null;
    }
}

// ---- fetchAllRideLeaders ----
// Not scoped to any "currently enabled to sign up" allow-list — reporting
// on past rides shouldn't depend on current sign-up eligibility.
// Only leaders of valid rides (isValid = 0).

export async function fetchAllRideLeaders() {
    try {
        const result = await bridgeQuery(
            `SELECT DISTINCT l.member_number, w.rider_firstName, w.rider_lastName
               FROM Led_Ride l
               INNER JOIN Rides2 r ON r.ride_id = l.ride_id
               INNER JOIN Riders2 w ON w.member_number = l.member_number
              WHERE r.isValid = 0
              ORDER BY w.rider_lastName, w.rider_firstName`
        );
        if (!result.success || !result.data) return [];
        return result.data.map(row => ({
            memberNumber: row.member_number,
            firstName: row.rider_firstName || '',
            lastName: row.rider_lastName || '',
        }));
    } catch (err) {
        console.error('fetchAllRideLeaders error:', err);
        return [];
    }
}

// ---- fetchFinishedRidesForLeadersInRange ----
// A ride co-led by more than one selected leader intentionally comes back
// once per leader (not deduplicated) — each leader needs their own copy of
// that ride's sign-in sheet.
export async function fetchFinishedRidesForLeadersInRange(leaderMemberNumbers, startDateStr, endDateStr) {
    if (!leaderMemberNumbers?.length) return [];
    const idList = leaderMemberNumbers.map(n => Number(n)).filter(n => Number.isFinite(n)).join(',');
    if (!idList) return [];
    try {
        const result = await bridgeQuery(
            `SELECT r.ride_id, r.ride_date, l.member_number AS leader_member_number
               FROM Rides2 r
               INNER JOIN Led_Ride l ON l.ride_id = r.ride_id
              WHERE l.member_number IN (${idList})
                AND r.ride_date BETWEEN '${startDateStr}' AND '${endDateStr}'
                AND r.isValid = 0
              ORDER BY l.member_number ASC, r.ride_date ASC`
        );
        if (!result.success || !result.data) return [];
        return result.data.map(row => ({
            rideId: row.ride_id,
            rideDate: row.ride_date,
            leaderMemberNumber: row.leader_member_number,
        }));
    } catch (err) {
        console.error('fetchFinishedRidesForLeadersInRange error:', err);
        return [];
    }
}

// ---- fetchRideDetails ----
export async function fetchRideDetails(rideId) {
    if (!rideId) return null;
    try {
        const result = await bridgeQuery(
            `SELECT ride_name, ride_destination, ride_date, distance, pace, ride_status FROM Rides2 WHERE ride_id = ${rideId} LIMIT 1`
        );
        if (!result.success || !result.data?.length) return null;
        const row = result.data[0];
        return {
            name: row.ride_name,
            destination: row.ride_destination,
            dateStr: row.ride_date,
            distance: row.distance,
            pace: row.pace,
            status: row.ride_status,
        };
    } catch (err) {
        console.error('fetchRideDetails error:', err);
        return null;
    }
}

// ---- fetchSQLRidersForRide ----
export async function fetchSQLRidersForRide(rideId) {
    if (!rideId) return [];
    try {
        const result = await bridgeQuery(
            `SELECT ri.member_number, ri.ride_distance, r.rider_firstName, r.rider_lastName, r.mobile_number, r.isMember
               FROM Rode_In ri
               INNER JOIN Riders2 r ON r.member_number = ri.member_number
               WHERE ri.ride_id = ${rideId}`
        );
        if (!result.success || !result.data) return [];
        return result.data.map(row => ({
            firstName: row.rider_firstName,
            lastName: row.rider_lastName,
            id: 'sql-' + row.member_number,
            memberNumber: row.member_number,
            distance: row.ride_distance ?? 0,
            mobileNumber: row.mobile_number ?? '',
            signatureTimestamp: new Date().toISOString(),
            isMember: row.isMember,
        }));
    } catch (err) {
        console.error('fetchSQLRidersForRide error:', err);
        throw err;
    }
}

// ---- fetchRideSweeps ----
export async function fetchRideSweeps(rideId) {
    if (!rideId) return [];
    try {
        const result = await bridgeQuery(`SELECT member_number FROM Swept_Ride WHERE ride_id = ${rideId}`);
        if (!result.success || !result.data) return [];
        return result.data.map(row => row.member_number);
    } catch (err) {
        console.error('fetchRideSweeps error:', err);
        throw err;
    }
}

// ---- fetchRideLeaderNumbers ----
// All leaders of the ride (co-leaders included), for roster badges.
export async function fetchRideLeaderNumbers(rideId) {
    if (!rideId) return [];
    try {
        const result = await bridgeQuery(`SELECT member_number FROM Led_Ride WHERE ride_id = ${rideId}`);
        if (!result.success || !result.data) return [];
        return result.data.map(row => row.member_number);
    } catch (err) {
        console.error('fetchRideLeaderNumbers error:', err);
        return [];
    }
}

// ---- fetchRiderName ----
export async function fetchRiderName(memberNumber) {
    if (memberNumber == null) return '';
    try {
        const result = await bridgeQuery(
            `SELECT rider_firstName, rider_lastName FROM Riders2 WHERE member_number = ${memberNumber} LIMIT 1`
        );
        if (result.success && result.data?.length > 0) {
            const row = result.data[0];
            return `${row.rider_firstName || ''} ${row.rider_lastName || ''}`.trim();
        }
        return '';
    } catch (err) {
        console.error('fetchRiderName error:', err);
        return '';
    }
}

// ---- fetchReferenceSignature ----
export async function fetchReferenceSignature(memberNumber) {
    if (!memberNumber) return null;
    try {
        const result = await bridgeQuery(
            `SELECT signature FROM Signatures WHERE member_number = ${memberNumber} LIMIT 1`
        );
        if (result.success && result.data?.length > 0) {
            return result.data[0].signature || null;
        }
        return null;
    } catch (err) {
        console.error('fetchReferenceSignature error:', err);
        return null;
    }
}
