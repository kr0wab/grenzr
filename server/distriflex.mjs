// DistriFlex : infos publiques (config) + zone (data/distriflex.json, voir scripts/distriflex.mjs)
// + jours fériés, pour que la carte sache si le service tourne.
import { readFile } from 'node:fs/promises';
import { DISTRIFLEX } from './config.mjs';

// Jours fériés en France (Alsace-Moselle : + Vendredi saint et 26 décembre), au format AAAA-MM-JJ
function holidays(year) {
  // Pâques (algorithme de Meeus/Butcher)
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  const easter = Date.UTC(year, month - 1, day);
  const rel = n => new Date(easter + n * 86400_000).toISOString().slice(0, 10);
  const fixed = ['01-01', '05-01', '05-08', '07-14', '08-15', '11-01', '11-11', '12-25', '12-26'].map(md => `${year}-${md}`);
  return [...fixed, rel(-2), rel(1), rel(39), rel(50)].sort(); // Vendredi saint, lundi de Pâques, Ascension, lundi de Pentecôte
}

let zone;
export async function distriflex() {
  zone ??= JSON.parse(await readFile(new URL('../data/distriflex.json', import.meta.url))).communes;
  const y = new Date().getFullYear();
  return { ...DISTRIFLEX, holidays: [...holidays(y), ...holidays(y + 1)], communes: zone };
}
