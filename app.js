/* SchwordtQuiz – skannar QR-koder på spelkort och spelar låten via Spotify
   utan att visa artist eller titel. Uppspelning sker via Spotify Web API
   (Spotify Connect) på telefonens Spotify-app, en dator eller en högtalare. */
'use strict';

const APP_VERSION = 'Version 17 · 2026-12-25';

const SCOPES = 'user-read-playback-state user-modify-playback-state streaming user-read-email user-read-private';
const LS = {
  clientId: 'sq.clientId', tokens: 'sq.tokens', verifier: 'sq.verifier',
  device: 'sq.deviceManual', autostop: 'sq.autostop', randomStart: 'sq.randomStart',
};
const $ = (s) => document.querySelector(s);

// SchwordtQuiz-appens Client ID hos Spotify. Det är inte hemligt (inloggningen
// använder PKCE utan lösenord), så det kan ligga i koden och fyllas i automatiskt.
const DEFAULT_CLIENT_ID = '8f442eb53d884a2e85093434bb205b57';
if (!localStorage.getItem(LS.clientId)) localStorage.setItem(LS.clientId, DEFAULT_CLIENT_ID);

/* ---------- Navigering ---------- */
function show(name) {
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + name));
  if (name !== 'scan') stopCamera();
  if (name === 'settings') renderSettings();
  if (name === 'home') renderHome();
  if (name === 'rules') loadRules();
  if (name === 'ownapp') renderOwnApp();
}

/* ---------- Regler ----------
   Reglerna ligger i regler.md så att de kan redigeras på GitHub utan att
   röra koden. Här görs en enkel omvandling av markdown till HTML. */
async function loadRules() {
  const el = $('#rules-content');
  try {
    const r = await fetch('regler.md', { cache: 'no-store' });
    if (!r.ok) throw new Error(r.status);
    el.innerHTML = renderMarkdown(await r.text());
    const first = el.querySelector('p');
    if (first && first === el.firstElementChild) first.classList.add('lead');
  } catch {
    if (!el.dataset.loaded) el.innerHTML = '<p class="lead">Kunde inte hämta reglerna. Kontrollera uppkopplingen och försök igen.</p>';
    return;
  }
  el.dataset.loaded = '1';
}

function renderMarkdown(md) {
  const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inline = (t) => esc(t)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*(?!\s)(.+?)\*/g, '$1<em>$2</em>');
  const out = [];
  let list = null;
  let para = [];
  const flushPara = () => { if (para.length) { out.push('<p>' + inline(para.join(' ')) + '</p>'); para = []; } };
  const closeList = () => { if (list) { out.push('</' + list + '>'); list = null; } };
  const openList = (tag) => { if (list !== tag) { closeList(); out.push('<' + tag + '>'); list = tag; } };
  for (const raw of md.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/)) {
    const line = raw.trim();
    let m;
    if (!line) { flushPara(); closeList(); }
    else if ((m = line.match(/^#{1,6}\s+(.*)/))) { flushPara(); closeList(); out.push('<h3>' + inline(m[1]) + '</h3>'); }
    else if ((m = line.match(/^[-•]\s+(.*)/) || line.match(/^\*\s+(.*)/))) { flushPara(); openList('ul'); out.push('<li>' + inline(m[1]) + '</li>'); }
    else if ((m = line.match(/^\d+[.)]\s+(.*)/))) { flushPara(); openList('ol'); out.push('<li>' + inline(m[1]) + '</li>'); }
    else if ((m = line.match(/^>\s?(.*)/))) { flushPara(); closeList(); out.push('<p class="note">' + inline(m[1]) + '</p>'); }
    else { closeList(); para.push(line); }
  }
  flushPara(); closeList();
  return out.join('\n');
}
document.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => show(b.dataset.go)));

let toastTimer;
function toast(msg, isError = false, ms = 3500) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.toggle('error', isError);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

/* ---------- Spotify-inloggning (Authorization Code + PKCE) ---------- */
function redirectUri() {
  return location.origin + location.pathname.replace(/index\.html$/, '');
}
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function login() {
  const clientId = localStorage.getItem(LS.clientId);
  if (!clientId) { toast('Fyll i Client ID först.', true); show('settings'); return; }
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  localStorage.setItem(LS.verifier, verifier);
  const p = new URLSearchParams({
    response_type: 'code', client_id: clientId, scope: SCOPES,
    code_challenge_method: 'S256', code_challenge: challenge, redirect_uri: redirectUri(),
  });
  location.href = 'https://accounts.spotify.com/authorize?' + p;
}

async function tokenRequest(params) {
  const r = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: localStorage.getItem(LS.clientId), ...params }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error_description || j.error || 'Inloggningen misslyckades');
  const old = getTokens() || {};
  const tokens = {
    access: j.access_token,
    refresh: j.refresh_token || old.refresh,
    expires: Date.now() + (j.expires_in - 60) * 1000,
  };
  localStorage.setItem(LS.tokens, JSON.stringify(tokens));
  return tokens;
}

async function handleRedirect() {
  const q = new URLSearchParams(location.search);
  if (!q.has('code') && !q.has('error')) return;
  history.replaceState(null, '', redirectUri());
  if (q.has('error')) { toast('Spotify-inloggning avbröts.', true); return; }
  try {
    await tokenRequest({
      grant_type: 'authorization_code', code: q.get('code'),
      redirect_uri: redirectUri(), code_verifier: localStorage.getItem(LS.verifier),
    });
    localStorage.removeItem(LS.verifier);
    toast('Inloggad med Spotify ✓');
  } catch (e) { toast(e.message, true); }
}

const getTokens = () => { try { return JSON.parse(localStorage.getItem(LS.tokens)); } catch { return null; } };
const isLoggedIn = () => !!getTokens()?.refresh;

async function accessToken() {
  const t = getTokens();
  if (!t) throw Object.assign(new Error('Du är inte inloggad på Spotify.'), { needLogin: true });
  if (Date.now() < t.expires) return t.access;
  try { return (await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh })).access; }
  catch { localStorage.removeItem(LS.tokens); throw Object.assign(new Error('Logga in på Spotify igen.'), { needLogin: true }); }
}

async function api(method, path, body) {
  const r = await fetch('https://api.spotify.com/v1' + path, {
    method,
    headers: { Authorization: 'Bearer ' + await accessToken(), 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (r.status === 204) return null;
  const text = await r.text();
  let j = null; try { j = text ? JSON.parse(text) : null; } catch { /* tomt */ }
  if (!r.ok) {
    throw Object.assign(new Error(j?.error?.message || 'Spotify svarade ' + r.status),
      { status: r.status, reason: j?.error?.reason, body: text || '' });
  }
  return j;
}

/* ---------- Enheter ---------- */
async function listDevices() {
  const j = await api('GET', '/me/player/devices');
  return j?.devices || [];
}

/* Välj enhet i den här ordningen:
   0. Enheten som spelaren valt med "Byt enhet" under den här spelomgången.
   1. Inställningen "Alltid den här telefonen": telefonens Spotify. Har iOS
      sövt Spotify väcker vi den (Spotify öppnas en kort stund).
   2. En annan enhet som spelaren uttryckligen valt under Inställningar.
   3. Den enhet som är vald i Spotify Connect just nu (den aktiva).
   4. Den enhet som spelaren valde i listan tidigare under samma spelomgång.
   5. Annars får spelaren välja i en lista. Appen gissar aldrig. */
const PHONE = '__phone__';
const WAKE = '__wake__';
let sessionDevice = null;
let preferPhone = false;     // sätts när spelaren väckt Spotify på telefonen
let forcedDevice = null;     // vald med "Byt enhet", gäller tills appen startas om
let lastPhoneId = null;      // telefonens id när den senast syntes
let wokeAt = 0;              // när spelaren senast kom tillbaka efter att ha väckt Spotify
const WAKE_KEY = 'sq.pendingWake'; // låten som ska spelas när spelaren kommer tillbaka

const isPhone = (d) => /smartphone/i.test(d.type || '') || /iphone/i.test(d.name || '');
const findPhone = (devices) => {
  const phones = devices.filter((d) => isPhone(d) && !d.is_restricted);
  return phones.find((d) => d.is_active) || phones[0] || null;
};

async function pickDevice() {
  const devices = await listDevices();
  const usable = (id) => devices.some((d) => d.id === id && !d.is_restricted);
  const manual = localStorage.getItem(LS.device);
  const phone = findPhone(devices);
  lastPhoneId = phone?.id || null;
  if (forcedDevice && usable(forcedDevice)) return forcedDevice;
  // Har spelaren valt en annan enhet med "Byt enhet" går det valet före telefonen
  if (preferPhone || (manual === PHONE && !forcedDevice)) {
    if (phone) return phone.id;
    if (devices.some(isPhone)) { // syns men är låst: att väcka den hjälper inte
      throw new Error('Spotify tillåter inte att telefonen styrs just nu. Öppna Spotify, tryck på högtalarsymbolen och välj Denna iPhone. Försök sedan igen.');
    }
    // Nyss väckt men telefonen syns ändå inte: öppna inte Spotify igen (det
    // blir en slinga), låt spelaren välja i stället.
    const justWoke = Date.now() - wokeAt < 60000;
    if (isMobile && !justWoke) return WAKE;
    if (justWoke) {
      toast('Spotify på telefonen syns inte än. Välj enhet, eller öppna Spotify och tryck på ▶ på valfri låt en kort stund.', true, 8000);
    }
    return rememberDevice(await askDevice(devices), devices);
  }
  if (manual && manual !== PHONE && usable(manual)) return manual;
  const active = devices.find((d) => d.is_active);
  if (active && !active.is_restricted) return active.id;
  if (active && active.is_restricted) {
    toast(active.name + ' går inte att styra från andra appar. Välj en annan enhet.', true, 6000);
  }
  if (!active) {
    const st = await api('GET', '/me/player').catch(() => null);
    if (st?.device?.id && usable(st.device.id)) return st.device.id;
  }
  if (sessionDevice && usable(sessionDevice)) return sessionDevice;
  if (!devices.length && !isMobile) return null;
  const chosen = await askDevice(devices);
  if (chosen && chosen !== WAKE) sessionDevice = chosen;
  return chosen;
}

/* Kom ihåg ett uttryckligt val så att även nästa kort spelas där. */
function rememberDevice(chosen, devices) {
  if (!chosen) return chosen;
  forcedDevice = chosen === WAKE ? null : chosen;
  preferPhone = chosen === WAKE || (isMobile && findPhone(devices)?.id === chosen);
  return chosen;
}

function askDevice(devices, { changing = false } = {}) {
  return new Promise((resolve) => {
    $('#device-dialog-text').textContent = changing
      ? 'Låten flyttas dit du väljer, och nästa kort spelas också där.'
      : 'Spotify rapporterar ingen vald enhet just nu.';
    const dlg = $('#device-dialog');
    const list = $('#device-dialog-list');
    list.innerHTML = '';
    if (isMobile && !findPhone(devices)) {
      const w = document.createElement('button');
      w.className = 'big-btn wake';
      w.innerHTML = '📱 Den här telefonen<small>Spotify har somnat. Den öppnas kort, och sedan går du tillbaka hit.</small>';
      w.onclick = () => { dlg.hidden = true; resolve(WAKE); };
      list.appendChild(w);
    }
    devices.forEach((d) => {
      const b = document.createElement('button');
      b.className = 'big-btn device';
      b.textContent = deviceIcon(d.type) + ' ' + d.name + (d.is_restricted ? ' (kan inte styras)' : (changing && d.is_active ? ' · används nu' : ''));
      b.disabled = !!d.is_restricted;
      b.onclick = () => { dlg.hidden = true; resolve(d.id); };
      list.appendChild(b);
    });
    $('#device-dialog-cancel').onclick = () => { dlg.hidden = true; resolve(null); };
    dlg.hidden = false;
  });
}

/* Väck Spotify på telefonen: iOS stänger av Spotify i bakgrunden efter en
   stund, och då syns telefonen inte för SchwordtQuiz. Att öppna Spotify
   väcker den. När spelaren kommer tillbaka startar låten automatiskt. */
function wakeSpotify(trackId, { asleep = false } = {}) {
  forcedDevice = null;
  preferPhone = true;
  setPlayingUI(false, 'Spotify behöver väckas');
  $('#device-line').textContent = '';
  $('#device-line').classList.remove('warn');
  $('#wake-diag').textContent = '';
  $('#wake-box').hidden = false;
  watchForPhone(trackId, playRun, asleep);
  $('#wake-open').onclick = () => {
    // Sparas i localStorage: iOS kan starta om hemskärmsappen medan Spotify är öppen.
    localStorage.setItem(WAKE_KEY, JSON.stringify({ t: trackId, at: Date.now() }));
    $('#wake-box').hidden = true;
    setPlayingUI(false, 'Öppnar Spotify …');
    $('#device-line').textContent = 'Tryck på ◀ SchwordtQuiz uppe till vänster i Spotify, så startar låten.';
    location.href = 'spotify:';
  };
}

/* Så länge rutan visas: starta låten så fort telefonen syns, även om spelaren
   öppnat Spotify på eget sätt. asleep = telefonen syns redan men svarar inte;
   då startar vi inte av oss själva, det skulle bli en slinga. */
async function watchForPhone(trackId, run, asleep) {
  const waiting = () => run === playRun && !$('#wake-box').hidden && $('#view-playing').classList.contains('active');
  while (waiting()) {
    if (document.visibilityState === 'visible') {
      const devices = await listDevices().catch(() => null);
      if (!waiting()) return;
      if (devices) {
        $('#wake-diag').textContent = 'Spotify ser just nu: ' + (devices.map((d) =>
          d.name + ' (' + d.type + (d.is_restricted ? ', kan inte styras' : '') + ')').join(', ') || 'inga enheter');
        if (!asleep && findPhone(devices)) { wokeAt = Date.now(); startSong(trackId); return; }
      }
    }
    await sleep(2000);
  }
}

function takePendingWake() {
  let p = null;
  try { p = JSON.parse(localStorage.getItem(WAKE_KEY) || 'null'); } catch { /* trasigt värde */ }
  localStorage.removeItem(WAKE_KEY);
  return p && Date.now() - p.at < 5 * 60 * 1000 ? p.t : null;
}

/* Spelaren är tillbaka från Spotify: vänta tills telefonen anmält sig
   (högst ca 10 s) och starta sedan låten. */
async function resumeAfterWake() {
  const t = takePendingWake();
  if (!t) return;
  wokeAt = Date.now();
  preferPhone = true;
  show('playing');
  setPlayingUI(false, 'Väntar på Spotify …');
  $('#device-line').textContent = '';
  for (let i = 0; i < 10; i++) {
    const devices = await listDevices().catch(() => []);
    if (findPhone(devices)) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  startSong(t);
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') resumeAfterWake();
});

const deviceIcon = (t) => ({ Smartphone: '📱', Computer: '💻', Speaker: '🔊', TV: '📺', AVR: '🔊', CastAudio: '🔊', Tablet: '📱' }[t] || '🎵');

/* ---------- Uppspelning ---------- */
let currentTrack = null;
let currentDevice = null;
let playing = false;
let elapsed = 0;
let tickTimer = null;

function parseTrackId(text) {
  const m = String(text).match(/(?:open\.spotify\.com\/(?:intl-[a-z-]+\/)?(?:embed\/)?track\/|spotify:track:)([A-Za-z0-9]{22})/);
  return m ? m[1] : null;
}

async function playTrack(id, position = null) {
  const deviceId = await pickDevice();
  if (deviceId === WAKE) throw Object.assign(new Error('wake'), { wake: true });
  if (!deviceId) {
    throw new Error('Ingen Spotify-enhet vald. Öppna Spotify, välj högtalare under Spotify Connect, spela och pausa en låt och försök igen.');
  }
  const body = { uris: ['spotify:track:' + id], position_ms: position ?? 0 };
  if (position === null && localStorage.getItem(LS.randomStart) === '1') {
    try {
      const t = await api('GET', '/tracks/' + id);
      body.position_ms = Math.floor(t.duration_ms * (0.2 + Math.random() * 0.4));
    } catch { /* spela från början */ }
  }
  try {
    await api('PUT', '/me/player/play?device_id=' + encodeURIComponent(deviceId), body);
  } catch (e) {
    if (e.status === 404) { // enheten somnade – försök väcka med transfer
      await api('PUT', '/me/player', { device_ids: [deviceId], play: false });
      await new Promise((r) => setTimeout(r, 600));
      await api('PUT', '/me/player/play?device_id=' + encodeURIComponent(deviceId), body);
    } else throw e;
  }
  currentDevice = deviceId;
  // Stäng av repeat så att samma låt inte loopar (ignoreras om det inte går)
  api('PUT', '/me/player/repeat?state=off&device_id=' + encodeURIComponent(deviceId)).catch(() => {});
  return { deviceId, body };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* Är det vår låt som spelas? Spotify kan byta ut id:t mot en annan utgåva av
   samma låt, så en position nära starten godtas också. */
function isOurTrack(s, body) {
  const id = body.uris[0].split(':')[2];
  if (!s.item || s.item.id === id || s.item.linked_from?.id === id) return true;
  return Math.abs((s.progress_ms ?? 0) - body.position_ms) < 12000;
}

/* Kontrollera att Spotify verkligen spelar. Spotify kan svara "OK" på
   play-kommandot fast enheten (t.ex. en iPhone där Spotify somnat i bakgrunden)
   aldrig startar. Då försöker vi väcka enheten och spela igen. */
async function verifyPlayback(run, deviceId, body) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await sleep(attempt === 0 ? 1500 : 2000);
    if (run !== playRun) break; // nytt kort eller ny enhet
    const s = await api('GET', '/me/player').catch(() => null);
    if (s && s.is_playing && isOurTrack(s, body)) return { ok: true, state: s };
    if (attempt === 0) {
      await api('PUT', '/me/player', { device_ids: [deviceId], play: true }).catch(() => {});
      await sleep(700);
      await api('PUT', '/me/player/play?device_id=' + encodeURIComponent(deviceId), body).catch(() => {});
    } else if (attempt === 2) {
      return { ok: false, state: s };
    }
  }
  return { ok: false, state: null };
}

function showDeviceLine(state, ok) {
  const el = $('#device-line');
  const vol = $('#volume-row');
  if (!state || !state.device) {
    el.textContent = ok ? '' : '⚠︎ Spotify spelar inte. Öppna Spotify på enheten, starta valfri låt där och tryck sedan på ⟲ här.';
    el.classList.toggle('warn', !ok);
    vol.hidden = true;
    return;
  }
  const d = state.device;
  let txt = deviceIcon(d.type) + ' Spelar på ' + d.name;
  if (!ok) txt = '⚠︎ ' + d.name + ' tog emot låten men spelar inte. Öppna Spotify på enheten, starta valfri låt där och tryck sedan på ⟲ här.';
  else if (d.volume_percent === 0) txt += ' · volymen är 0 %!';
  el.textContent = txt;
  el.classList.toggle('warn', !ok || d.volume_percent === 0);
  vol.hidden = !(d.supports_volume !== false && typeof d.volume_percent === 'number');
  if (!vol.hidden) $('#volume').value = d.volume_percent;
}

let volTimer;
function setVolume(v) {
  clearTimeout(volTimer);
  volTimer = setTimeout(() => {
    const dev = currentDevice;
    api('PUT', '/me/player/volume?volume_percent=' + v + (dev ? '&device_id=' + encodeURIComponent(dev) : ''))
      .catch((e) => toast(friendlyError(e), true));
  }, 250);
}

const MSG_NOT_REGISTERED = 'Ditt Spotify-konto är inte tillagt i SchwordtQuiz. Be den som äger appen att lägga in din Spotify-e-postadress under User Management, eller skapa en egen Spotify-app: Inställningar → Skapa en egen Spotify-app.';
const MSG_PREMIUM = 'Spotify Premium krävs för att styra uppspelningen. Kontot du är inloggad med har inte Premium.';

/* Spotify svarar 403 både när Premium saknas och när kontot inte är
   tillagt under User Management. Texten i svaret avslöjar oftast vilket. */
function classify403(e) {
  const t = ((e.message || '') + ' ' + (e.body || '')).toLowerCase();
  if (e.reason === 'PREMIUM_REQUIRED' || t.includes('premium')) return 'premium';
  if (t.includes('registered') || t.includes('dashboard') || t.includes('developer')) return 'unregistered';
  return null;
}

/* När svaret inte säger något frågar vi /me: nekas även den är kontot inte
   tillagt; annars visar /me om kontot har Premium. */
async function explainError(e) {
  if (e.status !== 403 || classify403(e)) return friendlyError(e);
  try {
    const me = await api('GET', '/me');
    if (me?.product && me.product !== 'premium') return MSG_PREMIUM;
    return 'Spotify nekade uppspelningen (fel 403). Kontot har Premium, så prova att logga ut och in igen under Inställningar.';
  } catch (e2) {
    if (e2.status === 403) return MSG_NOT_REGISTERED;
    return friendlyError(e);
  }
}

function friendlyError(e) {
  if (e.needLogin) return e.message;
  if (e.status === 403) {
    const k = classify403(e);
    if (k === 'unregistered') return MSG_NOT_REGISTERED;
    if (k === 'premium') return MSG_PREMIUM;
    return 'Spotify nekade uppspelningen (fel 403). Kontot saknar Premium eller är inte tillagt under User Management.';
  }
  if (e.status === 404) return 'Spotify-enheten svarar inte. Öppna Spotify på enheten och försök igen.';
  return e.message || 'Något gick fel.';
}

let playRun = 0; // ökar vid varje start, så att en äldre kontroll inte stör en nyare

/* position anges när låten flyttas till en annan enhet: då fortsätter den
   där den var, och tidräknaren behålls. */
async function startSong(id, position = null) {
  const run = ++playRun;
  currentTrack = id;
  const startElapsed = position === null ? 0 : elapsed;
  elapsed = startElapsed;
  show('playing');
  setPlayingUI(false, 'Startar …');
  $('#wake-box').hidden = true;
  try {
    $('#device-line').textContent = '';
    $('#volume-row').hidden = true;
    const { deviceId, body } = await playTrack(id, position);
    if (run !== playRun) return;
    elapsed = startElapsed;
    setPlayingUI(true);
    startTicker();
    const v = await verifyPlayback(run, deviceId, body);
    if (run !== playRun || currentTrack !== id) return; // nytt kort eller ny enhet
    if (!v.ok && isMobile && deviceId === lastPhoneId && Date.now() - wokeAt > 60000) {
      wakeSpotify(id, { asleep: true }); // telefonen syns men sover
      return;
    }
    showDeviceLine(v.state, v.ok);
    if (v.state?.device?.id) currentDevice = v.state.device.id;
    if (!v.ok) { setPlayingUI(false, 'Inget ljud från Spotify'); elapsed = 0; renderTimer(); }
  } catch (e) {
    if (run !== playRun) return;
    if (e.wake) { wakeSpotify(id); return; }
    setPlayingUI(false, 'Kunde inte spela');
    toast(await explainError(e), true, 9000);
    if (e.needLogin) show('settings');
  }
}

function setPlayingUI(isPlaying, title) {
  playing = isPlaying;
  $('#eq').classList.toggle('paused', !isPlaying);
  $('#playing-title').textContent = title || (isPlaying ? 'Låten spelas …' : 'Pausad');
  $('#btn-toggle').innerHTML = isPlaying ? '❚❚<small>Pausa</small>' : '▶︎<small>Spela</small>';
  renderTimer();
}

function renderTimer() {
  const s = Math.floor(elapsed);
  $('#timer').textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

function startTicker() {
  clearInterval(tickTimer);
  let last = Date.now();
  tickTimer = setInterval(() => {
    const now = Date.now();
    if (playing) {
      elapsed += (now - last) / 1000;
      renderTimer();
      const limit = Number(localStorage.getItem(LS.autostop) || 0);
      if (limit && elapsed >= limit) { pause(); toast('Tiden är ute! Placera kortet.'); }
    }
    last = now;
  }, 250);
}

async function pause() {
  setPlayingUI(false);
  try { await api('PUT', '/me/player/pause'); } catch (e) { if (e.status !== 403) toast(friendlyError(e), true); }
}
async function resume() {
  if (!currentTrack) return;
  try {
    const dev = currentDevice;
    await api('PUT', '/me/player/play' + (dev ? '?device_id=' + encodeURIComponent(dev) : ''));
    setPlayingUI(true);
  } catch (e) { toast(friendlyError(e), true); }
}
/* Flytta låten till en annan enhet mitt i spelet. */
async function changeDevice() {
  const id = currentTrack;
  if (!id) { toast('Skanna ett kort först.'); return; }
  try {
    const devices = await listDevices();
    const chosen = await askDevice(devices, { changing: true });
    if (!chosen || currentTrack !== id) return;
    rememberDevice(chosen, devices);
    if (chosen === WAKE) {
      playRun++;
      if (playing) await pause(); // tyst på den gamla enheten medan telefonen väcks
      wakeSpotify(id);
      return;
    }
    const st = await api('GET', '/me/player').catch(() => null);
    await startSong(id, st?.progress_ms ?? 0);
  } catch (e) { toast(await explainError(e), true, 9000); }
}

async function stopSong() {
  clearInterval(tickTimer);
  if (playing) await pause();
  currentTrack = null;
  elapsed = 0;
  setPlayingUI(false, 'Stoppad');
}

$('#btn-toggle').addEventListener('click', () => (playing ? pause() : resume()));
$('#btn-restart').addEventListener('click', () => (currentTrack ? startSong(currentTrack) : null));
$('#volume').addEventListener('input', (e) => setVolume(e.target.value));
$('#btn-change-device').addEventListener('click', changeDevice);
$('#btn-stop').addEventListener('click', stopSong);
$('#btn-next').addEventListener('click', async () => { if (playing) await pause(); startScan(); });
$('#btn-playing-home').addEventListener('click', async () => { await stopSong(); show('home'); });

/* ---------- QR-läsare ---------- */
let stream = null;
let scanLoop = null;
let detector = null;
const canvas = document.createElement('canvas');
const ctx = canvas.getContext('2d', { willReadFrequently: true });

async function startScan() {
  if (!localStorage.getItem(LS.clientId) || !isLoggedIn()) {
    toast('Koppla först appen till Spotify under Inställningar.', true, 5000);
    show('settings');
    return;
  }
  show('scan');
  const video = $('#video');
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false,
    });
  } catch (e) {
    toast('Kameran kunde inte startas. Tillåt kameraåtkomst för sidan.', true, 6000);
    show('home');
    return;
  }
  video.srcObject = stream;
  await video.play().catch(() => {});
  if ('BarcodeDetector' in window && !detector) {
    try {
      const formats = await BarcodeDetector.getSupportedFormats();
      if (formats.includes('qr_code')) detector = new BarcodeDetector({ formats: ['qr_code'] });
    } catch { detector = null; }
  }
  let busy = false;
  scanLoop = setInterval(async () => {
    if (busy || !stream || video.readyState < 2) return;
    busy = true;
    try {
      const text = await decodeFrame(video);
      if (text) {
        const id = parseTrackId(text);
        if (id) {
          if (navigator.vibrate) navigator.vibrate(80);
          stopCamera();
          startSong(id);
        } else {
          toast('QR-koden är ingen Spotify-låt.', true, 2000);
        }
      }
    } finally { busy = false; }
  }, 180);
}

async function decodeFrame(video) {
  if (detector) {
    try {
      const codes = await detector.detect(video);
      if (codes.length) return codes[0].rawValue;
      return null;
    } catch { detector = null; }
  }
  if (!window.jsQR) return null;
  // Skala ner och beskär till mitten för snabbare avkodning
  const vw = video.videoWidth, vh = video.videoHeight;
  const side = Math.min(vw, vh);
  const size = Math.min(640, side);
  canvas.width = canvas.height = size;
  ctx.drawImage(video, (vw - side) / 2, (vh - side) / 2, side, side, 0, 0, size, size);
  const img = ctx.getImageData(0, 0, size, size);
  const code = window.jsQR(img.data, size, size, { inversionAttempts: 'dontInvert' });
  return code ? code.data : null;
}

function stopCamera() {
  clearInterval(scanLoop);
  scanLoop = null;
  if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
  const v = $('#video'); if (v) v.srcObject = null;
}

$('#btn-play').addEventListener('click', startScan);
$('#btn-scan-cancel').addEventListener('click', () => show('home'));

/* ---------- Webbläsarspelare (dator) ---------- */
// På datorer kan själva webbläsaren bli en Spotify-enhet via Web Playback SDK.
let webPlayerId = null;
const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function initWebPlayer() {
  if (isMobile || !isLoggedIn() || window.Spotify) return;
  window.onSpotifyWebPlaybackSDKReady = () => {
    const player = new window.Spotify.Player({
      name: 'SchwordtQuiz (den här datorn)',
      getOAuthToken: (cb) => accessToken().then(cb).catch(() => {}),
      volume: 0.8,
    });
    player.addListener('ready', ({ device_id }) => { webPlayerId = device_id; });
    player.addListener('not_ready', () => { webPlayerId = null; });
    player.connect();
    document.addEventListener('click', () => player.activateElement && player.activateElement(), { once: true });
  };
  const s = document.createElement('script');
  s.src = 'https://sdk.scdn.co/spotify-player.js';
  document.head.appendChild(s);
}

/* ---------- Inställningar ---------- */
function renderHome() {
  const st = $('#home-status');
  if (!localStorage.getItem(LS.clientId) || !isLoggedIn()) {
    st.textContent = 'Inte kopplad till Spotify. Tryck på ⚙︎ för att komma igång.';
    st.classList.add('warn');
  } else {
    st.textContent = 'Kopplad till Spotify ✓';
    st.classList.remove('warn');
  }
}

async function renderSettings() {
  $('#client-id').value = localStorage.getItem(LS.clientId) || '';
  $('#redirect-uri').textContent = redirectUri();
  $('#autostop').value = localStorage.getItem(LS.autostop) || '0';
  $('#random-start').checked = localStorage.getItem(LS.randomStart) === '1';
  const st = $('#auth-status');
  if (isLoggedIn()) {
    st.textContent = 'Inloggad ✓';
    try {
      const me = await api('GET', '/me');
      st.textContent = 'Inloggad som ' + (me.display_name || me.id) +
        (me.product && me.product !== 'premium' ? ' (OBS: Premium krävs)' : ' ✓');
    } catch (e) {
      if (e.status === 403) st.textContent = '⚠︎ ' + MSG_NOT_REGISTERED;
    }
    refreshDevices();
  } else {
    st.textContent = 'Inte inloggad.';
  }
}

async function refreshDevices() {
  const sel = $('#device-select');
  const saved = localStorage.getItem(LS.device) || '';
  try {
    const devices = await listDevices();
    sel.innerHTML = '<option value="">Samma som vald i Spotify Connect</option>' +
      (isMobile ? `<option value="${PHONE}">📱 Alltid den här telefonen (bäst med AirPlay)</option>` : '') +
      devices.map((d) => `<option value="${d.id}">${escapeHtml(d.name)} (${d.is_active ? 'vald i Spotify nu' : d.type})</option>`).join('');
    sel.value = (saved === PHONE && isMobile) || devices.some((d) => d.id === saved) ? saved : '';
    if (!devices.length) toast('Inga enheter hittades. Öppna Spotify på enheten och försök igen.', true, 5000);
    const st = await api('GET', '/me/player').catch(() => null);
    $('#device-diag').innerHTML = devices.length
      ? devices.map((d) => `<li>${deviceIcon(d.type)} <b>${escapeHtml(d.name)}</b> · ${d.type}` +
          (d.is_active ? ' · <span class="ok">vald i Spotify</span>' : '') +
          (d.is_restricted ? ' · <span class="bad">kan inte styras</span>' : '') +
          (st?.device?.id === d.id ? ' · senast spelad' : '') + '</li>').join('')
      : '<li>Spotify rapporterar inga enheter alls.</li>';
  } catch (e) { toast(friendlyError(e), true); }
}
const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

$('#client-id').addEventListener('change', (e) => setClientId(e.target.value.trim() || DEFAULT_CLIENT_ID));

/* ---------- Egen Spotify-app ---------- */
// Byts Client ID gäller den gamla inloggningen inte längre: logga ut.
function setClientId(id) {
  if (id === localStorage.getItem(LS.clientId)) return false;
  localStorage.setItem(LS.clientId, id);
  localStorage.removeItem(LS.tokens);
  return true;
}
const validClientId = (id) => /^[0-9a-f]{32}$/i.test(id);

function renderOwnApp() {
  const id = localStorage.getItem(LS.clientId) || DEFAULT_CLIENT_ID;
  const own = id !== DEFAULT_CLIENT_ID;
  $('#ownapp-uri').textContent = redirectUri();
  $('#ownapp-id').value = own ? id : '';
  $('#ownapp-msg').textContent = '';
  $('#ownapp-msg').className = 'help';
  $('#ownapp-current').innerHTML = own
    ? '<b>Just nu:</b> du använder din egen Spotify-app (…' + id.slice(-4) + ').'
    : '<b>Just nu:</b> du använder den gemensamma standardappen.';
}

$('#btn-ownapp-copy').addEventListener('click', () => copyText(redirectUri()));
$('#btn-ownapp-save').addEventListener('click', () => {
  const id = $('#ownapp-id').value.replace(/\s+/g, '');
  const msg = $('#ownapp-msg');
  if (!validClientId(id)) {
    msg.textContent = 'Det ser inte ut som ett Client ID. Det ska vara 32 tecken (0–9 och a–f), utan mellanslag.';
    msg.className = 'help err';
    return;
  }
  setClientId(id);
  msg.textContent = 'Sparat. Du skickas nu till Spotify för att logga in …';
  msg.className = 'help ok';
  login();
});
$('#btn-ownapp-reset').addEventListener('click', () => {
  setClientId(DEFAULT_CLIENT_ID);
  renderOwnApp();
  toast('Standardappen används. Logga in igen under Inställningar.');
});
$('#btn-login').addEventListener('click', () => { localStorage.setItem(LS.clientId, $('#client-id').value.trim() || DEFAULT_CLIENT_ID); login(); });
$('#btn-logout').addEventListener('click', () => { localStorage.removeItem(LS.tokens); localStorage.removeItem(LS.device); renderSettings(); toast('Utloggad.'); });
async function copyText(t) {
  try { await navigator.clipboard.writeText(t); toast('Kopierad!'); } catch { toast('Markera och kopiera texten manuellt.'); }
}
$('#btn-copy-uri').addEventListener('click', () => copyText(redirectUri()));
$('#btn-devices').addEventListener('click', refreshDevices);
$('#device-select').addEventListener('change', (e) => {
  if (e.target.value) localStorage.setItem(LS.device, e.target.value); else localStorage.removeItem(LS.device);
  forcedDevice = null; preferPhone = false; sessionDevice = null; // inställningen gäller nu
});
$('#autostop').addEventListener('change', (e) => localStorage.setItem(LS.autostop, e.target.value));
$('#random-start').addEventListener('change', (e) => localStorage.setItem(LS.randomStart, e.target.checked ? '1' : '0'));
$('#btn-manual').addEventListener('click', () => {
  const id = parseTrackId($('#manual-url').value);
  if (!id) { toast('Ingen giltig Spotify-låtlänk.', true); return; }
  startSong(id);
});

/* ---------- Start ---------- */
(async function init() {
  ['sq.device', 'sq.lastDevice'].forEach((k) => localStorage.removeItem(k)); // gamla automatiska enhetsval
  document.querySelectorAll('.app-version').forEach((el) => { el.textContent = APP_VERSION; });
  await handleRedirect();
  renderHome();
  initWebPlayer();
  resumeAfterWake(); // om iOS startade om appen medan Spotify var öppen
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
      .then((reg) => reg.update()).catch(() => {});
    // Ladda om en gång när en ny version tagit över
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!reloaded) { reloaded = true; location.reload(); }
    });
  }
})();
