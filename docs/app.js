import { getTripPlan } from './trip-logic.js';

// Frontend and API are deployed together as one Vercel project, so these are same-origin
// relative paths — no base URL to configure.
const GEOCODE_ENDPOINT = '/api/geocode';
const DIRECTIONS_ENDPOINT = '/api/directions';

const CONCURRENCY = 5;
const MODE_LABELS = {
  transit: 'transport',
  'transit+bike': 'transport + cykel',
  'bike-full': 'kun cykel',
  unreachable: 'ingen rute',
};

// Everything below lives only in page memory. Nothing is written to disk, cookies,
// localStorage or sessionStorage, and nothing is committed anywhere — reload the page and
// it's all gone. The uploaded file and the addresses you type are sent only to the two
// proxy endpoints (geocode/directions), which forward them to Google and return the result;
// they are not stored by this app.
const state = {
  students: [], // {address, postnr, city} parsed fresh from the uploaded file each time
  rows: [],
  sort: { key: 'deltaSeconds', dir: 'desc' },
};

const els = {
  fileInput: document.getElementById('student-file'),
  fileStatus: document.getElementById('file-status'),
  currentAddressInput: document.getElementById('current-address'),
  newAddressInput: document.getElementById('new-address'),
  calculateBtn: document.getElementById('calculate-btn'),
  progress: document.getElementById('progress'),
  progressFill: document.getElementById('progress-fill'),
  progressLabel: document.getElementById('progress-label'),
  errorBanner: document.getElementById('error-banner'),
  summary: document.getElementById('summary'),
  resultsBody: document.getElementById('results-body'),
  exportBtn: document.getElementById('export-csv-btn'),
  table: document.getElementById('results-table'),
};

els.fileInput.addEventListener('change', onFileSelected);
els.calculateBtn.addEventListener('click', onCalculate);
els.exportBtn.addEventListener('click', onExportCsv);
els.table.querySelectorAll('th[data-sort]').forEach((th) => {
  th.addEventListener('click', () => onSort(th.dataset.sort));
});

async function onFileSelected() {
  clearError();
  const file = els.fileInput.files[0];
  if (!file) return;

  try {
    state.students = await parseStudentWorkbook(file);
    els.fileStatus.textContent = `${state.students.length} elevadresser indlæst fra "${file.name}".`;
    els.calculateBtn.disabled = false;
  } catch (err) {
    state.students = [];
    els.calculateBtn.disabled = true;
    els.fileStatus.textContent = '';
    showError(`Kunne ikke læse filen: ${err.message}`);
  }
}

function parseStudentWorkbook(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('kunne ikke læse filen'));
    reader.onload = () => {
      try {
        const workbook = XLSX.read(new Uint8Array(reader.result), { type: 'array' });
        const sheet = workbook.Sheets[workbook.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null });
        // Row 0: section title, row 1: column headers ("Adresse" | "Post nr." | "By").
        const students = rows
          .slice(2)
          .filter((row) => row[0] && row[1])
          .map((row) => ({
            address: String(row[0]).trim(),
            postnr: row[1],
            city: String(row[2] ?? '').trim(),
          }));
        if (students.length === 0) throw new Error('ingen adresserækker fundet (forventede data fra række 3)');
        resolve(students);
      } catch (err) {
        reject(err);
      }
    };
    reader.readAsArrayBuffer(file);
  });
}

async function onCalculate() {
  const currentAddressText = els.currentAddressInput.value.trim();
  const newAddressText = els.newAddressInput.value.trim();

  if (state.students.length === 0) {
    showError('Upload en elevliste først.');
    return;
  }
  if (!currentAddressText || !newAddressText) {
    showError('Udfyld både nuværende og ny skoleadresse.');
    return;
  }

  clearError();
  els.calculateBtn.disabled = true;
  els.exportBtn.disabled = true;

  try {
    const [currentSchool, newSchool] = await Promise.all([
      geocodeAddress(currentAddressText),
      geocodeAddress(newAddressText),
    ]);
    const rows = await computeAllRows(currentSchool, newSchool);
    state.rows = rows;
    renderSummary(rows);
    renderTable(rows);
    els.exportBtn.disabled = false;
  } catch (err) {
    showError(err.message);
  } finally {
    els.calculateBtn.disabled = false;
    hideProgress();
  }
}

async function geocodeAddress(address) {
  const url = `${GEOCODE_ENDPOINT}?address=${encodeURIComponent(address)}`;
  const resp = await fetch(url);
  const data = await resp.json();
  if (data.status !== 'OK' || !data.results?.length) {
    throw new Error(`Adressen kunne ikke findes ("${address}"): ${data.status || data.error || 'ukendt fejl'}`);
  }
  return data.results[0].geometry.location; // {lat, lng}
}

async function fetchDirections(origin, destination, mode) {
  const url =
    `${DIRECTIONS_ENDPOINT}?originLat=${origin.lat}&originLng=${origin.lng}` +
    `&destLat=${destination.lat}&destLng=${destination.lng}&mode=${mode}`;
  const resp = await fetch(url);
  return resp.json();
}

async function computeAllRows(currentSchool, newSchool) {
  const total = state.students.length;
  showProgress(0, total);
  let done = 0;
  const results = new Array(total);

  await mapWithConcurrency(state.students, CONCURRENCY, async (student, index) => {
    let row;
    try {
      const studentGeo = await geocodeAddress(`${student.address}, ${student.postnr} ${student.city}, Denmark`);
      const [currentPlan, newPlan] = await Promise.all([
        getTripPlan(studentGeo, currentSchool, fetchDirections),
        getTripPlan(studentGeo, newSchool, fetchDirections),
      ]);
      row = {
        address: student.address,
        city: student.city,
        currentSeconds: currentPlan.seconds,
        currentMode: currentPlan.mode,
        newSeconds: newPlan.seconds,
        newMode: newPlan.mode,
        deltaSeconds:
          currentPlan.seconds != null && newPlan.seconds != null ? newPlan.seconds - currentPlan.seconds : null,
      };
    } catch (err) {
      row = {
        address: student.address,
        city: student.city,
        currentSeconds: null,
        currentMode: 'unreachable',
        newSeconds: null,
        newMode: 'unreachable',
        deltaSeconds: null,
        error: err.message,
      };
    }
    results[index] = row;
    done += 1;
    showProgress(done, total);
  });

  return results;
}

async function mapWithConcurrency(items, limit, worker) {
  let nextIndex = 0;
  async function runNext() {
    const i = nextIndex++;
    if (i >= items.length) return;
    await worker(items[i], i);
    await runNext();
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runNext));
}

function onSort(key) {
  if (state.sort.key === key) {
    state.sort.dir = state.sort.dir === 'asc' ? 'desc' : 'asc';
  } else {
    state.sort = { key, dir: 'asc' };
  }
  renderTable(state.rows);
}

function renderTable(rows) {
  const { key, dir } = state.sort;
  const sorted = [...rows].sort((a, b) => {
    const av = a[key];
    const bv = b[key];
    if (av == null && bv == null) return 0;
    if (av == null) return 1; // unreachable rows sink to the bottom
    if (bv == null) return -1;
    if (typeof av === 'string') return dir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av);
    return dir === 'asc' ? av - bv : bv - av;
  });

  els.resultsBody.innerHTML = sorted
    .map(
      (row) => `
      <tr>
        <td>${escapeHtml(row.address)}</td>
        <td>${escapeHtml(row.city)}</td>
        <td>${formatTime(row.currentSeconds)}${modeBadge(row.currentMode)}</td>
        <td>${formatTime(row.newSeconds)}${modeBadge(row.newMode)}</td>
        <td class="${deltaClass(row.deltaSeconds)}">${formatDelta(row.deltaSeconds)}</td>
      </tr>`
    )
    .join('');
}

function renderSummary(rows) {
  const valid = rows.filter((r) => r.deltaSeconds != null);
  const better = valid.filter((r) => r.deltaSeconds < 0).length;
  const worse = valid.filter((r) => r.deltaSeconds > 0).length;
  const same = valid.length - better - worse;
  const avgDeltaMin = valid.length ? valid.reduce((s, r) => s + r.deltaSeconds, 0) / valid.length / 60 : 0;
  const unreachable = rows.length - valid.length;

  els.summary.hidden = false;
  els.summary.innerHTML = `
    <div class="stat"><div class="value">${rows.length}</div><div class="label">Elever behandlet</div></div>
    <div class="stat"><div class="value delta-better">${better}</div><div class="label">Kortere rejsetid</div></div>
    <div class="stat"><div class="value delta-worse">${worse}</div><div class="label">Længere rejsetid</div></div>
    <div class="stat"><div class="value">${same}</div><div class="label">Uændret</div></div>
    <div class="stat"><div class="value">${avgDeltaMin >= 0 ? '+' : ''}${avgDeltaMin.toFixed(1)} min</div><div class="label">Gennemsnitlig ændring</div></div>
    ${unreachable ? `<div class="stat"><div class="value">${unreachable}</div><div class="label">Ingen rute fundet</div></div>` : ''}
  `;
}

function onExportCsv() {
  const header = ['Adresse', 'By', 'Nuværende (min)', 'Nuværende modus', 'Ny (min)', 'Ny modus', 'Ændring (min)'];
  const lines = [header.join(';')];
  for (const row of state.rows) {
    lines.push(
      [
        csvField(row.address),
        csvField(row.city),
        secondsToMinutes(row.currentSeconds),
        MODE_LABELS[row.currentMode] ?? row.currentMode,
        secondsToMinutes(row.newSeconds),
        MODE_LABELS[row.newMode] ?? row.newMode,
        secondsToMinutes(row.deltaSeconds),
      ].join(';')
    );
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'rejsetider.csv';
  a.click();
  URL.revokeObjectURL(url);
}

function csvField(value) {
  const s = String(value ?? '');
  return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function secondsToMinutes(seconds) {
  return seconds == null ? '' : Math.round(seconds / 60);
}

function formatTime(seconds) {
  if (seconds == null) return '–';
  const min = Math.round(seconds / 60);
  return `${min} min`;
}

function modeBadge(mode) {
  if (!mode) return '';
  return `<span class="mode-badge">${MODE_LABELS[mode] ?? mode}</span>`;
}

function formatDelta(deltaSeconds) {
  if (deltaSeconds == null) return '–';
  const min = Math.round(deltaSeconds / 60);
  return `${min > 0 ? '+' : ''}${min} min`;
}

function deltaClass(deltaSeconds) {
  if (deltaSeconds == null) return '';
  if (deltaSeconds < -60) return 'delta-better';
  if (deltaSeconds > 60) return 'delta-worse';
  return 'delta-neutral';
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function showProgress(done, total) {
  els.progress.hidden = false;
  els.progressFill.style.width = `${Math.round((done / total) * 100)}%`;
  els.progressLabel.textContent = `${done}/${total}`;
}

function hideProgress() {
  els.progress.hidden = true;
}

function showError(message) {
  els.errorBanner.hidden = false;
  els.errorBanner.textContent = message;
}

function clearError() {
  els.errorBanner.hidden = true;
  els.errorBanner.textContent = '';
}
