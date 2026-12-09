// Turns the page data from plan-pdf.js (the weekly plan, Excel → PDF) into shifts.
// Pure functions without DOM/Supabase → testable with `node --test` (exported via module.exports).
//
// Layout: one table with the columns Datum | Was | Wann | Wer | AP (header on page 1 only).
// Grey rows "Montag … 12.10.26" start a day; every other row (between two full-width
// border lines) is a shift. A row without text in the Datum column continues the row above.

var PLAN_COLUMNS = ['datum', 'was', 'wann', 'wer', 'ap'];
var PLAN_WEEKDAYS = /^(Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag|Sonntag)\b/i;
var PLAN_PLAIN_COLORS = ['#ffffff', '#c0c0c0', '#bfbfbf'];

// "12.10.26" / "18.10.2026" → "2026-10-12"
function planDate(s) {
  var m = /(\d{1,2})\.(\d{1,2})\.(\d{2,4})/.exec(s || '');
  if (!m) return null;
  if (+m[1] < 1 || +m[1] > 31 || +m[2] < 1 || +m[2] > 12) return null; // "32.13.26" is no date (→ warning, not a NaN week)
  var y = m[3].length === 2 ? 2000 + parseInt(m[3], 10) : parseInt(m[3], 10);
  if (new Date(Date.UTC(y, m[2] - 1, m[1])).getUTCDate() !== +m[1]) return null; // "31.11.26" would fail the whole save as a date
  return y + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
}

// ISO 8601 week number of a "YYYY-MM-DD" date
function planIsoWeek(dateStr) {
  var p = dateStr.split('-').map(Number);
  var d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  var day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  var yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return { week: Math.ceil(((d - yearStart) / 86400000 + 1) / 7), year: d.getUTCFullYear() };
}

// Phone numbers of agency workers must never be stored ("Max Muster, 0170 1234567")
function planStripPhones(s) {
  return String(s || '')
    // "+49 (0) 170 1234567", "0170 1234567", "0152/1234567", "(0170) 1234567", "0170.1234567" – times like "08 - 16 Uhr" stay
    .replace(/,?\s*(?:\+\d[\d\s\/()-]{6,}\d|\b0[\d\s\/-]{6,}\d|\(0\d{2,5}\)[\s\/.-]*\d[\d\s\/-]{4,}\d|\b0\d{2,5}\.\d{6,}\b)/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

// Column x boundaries from the header row on page 1
function planFindColumns(page) {
  var want = { Datum: 'datum', Was: 'was', Wann: 'wann', Wer: 'wer', AP: 'ap' }, found = {};
  page.items.forEach(function(it) {
    var k = want[it.s.trim()];
    if (k && !found[k]) found[k] = it;
  });
  // The last column is headed "AP" in the scheduler's file and "PL" in the plan the app writes. "PL" also turns up inside
  // cells ("BAR PL 550"), so it only counts on the header line itself, right of "Wer".
  if (!found.ap && found.was && found.wer) {
    found.ap = page.items.filter(function(it) {
      return it.s.trim() === 'PL' && Math.abs(it.y - found.was.y) <= (found.was.h || 8) && it.x > found.wer.x;
    })[0];
  }
  if (PLAN_COLUMNS.some(function(c) { return !found[c]; })) return null;
  var y = found.was.y;
  return {
    x: PLAN_COLUMNS.map(function(c) { return found[c].x - 2; }),
    headerBottom: y + found.was.h * 1.5
  };
}

function planColumnOf(cols, x) {
  for (var i = PLAN_COLUMNS.length - 1; i >= 0; i--) if (x >= cols.x[i]) return i;
  return -1;
}

// Groups text items into lines (same baseline) per column
function planCellLines(items) {
  var sorted = items.slice().sort(function(a, b) { return (a.y - b.y) || (a.x - b.x); });
  var lines = [];
  sorted.forEach(function(it) {
    var last = lines[lines.length - 1];
    if (last && Math.abs(last.y - it.y) < it.h * 0.5) {
      last.parts.push(it);
    } else lines.push({ y: it.y, parts: [it] });
  });
  // Excel splits a word into pieces where the formatting changes mid-word ("Holz" + bold "hoch" + "tisch"):
  // pieces that touch (no gap, no space at the seam) belong together, everything else gets a space
  var out = lines.map(function(l) {
    var parts = l.parts.sort(function(a, b) { return a.x - b.x; });
    var out = '';
    parts.forEach(function(p, i) {
      var prev = parts[i - 1];
      var gap = prev ? p.x - (prev.x + (prev.w || 0)) : 0;
      var touching = prev && gap > -1 && gap < 0.8 && !/\s$/.test(prev.s) && !/^\s/.test(p.s);
      out += (i === 0 || touching ? '' : ' ') + p.s.trim();
    });
    return { y: l.y, text: out.replace(/\s+/g, ' ').trim() };
  }).filter(function(l) { return l.text; });
  // the strings, plus .ys = each line's y (planSplitTeardown matches Wer lines to the Wann line beside them)
  var res = out.map(function(l) { return l.text; });
  Object.defineProperty(res, 'ys', { value: out.map(function(l) { return l.y; }), writable: true });
  return res;
}

function planBandColor(page, cols, y0, y1) {
  var midY = (y0 + y1) / 2, midX = (cols.x[1] + cols.x[2]) / 2, best = null;
  page.fills.forEach(function(f) {
    if (f.x0 <= midX && f.x1 >= midX && f.y0 <= midY && f.y1 >= midY && PLAN_PLAIN_COLORS.indexOf(f.color) === -1) best = f.color;
  });
  return best;
}

// Splits all pages into bands (rows) with their text per column
function planBands(pages) {
  var cols = null, bands = [];
  pages.forEach(function(page, pi) {
    if (!cols) cols = planFindColumns(page);
    if (!cols) return;
    var left = cols.x[0], width = (cols.x[4] + 30) - left;
    // Row borders span (almost) the whole table; short lines are text underlines
    function rowLines(pg) {
      var ys = pg.hlines.filter(function(l) { return (l.x1 - l.x0) >= width * 0.5; })
        .map(function(l) { return l.y; }).sort(function(a, b) { return a - b; });
      var out = [];
      ys.forEach(function(y) { if (!out.length || y - out[out.length - 1] > 1.5) out.push(y); });
      return out;
    }
    function tableItems(pg) { return pg.items.filter(function(it) { return planColumnOf(cols, it.x) >= 0 && String(it.s).trim(); }); }
    var uniq = rowLines(page);
    var minY = (pi === 0) ? cols.headerBottom : -Infinity;
    // A row running over a page break has no border at the page bottom and none at the top of the next page:
    // text above a page's first border is a row (or the rest of the one before), and so is text below the last
    // border when the next page goes on above its own first border (the contact list after the table stays out)
    if (uniq.length && pi > 0) {
      var above = tableItems(page).filter(function(it) { return it.y + it.h * 0.6 < uniq[0]; });
      if (above.length) uniq.unshift(Math.min.apply(null, above.map(function(it) { return it.y; })) - 1);
    }
    var next = pages[pi + 1], nextLines = next ? rowLines(next) : [];
    if (uniq.length && nextLines.length && tableItems(next).some(function(it) { return it.y + it.h * 0.6 < nextLines[0]; })) {
      var below = tableItems(page).filter(function(it) { return it.y + it.h * 0.6 >= uniq[uniq.length - 1]; });
      if (below.length) uniq.push(Math.max.apply(null, below.map(function(it) { return it.y + it.h; })) + 1);
    }
    for (var i = 0; i < uniq.length - 1; i++) {
      var y0 = uniq[i], y1 = uniq[i + 1];
      if (y1 <= minY) continue;
      var cells = [[], [], [], [], []];
      page.items.forEach(function(it) {
        var mid = it.y + it.h * 0.6;
        if (mid < y0 || mid >= y1 || mid < minY) return;
        var c = planColumnOf(cols, it.x);
        if (c >= 0) cells[c].push(it);
      });
      var text = cells.map(planCellLines);
      text.forEach(function(t) { t.ys = t.ys.map(function(y) { return y + pi * 100000; }); });
      if (!text.some(function(t) { return t.length; })) continue;
      bands.push({ page: pi + 1, y0: y0, y1: y1, cells: text, color: planBandColor(page, cols, y0, y1) });
    }
  });
  return { columnsFound: !!cols, bands: bands };
}

var PLAN_AGENCY = { zenjob: 'Zenjob', rockit: 'ROCKiT' };
var PLAN_NOTE_ONLY = /^(folgt|extern|florist|via\b|team\b|bar pl\b|tba\b|offen\b)/i;

function planRoleFromTag(tag) {
  var t = (tag || '').trim().toLowerCase();
  if (t === 'al') return 'AL';
  if (t === 'ma') return 'MA';
  if (t === 'deko') return 'Deko';
  if (t === 'fahrer') return 'Fahrer';
  return null;
}

// "Konrad (AL)" / "Mats (ab 14 Uhr)" / "Frida bis 13 Uhr" → { name, role, note }
// Name particles that are written in lowercase inside a real name ("Mauro Reyero de Diego", "Anna von Berg")
var PLAN_NAME_PARTICLES = /^(de|da|di|del|della|do|dos|das|du|van|von|vom|zu|zum|zur|der|den|ter|la|le|y|e|al|el|bin|ibn)$/;
// "Abholung durch Konrad", "Service baut ab", "steht vor Ort": several words, one of them lowercase and no name
// particle → a remark, not a person. A single lowercase word ("milan") still counts as a name.
function planIsSentence(text) {
  var s = String(text || '').replace(/\([^)]*\)/g, ' ').replace(/[?!.,;:]+/g, ' ').trim();
  var words = s.split(/\s+/).filter(Boolean);
  if (words.length < 2) return false;
  return words.some(function(w) { return /^[a-zäöüß]/.test(w) && !PLAN_NAME_PARTICLES.test(w); });
}

function planPerson(text, defaultRole) {
  var s = planStripPhones(text), role = defaultRole, notes = [];
  s = s.replace(/\(([^)]*)\)/g, function(_, inner) {
    var r = planRoleFromTag(inner);
    if (r) role = r; else notes.push(inner.trim());
    return ' ';
  });
  var m = /\s+((?:ab|bis)\s+\d.*)$/i.exec(s);
  if (m) { notes.push(m[1].trim()); s = s.slice(0, m.index); }
  // "Piotr ?" = not sure yet: the name without it, the question mark kept as note
  if (/\?\s*$/.test(s)) { s = s.replace(/\s*\?+\s*$/, ''); notes.unshift('?'); }
  s = s.replace(/[,;]+$/, '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  return { name: s, role: role, note: notes.join(', ') || null };
}

// One shift's "Wer" cell → assigned people, open slots and plain notes
// times: optional, per line the team time beside it (planWerTimes) → person.at
function planParseWer(lines, times) {
  var people = [], open = [], notes = [], group = null, sameAsAbove = false, teamOf = null, headRole = null, at = null;
  function addPerson(p) {
    if (!p) return;
    if (at) p.at = at;
    var key = p.name.toLowerCase();
    var existing = people.find(function(x) { return x.name.toLowerCase() === key; });
    if (existing) { if (p.role === 'AL') existing.role = 'AL'; return; }
    people.push(p);
  }
  function closeGroup() {
    if (group && group.left > 0) open.push({ role: group.role, count: group.left, note: group.note });
    group = null;
    headRole = null;
  }
  lines.forEach(function(raw, idx) {
    at = (times && times[idx]) || null;
    var line = planStripPhones(raw).trim();
    if (!line) return;
    if (/^siehe oben$/i.test(line)) { sameAsAbove = true; return; }
    // "2 x Zenjob (8.30 - 16.30 Uhr)", "4 x ROCKiT", "1 x Lagercrew"
    var g = /^(\d+)\s*x\s*([A-Za-zÄÖÜäöü]+)\s*(?:\(([^)]*)\))?\s*$/.exec(line);
    if (g) {
      closeGroup();
      var key = g[2].toLowerCase();
      group = { role: PLAN_AGENCY[key] || (key === 'lagercrew' ? 'Lager' : g[2]), left: parseInt(g[1], 10), note: g[3] ? g[3].trim() : null };
      return;
    }
    // "3 MA", "1 AL", "1 MA (AL)", "1 (AL)"
    var o = /^(\d+)\s*(AL|MA|Fahrer)\b\s*(?:\(([^)]*)\))?\s*$/i.exec(line) || /^(\d+)\s*()\((AL|MA|Fahrer)\)\s*$/i.exec(line);
    if (o) {
      closeGroup();
      open.push({ role: planRoleFromTag(o[3]) || planRoleFromTag(o[2]) || o[2], count: parseInt(o[1], 10), note: null });
      return;
    }
    // "xx MA", "? AL": places missing, number not known yet → one open place, noted (the pill then says "MA fehlen")
    var u = /^(x+|\?+)\s*(AL|MA|Fahrer)\b\s*(?:\(([^)]*)\))?\s*$/i.exec(line);
    if (u) {
      closeGroup();
      open.push({ role: planRoleFromTag(u[3]) || planRoleFromTag(u[2]) || u[2], count: 1, note: 'Anzahl offen' });
      return;
    }
    // "BAR PL 550 | Konrad (AL)", "LeihLkw | Marcin", "Barnimer Land | Fahrer"
    if (line.indexOf('|') !== -1) {
      closeGroup();
      var parts = line.split('|'), vehicle = parts[0].trim(), who = parts.slice(1).join('|').trim();
      notes.push(vehicle);
      if (!who || /^fahrer$/i.test(who)) open.push({ role: 'Fahrer', count: 1, note: vehicle });
      else if (planIsSentence(who)) notes[notes.length - 1] = line; // "BAR PL 102 | steht vor Ort": no driver needed
      else {
        var drv = planPerson(who, 'Fahrer');
        if (drv) { drv.note = [vehicle, drv.note].filter(Boolean).join(', '); addPerson(drv); }
      }
      return;
    }
    // "Deko: Frida & Arina"
    var d = /^([A-Za-zÄÖÜäöü]+):\s*(.+)$/.exec(line);
    if (d) {
      closeGroup();
      var role = planRoleFromTag(d[1]) || d[1];
      d[2].split(/\s*(?:&|,|\bund\b)\s*/).forEach(function(n) { addPerson(planPerson(n, role)); });
      return;
    }
    // "Deko:" / "Stoffe & Deko:" alone on a line: a heading. A known role carries over to the names below it.
    var h = /^(.+?):$/.exec(line);
    if (h) { closeGroup(); headRole = planRoleFromTag(h[1]); if (!headRole) notes.push(line); return; }
    // "Team Kacper": Kacper's crew, he leads it (same crew as his "Kacper (AL)" shift above)
    var tm = /^[Tt]eam\s+([A-ZÄÖÜ][A-Za-zÄÖÜäöüß-]*)$/.exec(line);
    if (tm) { closeGroup(); addPerson({ name: tm[1], role: 'AL', note: null }); teamOf = tm[1]; return; }
    if (PLAN_NOTE_ONLY.test(line)) { closeGroup(); notes.push(line); return; }
    // A remark never takes a slot of the agency group around it
    if (planIsSentence(line)) { notes.push(line); return; }
    if (group && group.left > 0) {
      var ap = planPerson(line, group.role);
      if (ap) { if (!ap.note && group.note) ap.note = group.note; addPerson(ap); }
      group.left--;
      if (group.left === 0) group = null;
      return;
    }
    var keepRole = headRole;
    closeGroup();
    headRole = keepRole;
    addPerson(planPerson(line, headRole || 'MA'));
  });
  closeGroup();
  return { people: people, open: open, notes: notes, sameAsAbove: sameAsAbove, teamOf: teamOf };
}

// Aufbau and Abbau in one Wann cell ("Aufbau: 9 Uhr … Abbau: 23 Uhr") → two shifts with the same team and material:
// the Wann lines from the Abbau line on go to the Abbau shift. An Abbau line without a time or text ("Abbau:") stays.
function planSplitTeardown(shifts) {
  var out = [];
  shifts.forEach(function(s) {
    var at = s.wann.findIndex(function(l, i) {
      var m = /^\s*(teil)?abbau\b(.*)$/i.exec(l), rest = m && (/:/.test(m[2]) ? m[2].slice(m[2].indexOf(':') + 1) : m[2]);
      return i > 0 && m && rest.trim() && s.wann.slice(0, i).some(function(x) { return /aufbau|umbau/i.test(x); });
    });
    out.push(s);
    if (at === -1) return;
    // Wer lines from the Abbau line down are the Abbau team (often just open slots "1 (AL)"); none there → same team
    var y = (s.wannY || [])[at], werY = s.werY || [], ext = Infinity;
    // The Abbau team's van line ("BAR PL … | Marcin", blank line, "Edib (AL)") often starts above the Abbau line: Wer lines come
    // in blocks (a blank line splits them); the block holding the first line below the Abbau line belongs to the Abbau whole,
    // with a van-only block right before it, when it starts with a van or is preceded by one (never the first block)
    var firstLow = werY.findIndex(function(v) { return y != null && v != null && v >= y - 2; });
    if (firstLow > 0) {
      var diffs = werY.slice(1).map(function(v, k) { return v - werY[k]; }).filter(function(d) { return d > 0; });
      var pitch = diffs.length ? Math.min.apply(null, diffs) : 12, bs = [0], van = function(l) { return l.indexOf('|') !== -1; };
      for (var k = 1; k < werY.length; k++) bs[k] = (werY[k] == null || werY[k - 1] == null || werY[k] - werY[k - 1] > pitch * 1.6) ? k : bs[k - 1];
      var b0 = bs[firstLow], e = -1, wl = s.werLines, wy = s.wannY || [];
      // a van beside a delivery/pick-up line above the Abbau line is that delivery's van ("Anlieferung Bar & Deko: 10 Uhr")
      var up = function(i) { return wy.some(function(yy, m) { return m < at && yy != null && Math.abs(yy - werY[i]) <= pitch * 1.5 && PLAN_LOGISTICS_LINE.test(s.wann[m]); }); };
      if (b0 > 0) {
        e = b0;
        if (van(wl[b0])) { while (e < wl.length && van(wl[e]) && up(e)) e++; }
        else {
          var pb = bs[b0 - 1];
          if (!wl.slice(pb, b0).every(van)) e = -1;
          else if (!wl.slice(pb, b0).some(function(l, m) { return up(pb + m); })) e = pb;
        }
      }
      if (e > 0 && e < firstLow) ext = e;
    }
    var low = function(i) { return i >= ext || (y != null && werY[i] != null && werY[i] >= y - 2); };
    var down = s.werLines.filter(function(l, i) { return low(i); }), up = s.werLines.filter(function(l, i) { return !low(i); });
    var wt = s.werT || [], downT = wt.filter(function(t, i) { return low(i); }), upT = wt.filter(function(t, i) { return !low(i); });
    out.push(Object.assign({}, s, { location: s.location.slice(), details: s.details.slice(), wann: s.wann.slice(at),
      werLines: down.length ? down : s.werLines.slice(), werT: down.length ? downT : wt.slice() }));
    if (down.length) { s.werLines = up; s.werT = upT; }
    s.wann = s.wann.slice(0, at);
  });
  return out;
}

// "Vorbau: 14 Uhr" beside Paul, "Schnellumbau Team: 17:00 Uhr" beside the rest (KW 50 Saal Europa): each Wer line takes
// the time of the team line at or above it. Delivery and pick-up lines count only for the van line beside them
// ("BAR PL 1 | Marcin" next to "Anlieferung STB: 15 Uhr"); a long team list running past "Abholung: 18 Uhr" keeps its time.
var PLAN_TEAM_LINE = /aufbau|umbau|vorbau|umstellen|\bteam\b/i;
var PLAN_LOGISTICS_LINE = /lieferung|abholung|leergut|lkw|shuttle|abtransport|rücktour/i;
function planWerTimes(s) {
  var wy = s.wannY || [], ry = s.werY || [];
  return s.werLines.map(function(l, i) {
    var t = null, van = l.indexOf('|') !== -1;
    s.wann.forEach(function(w, j) {
      if (wy[j] == null || ry[i] == null || wy[j] > ry[i] + 2 || /^\s*\(/.test(w)) return;
      if (!van && (PLAN_LOGISTICS_LINE.test(w) || !PLAN_TEAM_LINE.test(w))) return;
      var pw = planWhen([w]);
      if (pw.time) t = pw.prefix === 'bis' ? null : pw.time;
    });
    return t;
  });
}

function planShiftKey(s) {
  return [s.date, (s.venue || '').toLowerCase(), (s.title || '').toLowerCase()].join('|');
}

// The ISO week most days fall in (a plan starting on Sunday belongs to the following week).
// Ties go to the later week: plans look ahead.
function planMainWeek(dates) {
  var count = {}, best = null;
  dates.forEach(function(d) {
    var w = planIsoWeek(d), k = w.year * 100 + w.week;
    count[k] = (count[k] || 0) + 1;
    if (!best || count[k] > count[best.k] || (count[k] === count[best.k] && k > best.k)) best = { k: k, week: w.week, year: w.year };
  });
  return best;
}

// Whole document → { weekStart, weekEnd, kw, year, shifts, warnings }
function planParse(pages) {
  var res = planBands(pages), warnings = [], shifts = [], date = null, days = [];
  if (!res.columnsFound) return { shifts: [], warnings: ['Spaltenköpfe (Datum | Was | Wann | Wer | AP) nicht gefunden – ist das ein Wochenplan?'] };
  res.bands.forEach(function(b) {
    var datum = b.cells[0], first = datum[0] || '';
    if (PLAN_WEEKDAYS.test(first)) {
      date = planDate(datum.join(' '));
      if (!date) warnings.push('Tag ohne Datum: ' + datum.join(' '));
      else days.push(date);
      return;
    }
    var was = b.cells[1], wann = b.cells[2], wer = b.cells[3], ap = b.cells[4];
    var prev = shifts[shifts.length - 1];
    // Row without location continues the shift above (e.g. a second area or a page break)
    // except an Abbau row under an Aufbau: it is its own shift (own team and AL, own protocol) at the same place
    var teardownRow = /^\s*(teil)?abbau\b/i.test(wann[0] || '') && prev && !prev.wann.some(function(l) { return /^\s*(teil)?abbau\b/i.test(l); });
    if (!datum.length && prev && prev.date === date && teardownRow) {
      shifts.push({
        date: date, venue: prev.venue, location: prev.location.slice(),
        title: was[0] || prev.title, details: was.slice(1), wann: wann, werLines: wer,
        ap: ap.join(' ') || prev.ap, color: b.color, page: b.page, wannY: wann.ys || [], werY: wer.ys || []
      });
      return;
    }
    if (!datum.length && prev && prev.date === date) {
      prev.details = prev.details.concat(was);
      prev.wann = prev.wann.concat(wann);
      prev.werLines = prev.werLines.concat(wer);
      prev.wannY = prev.wannY.concat(wann.ys || []);
      prev.werY = prev.werY.concat(wer.ys || []);
      if (!prev.ap && ap.length) prev.ap = ap.join(' ');
      return;
    }
    if (!date) { warnings.push('Zeile vor dem ersten Tag übersprungen: ' + (was[0] || first)); return; }
    shifts.push({
      date: date, venue: first, location: datum.slice(1),
      title: was[0] || '', details: was.slice(1), wann: wann, werLines: wer,
      ap: ap.join(' ') || null, color: b.color, page: b.page, wannY: wann.ys || [], werY: wer.ys || []
    });
  });
  shifts.forEach(function(s) { s.werT = planWerTimes(s); });
  shifts = planSplitTeardown(shifts);
  var byDate = {}, seenKeys = {};
  shifts.forEach(function(s, i) {
    s.venue = planStripPhones(s.venue);
    s.title = planStripPhones(s.title);
    s.ap = planStripPhones(s.ap) || null;
    s.location = s.location.map(planStripPhones).filter(Boolean);
    s.details = s.details.map(planStripPhones).filter(Boolean);
    s.wann = s.wann.map(planStripPhones).filter(Boolean);
    var w = planParseWer(s.werLines, s.werT);
    delete s.werLines; delete s.wannY; delete s.werY; delete s.werT;
    // Teams with different start times in one shift: whoever starts at another time than the shift shows (planWhen in
    // the lists, planCrewWhen in the protocol) gets their own "ab … Uhr"; an own time in the note wins
    var ats = w.people.map(function(p) { return p.at; }).filter(Boolean);
    var shown = [planWhen(s.wann).time, planCrewWhen(s.wann).time];
    w.people.forEach(function(p) {
      if (p.at && ats.some(function(t) { return t !== ats[0]; }) && shown.some(function(t) { return t !== p.at; }) &&
          !(p.note && planWhen([p.note]).time)) {
        p.note = [p.note, 'ab ' + p.at.replace(/^0/, '').replace(/:00$/, '') + ' Uhr'].filter(Boolean).join(', ');
      }
      delete p.at;
    });
    s.people = w.people; s.open = w.open; s.notes = w.notes;
    // "siehe oben" = same team as the shift above on that day
    if (w.sameAsAbove && byDate[s.date]) {
      var above = byDate[s.date];
      above.people.forEach(function(p) { if (!s.people.some(function(x) { return x.name === p.name; })) s.people.push(Object.assign({}, p)); });
      if (!s.open.length) s.open = above.open.map(function(o) { return Object.assign({}, o); });
    }
    // "Team Kacper" = the crew of the earlier shift that day he leads (drivers stay with their van there)
    if (w.teamOf) {
      var lead = w.teamOf.toLowerCase();
      var prev = shifts.slice(0, i).reverse().find(function(x) { return x.date === s.date && (x.people || []).some(function(p) { return p.role === 'AL' && p.name.toLowerCase() === lead; }); });
      if (prev) prev.people.forEach(function(p) {
        if (p.role !== 'Fahrer' && !s.people.some(function(x) { return x.name.toLowerCase() === p.name.toLowerCase(); })) s.people.push(Object.assign({}, p));
      });
    }
    s.sort = i;
    // Same location + title twice on one day (e.g. Aufbau and Abbau rows) → numbered keys
    var key = planShiftKey(s);
    seenKeys[key] = (seenKeys[key] || 0) + 1;
    s.key = seenKeys[key] > 1 ? key + '#' + seenKeys[key] : key;
    byDate[s.date] = s;
  });
  var dates = (days.length ? days : shifts.map(function(s) { return s.date; })).slice().sort();
  var start = dates[0] || null, end = dates[dates.length - 1] || null;
  var wk = planMainWeek(dates);
  if (!shifts.length) warnings.push('Keine Einsätze erkannt.');
  return { weekStart: start, weekEnd: end, kw: wk && wk.week, year: wk && wk.year, shifts: shifts, warnings: warnings };
}

var PLAN_PL_ROLES = ['PL', 'Admin', 'Buchhaltung'];

// Plan name → normalised form used for matching ("  Jonas   H. " → "julian h")
function planNormName(name) {
  return String(name || '').toLowerCase().replace(/\s+/g, ' ').trim().replace(/\.$/, '').trim();
}

// Key of plan_name_aliases, used for saving AND lookup. AP (PL column) names get an "ap:" prefix so
// picking the PL for "Sabine" never maps a team member "Sabine" to that PL. Stored keys keep their prefix.
function planAliasKey(name, isAp) {
  var s = String(name || '').trim();
  if (/^ap:/i.test(s)) { isAp = true; s = s.slice(3); }
  return (isAp ? 'ap:' : '') + planNormName(s);
}

// Plan name → app user. Aliases (remembered from earlier imports) win, then the full name,
// then a unique first name among active users. Agency workers are never matched.
function planMatchPerson(person, users, aliases) {
  if (person.role === 'Zenjob' || person.role === 'ROCKiT') return { userId: null, candidates: [] };
  var n = planNormName(person.name);
  var active = users.filter(function(u) { return u.is_active !== false && u.role !== 'Gast'; });
  // The AP column names the PL: an MA with the same first name must never get the PL's mails
  if (person.role === 'PL') {
    active = active.filter(function(u) { return PLAN_PL_ROLES.indexOf(u.role) !== -1; });
    // AP alias first, then a legacy plain alias - both only if they point to a PL/Admin/Buchhaltung
    var apAlias = [aliases && aliases[planAliasKey(n, true)], aliases && aliases[n]].find(function(id) {
      return id && active.some(function(u) { return u.id === id; });
    });
    if (apAlias) return { userId: apAlias, candidates: [], via: 'alias' };
  } else if (aliases && aliases[n] && active.some(function(u) { return u.id === aliases[n]; })) return { userId: aliases[n], candidates: [], via: 'alias' };
  var full = active.filter(function(u) { return (u.full_name || '').toLowerCase() === n; });
  if (full.length === 1) return { userId: full[0].id, candidates: [], via: 'name' };
  var words = n.split(' '), rest = words.slice(1).join(' ').replace(/\.$/, '');
  var byFirst = active.filter(function(u) {
    var parts = (u.full_name || '').toLowerCase().split(/\s+/);
    if (parts[0] !== words[0]) return false;
    // "Jonas H." must fit the surname's initial
    return !rest || parts.slice(1).join(' ').indexOf(rest) === 0;
  });
  if (byFirst.length === 1) return { userId: byFirst[0].id, candidates: [], via: 'vorname' };
  return { userId: null, candidates: byFirst.map(function(u) { return u.id; }) };
}

// Old vs new shifts of the same week → status per new shift, the matched old shift per new shift
// (null for new ones) and the removed old shifts.
// Same day + location + title twice gets numbered keys (k, k#2); when the first row disappears the
// second becomes k. So shifts are paired within the group of their base key: identical content first,
// then same first "Wann" line, then most shared team names, then the remaining ones in order.
// Stored week this upload replaces: same year+KW, else the stored week sharing most of its days (≥ 4) with the plan
// (weeks imported before the KW rule changed sit under their start-date KW). A week that only touches the plan's
// leading Sunday is a different week and must not be replaced.
function planPickExistingWeek(weeks, parsed) {
  var same = weeks.find(function(w) { return w.year === parsed.year && w.kw === parsed.kw; });
  if (same) return same;
  var day = function(iso) { var p = iso.split('-').map(Number); return Date.UTC(p[0], p[1] - 1, p[2]) / 86400000; };
  var best = null, bestDays = 0;
  weeks.forEach(function(w) {
    var days = Math.min(day(w.week_end), day(parsed.weekEnd)) - Math.max(day(w.week_start), day(parsed.weekStart)) + 1;
    if (days > bestDays) { best = w; bestDays = days; }
  });
  return bestDays >= 4 ? best : null;
}

// The parts of an entry that count as a change, in the words people see ("geändert: Wann, Wer").
// "Wer" is who is on it and in which role; a note beside a name (vehicle number, "ab 14 Uhr") and the Notizen are "Hinweis",
// so a filled-in "BAR PL XXX" → "BAR PL 550" does not read as a new team.
function planDiffParts(s) {
  var j = function(v) { return JSON.stringify(v == null ? null : v); };
  return {
    'Wann': j(s.wann || []),
    'Wer': j((s.people || []).map(function(p) { return p.name + '/' + p.role; }).sort()),
    'Offene Plätze': j((s.open || []).map(function(o) { return o.count + '/' + o.role + '/' + (o.note || ''); })),
    'PL': j(s.ap || null),
    'Was': j([s.title || '', s.details || []]),
    'Ort': j(s.location || []),
    'Hinweis': j([(s.people || []).filter(function(p) { return p.note; }).map(function(p) { return p.name + '/' + p.note; }).sort(), s.notes || []])
  };
}
var PLAN_DIFF_ORDER = ['Wann', 'Wer', 'Offene Plätze', 'PL', 'Was', 'Ort', 'Hinweis'];

// Changed parts between an old and a new version of the same entry, [] when nothing differs
function planChangedFields(o, s) {
  var a = planDiffParts(o), b = planDiffParts(s);
  return PLAN_DIFF_ORDER.filter(function(k) { return a[k] !== b[k]; });
}

// Old (stored) shifts against a new parse. status[i]: null | 'neu' | 'geändert'; fields[i]: what changed;
// matched[i]: the old shift a new one continues; removed: old shifts nothing continues.
function planDiff(oldShifts, newShifts) {
  var same = function(o, s) { return planChangedFields(o, s).length === 0; };
  var base = function(k) { return String(k).replace(/#\d+$/, ''); };
  var groups = {};
  oldShifts.forEach(function(s) { (groups[base(s.key)] = groups[base(s.key)] || []).push(s); });
  var matched = newShifts.map(function() { return null; });
  var taken = [];
  var free = function(o) { return taken.indexOf(o) === -1; };
  var pass = function(test) {
    newShifts.forEach(function(s, i) {
      if (matched[i]) return;
      var o = (groups[base(s.key)] || []).find(function(x) { return free(x) && test(x, s); });
      if (o) { matched[i] = o; taken.push(o); }
    });
  };
  var firstWann = function(s) { return (s.wann || [])[0] || ''; };
  var shared = function(a, b) {
    var names = (a.people || []).map(function(p) { return p.name.toLowerCase(); });
    return (b.people || []).filter(function(p) { return names.indexOf(p.name.toLowerCase()) !== -1; }).length;
  };
  pass(function(o, s) { return o.key === s.key && same(o, s); });
  pass(function(o, s) { return same(o, s); });
  pass(function(o, s) { return firstWann(o) && firstWann(o) === firstWann(s); });
  newShifts.forEach(function(s, i) {
    if (matched[i]) return;
    var best = null, bestN = 0;
    (groups[base(s.key)] || []).forEach(function(o) {
      var n = free(o) ? shared(o, s) : 0;
      if (n > bestN) { best = o; bestN = n; }
    });
    if (best) { matched[i] = best; taken.push(best); }
  });
  pass(function(o, s) { return o.key === s.key; });
  pass(function() { return true; });
  // Renamed: the first line of "Was" is part of the key, so "54 Tischdeko" → "56 Tischdeko" matched nothing above and would
  // show as one entry entfallen and one neu. Pair what is left when day, place and room agree and something else ties the two
  // together (words of the title, the time, or people); the best such pair first.
  var words = function(t) { return String(t || '').toLowerCase().split(/[^a-z0-9äöüß]+/).filter(function(w) { return w.length > 1; }); };
  var tie = function(o, s) {
    if (!o.date || o.date !== s.date || String(o.venue || '').toLowerCase() !== String(s.venue || '').toLowerCase()) return 0;
    if (JSON.stringify(o.location || []) !== JSON.stringify(s.location || [])) return 0;
    var wo = words(o.title), ws = words(s.title);
    var common = ws.filter(function(w) { return wo.indexOf(w) !== -1; }).length;
    var title = wo.length && ws.length ? common / Math.max(wo.length, ws.length) : 0;
    // Without a room line two entries at the same venue are only the same when their titles say so
    var room = (o.location || []).length > 0;
    return (title >= 0.5 ? 2 : 0) + (room && firstWann(o) && firstWann(o) === firstWann(s) ? 1 : 0) + (room ? Math.min(shared(o, s), 2) : 0);
  };
  var pairs = [];
  newShifts.forEach(function(s, i) {
    if (matched[i]) return;
    oldShifts.forEach(function(o) { var n = free(o) ? tie(o, s) : 0; if (n > 0) pairs.push({ i: i, o: o, n: n }); });
  });
  pairs.sort(function(a, b) { return b.n - a.n; }).forEach(function(x) {
    if (matched[x.i] || !free(x.o)) return;
    matched[x.i] = x.o; taken.push(x.o);
  });
  var fields = newShifts.map(function(s, i) { return matched[i] ? planChangedFields(matched[i], s) : []; });
  var status = newShifts.map(function(s, i) { return !matched[i] ? 'neu' : fields[i].length ? 'geändert' : null; });
  return { status: status, matched: matched, removed: oldShifts.filter(free), fields: fields };
}

// Users that were on a matched old shift but are missing on its new version → "nicht mehr eingeteilt".
// diff = planDiff(old, new); people need resolved userIds. Returns [{date, venue, title, user_ids, kind}].
function planUnassigned(newShifts, diff) {
  var out = [];
  newShifts.forEach(function(s, i) {
    var o = diff.matched && diff.matched[i];
    if (!o) return;
    var now = (s.people || []).map(function(p) { return p.userId; }).filter(Boolean);
    var gone = (o.people || []).map(function(p) { return p.userId; })
      .filter(function(id, j, a) { return id && now.indexOf(id) === -1 && a.indexOf(id) === j; });
    if (gone.length) out.push({ date: s.date, venue: s.venue, title: s.title, user_ids: gone, kind: 'unassigned' });
  });
  return out;
}

// Users who are on a matched shift now but were not on its old version → "neu eingeplant" (per new shift, [] otherwise).
// A brand-new shift ('neu') needs no list: everyone on it gained it.
function planAssigned(newShifts, diff) {
  return newShifts.map(function(s, i) {
    var o = diff.matched && diff.matched[i];
    if (!o) return [];
    var before = (o.people || []).map(function(p) { return p.userId; }).filter(Boolean);
    return (s.people || []).map(function(p) { return p.userId; })
      .filter(function(id, j, a) { return id && before.indexOf(id) === -1 && a.indexOf(id) === j; });
  });
}

var PLAN_WHEN_LABELS = ['Teilaufbau', 'Teilabbau', 'Aufbau', 'Abbau', 'Umbau', 'Umstellen', 'Anlieferung', 'Abholung', 'Lieferung'];

// "Aufbau: 8 - 9 Uhr" → { time: '08:00', end: '09:00', prefix: null, label: 'Aufbau' } for the time column.
// The first line with a time wins; without any time only the label (if any) is returned.
function planWhen(wann) {
  var hm = function(h, m) { return ('0' + h).slice(-2) + ':' + (m || '00'); };
  var labelOf = function(line) {
    var l = line.toLowerCase();
    for (var i = 0; i < PLAN_WHEN_LABELS.length; i++) if (l.indexOf(PLAN_WHEN_LABELS[i].toLowerCase()) === 0) return PLAN_WHEN_LABELS[i];
    return null;
  };
  var re = /(?:\b(ab|bis)\s+)?(\d{1,2})(?:[.:](\d{2}))?(?:\s*[-–—]\s*(\d{1,2})(?:[.:](\d{2}))?)?\s*Uhr/i;
  var lines = wann || [], firstLabel = null;
  for (var i = 0; i < lines.length; i++) {
    var label = labelOf(lines[i]);
    if (!firstLabel) firstLabel = label;
    var m = re.exec(lines[i]);
    if (m && +m[2] <= 24 && (!m[4] || +m[4] <= 24) && +(m[3] || 0) < 60 && +(m[5] || 0) < 60) {
      // "24 Uhr" is midnight: 00:00 (planIcs / planShiftOrder move times before 4:00 to the night after the day)
      return { time: hm(+m[2] === 24 ? 0 : m[2], m[3]), end: m[4] ? hm(+m[4] === 24 ? 0 : m[4], m[5]) : null, prefix: m[1] ? m[1].toLowerCase() : null, label: label };
    }
  }
  return { time: null, end: null, prefix: null, label: firstLabel };
}

// "Abbau: 0.30 Uhr" → protocol action for the "Protokoll starten" prefill
// When the crew starts: the first line that names the Aufbau, Abbau or Umbau and carries a time; a delivery or pick-up
// line before it ("Anlieferung: 13 Uhr") is the driver's time. Without such a line: planWhen of everything.
function planCrewWhen(wann) {
  var lines = (wann || []).filter(function(l) { return /aufbau|abbau|umbau|umstellen/i.test(l); });
  var w = lines.length ? planWhen(lines) : null;
  return w && w.time ? w : planWhen(wann || []);
}

// "Estrel, CH II, Hagebau": venue and up to two room lines for the protocol's Ort. Street and postcode lines stay out,
// unless the plan names nothing else.
var PLAN_STREET_RE = /^\d{5}\b|(str\.|straße|strasse|allee|weg|platz|damm|ufer|chaussee|ring|gasse)\s*\d/i;
function planPlace(p) {
  var loc = (p && p.location) || [], rooms = loc.filter(function(l) { return l && !PLAN_STREET_RE.test(l); });
  var rest = rooms.length ? rooms.slice(0, 2) : loc.filter(function(l) { return l && !/^\d{5}\b/.test(l); }).slice(0, 1);
  return [p && p.venue].concat(rest).filter(Boolean).join(', ');
}

function planGuessAction(wann) {
  // The action named first counts ("Abbau 01.30 - 6 Uhr (Umbau auf Plenum)" is an Abbau), also inside a word ("Schnellaufbau")
  var t = (wann || []).join(' ').toLowerCase(), best = 'Aufbau', at = -1;
  [['teilaufbau', 'Teilaufbau'], ['teilabbau', 'Teilabbau'], ['umbau', 'Umbau'], ['umstellen', 'Umbau'], ['abbau', 'Abbau'], ['aufbau', 'Aufbau']].forEach(function(k) {
    var i = t.indexOf(k[0]);
    if (i === -1) return;
    // "teilaufbau" also contains "aufbau": the longer word found at an earlier or equal place wins
    if (at === -1 || i < at - (k[0].length > 6 ? 0 : 4)) { best = k[1]; at = i; }
  });
  return best;
}

// Check before a week goes out (import preview of a PDF and of the Besetzungsplaner). Warnings only, never blocking.
// A shift's time as minutes since 1970-01-01 (UTC days); times before 4:00 belong to the night after the plan day,
// an end at or before the start runs into the next day. → { start, end } (end null when the plan names none) or null
function planSpanOf(date, time, end) {
  var hm = function(t) { var m = /^(\d{2}):(\d{2})$/.exec(t || ''); return m ? +m[1] * 60 + +m[2] : null; };
  var d = String(date || '').split('-').map(Number), s = hm(time);
  if (d.length !== 3 || s === null) return null;
  var base = Date.UTC(d[0], d[1] - 1, d[2]) / 60000;
  var start = base + s + (s < 240 ? 1440 : 0), e = hm(end), stop = null;
  if (e !== null) { stop = start - s + e; if (stop <= start) stop += 1440; }
  return { start: start, end: stop };
}
// Berlin's UTC offset in minutes at a wall-clock time from planSpanOf: CEST (120) from the last Sunday of March
// 2:00 to the last Sunday of October 3:00, else CET (60)
function planBerlinOffset(mins) {
  var y = new Date(mins * 60000).getUTCFullYear(), utc = (mins - 60) * 60000;
  var lastSun = function(m) { var t = Date.UTC(y, m + 1, 0); return t - new Date(t).getUTCDay() * 864e5 + 36e5; };
  return utc >= lastSun(2) && utc < lastSun(9) ? 120 : 60;
}
// One person's time on a shift: their own note ("ab 14 Uhr", "9 - 15 Uhr", "bis 12 Uhr") over the shift's Wann
function planPersonTime(shift, person) {
  var w = planWhen(shift.wann || []), own = person.note ? planWhen([person.note]) : { time: null };
  var start = w.prefix === 'bis' ? null : w.time, end = w.prefix === 'bis' ? w.time : w.end;
  if (own.time && own.prefix === 'bis') end = own.time;
  else if (own.time) { start = own.time; end = own.end || null; }
  return { time: start, end: end };
}
var PLAN_PLATE_RE = /\b([A-ZÄÖÜ]{1,3})[ -]([A-Z]{1,2})[ -]?(\d{1,4})\b/;
var PLAN_CHECK_ORDER = ['ruhe', 'doppelt', 'fahrzeug', 'al', 'nein', 'notfall'];

// shifts = parsed / planShiftFromDb shape (people carry userId once matched), avail = { 'userId|YYYY-MM-DD': 'nein' | 'notfall' }.
// → [{ kind, date, text }]: ruhe (under 11 hours between two working days), doppelt (two places at once),
// fahrzeug (one plate at two places at once), al (an Auftrag with 3+ people and no AL), nein / notfall (availability)
function planChecks(shifts, avail) {
  var out = [], day = function(iso) { return iso ? iso.slice(8, 10) + '.' + iso.slice(5, 7) + '.' : ''; };
  var clock = function(mins) { var m = ((mins % 1440) + 1440) % 1440; return Math.floor(m / 60) + ':' + ('0' + (m % 60)).slice(-2); };
  var hours = function(mins) { return String(Math.round(mins / 30) / 2).replace('.', ','); };
  var place = function(s) { return (s.venue || s.title || 'ohne Ort').trim(); };
  var eventKey = function(s) { return [s.date, String(s.venue || '').toLowerCase(), String(planEventName(s) || '').toLowerCase()].join('|'); };
  // Same venue on the same day counts as one place: one crew (and one van) covers several halls of the Estrel at
  // once, that is not a double booking. A real clash is two different places at the same time.
  var siteKey = function(s) { var v = String(s.venue || '').trim().toLowerCase(); return v ? s.date + '|' + v : eventKey(s); };
  var overlap = function(a, b) {
    if (a.start === b.start) return true;
    var first = a.start < b.start ? a : b, second = first === a ? b : a;
    return first.end !== null && second.start < first.end;
  };
  var list = shifts || [];

  // People: every shift they are on, with their own time
  var byPerson = {};
  list.forEach(function(s, i) {
    (s.people || []).forEach(function(p) {
      var id = p.userId || ('n:' + planNormName(p.name));
      if (id === 'n:') return;
      var t = planPersonTime(s, p), span = planSpanOf(s.date, t.time, t.end);
      var e = byPerson[id] = byPerson[id] || { name: p.name, items: [] };
      e.items.push({ i: i, shift: s, span: span });
      var level = p.userId && avail ? avail[p.userId + '|' + s.date] : null;
      if (level === 'nein' || level === 'notfall') {
        var key = level + '|' + id + '|' + s.date;
        if (!out.some(function(w) { return w.key === key; }))
          out.push({ key: key, kind: level, date: s.date, text: p.name + ' ist am ' + day(s.date) + ' eingeplant, hat den Tag aber auf ' + (level === 'nein' ? '„geht nicht“' : '„nur im Notfall“') + ' gesetzt.' });
      }
    });
  });
  Object.keys(byPerson).forEach(function(id) {
    var e = byPerson[id], timed = e.items.filter(function(x) { return x.span; }).sort(function(a, b) { return a.span.start - b.span.start; });
    for (var a = 0; a < timed.length; a++) {
      for (var b = a + 1; b < timed.length; b++) {
        var x = timed[a], y = timed[b];
        if (siteKey(x.shift) === siteKey(y.shift)) continue;
        if (overlap(x.span, y.span))
          out.push({ kind: 'doppelt', date: x.shift.date, text: e.name + ' steht am ' + day(x.shift.date) + ' gleichzeitig bei ' + place(x.shift) + ' (' + clock(x.span.start) + ') und ' + place(y.shift) + ' (' + clock(y.span.start) + ').' });
      }
    }
    // Rest counts from the latest end so far (a long shift can hold a shorter one of the same venue), once per end,
    // in real hours: a DST night is one hour shorter or longer than the clock says
    var last = null, checked = null;
    timed.forEach(function(y) {
      if (last && last !== checked && last.shift.date !== y.shift.date) {
        checked = last;
        var gap = y.span.start - last.span.end - (planBerlinOffset(y.span.start) - planBerlinOffset(last.span.end));
        if (gap >= 0 && gap < 660)
          out.push({ kind: 'ruhe', date: y.shift.date, text: e.name + ': nach dem Einsatz am ' + day(last.shift.date) + ' (' + place(last.shift) + ') bis ' + clock(last.span.end) + ' nur ' + hours(gap) + ' Std. Ruhe bis zum ' + day(y.shift.date) + ' um ' + clock(y.span.start) + ' (' + place(y.shift) + '). Vorgeschrieben sind 11 Stunden.' });
      }
      if (y.span.end !== null && (!last || y.span.end > last.span.end)) last = y;
    });
  });

  // Vehicles with a plate: the same one at two places at once
  var byPlate = {};
  list.forEach(function(s) {
    var w = planWhen(s.wann || []), span = planSpanOf(s.date, w.prefix === 'bis' ? null : w.time, w.end);
    if (!span) return;
    var seen = {};
    (s.notes || []).forEach(function(n) {
      var m = PLAN_PLATE_RE.exec(n || '');
      if (!m) return;
      var plate = m[1] + ' ' + m[2] + ' ' + m[3];
      if (seen[plate]) return;
      seen[plate] = true;
      (byPlate[plate] = byPlate[plate] || []).push({ shift: s, span: span });
    });
  });
  Object.keys(byPlate).forEach(function(plate) {
    var items = byPlate[plate].sort(function(a, b) { return a.span.start - b.span.start; }), done = {};
    for (var a = 0; a < items.length; a++) for (var b = a + 1; b < items.length; b++) {
      var x = items[a], y = items[b], k = siteKey(x.shift) + '>' + siteKey(y.shift);
      if (siteKey(x.shift) === siteKey(y.shift) || done[k] || !overlap(x.span, y.span)) continue;
      done[k] = true;
      out.push({ kind: 'fahrzeug', date: x.shift.date, text: 'Fahrzeug ' + plate + ' ist am ' + day(x.shift.date) + ' um ' + clock(y.span.start) + ' bei ' + place(x.shift) + ' und bei ' + place(y.shift) + ' eingeplant.' });
    }
  });

  // An Auftrag (white row) of one event and day with three or more people on site and no AL, not even an open AL slot
  var groups = {}, order = [];
  list.forEach(function(s) {
    var c = String(s.color || '').toLowerCase();
    if (c && PLAN_PLAIN_COLORS.indexOf(c) === -1) return;
    var k = eventKey(s);
    if (!groups[k]) { groups[k] = { shift: s, crew: {}, al: false }; order.push(k); }
    var g = groups[k];
    (s.people || []).forEach(function(p) {
      if (p.role === 'AL') g.al = true;
      else if (p.role !== 'Fahrer') g.crew[p.userId || planNormName(p.name)] = true;
    });
    if ((s.open || []).some(function(o) { return o.role === 'AL'; })) g.al = true;
  });
  order.forEach(function(k) {
    var g = groups[k];
    if (!g.al && Object.keys(g.crew).length >= 3)
      out.push({ kind: 'al', date: g.shift.date, text: 'Am ' + day(g.shift.date) + ' hat „' + [g.shift.venue, planEventName(g.shift)].filter(function(v, i, a) { return v && a.indexOf(v) === i; }).join(' · ') + '“ keine AL.' });
  });

  // The same hint twice (e.g. three rows of one place at another place) reads as one
  var seenText = {};
  out = out.filter(function(w) { if (seenText[w.text]) return false; seenText[w.text] = true; return true; });
  return out.map(function(w) { return { kind: w.kind, date: w.date, text: w.text }; }).sort(function(a, b) {
    return PLAN_CHECK_ORDER.indexOf(a.kind) - PLAN_CHECK_ORDER.indexOf(b.kind) || (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  });
}

// Rooms, halls and booths ("Saal Europa", "CH II", "Stand 20 | …", "Apollo Saal", "2. OG") – never an event name
var PLAN_ROOM_LINE = /^(?:halle|raum|saal|foyer|stand(?=\s+\d)|auditorium|ch\s+i+|hub\s*\d+|\d+\.\s*og|\S+\s+saal|pl\s+lager)\b/i;

function planStartsWithStep(line) {
  var l = (line || '').toLowerCase();
  return PLAN_WHEN_LABELS.some(function(w) { return l.indexOf(w.toLowerCase()) === 0; });
}

// Event line of the location: the last line after the postcode (street, "12057 Berlin", room, event), unless a room
// or a note ("Anlieferung über …!!", "entfällt!")
function planLocationEvent(location) {
  var loc = planLines(location), i = loc.findIndex(function(l) { return /^\d{5}\b/.test(l); });
  var last = i < 0 ? '' : (loc.slice(i + 1).filter(Boolean).pop() || '').trim();
  return last && !PLAN_ROOM_LINE.test(last) && !planStartsWithStep(last) && last.indexOf('!') === -1 ? last : '';
}

// Event name for "Protokoll starten". Equipment ("4 STB weiß"), room ("Saal Europa") and work-step ("Abbau")
// titles are no event names → the location's event line; without one: the title, or the venue for equipment
function planEventName(s) {
  var t = (s.title || '').trim(), material = !t || /^\d+\s+\S/.test(t); // "4 STB weiß" is equipment, "50. Geburtstag" an event
  if (!material && !planStartsWithStep(t) && !PLAN_ROOM_LINE.test(t)) return t;
  return planLocationEvent(s.location) || (material ? s.venue : t);
}

// Name of a plan entry in lists: venue + event/customer, never venue + the first equipment line
function planShiftName(s, sep) {
  var ev = planEventName(s || {});
  return [s && s.venue, ev !== (s && s.venue) ? ev : ''].filter(Boolean).join(sep || ' – ');
}

// "7 Loungesessel …" is a quantity line; "1. OG" is a floor and stays a heading
function planIsMaterial(line) { return /^\d+\s+\S/.test(line || ''); }
function planLines(x) { return Array.isArray(x) ? x : (x ? String(x).split('\n') : []); }

// Display heading of a shift. When the Was cell starts straight with equipment, the parser's title is
// that equipment line (it stays in the key so old uploads still match); show the room/customer lines
// after the postcode instead ("Estrel Saal · Kunde")
function planShiftHeading(s) {
  if (s.title && !planIsMaterial(s.title)) return s.title;
  var loc = planLines(s.location), i = loc.findIndex(function(l) { return /^\d{5}\b/.test(l); });
  return i < 0 ? '' : loc.slice(i + 1).filter(Boolean).join(' · ');
}

// Material list incl. an equipment line that the parser took as the title
function planMaterialLines(s) {
  var d = planLines(s.details);
  if (planIsMaterial(s.title)) return [s.title].concat(d);
  // A list grouped by rooms whose first room is the title ("Foyer 4" + "4 Glasbowl / CH II | Bühne / 2 STB …"):
  // the title heads the first block, otherwise "4 Glasbowl" would stand without its room
  var first = d.find(function(l) { return String(l || '').trim(); });
  var grouped = d.some(function(l) { var t = String(l || '').trim(); return t && !planIsMaterial(t); });
  return s.title && planIsMaterial(first) && grouped ? [s.title].concat(d) : d;
}

// Order of a person's upcoming shifts: by date, same day timed shifts by time, then untimed ones by sort.
// Shifts from earlier days are dropped, and so are those started more than 12 h ago (or once a later one has started)
// (keepStarted: keep all of today, for the "Meine Schichten" list with its "Protokoll starten" button).
// Times before 4:00 ("Abbau: 0.30 Uhr") are the night after the listed day.
function planShiftOrder(shifts, now, keepStarted) {
  var pad = function(n) { return (n < 10 ? '0' : '') + n; };
  var today = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
  var nowMin = now.getHours() * 60 + now.getMinutes();
  var yd = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  var yesterday = yd.getFullYear() + '-' + pad(yd.getMonth() + 1) + '-' + pad(yd.getDate());
  // Start minute of every timed "Wann" line (night times as 1440+)
  var allMinutes = function(s) {
    return planLines(s.wann).map(function(l) {
      var t = planWhen([l]).time;
      if (!t) return null;
      var m = parseInt(t.slice(0, 2), 10) * 60 + parseInt(t.slice(3, 5), 10);
      return m < 240 ? m + 1440 : m;
    }).filter(function(m) { return m !== null; });
  };
  var minutes = function(s) { var a = allMinutes(s); return a.length ? a[0] : null; };
  // Still relevant (Patryk 09.12.: the plan lists only start times, the crew works on): up to 12 h after the first time,
  // or 2 h after the last one if that is later, unless another of my shifts has started since. Minutes from today's
  // midnight, so yesterday's shifts count too (an evening or night shift doesn't vanish at midnight).
  var span = function(s) {
    var a = allMinutes(s);
    if (!a.length) return null;
    var off = s.date === yesterday ? -1440 : 0;
    return { start: Math.min.apply(null, a) + off, end: Math.max(Math.min.apply(null, a) + 720, Math.max.apply(null, a) + 120) + off };
  };
  var current = function(s, keepAllOfToday) {
    if (keepAllOfToday) return true;
    var sp = span(s);
    if (!sp) return s.date === today;
    return nowMin <= sp.end && !(shifts || []).some(function(o) {
      var op = o !== s && (o.date === today || o.date === yesterday) ? span(o) : null;
      return op && op.start > sp.start && op.start <= nowMin;
    });
  };
  return (shifts || [])
    .map(function(s) { return { s: s, min: minutes(s) }; })
    .filter(function(x) { return x.s.date > today || ((x.s.date === today || x.s.date === yesterday) && current(x.s, keepStarted && x.s.date === today)); })
    .sort(function(a, b) {
      if (a.s.date !== b.s.date) return a.s.date < b.s.date ? -1 : 1;
      if ((a.min === null) !== (b.min === null)) return a.min === null ? 1 : -1;
      if (a.min !== b.min) return a.min - b.min;
      return (a.s.sort || 0) - (b.s.sort || 0);
    })
    .map(function(x) { return x.s; });
}

function nextOwnShift(shifts, now) {
  return planShiftOrder(shifts, now)[0] || null;
}

// Parsed shift + resolved user ids → DB rows (assignments without shift_id, added after insert)
function planShiftRow(s, weekId, status) {
  return {
    week_id: weekId, date: s.date, sort: s.sort, key: s.key, venue: s.venue || null,
    location: s.location.join('\n') || null, title: s.title || null, details: s.details.join('\n') || null,
    wann: s.wann.join('\n') || null, ap: s.ap || null, ap_user_id: s.apUserId || null, notes: s.notes.join('\n') || null,
    color: s.color || null, open_slots: s.open, change_status: status || null
  };
}

// DB rows (with plan_assignments) → parser shape, so planDiff can compare old and new uploads
function planShiftFromDb(r) {
  var lines = function(t) { return t ? String(t).split('\n') : []; };
  return {
    id: r.id, key: r.key, date: r.date, venue: r.venue, title: r.title || '', location: lines(r.location),
    details: lines(r.details), wann: lines(r.wann), ap: r.ap, apUserId: r.ap_user_id || null, notes: lines(r.notes), color: r.color,
    open: r.open_slots || [], changeStatus: r.change_status,
    people: (r.plan_assignments || []).map(function(a) { return { name: a.name, role: a.role, note: a.note, userId: a.user_id }; })
  };
}

// Words too generic to tie a protocol to an event (rooms, venue, work steps, filler)
var PLAN_MATCH_STOP = ['kongress', 'deko', 'empfang', 'estrel', 'berlin', 'aufbau', 'abbau', 'umbau', 'saal', 'foyer', 'halle',
  'stand', 'messe', 'raum', 'allen', 'bereichen', 'und', 'der', 'die', 'das', 'fur', 'mit', 'event', 'hotel', 'forum',
  'zum', 'zur', 'von', 'den', 'dem', 'des', 'ein', 'eine', 'im', 'am', 'bar', 'gala', 'dinner', 'party', 'feier', 'abend'];

// "Tierärztekongress/DGT (Aufbau)" → ['tierarztekongress', 'dgt']: lowercase, umlauts folded, 3+ letters, no stop words
function planMatchTokens(text) {
  return String(text || '').toLowerCase().replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/ß/g, 'ss')
    .split(/[^a-z0-9]+/).filter(function(w) { return w.length >= 3 && !/^\d+$/.test(w) && PLAN_MATCH_STOP.indexOf(w) === -1; });
}

// Same word, or long words of similar length with the same first 5 letters (typos like "Tierärtze"/"Tierärzte")
function planTokensMatch(a, b) {
  return a.some(function(x) {
    return b.some(function(y) { return x === y || (x.length >= 5 && y.length >= 5 && Math.abs(x.length - y.length) <= 2 && x.slice(0, 5) === y.slice(0, 5)); });
  });
}

// Words of a shift that name its event: event name, title and the location lines after the postcode (not the venue)
function planShiftMatchTokens(s) {
  var loc = planLines(s.location), i = loc.findIndex(function(l) { return /^\d{5}\b/.test(l); });
  return planMatchTokens([planEventName(s), s.title].concat(i < 0 ? [] : loc.slice(i + 1)).join(' '));
}

// Plan shifts (planShiftFromDb shape) within [from, to] (ISO dates) that need a protocol and have none: only shifts
// with an AL; covered = a protocol of the same date whose name shares a distinctive word with the shift (see
// planTokensMatch). One entry per day and event (count = plan rows merged into it), newest first.
// protocols = [{ date, event }]
// Event part of the key of an "Einsatz ohne Protokoll": the same name for every room of one event on one day.
// protocol_waivers stores it (with the date) when someone marks "Kein Protokoll nötig".
function planEventKey(s) { return String(planEventName(s) || '').trim().toLowerCase(); }

// Entries of planWithoutProtocol() split into still open and marked "Kein Protokoll nötig" (waivers: [{date, event_key}])
function planSplitWaived(open, waivers) {
  var done = {};
  (waivers || []).forEach(function(w) { done[w.date + '|' + w.event_key] = true; });
  var res = { open: [], waived: [] };
  (open || []).forEach(function(s) { (done[s.date + '|' + planEventKey(s)] ? res.waived : res.open).push(s); });
  return res;
}

function planWithoutProtocol(shifts, protocols, from, to) {
  var norm = function(s) { return String(s || '').trim().toLowerCase(); };
  var protByDate = {};
  // Abbau and Aufbau of one event are separate shifts: an Aufbau protocol does not cover the Abbau (no action → covers both)
  var down = function(a) { return /abbau/i.test(a || ''); };
  (protocols || []).forEach(function(p) { (protByDate[p.date] = protByDate[p.date] || []).push({ t: planMatchTokens(p.event), a: p.action }); });
  var byKey = {}, out = [];
  (shifts || []).forEach(function(s) {
    if (s.date < from || s.date > to) return;
    if (!(s.people || []).some(function(p) { return p.role === 'AL'; })) return;
    var tokens = planShiftMatchTokens(s);
    var sDown = down(planGuessAction(s.wann));
    if ((protByDate[s.date] || []).some(function(p) { return planTokensMatch(tokens, p.t) && (!p.a || down(p.a) === sDown); })) return;
    var k = s.date + '|' + planEventKey(s) + (sDown ? '|abbau' : '');
    if (byKey[k]) { byKey[k].count++; return; }
    byKey[k] = Object.assign({}, s, { count: 1 });
    out.push(byKey[k]);
  });
  return out.sort(function(a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
}

// user_id of the registered AL of a plan_shifts row (with plan_assignments), else null
function planAlUserId(row) {
  var al = ((row && row.plan_assignments) || []).find(function(a) { return a.role === 'AL' && a.user_id; });
  return al ? al.user_id : null;
}

// Calendar export (.ics) of a person's plan shifts (DB rows with plan_assignments)
// UID comes from the plan key (date|venue|title), not the shift id: ids change with every upload, and the
// calendar must update an imported entry instead of duplicating it. Times are floating local times.
function planIcsText(t) {
  return String(t || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

// RFC 5545: lines longer than 75 bytes continue on the next line after a space
function planIcsFold(line) {
  var out = [], cur = '', bytes = 0;
  for (var i = 0; i < line.length; i++) {
    var ch = line[i], code = line.charCodeAt(i);
    if (code >= 0xD800 && code <= 0xDBFF) ch += line[++i];
    var b = code < 0x80 ? 1 : code < 0x800 ? 2 : code >= 0xD800 && code <= 0xDBFF ? 4 : 3;
    if (bytes + b > (out.length ? 74 : 75)) { out.push(cur); cur = ''; bytes = 0; }
    cur += ch; bytes += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}

function planIcsDate(date, addDays) {
  var d = new Date(date + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + (addDays || 0));
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}

function planIcsUid(key) {
  var h = 5381;
  for (var i = 0; i < key.length; i++) h = ((h * 33) ^ key.charCodeAt(i)) >>> 0;
  return 'plan-' + h.toString(16) + '-' + key.length + '@luebbert-app';
}
// Times are Berlin time (TZID): calendar apps read times without a zone as UTC or as the phone's zone.
var PLAN_ICS_TZ = ['BEGIN:VTIMEZONE', 'TZID:Europe/Berlin', 'BEGIN:DAYLIGHT', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'TZNAME:CEST',
  'DTSTART:19700329T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'END:DAYLIGHT', 'BEGIN:STANDARD', 'TZOFFSETFROM:+0200',
  'TZOFFSETTO:+0100', 'TZNAME:CET', 'DTSTART:19701025T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD', 'END:VTIMEZONE'];
// The start is the person's own time from their plan note ("ab 17 Uhr") when there is one, else the shift's.

function planIcs(shifts, userId, stamp) {
  var lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Luebbert//Stundenzettel//DE', 'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH', 'X-WR-CALNAME:Lübbert Schichten', 'X-WR-TIMEZONE:Europe/Berlin', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H'].concat(PLAN_ICS_TZ);
  (shifts || []).forEach(function(s) {
    var wann = planLines(s.wann);
    var when = planWhen(wann);
    var loc = planLines(s.location), plz = loc.findIndex(function(l) { return /^\d{5}\b/.test(l); });
    var place = [s.venue].concat(plz < 0 ? loc.slice(0, 1) : loc.slice(0, plz + 1)).filter(Boolean).join(', ');
    var mine = (s.plan_assignments || []).find(function(a) { return a.user_id === userId; });
    var own = mine && mine.note ? planWhen([mine.note]) : null;
    if (own && own.time) when = own.prefix === 'bis' ? Object.assign({}, when, { end: own.time }) : Object.assign({}, when, { time: own.time, end: own.end, prefix: own.prefix === 'ab' ? null : own.prefix });
    var desc = wann.concat(mine && mine.role ? ['Rolle: ' + mine.role] : []).join('\n');
    var key = s.key || [s.date, s.venue, s.title].join('|').toLowerCase();
    var ev = ['BEGIN:VEVENT', 'UID:' + planIcsUid(key), 'DTSTAMP:' + stamp];
    if (when.time && when.prefix !== 'bis') {
      var mins = function(t) { return parseInt(t.slice(0, 2), 10) * 60 + parseInt(t.slice(3, 5), 10); };
      var startDay = mins(when.time) < 240 ? 1 : 0, hm = function(t) { return t.replace(':', '') + '00'; };
      ev.push('DTSTART;TZID=Europe/Berlin:' + planIcsDate(s.date, startDay) + 'T' + hm(when.time));
      if (when.end) ev.push('DTEND;TZID=Europe/Berlin:' + planIcsDate(s.date, startDay + (mins(when.end) < mins(when.time) ? 1 : 0)) + 'T' + hm(when.end));
    } else {
      ev.push('DTSTART;VALUE=DATE:' + planIcsDate(s.date), 'DTEND;VALUE=DATE:' + planIcsDate(s.date, 1));
    }
    ev.push('SUMMARY:' + planIcsText((when.label ? when.label + ' – ' : '') + planEventName(s)));
    if (place) ev.push('LOCATION:' + planIcsText(place));
    if (desc) ev.push('DESCRIPTION:' + planIcsText(desc));
    ev.push('END:VEVENT');
    lines = lines.concat(ev);
  });
  lines.push('END:VCALENDAR');
  return lines.map(planIcsFold).join('\r\n') + '\r\n';
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { planCrewWhen: planCrewWhen, planPlace: planPlace, planChecks: planChecks, planSpanOf: planSpanOf, planIsSentence: planIsSentence, planFindColumns: planFindColumns, planDate: planDate, planIsoWeek: planIsoWeek, planStripPhones: planStripPhones, planBands: planBands,
    planParseWer: planParseWer, planParse: planParse, planMatchPerson: planMatchPerson, planDiff: planDiff, planChangedFields: planChangedFields, planAssigned: planAssigned, planShiftKey: planShiftKey,
    planNormName: planNormName, planAliasKey: planAliasKey, planUnassigned: planUnassigned, planMainWeek: planMainWeek, planPickExistingWeek: planPickExistingWeek, planCellLines: planCellLines,
    planWhen: planWhen, planGuessAction: planGuessAction, planEventName: planEventName, planShiftName: planShiftName, planEventKey: planEventKey, planSplitWaived: planSplitWaived,
    planShiftOrder: planShiftOrder, nextOwnShift: nextOwnShift, planShiftHeading: planShiftHeading, planMaterialLines: planMaterialLines, planShiftRow: planShiftRow, planShiftFromDb: planShiftFromDb, planIcs: planIcs,
    planWithoutProtocol: planWithoutProtocol, planAlUserId: planAlUserId };
}
