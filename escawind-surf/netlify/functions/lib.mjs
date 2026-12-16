import { getStore } from '@netlify/blobs';
import { AsyncLocalStorage } from 'node:async_hooks';
// Le anteprime (deploy preview / branch) usano un archivio separato: provarle non tocca i dati del sito vero
const PROD = 'escawind', scope = new AsyncLocalStorage();
export const withStore = (preview, fn) => scope.run(preview ? 'escawind-anteprima' : PROD, fn);
const st0 = () => scope.getStore() ?? PROD, st = () => getStore(st0());
const rd = async (k, d) => (await st().get(k, { type: 'json' })) ?? d;
const A = 'meteofrance_arome_france_hd', mk = (name, grp, lat, lon, minKn, dir, rainBlock) => ({ id: crypto.randomUUID(), name, grp, lat, lon, model: A, minKn, dir, rainBlock, on: true, wg: '' });
const DEFAULTS = [mk('Valmadrera', 'Lago di Lecco', 45.836, 9.352, 12, '', false), mk('Pianello', 'Lago di Lecco', 46.1, 9.27, 12, '', false),
  mk('Gera', 'Lago di Lecco', 46.151, 9.385, 12, '', false), mk('Dervio', 'Lago di Lecco', 46.072, 9.312, 12, '', false), mk('Abbadia', 'Lago di Lecco', 45.903, 9.335, 12, '', false),
  mk('Tignale', 'Lago di Garda', 45.73, 10.72, 12, '', false), mk('Riva del Garda', 'Lago di Garda', 45.886, 10.842, 12, '', false),
  mk('Tre Ponti (Livorno)', 'Mare', 43.492, 10.33, 12, '', false), mk('Sottomarina', 'Mare', 45.23, 12.3, 12, '', false),
  mk('Porto Corsini', 'Mare', 44.49, 12.281, 12, '', false), mk('Carteau (Camargue)', 'Mare', 43.395, 4.838, 12, '', false)];
// Spot surf: kind 'surf'. minH = altezza onda minima (m), minP = periodo minimo (s), sdir = direzione di provenienza del mare (gradi, '' = qualsiasi), maxKn = vento massimo (nodi)
const sk = (name, lat, lon, sdir) => ({ id: crypto.randomUUID(), name, grp: 'Surf', kind: 'surf', lat, lon, model: A, minH: 1, minP: 6, sdir, maxKn: 15, on: true, wg: '' });
const SURF = [sk('Andora', 43.95, 8.15, 225), sk('Levanto', 44.168, 9.613, 225), sk('Isola delle Femmine', 38.195, 13.25, 0), sk('Marina di Pietrasanta', 43.955, 10.17, 225)];
// Località neve: kind 'snow'. elev = quota (m), minSnow = neve minima in 24 ore per l'alert (cm), maxGust = raffica massima (km/h), minVis = visibilità minima (km)
const nv = (name, lat, lon, elev) => ({ id: crypto.randomUUID(), name, grp: 'Neve', kind: 'snow', lat, lon, elev, model: 'icon_seamless', minSnow: 10, maxGust: 50, minVis: 2, on: true, wg: '' });
const SNOW = [nv('Piani di Bobbio', 45.963, 9.465, 1700), nv('Cervinia (Plan Maison)', 45.941, 7.655, 2550)];
export const saveLocs = (l) => st().setJSON('locations', l);
export const loadLocs = async () => {
  let l = await rd('locations', null);
  if (!l && st0() !== PROD) l = await getStore(PROD).get('locations', { type: 'json' }); // anteprima: parte da una copia delle località vere
  l ??= (await saveLocs(DEFAULTS), DEFAULTS);
  if (!(await rd('surfseed', false))) { // una sola volta: aggiunge gli spot surf alle località già salvate
    if (!l.some((x) => x.kind === 'surf')) { l = [...l, ...SURF]; await saveLocs(l); }
    await st().setJSON('surfseed', true);
  }
  if (!(await rd('snowseed', false))) { // idem per la neve
    if (!l.some((x) => x.kind === 'snow')) { l = [...l, ...SNOW]; await saveLocs(l); }
    await st().setJSON('snowseed', true);
  }
  return l;
};
export const loadRes = () => rd('results', {});
// Preferenze email: slots = fasce in cui inviare (m = mattina, p = pomeriggio, s = sera), discs = discipline da ricevere
const SLOTS = ['m', 'p', 's'], DISCS = ['wind', 'surf', 'snow'];
const only = (a, ok) => (Array.isArray(a) ? a : []).filter((x) => ok.includes(x));
export const loadSettings = async () => {
  const s = await rd('settings', {});
  // formato precedente: disc = both / wind / surf. La scelta resta valida e si aggiunge la neve
  const discs = s.discs ?? (s.disc === 'wind' || s.disc === 'surf' ? [s.disc, 'snow'] : [...DISCS]);
  return { slots: s.slots ?? [...SLOTS], discs };
};
export const saveSettings = (s) => st().setJSON('settings', { slots: only(s?.slots, SLOTS), discs: only(s?.discs, DISCS) });
const kindOf = (l) => (l.kind === 'surf' || l.kind === 'snow' ? l.kind : 'wind');

const H0 = 6, H1 = 21; // fascia utile: dalle 06:00 alle 20:59 (ultima ora mostrata: 20h). Fuori fascia le ore non vengono né valutate né mostrate
const pick = (h, k, m) => h[k] ?? h[`${k}_${m}`];
const rome = () => new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Rome' }).slice(0, 16).replace(' ', 'T');
const slotNow = () => { const h = +rome().slice(11, 13); return h < 11 ? 'm' : h < 17 ? 'p' : 's'; }; // controlli alle ~08:30, ~14:30, ~20:30
const anyDir = (v) => v == null || v === '';
const C = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'], card = (d) => C[Math.round(d / 45) % 8];
const diff = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

async function get(url, params) {
  const r = await fetch(`${url}?${new URLSearchParams(params)}`);
  if (!r.ok) throw new Error(`${url} ${r.status}`);
  return (await r.json()).hourly;
}

// Onde: solo per località non lacustri. Prova più modelli marini finché uno restituisce dati
const WM = ['', 'meteofrance_wave', 'ecmwf_wam025', 'ewam'];
async function waves(base) {
  let err = '';
  for (const m of WM) {
    try {
      const h = await get('https://marine-api.open-meteo.com/v1/marine', { ...base, cell_selection: 'sea', ...(m && { models: m }),
        hourly: 'wave_height,wind_wave_height,swell_wave_height,wave_period,wave_direction,swell_wave_direction' });
      const g = (k) => pick(h, k, m) || [];
      const hs = h.time.map((_, i) => { const a = g('wave_height')[i], b = g('wind_wave_height')[i], c = g('swell_wave_height')[i];
        return a ?? (b != null || c != null ? Math.hypot(b ?? 0, c ?? 0) : null); });
      if (hs.some((v) => v != null)) { const sd = g('swell_wave_direction'), wd = g('wave_direction');
        return { wh: hs, wp: g('wave_period'), wdir: h.time.map((_, i) => sd[i] ?? wd[i] ?? null), model: m || 'best_match' }; }
      err = 'dati nulli';
    } catch (e) { err = String(e.message || e).slice(0, 80); }
  }
  return { wh: null, wp: null, wdir: null, model: null, err };
}

// ---- Neve ----
const S0 = 8, S1 = 17; // orario sugli sci: dalle 08:00 alle 16:59. La neve invece si somma su tutte le 24 ore, notte compresa
const SV = ['snowfall', 'snow_depth', 'temperature_2m', 'apparent_temperature', 'precipitation', 'weather_code', 'cloud_cover', 'visibility', 'wind_speed_10m', 'wind_gusts_10m', 'wind_direction_10m'];
const numOr = (v, d) => (v === '' || v == null || Number.isNaN(+v) ? d : +v);
const sum = (a) => a.reduce((t, v) => t + v, 0), r1 = (v) => Math.round(v * 10) / 10;
export async function checkSnow(l) {
  const model = l.model || 'icon_seamless', now = rome(), minSnow = numOr(l.minSnow, 10), maxGust = numOr(l.maxGust, Infinity), minVis = numOr(l.minVis, 0) * 1000;
  const fc = async (m) => {
    const h = await get('https://api.open-meteo.com/v1/forecast', { latitude: l.lat, longitude: l.lon, ...(numOr(l.elev, null) != null && { elevation: +l.elev }),
      timezone: 'Europe/Rome', past_days: 2, forecast_days: 6, models: m, wind_speed_unit: 'kmh', hourly: SV.join() });
    return { time: h.time, ...Object.fromEntries(SV.map((k) => [k, pick(h, k, m) ?? h.time.map(() => null)])) };
  };
  const h = await fc(model), T = h.time, gaps = () => SV.filter((k) => T.some((t, i) => t >= now && h[k][i] == null));
  // Ciò che il modello non fornisce (ore oltre il suo orizzonte, visibilità...) si completa con altri modelli
  const filled = {};
  let extFrom = null;
  for (const m of ['icon_seamless', 'best_match', 'gfs_seamless']) {
    if (m === model || !gaps().length) continue;
    try {
      const b = await fc(m), at = new Map(b.time.map((t, i) => [t, i]));
      for (const k of gaps()) T.forEach((t, i) => {
        const v = b[k][at.get(t)];
        if (h[k][i] != null || v == null) return;
        h[k][i] = v;
        if (t < now) return;
        if (k === 'temperature_2m') extFrom ??= t;
        (filled[k] ??= []).includes(m) || filled[k].push(m);
      });
    } catch (e) { console.error('neve', m, e); }
  }
  if (!h.temperature_2m.some((v, i) => v != null && T[i] >= now)) throw new Error('nessun dato dal modello');
  const haveSnow = h.snowfall.some((v, i) => v != null && T[i] >= now);
  // snowfall è la neve caduta nell'ora precedente: il valore delle 00:00 appartiene al giorno prima
  const sd = T.map((_, i) => (i ? T[i - 1] : T[0]).slice(0, 10)), sf = h.snowfall.map((v) => v ?? 0);
  const fut = sf.map((v, i) => (T[i] > now ? v : 0));
  const rows = T.map((t, i) => ({ t, sn: h.snowfall[i], dep: h.snow_depth[i] == null ? null : Math.round(h.snow_depth[i] * 100), tc: h.temperature_2m[i], ta: h.apparent_temperature[i],
    pr: h.precipitation[i], wc: h.weather_code[i], cc: h.cloud_cover[i], v: h.visibility[i], w: h.wind_speed_10m[i], g: h.wind_gusts_10m[i], d: h.wind_direction_10m[i] }))
    .filter((x) => x.t >= now && x.tc != null && +x.t.slice(11, 13) >= S0 && +x.t.slice(11, 13) < S1);
  const fog = (x) => x.wc === 45 || x.wc === 48;
  for (const x of rows) {
    x.no = [(x.sn ?? 0) >= 0.1 ? 'nevica' : (x.pr ?? 0) > 0.2 ? 'piove' : '', (x.g ?? x.w ?? 0) > maxGust ? 'vento forte' : '', fog(x) || (x.v != null && x.v < minVis) ? 'poca visibilità' : ''].filter(Boolean);
    x.ok = !x.no.length;
  }
  const days = [...new Set(T.filter((t) => t >= now.slice(0, 10)).map((t) => t.slice(0, 10)))].map((d) => {
    const R = rows.filter((x) => x.t.startsWith(d)), idx = T.map((_, i) => i).filter((i) => sd[i] === d);
    const val = (k) => R.map((x) => x[k]).filter((v) => v != null), mn = (k) => (val(k).length ? Math.min(...val(k)) : null), mx = (k) => (val(k).length ? Math.max(...val(k)) : null);
    const snow = r1(sum(idx.map((i) => fut[i])));
    const s24 = Math.max(0, ...idx.map((i) => sum(fut.slice(Math.max(0, i - 23), i + 1)))); // massimo su 24 ore mobili: conta anche la nevicata a cavallo della mezzanotte
    const i8 = T.indexOf(`${d}T08:00`), fresh = i8 < 0 ? 0 : r1(sum(sf.slice(Math.max(0, i8 - 47), i8 + 1))); // fresca nelle 48 ore prima dell'apertura
    const o = { d, snow, big: s24 >= minSnow, fresh, dep: R[0]?.dep ?? null, tmin: mn('tc'), tmax: mx('tc'), tap: mn('ta'), w: mx('w'), g: mx('g'), vis: mn('v') };
    if (!R.length) return o;
    const cc = val('cc').length ? sum(val('cc')) / val('cc').length : null, half = R.length / 2;
    o.sky = sum(val('sn')) >= 0.5 ? 'neve' : sum(val('pr')) >= 1 ? 'pioggia' : R.filter(fog).length >= half ? 'nebbia' : cc == null ? null : cc < 25 ? 'sole' : cc < 60 ? 'sole e nubi' : cc < 85 ? 'nuvoloso' : 'coperto';
    const good = R.filter((x) => x.ok).length;
    if (good >= R.length * 0.6) o.v = fresh >= minSnow && (o.sky === 'sole' || o.sky === 'sole e nubi') ? 'ottima' : 'buona';
    else { o.v = 'no'; const c = {}; R.forEach((x) => x.no.forEach((n) => { c[n] = (c[n] || 0) + 1; })); o.why = Object.entries(c).sort((a, b) => b[1] - a[1])[0][0]; }
    return o;
  });
  return { kind: 'snow', rows, days, h0: S0, h1: S1, alert: days.some((d) => d.big), model, extFrom, noSnow: !haveSnow, visFrom: filled.visibility };
}

export async function checkLocation(l) {
  if (l.kind === 'snow') return checkSnow(l);
  let m = l.model || A, fallback = false;
  const base = { latitude: l.lat, longitude: l.lon, timezone: 'Europe/Rome', forecast_days: 6 };
  const fc = (mm) => get('https://api.open-meteo.com/v1/forecast', { ...base, models: mm, wind_speed_unit: 'kn',
    hourly: 'wind_speed_10m,wind_gusts_10m,wind_direction_10m,precipitation' });
  let h = await fc(m);
  if (!pick(h, 'wind_speed_10m', m)?.some((v) => v != null)) { m = 'icon_seamless'; fallback = true; h = await fc(m); }
  // Orizzonte: i modelli ad alta risoluzione (AROME, ICON-D2...) coprono ~2 giorni: le ore mancanti si completano con ICON
  let extFrom = null;
  const w0 = pick(h, 'wind_speed_10m', m), t0 = rome();
  if (m !== 'icon_seamless' && h.time.some((t, i) => t >= t0 && w0[i] == null)) {
    try {
      const hi = await fc('icon_seamless');
      for (const k of ['wind_speed_10m', 'wind_gusts_10m', 'wind_direction_10m', 'precipitation']) {
        const a = pick(h, k, m), b = pick(hi, k, 'icon_seamless');
        if (a && b) a.forEach((v, i) => { if (v == null && b[i] != null) { a[i] = b[i]; if (k === 'wind_speed_10m' && h.time[i] >= t0) extFrom ??= h.time[i]; } });
      }
    } catch {}
  }
  const lake = /lago/i.test(l.grp || ''), wv = lake ? null : await waves(base); // gli spot surf usano sempre i dati marini
  const now = rome();
  const rows = h.time.map((t, i) => {
    const p = wv?.wp?.[i] ?? null, q = wv?.wh?.[i] ?? null, sd = wv?.wdir?.[i] ?? null;
    return { t, w: pick(h, 'wind_speed_10m', m)[i], g: pick(h, 'wind_gusts_10m', m)[i], d: pick(h, 'wind_direction_10m', m)[i],
      r: pick(h, 'precipitation', m)[i], p, wh: q == null ? null : +q.toFixed(1), sd };
  }).filter((x) => x.t >= now && x.w != null && +x.t.slice(11, 13) >= H0 && +x.t.slice(11, 13) < H1).slice(0, 120);
  for (const x of rows) {
    const hr = +x.t.slice(11, 13);
    const day = hr >= H0 && hr < H1;
    if (l.kind === 'surf') { // surf: onda alta e lunga abbastanza, mare dalla direzione giusta, vento non troppo forte
      const dirOk = anyDir(l.sdir) || x.sd == null || diff(x.sd, +l.sdir) <= 45;
      x.ok = day && x.wh != null && x.wh >= (l.minH ?? 1) && x.p != null && x.p >= (l.minP ?? 6) && dirOk && (l.maxKn == null || l.maxKn === '' || x.w <= +l.maxKn);
    } else x.ok = day && x.w >= l.minKn && (!l.dir && l.dir !== 0 || l.dir === '' || diff(x.d, +l.dir) <= 45) && !(l.rainBlock && x.r > 0.1);
  }
  return { rows, h0: H0, h1: H1, alert: rows.some((x) => x.ok), model: m, fallback, extFrom, wave: wv && { model: wv.model, err: wv.err } };
}

async function mail({ wind = [], surf = [], snow = [] }, { test = false } = {}) {
  const key = process.env.RESEND_API_KEY, to = process.env.ALERT_EMAIL;
  if (!key || !to) { if (test) throw new Error('RESEND_API_KEY o ALERT_EMAIL non impostati su Netlify'); return; }
  const n = wind.length + surf.length + snow.length;
  if (!n && !test) return;
  const tag = test ? '[TEST] ' : '';
  const sec = (t, a) => (a.length ? `${t}\n${a.join('\n\n')}` : '');
  const body = n ? [sec('VENTO', wind), sec('SURF', surf), sec('NEVE', snow)].filter(Boolean).join('\n\n') : `Nessuna località con condizioni utili nei prossimi 5 giorni.`;
  const what = [wind.length && `vento ${wind.length}`, surf.length && `surf ${surf.length}`, snow.length && `neve ${snow.length}`].filter(Boolean).join(', ');
  const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: 'EscaWind <onboarding@resend.dev>', to: [to], subject: `EscaWind${test ? ' [TEST]' : ''}: ${n ? `alert ${what}` : 'nessun alert'}`, text: `${tag}${body}\n\nDashboard: ${process.env.URL || ''}` }) });
  if (!r.ok) throw new Error(`Resend ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

const gg = (d) => new Date(`${d}T12:00Z`).toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
function snowText(l, D) {
  const snow = D.filter((d) => d.snow >= 1).map((d) => `${gg(d.d)} ${Math.round(d.snow)} cm`).join(', ');
  const ski = D.filter((d) => d.v === 'ottima' || d.v === 'buona').map((d) => `- ${gg(d.d)} (${d.v}): ${d.sky || 'cielo n/d'}, da ${Math.round(d.tmin)} a ${Math.round(d.tmax)} °C${d.g == null ? '' : `, raffiche fino a ${Math.round(d.g)} km/h`}${d.vis == null ? '' : `, visibilità minima ${r1(d.vis / 1000)} km`}`);
  return `${l.name}${l.elev ? ` (${l.elev} m)` : ''}: neve in arrivo, ${snow}\n${ski.length ? `Giornate per sciare:\n${ski.join('\n')}` : 'Nessuna giornata con condizioni buone per sciare nei prossimi giorni.'}`;
}

export async function runAll({ notify = false, test = false } = {}) {
  const locs = (await loadLocs()).filter((l) => l.on !== false), res = {};
  await Promise.all(locs.map(async (l) => {
    try { res[l.id] = { at: new Date().toISOString(), ...(await checkLocation(l)) }; }
    catch (e) { res[l.id] = { at: new Date().toISOString(), error: String(e.message || e) }; }
  }));
  await st().setJSON('results', res);
  if (notify || test) {
    const cfg = await loadSettings();
    if (notify && !test && !cfg.slots.includes(slotNow())) return res; // fascia disattivata: nessuna mail e stato degli alert invariato
    const incl = (l) => cfg.discs.includes(kindOf(l));
    // in modalità test si ignora lo stato degli alert già inviati e non lo si modifica
    const prev = test ? {} : await rd('alerts', {}), now = {}, items = { wind: [], surf: [], snow: [] };
    const today = rome().slice(0, 10), snowDone = !test && (await rd('snowmail', '')) === today; // neve: al massimo un avviso al giorno
    for (const l of locs) {
      if (!incl(l)) { if (prev[l.id]) now[l.id] = prev[l.id]; continue; } // disciplina esclusa: non la segno come già inviata
      if (l.kind === 'snow') {
        if (res[l.id]?.error) { if (prev[l.id]) now[l.id] = prev[l.id]; continue; } // dati mancanti: non dimentico gli avvisi già inviati
        const D = res[l.id]?.days || [], big = D.filter((d) => d.big).map((d) => d.d);
        if (!big.length) continue;
        const old = (prev[l.id] || '').split(',');
        now[l.id] = [...new Set([...old.filter((d) => d >= rome().slice(0, 10)), ...big])].sort().join();
        if (big.every((d) => old.includes(d))) continue; // avviso solo se compare un nuovo giorno di neve
        if (snowDone) { if (prev[l.id]) now[l.id] = prev[l.id]; else delete now[l.id]; continue; } // già avvisato oggi: la novità resta in attesa di domani
        items.snow.push(snowText(l, D));
        continue;
      }
      const ok = (res[l.id]?.rows || []).filter((x) => x.ok);
      if (!ok.length) continue;
      now[l.id] = ok.map((x) => x.t).join();
      if (prev[l.id] === now[l.id]) continue;
      const mx = (k) => Math.round(Math.max(...ok.map((x) => x[k])) * 10) / 10, when = `${ok[0].t.replace('T', ' ')} – ${ok.at(-1).t.replace('T', ' ')}, ${ok.length} ore utili`;
      if (l.kind === 'surf') {
        const best = ok.reduce((a, x) => (x.wh > a.wh ? x : a));
        items.surf.push(`${l.name}: ${when}, onda fino a ${mx('wh')} m, periodo fino a ${mx('p')} s, mare da ${best.sd == null ? 'n/d' : card(best.sd)}, vento fino a ${mx('w')} nodi`);
      } else items.wind.push(`${l.name} (${l.grp || 'Altre'}): ${when}, vento fino a ${mx('w')} nodi, raffiche fino a ${mx('g')} nodi (${res[l.id].model})`);
    }
    if (test) await mail(items, { test: true });
    else { await st().setJSON('alerts', now); if (items.snow.length) await st().setJSON('snowmail', today); try { await mail(items); } catch (e) { console.error('mail', e); } }
  }
  return res;
}
