// Pure decisions for auto-deregister (no Deno/Node APIs → testable with `node --test`)
// ── Automatische Abmeldung (migration 20261224, switch auto_deregister_enabled) ──
// rows: inactivity_watch() [{user_id, name, since, due, stage}], sent: Set of 'user|stage|since' (inactivity_notices),
// team: Personalteam user ids. → { pushes [{user_id, title, body, url, about, stage}], log [{user_id, stage, since}], deregister [ids] }
// (about = the person the push is about).
// Each stage is told once per episode (since). A person who is already due is deregistered without the earlier messages.
export function inactivityPlan(rows, sent, team) {
  const dm = (iso) => { const p = String(iso || '').split('-'); return p.length === 3 ? `${p[2]}.${p[1]}.` : ''; };
  const out = { pushes: [], log: [], deregister: [] };
  for (const r of rows || []) {
    const stage = r.stage === 'faellig' ? 'abgemeldet' : r.stage;
    if (sent && sent.has(`${r.user_id}|${stage}|${r.since}`)) continue;
    const meta = { url: './index.html', about: r.user_id, stage };
    const toTeam = (title, body) => [...new Set(team || [])].forEach((u) => out.pushes.push({ user_id: u, title, body, ...meta }));
    if (stage === 'gelb') {
      out.pushes.push({ user_id: r.user_id, title: 'Lange nicht gesehen', body: 'Du warst seit 4 Wochen nicht im Einsatz. Schau gern in die offenen Schichten.', ...meta });
      toTeam('Lange kein Einsatz', `Von ${r.name} haben wir seit 4 Wochen nichts gehört. Magst du kurz nachhaken?`);
    } else if (stage === 'bald') {
      out.pushes.push({ user_id: r.user_id, title: 'Bald abgemeldet', body: `Ohne Einsatz melden wir dich am ${dm(r.due)} ab. Schau in die offenen Schichten oder sag im Büro Bescheid.`, ...meta });
      toTeam('Abmeldung in einer Woche', `${r.name} wird am ${dm(r.due)} abgemeldet, wenn kein Einsatz dazukommt.`);
    } else {
      out.deregister.push(r.user_id);
      // shortcut: says „2 Monaten“ even if inactive_months was changed; pass the setting in when it ever is
      toTeam('Abgemeldet', `${r.name} hatte seit 2 Monaten keinen Einsatz und wurde abgemeldet.`);
    }
    out.log.push({ user_id: r.user_id, stage, since: r.since });
  }
  return out;
}
