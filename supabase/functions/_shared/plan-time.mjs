// ES module copy of planWhen/planGuessAction from js/plan-parser.js for the Edge Functions.
// plan-time.test.mjs checks that both copies return the same results.

export const PLAN_WHEN_LABELS = ['Teilaufbau', 'Teilabbau', 'Aufbau', 'Abbau', 'Umbau', 'Umstellen', 'Anlieferung', 'Abholung', 'Lieferung'];

// "Aufbau: 8 - 9 Uhr" → { time: '08:00', end: '09:00', prefix: null, label: 'Aufbau' }
export function planWhen(wann) {
  const hm = (h, m) => ('0' + h).slice(-2) + ':' + (m || '00');
  const labelOf = (line) => {
    const l = line.toLowerCase();
    return PLAN_WHEN_LABELS.find(x => l.indexOf(x.toLowerCase()) === 0) || null;
  };
  const re = /(?:\b(ab|bis)\s+)?(\d{1,2})(?:[.:](\d{2}))?(?:\s*[-–—]\s*(\d{1,2})(?:[.:](\d{2}))?)?\s*Uhr/i;
  let firstLabel = null;
  for (const line of wann || []) {
    const label = labelOf(line);
    if (!firstLabel) firstLabel = label;
    const m = re.exec(line);
    if (m && +m[2] <= 24 && (!m[4] || +m[4] <= 24) && +(m[3] || 0) < 60 && +(m[5] || 0) < 60) {
      // "24 Uhr" is midnight: 00:00
      return { time: hm(+m[2] === 24 ? 0 : m[2], m[3]), end: m[4] ? hm(+m[4] === 24 ? 0 : m[4], m[5]) : null, prefix: m[1] ? m[1].toLowerCase() : null, label };
    }
  }
  return { time: null, end: null, prefix: null, label: firstLabel };
}

// "Abbau: 0.30 Uhr" → protocol action. The action named first counts ("Abbau 01.30 - 6 Uhr (Umbau auf Plenum)" is an
// Abbau), also inside a word ("Schnellaufbau")
export function planGuessAction(wann) {
  const t = (wann || []).join(' ').toLowerCase();
  let best = 'Aufbau', at = -1;
  [['teilaufbau', 'Teilaufbau'], ['teilabbau', 'Teilabbau'], ['umbau', 'Umbau'], ['umstellen', 'Umbau'], ['abbau', 'Abbau'], ['aufbau', 'Aufbau']].forEach((k) => {
    const i = t.indexOf(k[0]);
    if (i === -1) return;
    // "teilaufbau" also contains "aufbau": the longer word found at an earlier or equal place wins
    if (at === -1 || i < at - (k[0].length > 6 ? 0 : 4)) { best = k[1]; at = i; }
  });
  return best;
}
