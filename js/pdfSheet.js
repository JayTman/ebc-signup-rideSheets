// ============================================================
//  pdfSheet.js  –  Self-contained copy of js/signInSheet.js's
//  loadJsPdf + drawSignInSheetPage, for the standalone Ride Sheet
//  Report. Deliberately NOT imported from ../js/signInSheet.js — this
//  tool is its own standalone project and carries its own copy instead
//  of reaching outside its folder. Keep this in sync by hand if the
//  sheet layout in js/signInSheet.js ever changes.
// ============================================================

let _jsPdfLoadPromise = null;

export function loadJsPdf() {
    if (window.jspdf?.jsPDF) return Promise.resolve(window.jspdf.jsPDF);
    if (_jsPdfLoadPromise) return _jsPdfLoadPromise;

    _jsPdfLoadPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js';
        script.onload = () => resolve(window.jspdf.jsPDF);
        script.onerror = () => reject(new Error('Failed to load jsPDF'));
        document.head.appendChild(script);
    });
    return _jsPdfLoadPromise;
}

export function formatDateForSheet(dateVal) {
    if (!dateVal) return '';
    if (typeof dateVal === 'string') {
        const m = dateVal.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (m) return `${Number(m[2])}/${Number(m[3])}/${m[1]}`;
    }
    const d = new Date(dateVal);
    if (isNaN(d.getTime())) return String(dateVal);
    return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
}

function getImageDimensions(dataUrl) {
    try {
        const base64 = dataUrl.split(',')[1];
        const binary = atob(base64.slice(0, 64));
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

        if (bytes[12] === 0x49 && bytes[13] === 0x48 && bytes[14] === 0x44 && bytes[15] === 0x52) {
            const width = (bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19];
            const height = (bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23];
            if (width > 0 && height > 0) return { width, height };
        }
        return null;
    } catch {
        return null;
    }
}

const ROWS_PER_PAGE = 25;

// A signature cell is about 167 x 12.7pt. Stored signatures are often far
// larger, and embedding them as-is is what makes the PDFs huge.
// shrinkSignature scales one down to fit SIGNATURE_MAX_PT at
// SIGNATURE_PX_PER_PT (4 px/pt = 288 dpi, sharp when printed), so the
// image embedded in the PDF is only a few KB.
const SIGNATURE_MAX_PT = { width: 167, height: 12.7 };
const SIGNATURE_PX_PER_PT = 4;

export function shrinkSignature(dataUrl) {
    if (!dataUrl) return Promise.resolve(null);
    return new Promise(resolve => {
        const img = new Image();
        img.onload = () => {
            const maxW = SIGNATURE_MAX_PT.width * SIGNATURE_PX_PER_PT;
            const maxH = SIGNATURE_MAX_PT.height * SIGNATURE_PX_PER_PT;
            const scale = Math.min(1, maxW / img.width, maxH / img.height);
            if (scale >= 1) { resolve(dataUrl); return; }
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(img.width * scale));
            canvas.height = Math.max(1, Math.round(img.height * scale));
            const ctx = canvas.getContext('2d');
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            resolve(canvas.toDataURL('image/png'));
        };
        img.onerror = () => resolve(dataUrl); // fall back to the original
        img.src = dataUrl;
    });
}

/**
 * Draws one ride's EBC Sign-In Sheet starting on `doc`'s *current* page —
 * no new document is created and nothing is saved/downloaded. A roster
 * longer than ROWS_PER_PAGE continues onto extra pages (added here via
 * doc.addPage()), each repeating the header and waiver, with row numbers
 * continuing. Callers building a multi-ride document call doc.addPage()
 * between rides. Returns the number of pages drawn.
 */
export function drawSignInSheetPage(doc, info) {
    const riders = info.riders || [];
    const pageCount = Math.max(1, Math.ceil(riders.length / ROWS_PER_PAGE));
    for (let p = 0; p < pageCount; p++) {
        if (p > 0) doc.addPage();
        drawOnePage(doc, info, riders, p * ROWS_PER_PAGE, p + 1, pageCount);
    }
    return pageCount;
}

function drawOnePage(doc, info, riders, firstRowIndex, pageNum, pageCount) {
    const pageWidth = 612;
    let y = 50;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(18);
    doc.text('Evanston Bicycle Club Sign-In Sheet', pageWidth / 2, y, { align: 'center' });
    if (pageCount > 1) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9);
        doc.text(`Page ${pageNum} of ${pageCount}`, pageWidth - 36, y, { align: 'right' });
    }
    y += 38;

    doc.setFontSize(11);
    const labelY = y;
    doc.setFont('helvetica', 'bold');
    doc.text('Ride:', 36, labelY);
    doc.setFont('helvetica', 'normal');
    textFit(doc, info.rideName || '', 70, labelY, 280 - 70, 11);
    doc.line(70, labelY + 2, 280, labelY + 2);

    doc.setFont('helvetica', 'bold');
    doc.text('Destination:', 286, labelY);
    doc.setFont('helvetica', 'normal');
    textFit(doc, info.destination || '', 354, labelY, 470 - 354, 11);
    doc.line(354, labelY + 2, 470, labelY + 2);

    doc.setFont('helvetica', 'bold');
    doc.text('Date:', 476, labelY);
    doc.setFont('helvetica', 'normal');
    doc.text(formatDateForSheet(info.date), 506, labelY);
    doc.line(506, labelY + 2, 576, labelY + 2);

    y += 24;

    const labelY2 = y;
    doc.setFont('helvetica', 'bold');
    doc.text('Leader:', 36, labelY2);
    doc.setFont('helvetica', 'normal');
    textFit(doc, info.leaderName || '', 80, labelY2, 236 - 80, 11);
    doc.line(80, labelY2 + 2, 236, labelY2 + 2);

    doc.setFont('helvetica', 'bold');
    doc.text('Sweep:', 242, labelY2);
    doc.setFont('helvetica', 'normal');
    textFit(doc, info.sweepName || 'None', 284, labelY2, 420 - 284, 11);
    doc.line(284, labelY2 + 2, 420, labelY2 + 2);

    doc.setFont('helvetica', 'bold');
    doc.text('Pace:', 426, labelY2);
    doc.setFont('helvetica', 'normal');
    textFit(doc, String(info.pace || ''), 458, labelY2, 486 - 458, 11);
    doc.line(458, labelY2 + 2, 486, labelY2 + 2);

    doc.setFont('helvetica', 'bold');
    doc.text('Mileage:', 492, labelY2);
    doc.setFont('helvetica', 'normal');
    textFit(doc, String(info.mileage ?? ''), 540, labelY2, 576 - 540, 11);
    doc.line(540, labelY2 + 2, 576, labelY2 + 2);

    y += 6;

    y += 24;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text('RELEASE, WAIVER OF CLAIMS, HOLD HARMLESS AGREEMENT, and COVENANT NOT TO SUE', pageWidth / 2, y, { align: 'center' });
    y += 13;
    doc.text('FOR BODILY INJURIES AND OTHER DAMAGES', pageWidth / 2, y, { align: 'center' });
    y += 16;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    const waiverText =
        'In signing the Release, Waiver of Claims, Hold Harmless Agreement, and Covenant not to Sue ("RELEASE") below for myself and/or a named ' +
        'participant under the age of 18, I understand that the EVANSTON BICYCLE CLUB ("Club") and its directors, officers, and members are not insurers ' +
        'of any participant’s personal safety during the above-named activity. For myself and/or said minor and for my and/or said minor’s heirs and ' +
        'assignees and in consideration for being permitted to participate in any way in the above-named activity, (a) I hereby waive all claims, release ' +
        'from liability, and waive my and/or said minor’s right to sue the Club and agree to hold harmless the Club, its directors, officers, and members ' +
        '(each of the Club and such persons being a "RELEASEE"), from my and/or said minor’s bodily injury, illness, and/or property damage caused by or ' +
        'alleged to have been caused in whole or in part by the negligence of any RELEASEE or otherwise in connection with this activity, including any ' +
        'negligent rescue operations; and (b) I hereby represent and agree that (i) I have inspected my and/or said minor’s bicycle and know each to be in ' +
        'reasonably good and safe condition for the above-named activity, (ii) I have an adequate and reasonable knowledge of prudent and safe bicycle ' +
        'riding and shall ride and/or shall cause said minor to ride in that manner for the protection of myself and/or said minor and for the protection of ' +
        'others, (iii) I am aware of and have knowledge of the State of Illinois Bicycle Rules of the Road, and (iv) if at any time I believe conditions to be ' +
        'unsafe while engaging in the above-named activity, I and/or said minor will immediately discontinue further participation in said activity.';

    const wrapped = doc.splitTextToSize(waiverText, pageWidth - 72);
    doc.text(wrapped, 36, y);
    y += wrapped.length * 9.5 + 14;

    const tableTop = y;
    const colX = [36, 58.5, 238.6, 414, 459, 571.5];
    const rowHeight = 15.7;
    const headerH = 16;
    const numRows = ROWS_PER_PAGE;
    const tableBottom = tableTop + headerH + rowHeight * numRows;

    doc.setLineWidth(0.75);
    doc.setDrawColor(0, 0, 0);

    for (const x of colX) {
        doc.line(x, tableTop, x, tableBottom);
    }
    doc.line(colX[0], tableTop, colX[colX.length - 1], tableTop);
    doc.line(colX[0], tableTop + headerH, colX[colX.length - 1], tableTop + headerH);
    doc.line(colX[0], tableBottom, colX[colX.length - 1], tableBottom);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    const headerCenterY = tableTop + headerH - 5;
    doc.text('NAME (printed)', (colX[1] + colX[2]) / 2, headerCenterY, { align: 'center' });
    doc.text(info.signaturesArchived ? 'SIGNATURE IN ARCHIVED PDF' : 'RELEASE SIGNATURE', (colX[2] + colX[3]) / 2, headerCenterY, { align: 'center' });
    doc.text('MILES', (colX[3] + colX[4]) / 2, headerCenterY, { align: 'center' });
    doc.text('MOBILE #', (colX[4] + colX[5]) / 2, headerCenterY, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    for (let i = 0; i < numRows; i++) {
        const rowTop = tableTop + headerH + rowHeight * i;
        const rowBottom = rowTop + rowHeight;
        if (i > 0) doc.line(colX[0], rowTop, colX[colX.length - 1], rowTop);

        doc.text(String(firstRowIndex + i + 1), (colX[0] + colX[1]) / 2, rowBottom - 5, { align: 'center' });

        const rider = riders[firstRowIndex + i];
        if (rider) {
            const fullName = `${rider.firstName || ''} ${rider.lastName || ''}`.trim();
            const badges = [];
            if (rider.isLeader) badges.push(BADGES.leader);
            if (rider.isSweep) badges.push(BADGES.sweep);
            const badgesW = badgesWidth(doc, badges);
            const nameX = colX[1] + 4;
            const nameMaxW = colX[2] - 4 - nameX - (badgesW ? badgesW + 4 : 0);
            const nameW = textFit(doc, fullName, nameX, rowBottom - 5, nameMaxW, 9.5);
            if (badges.length) drawBadges(doc, badges, nameX + nameW + 4, rowTop, rowHeight);
            if (rider.distance != null && rider.distance !== '' && rider.distance !== 0) {
                doc.text(String(rider.distance), (colX[3] + colX[4]) / 2, rowBottom - 5, { align: 'center' });
            }
            if (rider.mobileNumber) {
                doc.text(String(rider.mobileNumber), (colX[4] + colX[5]) / 2, rowBottom - 5, { align: 'center' });
            }

            if (rider.signatureDataUrl) {
                const cellX = colX[2] + 4;
                const cellY = rowTop + 1.5;
                const cellWidth = colX[3] - colX[2] - 8;
                const cellHeight = rowHeight - 3;
                try {
                    const dims = getImageDimensions(rider.signatureDataUrl);
                    let drawW = cellWidth;
                    let drawH = dims ? (cellWidth * dims.height / dims.width) : cellHeight;
                    if (drawH > cellHeight) {
                        drawH = cellHeight;
                        drawW = dims ? (cellHeight * dims.width / dims.height) : cellWidth;
                    }
                    const drawX = cellX + (cellWidth - drawW) / 2;
                    const drawY = cellY + (cellHeight - drawH) / 2;
                    doc.addImage(rider.signatureDataUrl, 'PNG', drawX, drawY, drawW, drawH);
                } catch (err) {
                    console.warn('Could not render signature image for row', firstRowIndex + i + 1, err);
                }
            }
        }
    }

    const footerY = tableBottom + 22;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text('Return all Ride Sign-In Sheets by email to: ridesheets@evanstonbikeclub.org (preferred method)', pageWidth / 2, footerY, { align: 'center' });
    doc.text('or by mail to: Stuart Swibel, 1720 Maple Ave. Apt# 520, Evanston, IL 60201', pageWidth / 2, footerY + 13, { align: 'center' });
}

// Draws `text` at `fontSize`, shrinking it (down to 6pt) so it fits within
// `maxWidth` — keeps long ride names/destinations on their underline.
// Returns the width actually drawn.
function textFit(doc, text, x, y, maxWidth, fontSize) {
    let size = fontSize;
    doc.setFontSize(size);
    while (size > 6 && doc.getTextWidth(text) > maxWidth) {
        size -= 0.5;
        doc.setFontSize(size);
    }
    const width = doc.getTextWidth(text);
    doc.text(text, x, y);
    doc.setFontSize(fontSize);
    return width;
}

// ---- Roster role badges ----
// Small outlined boxes after a rider's name marking their role on this
// ride. Outline only (no fill), so they still read on a B&W printer.
const BADGES = {
    leader: { label: 'LEADER', color: [124, 58, 237] }, // purple-600, matches the app
    sweep: { label: 'SWEEP', color: [13, 148, 136] },   // teal-600
};
const BADGE_FONT_SIZE = 6.5;
const BADGE_PAD_X = 3;
const BADGE_HEIGHT = 9;
const BADGE_GAP = 3;

function badgeWidth(doc, badge) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(BADGE_FONT_SIZE);
    return doc.getTextWidth(badge.label) + BADGE_PAD_X * 2;
}

function badgesWidth(doc, badges) {
    if (!badges.length) return 0;
    const fontSize = doc.getFontSize();
    const total = badges.reduce((sum, b) => sum + badgeWidth(doc, b), 0) + BADGE_GAP * (badges.length - 1);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(fontSize);
    return total;
}

function drawBadges(doc, badges, x, rowTop, rowHeight) {
    const fontSize = doc.getFontSize();
    const y = rowTop + (rowHeight - BADGE_HEIGHT) / 2;
    for (const badge of badges) {
        const w = badgeWidth(doc, badge);
        doc.setLineWidth(0.6);
        doc.setDrawColor(...badge.color);
        doc.setTextColor(...badge.color);
        doc.roundedRect(x, y, w, BADGE_HEIGHT, 2, 2, 'S');
        doc.text(badge.label, x + BADGE_PAD_X, y + BADGE_HEIGHT - 2.4);
        x += w + BADGE_GAP;
    }
    doc.setDrawColor(0, 0, 0);
    doc.setTextColor(0, 0, 0);
    doc.setLineWidth(0.75); // table grid width
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(fontSize);
}
