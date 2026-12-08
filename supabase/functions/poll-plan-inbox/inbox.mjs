// Pure helpers for poll-plan-inbox (node --test): which mails and attachments count as a Wochenplan from Daniel.
import { createHash } from 'node:crypto';

export const MAX_PDF_BYTES = 10 * 1024 * 1024;

// "a@x.de, B@y.de" → ['a@x.de', 'b@y.de']; empty/unset → [] (the function then refuses to read anything)
export function parseAllowed(s) {
  return String(s || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
}

// Gmail stamps Authentication-Results; a forged From is not trusted. dmarc=pass proves the From domain; a bare dkim=pass
// does not (an attacker signs with their own domain), so it only counts when the signing domain is the sender's domain.
export function authPassed(header, from) {
  const h = String(header || '');
  if (/\bdmarc=pass\b/i.test(h)) return true;
  const dom = String(from || '').toLowerCase().split('@')[1];
  if (!dom) return false;
  for (const m of h.matchAll(/dkim=pass\b[^;]*/gi)) {
    const d = /header\.[di]=(?:[^\s;@]*@)?([^\s;]+)/i.exec(m[0]);
    const sd = d && d[1].toLowerCase();
    if (sd && (sd === dom || dom.endsWith('.' + sd) || sd.endsWith('.' + dom))) return true;
  }
  return false;
}

// An entry is a full address or a whole domain ("@firma.de")
export function senderAllowed(addr, allowed) {
  const a = String(addr || '').toLowerCase();
  return !!a && allowed.some((x) => (x.startsWith('@') ? a.endsWith(x) : a === x));
}

// Only attachments named like the plans: "KW49.pdf", "KW 49.pdf", "kw7 Abbau.pdf" (KW, optional space, 1–2 digits)
export const PLAN_FILE_RE = /^KW ?\d{1,2}(?!\d).*\.pdf$/i;

// IMAP BODYSTRUCTURE (imapflow: part, size, parameters.name, dispositionParameters.filename, childNodes) →
// the plan PDFs [{ part, filename, size }] to download one by one; the rest of the mail is never fetched.
// size is the encoded (base64) size, about 4/3 of the file, so the limit allows for that.
export function planParts(node, out = []) {
  if (!node) return out;
  if (node.childNodes) { node.childNodes.forEach((c) => planParts(c, out)); return out; }
  const name = String(node.dispositionParameters?.filename || node.parameters?.name || '').trim();
  if (PLAN_FILE_RE.test(name) && node.size > 0 && node.size <= MAX_PDF_BYTES * 1.4) out.push({ part: node.part || '1', filename: name, size: node.size });
  return out;
}

// One unique, path-safe object name per message + attachment
export function storagePath(messageId, index, fileName) {
  const h = createHash('sha256').update(String(messageId)).digest('hex').slice(0, 16);
  const safe = String(fileName || 'plan.pdf').replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80) || 'plan.pdf';
  return `${h}-${index}-${safe}`;
}
