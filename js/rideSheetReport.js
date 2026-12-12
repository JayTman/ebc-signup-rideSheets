// ============================================================
//  rideSheetReport.js  –  Standalone batch ride-sign-in-sheet
//  report. Pick one or more ride leaders and a date range, then
//  an output:
//   - Screen: a scrolling list of each finished ride in the range
//     with its riders and their miles.
//   - PDF: one sign-in-sheet per (leader, finished ride) pair,
//     combined into as few PDF files as MAX_PAGES_PER_FILE allows,
//     each opened in a new tab.
//
//  This is its own standalone project (own folder, own Live Server
//  workspace) — its data-access and PDF-drawing code is a local,
//  hand-maintained copy of the main app's (see db.js and
//  pdfSheet.js here), not an import from ../js/, so it carries no
//  file-path dependency on the main app's folder structure. Always
//  uses the production bridge (signup.ebcrides.org), same table/
//  column semantics, same sheet layout as the one downloaded after
//  Finish Ride & Save.
// ============================================================
import {
    fetchAllRideLeaders, fetchFinishedRidesForLeadersInRange,
    fetchRideDetails, fetchSQLRidersForRide, fetchReferenceSignature,
    fetchRideSweeps, fetchRideLeaderNumbers, fetchRiderName,
    fetchDatabaseName, test,
} from './db.js';
import { showToast } from './toast.js';
import { loadJsPdf, drawSignInSheetPage, shrinkSignature, formatDateForSheet } from './pdfSheet.js';

// A fresh PDF document starts once the current one reaches this many
// pages — keeps any single file from growing unreasonably large (lots of
// embedded signature images add up). A ride's pages are never split across
// files, so a file can run a page or two over. Tune freely; nothing else
// depends on this exact number.
const MAX_PAGES_PER_FILE = 100;

const leaderFilterEl = document.getElementById('leader-filter');
const leaderListEl = document.getElementById('leader-list');
const startDateEl = document.getElementById('start-date');
const endDateEl = document.getElementById('end-date');
const singleDayEl = document.getElementById('single-day');
const formErrorEl = document.getElementById('form-error');
const generateBtn = document.getElementById('generate-btn');
const progressEl = document.getElementById('progress-status');
const resultsModalEl = document.getElementById('results-modal');
const resultsSummaryEl = document.getElementById('results-summary');
const resultsEl = document.getElementById('results');

let _allLeaders = []; // [{ memberNumber, firstName, lastName }], loaded once at startup

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function renderLeaderList() {
    if (_allLeaders.length === 0) {
        leaderListEl.innerHTML = `<li class="px-4 py-6 text-center text-sm text-gray-500">No ride leaders found.</li>`;
        return;
    }
    leaderListEl.innerHTML = _allLeaders.map(l => `
        <li class="px-3 py-2 flex items-center gap-2" data-name="${escapeHtml(`${l.firstName} ${l.lastName}`.toLowerCase())}">
            <label class="flex items-center gap-2 cursor-pointer w-full">
                <input type="checkbox" value="${l.memberNumber}"
                    class="rounded border-gray-300 text-purple-600 focus:ring-purple-500">
                <span class="text-sm text-gray-800">${escapeHtml(`${l.firstName} ${l.lastName}`.trim() || `#${l.memberNumber}`)}</span>
            </label>
        </li>
    `).join('');
}

function applyFilter() {
    const q = leaderFilterEl.value.trim().toLowerCase();
    leaderListEl.querySelectorAll('li[data-name]').forEach(li => {
        li.classList.toggle('hidden', q !== '' && !li.dataset.name.includes(q));
    });
}

function getSelectedLeaderNumbers() {
    return [...leaderListEl.querySelectorAll('input[type="checkbox"]:checked')].map(cb => cb.value);
}

function showError(msg) {
    formErrorEl.textContent = msg;
    formErrorEl.classList.remove('hidden');
}

function clearError() {
    formErrorEl.classList.add('hidden');
}

function setProgress(msg) {
    if (!msg) {
        progressEl.classList.add('hidden');
        progressEl.textContent = '';
        return;
    }
    progressEl.textContent = msg;
    progressEl.classList.remove('hidden');
}

// One fetch + shrink per rider per Generate run. Reusing the identical
// data URL also lets jsPDF embed each signature once per file instead of
// once per sheet it appears on.
let _signatureCache = new Map();

function getSignature(memberNumber) {
    const key = String(memberNumber);
    if (!_signatureCache.has(key)) {
        _signatureCache.set(key, fetchReferenceSignature(memberNumber).then(shrinkSignature));
    }
    return _signatureCache.get(key);
}

// Assembles the same `info` shape drawSignInSheetPage expects (see its doc
// comment / the Finish Ride call site in rosterModal.js) for one (leader,
// ride) pair. leaderName is the specific leader this page is attributed
// to — not necessarily the ride's single TeamUp "who"/primary leader, since
// a ride co-led by two selected leaders gets one page per leader.
// Signatures are skipped when `withSignatures` is false.
async function buildInfoForRidePage(ride, leaderNameByNumber, withSignatures = true) {
    const [details, riders, sweepNumbers, leaderNumbers] = await Promise.all([
        fetchRideDetails(ride.rideId),
        fetchSQLRidersForRide(ride.rideId),
        fetchRideSweeps(ride.rideId),
        fetchRideLeaderNumbers(ride.rideId),
    ]);
    // A NULL ride_status is an archived ride — its signatures live in the
    // archived PDF, so don't look any up.
    const signaturesArchived = details?.status == null;
    const [sweepNames, signatureUrls] = await Promise.all([
        Promise.all(sweepNumbers.map(fetchRiderName)),
        withSignatures && !signaturesArchived ? Promise.all(riders.map(r => getSignature(r.memberNumber))) : [],
    ]);
    const leaderSet = new Set(leaderNumbers.map(String));
    const sweepSet = new Set(sweepNumbers.map(String));
    const ridersWithSignatures = riders.map((r, idx) => ({
        ...r,
        signatureDataUrl: signatureUrls[idx] || null,
        isLeader: leaderSet.has(String(r.memberNumber)),
        isSweep: sweepSet.has(String(r.memberNumber)),
    }));

    return {
        rideName: details?.name || '',
        destination: details?.destination || '',
        date: details?.dateStr || ride.rideDate,
        mileage: details?.distance ?? '',
        leaderName: leaderNameByNumber.get(String(ride.leaderMemberNumber)) || '',
        allLeaderNames: leaderNumbers.map(n => leaderNameByNumber.get(String(n))).filter(Boolean),
        sweepName: sweepNames.filter(Boolean).join(', ') || 'None',
        pace: details?.pace || '',
        signaturesArchived,
        riders: ridersWithSignatures,
    };
}

// Saves the given doc (triggering a real download) and also opens it in a
// new tab. That open is the closest a web page can get to "launch the
// default PDF viewer and load the file" — the browser itself decides
// whether to show it inline or hand off to the OS's default PDF app based
// on the user's own browser settings; no web page can force that choice.
function finalizeDoc(doc, fileIndex, multiFile, startDate, endDate) {
    const suffix = multiFile ? `_part${fileIndex}` : '';
    const range = startDate === endDate ? startDate : `${startDate}_to_${endDate}`;
    const filename = `EBC_RideSheets_${range}${suffix}.pdf`;
    doc.save(filename);
    try {
        window.open(doc.output('bloburl'), '_blank');
    } catch (err) {
        console.warn('Could not open generated PDF in a new tab:', err);
    }
    return filename;
}

function getOutputMode() {
    return document.querySelector('input[name="output"]:checked')?.value || 'screen';
}

// ---- Screen output ----
// One card per ride, sorted by date. A ride co-led by several selected
// leaders appears once (PDF output gives each leader their own copy).
function renderScreenReport(infos) {
    const totalMiles = infos.reduce(
        (sum, info) => sum + info.riders.reduce((s, r) => s + (Number(r.distance) || 0), 0), 0);
    const totalEntries = infos.reduce((sum, info) => sum + info.riders.length, 0);
    const fmtMiles = n => (Math.round(n * 10) / 10).toLocaleString();

    resultsSummaryEl.textContent =
        `${infos.length} ride${infos.length === 1 ? '' : 's'} · ` +
        `${totalEntries} rider${totalEntries === 1 ? '' : 's'} · ` +
        `${fmtMiles(totalMiles)} rider miles`;

    const cards = infos.map(info => {
        const leaders = info.allLeaderNames.length ? info.allLeaderNames.join(', ') : info.leaderName;
        const meta = [
            `Leader: ${escapeHtml(leaders || '—')}`,
            `Sweep: ${escapeHtml(info.sweepName)}`,
            info.pace ? `Pace: ${escapeHtml(info.pace)}` : '',
            info.mileage !== '' && info.mileage != null ? `Mileage: ${escapeHtml(info.mileage)}` : '',
        ].filter(Boolean).join(' · ');

        const rows = info.riders.map((r, i) => {
            const name = `${r.firstName || ''} ${r.lastName || ''}`.trim() || `#${r.memberNumber}`;
            const badges =
                (r.isLeader ? '<span class="badge badge-leader">LEADER</span>' : '') +
                (r.isSweep ? '<span class="badge badge-sweep">SWEEP</span>' : '');
            const miles = Number(r.distance) ? escapeHtml(r.distance) : '';
            const sig = r.signatureDataUrl
                ? `<img src="${escapeHtml(r.signatureDataUrl)}" alt="Signature of ${escapeHtml(name)}">`
                : '';
            return `<tr><td class="idx">${i + 1}</td><td>${escapeHtml(name)}${badges}</td><td class="sig">${sig}</td><td class="num">${miles}</td></tr>`;
        }).join('');

        const body = info.riders.length
            ? `<table class="ride-table">
                   <thead><tr><th class="idx">#</th><th>Rider</th><th>${info.signaturesArchived ? 'Signature in archived PDF' : 'Signature'}</th><th class="num">Miles</th></tr></thead>
                   <tbody>${rows}</tbody>
               </table>`
            : `<p class="px-4 py-3 text-sm text-gray-500">No riders recorded.</p>`;

        return `
            <article class="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
                <header class="px-4 py-3 border-b border-gray-100">
                    <h2 class="text-lg font-bold text-gray-900">${escapeHtml(info.rideName || 'Untitled ride')}</h2>
                    <p class="text-sm text-gray-600">${escapeHtml(formatDateForSheet(info.date))}${info.destination ? ` · ${escapeHtml(info.destination)}` : ''}</p>
                    <p class="text-xs text-gray-500 mt-1">${meta} · ${info.riders.length} rider${info.riders.length === 1 ? '' : 's'}</p>
                </header>
                ${body}
            </article>`;
    }).join('');

    resultsEl.innerHTML = cards;
    resultsEl.scrollTop = 0;
    document.body.classList.add('modal-open');
    resultsModalEl.showModal();
}

async function generateScreen(rides, leaderNameByNumber) {
    const seen = new Set();
    const unique = rides
        .filter(r => !seen.has(r.rideId) && seen.add(r.rideId))
        .sort((a, b) => String(a.rideDate).localeCompare(String(b.rideDate)));

    const infos = [];
    for (let i = 0; i < unique.length; i++) {
        setProgress(`Loading ride ${i + 1} of ${unique.length}…`);
        infos.push(await buildInfoForRidePage(unique[i], leaderNameByNumber));
    }
    setProgress('');
    renderScreenReport(infos);
}

// ---- PDF output ----
async function generatePdf(rides, leaderNameByNumber, startDate, endDate) {
    const jsPDF = await loadJsPdf();

    let doc = null;
    let pagesInCurrentDoc = 0;
    let totalPages = 0;
    let fileIndex = 0;
    let filesWritten = 0;

    for (let i = 0; i < rides.length; i++) {
        setProgress(`Generating ride sheet ${i + 1} of ${rides.length}…`);
        const info = await buildInfoForRidePage(rides[i], leaderNameByNumber);

        if (!doc) {
            fileIndex++;
            doc = new jsPDF({ unit: 'pt', format: 'letter', compress: true }); // 612 x 792 pt
            pagesInCurrentDoc = 0;
        } else {
            doc.addPage();
        }
        const pagesDrawn = drawSignInSheetPage(doc, info);
        pagesInCurrentDoc += pagesDrawn;
        totalPages += pagesDrawn;

        const moreRides = i < rides.length - 1;
        if (pagesInCurrentDoc >= MAX_PAGES_PER_FILE) {
            finalizeDoc(doc, fileIndex, fileIndex > 1 || moreRides, startDate, endDate);
            filesWritten++;
            doc = null;
        }
    }
    if (doc) {
        finalizeDoc(doc, fileIndex, fileIndex > 1, startDate, endDate);
        filesWritten++;
    }

    setProgress(`Done — ${totalPages} page${totalPages === 1 ? '' : 's'} across ${filesWritten} file${filesWritten === 1 ? '' : 's'}.`);
    showToast(`Generated ${rides.length} sign-in sheet${rides.length === 1 ? '' : 's'}.`, false);
}

async function handleGenerate() {
    clearError();
    const leaderNumbers = getSelectedLeaderNumbers();
    const startDate = startDateEl.value;
    const endDate = singleDayEl.checked ? startDate : endDateEl.value;
    const mode = getOutputMode();

    if (leaderNumbers.length === 0) {
        showError('Pick at least one ride leader.');
        return;
    }
    if (singleDayEl.checked && !startDate) {
        showError('Pick a date.');
        return;
    }
    if (!startDate || !endDate) {
        showError('Pick both a start and end date.');
        return;
    }
    if (startDate > endDate) {
        showError('Start date must be before end date.');
        return;
    }

    generateBtn.disabled = true;
    const originalLabel = generateBtn.textContent;
    generateBtn.textContent = 'Generating…';
    setProgress('Finding rides…');
    _signatureCache = new Map();

    try {
        const rides = await fetchFinishedRidesForLeadersInRange(leaderNumbers, startDate, endDate);
        if (rides.length === 0) {
            setProgress('');
            showToast('No finished rides found for the selected leaders and date range.', false);
            return;
        }

        const leaderNameByNumber = new Map(
            _allLeaders.map(l => [String(l.memberNumber), `${l.firstName} ${l.lastName}`.trim()])
        );

        if (mode === 'pdf') {
            await generatePdf(rides, leaderNameByNumber, startDate, endDate);
        } else {
            await generateScreen(rides, leaderNameByNumber);
        }
    } catch (err) {
        console.error('Ride sheet generation error:', err);
        showToast('Could not generate ride sheets. Try again.', true);
        setProgress('');
    } finally {
        generateBtn.disabled = false;
        generateBtn.textContent = originalLabel;
    }
}

// Single day: end date is disabled and mirrors the start date. Otherwise,
// moving the start past the end drags the end along with it.
function syncSingleDay() {
    endDateEl.disabled = singleDayEl.checked;
    if (singleDayEl.checked || (startDateEl.value && endDateEl.value < startDateEl.value)) {
        endDateEl.value = startDateEl.value;
    }
}

async function init() {
    leaderFilterEl.addEventListener('input', applyFilter);
    generateBtn.addEventListener('click', handleGenerate);

    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    startDateEl.value = today;
    endDateEl.value = today;
    singleDayEl.addEventListener('change', syncSingleDay);
    startDateEl.addEventListener('change', syncSingleDay);
    syncSingleDay();

    // Results modal: close via the × button or a click on the backdrop
    // (Esc is built into <dialog>).
    document.getElementById('results-close').addEventListener('click', () => resultsModalEl.close());
    resultsModalEl.addEventListener('click', e => {
        if (e.target === resultsModalEl) resultsModalEl.close();
    });
    resultsModalEl.addEventListener('close', () => document.body.classList.remove('modal-open'));

    if (test) {
        document.getElementById('test-version-banner').classList.remove('hidden');
        document.title = `TEST - ${document.title}`;
        fetchDatabaseName().then(dbName => {
            if (dbName) document.getElementById('test-version-details').textContent = `(DB: ${dbName})`;
        });
    }

    _allLeaders = await fetchAllRideLeaders();
    renderLeaderList();
}

init();
