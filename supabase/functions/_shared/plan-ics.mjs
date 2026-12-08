// ES module copy of planIcs (and everything it needs) from js/plan-parser.js for the Edge Function calendar-feed.
// plan-ics.test.mjs checks that both copies produce the same calendar.

import { PLAN_WHEN_LABELS, planWhen } from './plan-time.mjs';

const PLAN_ROOM_LINE = /^(?:halle|raum|saal|foyer|stand(?=\s+\d)|auditorium|ch\s+i+|hub\s*\d+|\d+\.\s*og|\S+\s+saal|pl\s+lager)\b/i;

function planLines(x) { return Array.isArray(x) ? x : (x ? String(x).split('\n') : []); }

function planStartsWithStep(line) {
  const l = (line || '').toLowerCase();
  return PLAN_WHEN_LABELS.some(w => l.indexOf(w.toLowerCase()) === 0);
}

function planLocationEvent(location) {
  const loc = planLines(location), i = loc.findIndex(l => /^\d{5}\b/.test(l));
  const last = i < 0 ? '' : (loc.slice(i + 1).filter(Boolean).pop() || '').trim();
  return last && !PLAN_ROOM_LINE.test(last) && !planStartsWithStep(last) && last.indexOf('!') === -1 ? last : '';
}

function planEventName(s) {
  const t = (s.title || '').trim(), material = !t || /^\d+\s+\S/.test(t); // "4 STB weiß" is equipment, "50. Geburtstag" an event
  if (!material && !planStartsWithStep(t) && !PLAN_ROOM_LINE.test(t)) return t;
  return planLocationEvent(s.location) || (material ? s.venue : t);
}

function planIcsText(t) {
  return String(t || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

// RFC 5545: lines longer than 75 bytes continue on the next line after a space
function planIcsFold(line) {
  const out = [];
  let cur = '', bytes = 0;
  for (let i = 0; i < line.length; i++) {
    let ch = line[i];
    const code = line.charCodeAt(i);
    if (code >= 0xD800 && code <= 0xDBFF) ch += line[++i];
    const b = code < 0x80 ? 1 : code < 0x800 ? 2 : code >= 0xD800 && code <= 0xDBFF ? 4 : 3;
    if (bytes + b > (out.length ? 74 : 75)) { out.push(cur); cur = ''; bytes = 0; }
    cur += ch; bytes += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}

function planIcsDate(date, addDays) {
  const d = new Date(date + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + (addDays || 0));
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}

function planIcsUid(key) {
  let h = 5381;
  for (let i = 0; i < key.length; i++) h = ((h * 33) ^ key.charCodeAt(i)) >>> 0;
  return 'plan-' + h.toString(16) + '-' + key.length + '@luebbert-app';
}

// Times are Berlin time (TZID): calendar apps read times without a zone as UTC or as the phone's zone.
const PLAN_ICS_TZ = ['BEGIN:VTIMEZONE', 'TZID:Europe/Berlin', 'BEGIN:DAYLIGHT', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'TZNAME:CEST',
  'DTSTART:19700329T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'END:DAYLIGHT', 'BEGIN:STANDARD', 'TZOFFSETFROM:+0200',
  'TZOFFSETTO:+0100', 'TZNAME:CET', 'DTSTART:19701025T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD', 'END:VTIMEZONE'];
// Calendar of a person's plan shifts (DB rows with plan_assignments). The start is the person's own time from their
// plan note ("ab 17 Uhr") when there is one, else the shift's.
export function planIcs(shifts, userId, stamp) {
  let lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Luebbert//Stundenzettel//DE', 'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH', 'X-WR-CALNAME:Lübbert Schichten', 'X-WR-TIMEZONE:Europe/Berlin', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H'].concat(PLAN_ICS_TZ);
  (shifts || []).forEach((s) => {
    const wann = planLines(s.wann);
    let when = planWhen(wann);
    const loc = planLines(s.location), plz = loc.findIndex(l => /^\d{5}\b/.test(l));
    const place = [s.venue].concat(plz < 0 ? loc.slice(0, 1) : loc.slice(0, plz + 1)).filter(Boolean).join(', ');
    const mine = (s.plan_assignments || []).find(a => a.user_id === userId);
    const own = mine && mine.note ? planWhen([mine.note]) : null;
    if (own && own.time) when = own.prefix === 'bis' ? { ...when, end: own.time } : { ...when, time: own.time, end: own.end, prefix: own.prefix === 'ab' ? null : own.prefix };
    const desc = wann.concat(mine && mine.role ? ['Rolle: ' + mine.role] : []).join('\n');
    const key = s.key || [s.date, s.venue, s.title].join('|').toLowerCase();
    const ev = ['BEGIN:VEVENT', 'UID:' + planIcsUid(key), 'DTSTAMP:' + stamp];
    if (when.time && when.prefix !== 'bis') {
      const mins = (t) => parseInt(t.slice(0, 2), 10) * 60 + parseInt(t.slice(3, 5), 10);
      const startDay = mins(when.time) < 240 ? 1 : 0, hm = (t) => t.replace(':', '') + '00';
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
