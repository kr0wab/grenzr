// Mode hors ligne : autorisation (jeton signé) et paquet d'horaires téléchargé par le téléphone.
//
// Le jeton dit « hors ligne : oui, jusqu'au … ». Il est délivré gratuitement tant que OFFLINE.access vaut
// 'free'. Pour rendre le mode payant plus tard, il suffit de passer OFFLINE_ACCESS=paid et de délivrer
// le jeton après un paiement (issueToken) : l'app n'a pas à changer.
//
// Le téléphone lit la date de fin du jeton sans réseau ; seul le serveur en vérifie la signature,
// au moment de télécharger le paquet. Les horaires étant des données ouvertes, ce verrou protège
// l'usage courant, pas contre quelqu'un qui irait les chercher à la source.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { brotliCompress, gzip, constants as zlibConstants } from 'node:zlib';
import { promisify } from 'node:util';
import { OFFLINE } from './config.mjs';
import { network, timetable } from './departures.mjs';

const b64u = buf => Buffer.from(buf).toString('base64url');

const SECRET = process.env.OFFLINE_TOKEN_SECRET || (() => {
  if (OFFLINE.access === 'paid') console.warn('⚠ OFFLINE_TOKEN_SECRET absent : clé temporaire, les jetons ne survivront pas à un redémarrage.');
  return randomBytes(32).toString('hex');
})();
const sign = body => createHmac('sha256', SECRET).update(body).digest();

// Jeton : <charge utile en base64url>.<signature HMAC-SHA256>
export function issueToken({ days = OFFLINE.tokenDays, source = 'free' } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const body = b64u(JSON.stringify({ v: 1, features: ['offline'], iat: now, exp: now + days * 86400, grace: OFFLINE.graceDays * 86400, src: source }));
  return `${body}.${b64u(sign(body))}`;
}

// Charge utile si la signature est bonne et que le jeton n'a pas dépassé sa fin + le délai de grâce
export function verifyToken(token) {
  const [body, sig] = String(token ?? '').split('.');
  if (!body || !sig) return null;
  const good = sign(body), given = Buffer.from(sig, 'base64url');
  if (given.length !== good.length || !timingSafeEqual(given, good)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    return p.features?.includes('offline') && Date.now() / 1000 < p.exp + (p.grace ?? 0) ? p : null;
  } catch { return null; }
}

// Paquet : réseau + horaires, version = empreinte du contenu. Compressé une seule fois, en tâche de fond
// au démarrage (brotli niveau 11 : ~230 Ko au lieu de ~360 Ko, mais ~4 s de calcul).
const pack = (async () => {
  const raw0 = JSON.stringify({ network, timetable });
  const version = createHash('sha256').update(raw0).digest('hex').slice(0, 16);
  const raw = Buffer.from(JSON.stringify({ version, generatedAt: network.generatedAt, network, timetable }));
  const [br, gz] = await Promise.all([
    promisify(brotliCompress)(raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 11, [zlibConstants.BROTLI_PARAM_SIZE_HINT]: raw.length } }),
    promisify(gzip)(raw, { level: 9 }),
  ]);
  return { version, raw, br, gzip: gz };
})();
pack.catch(err => console.error('Paquet hors ligne :', err));

const bearer = req => /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? null;

// Routes /api/offline/* ; json(res, status, body) vient de server.mjs
export async function offlineApi(req, res, path, json) {
  if (path === '/api/offline/status') {
    const p = await pack;
    return json(res, 200, { access: OFFLINE.access, version: p.version, generatedAt: network.generatedAt, size: p.br.length });
  }
  if (path === '/api/offline/token') {
    if (OFFLINE.access === 'paid') {
      // délivré seulement après paiement (à brancher) ; on renouvelle un jeton encore valide
      const current = verifyToken(bearer(req));
      if (!current || current.src === 'free') return json(res, 402, { error: 'Abonnement requis pour le mode hors ligne', access: 'paid' });
      return json(res, 200, { token: issueToken({ source: current.src }), access: 'paid' });
    }
    return json(res, 200, { token: issueToken(), access: 'free' });
  }
  if (path === '/api/offline/pack') {
    if (OFFLINE.access === 'paid' && !verifyToken(bearer(req))) return json(res, 401, { error: 'Autorisation hors ligne absente ou expirée' });
    const p = await pack;
    const etag = `"${p.version}"`;
    const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache', ETag: etag, Vary: 'Accept-Encoding, Authorization' };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
    const accept = req.headers['accept-encoding'] ?? '';
    const [enc, body] = /\bbr\b/.test(accept) ? ['br', p.br] : /\bgzip\b/.test(accept) ? ['gzip', p.gzip] : [null, p.raw];
    res.writeHead(200, { ...headers, ...(enc ? { 'Content-Encoding': enc } : {}), 'Content-Length': body.length });
    return res.end(body);
  }
  return json(res, 404, { error: 'Not found' });
}
