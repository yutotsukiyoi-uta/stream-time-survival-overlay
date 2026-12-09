// 配信オーバーレイ（縦配信向け）
//   URLの後ろに付けられる設定:
//     ?top=15.5          上のかたまりの位置（画面の高さの%）。TikTokの表示とかぶるときに調整
//     ?width=76          横幅（画面の幅の%）。小さくすると真ん中に寄る
//     ?scale=0.9         全体の大きさ
//     ?timer=1.3         タイマーだけの大きさ（初期値 1）
//     ?hide=feed,banner  隠す部品（bar / timer / feed / roulette / banner / final）
//     ?demo=roulette     見た目の確認用にチャレンジを1回回す（&n=3 で3回、&o=0〜3 で結果を指定）
//     ?app=http://127.0.0.1:3940   つなぐアプリの場所（Web に置いたときの初期値はこれ）
//
// この画面は Web（https://〜）に置いても使える。そのときは、同じPCで動いている
// 配信時間サバイバルのアプリ（127.0.0.1:3940）につないで、ギフトや残り時間の情報を受け取る。
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const params = new URLSearchParams(location.search);
const root = document.documentElement.style;
if (params.get('scale')) root.setProperty('--s', params.get('scale'));
if (params.get('top')) root.setProperty('--top', params.get('top') + 'vh');
if (params.get('width')) root.setProperty('--w', params.get('width'));
if (params.get('timer')) root.setProperty('--ts', params.get('timer'));
const hide = (params.get('hide') || '').split(',').map((s) => s.trim()).filter(Boolean);
for (const h of hide) { const el = $(h); if (el) el.style.display = 'none'; }

// つなぐアプリの場所。アプリ自身から開いたとき（localhost）はそのまま、Web から開いたときは 127.0.0.1:3940
const servedByApp = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) && location.protocol === 'http:';
const APP = (params.get('app') || (servedByApp ? '' : 'http://127.0.0.1:3940')).replace(/\/$/, '');
const WS_URL = APP ? APP.replace(/^http/, 'ws') + '/ws' : `ws://${location.host}/ws`;
const giftImg = (file) => `${APP}/gifts/${encodeURIComponent(file)}`;

let cfg = null;
let st = null;
let bootId = null;
let clockOffset = 0; // アプリの時計 − この画面の時計
let celebrateEnd = false;

// アプリにつながっていないときは、画面の下に小さく知らせる（つながっていれば出ない）
let offlineTimer = null;
function showOffline(on) {
  if (!on) {
    clearTimeout(offlineTimer);
    offlineTimer = null;
    $('offline').classList.add('hidden');
    document.body.classList.remove('offline');
    return;
  }
  // つなぎ直しを何度くり返しても、最初に切れてから3秒たったら出す
  if (offlineTimer || document.body.classList.contains('offline')) return;
  offlineTimer = setTimeout(() => {
    offlineTimer = null;
    $('offline').classList.remove('hidden');
    document.body.classList.add('offline');
  }, 3000);
}

function connect() {
  let ws;
  try { ws = new WebSocket(WS_URL); } catch { showOffline(true); setTimeout(connect, 3000); return; }
  ws.onopen = () => showOffline(false);
  ws.onclose = () => { showOffline(true); setTimeout(connect, 1500); };
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    // アプリが起動し直されたら、配信画面も新しいものに読み直す
    if (msg.type === 'hello') {
      if (bootId && msg.bootId !== bootId) location.reload();
      bootId = msg.bootId;
    }
    if (msg.type === 'config') { cfg = msg.config; renderBar(); render(); }
    if (msg.type === 'state') { st = msg.state; clockOffset = st.serverNow - Date.now(); render(); }
    if (msg.type === 'event') onEvent(msg.event);
  };
}

// ---------- 時間の書き方 ----------
function fmtTime(ms) {
  const t = Math.ceil(Math.max(0, ms) / 1000);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = t % 60;
  const p = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
}
function fmtDelta(sec) {
  const sign = sec < 0 ? '-' : '+';
  let t = Math.abs(Math.round(sec));
  const h = Math.floor(t / 3600); t %= 3600;
  const m = Math.floor(t / 60);
  const s = t % 60;
  const body = [h && `${h}時間`, m && `${m}分`, s && `${s}秒`].filter(Boolean).join('');
  return body ? sign + body : '±0秒';
}
const signCls = (sec) => (sec > 0 ? 'p' : 'm');

// ---------- ギフト一覧 ----------
function renderBar() {
  if (!cfg) return;
  const cells = [];
  if (cfg.likes?.enabled) {
    cells.push(`<div class="cell like" id="cellLikes"><div class="emo">❤<span class="n">${cfg.likes.perStep}</span></div>
      <div class="cl ${signCls(cfg.likes.seconds)}">${fmtDelta(cfg.likes.seconds)}</div><div class="prog"><i id="progLikes"></i></div></div>`);
  }
  if (cfg.comments?.enabled) {
    cells.push(`<div class="cell cmt" id="cellCmts"><div class="emo">💬<span class="n">${cfg.comments.perStep}</span></div>
      <div class="cl ${signCls(cfg.comments.seconds)}">${fmtDelta(cfg.comments.seconds)}</div><div class="prog"><i id="progCmts"></i></div></div>`);
  }
  for (const g of cfg.gifts) {
    const ic = g.image ? `<img class="ic" src="${giftImg(g.image)}" alt="">` : `<div class="emo">🎁</div>`;
    const lbl = g.effect === 'roulette' ? ['c', 'チャレンジ'] : [signCls(g.seconds), fmtDelta(g.seconds)];
    cells.push(`<div class="cell">${ic}<div class="cl ${lbl[0]}">${esc(lbl[1])}</div></div>`);
  }
  $('bar').innerHTML = cells.join('');
  // 7マスより多いときは、文字と画像を自動で小さくして1列に収める
  const k = Math.min(1, 7 / Math.max(1, cells.length));
  $('bar').style.setProperty('--k', k.toFixed(3));
}

// ---------- 残り時間 ----------
function remaining() {
  if (!st) return 0;
  if (st.phase === 'running') return Math.max(0, st.endsAt - (Date.now() + clockOffset));
  if (st.phase === 'idle') return (st.startMinutes || 30) * 60000;
  return st.remainingMs;
}

function renderTimer() {
  if (!st) return;
  const ms = remaining();
  const v = $('tValue');
  const txt = fmtTime(ms);
  if (v.textContent !== txt) v.textContent = txt;
  v.classList.toggle('zero', st.phase === 'ended');
  v.classList.toggle('low', st.phase !== 'ended' && st.phase !== 'idle' && ms < 5 * 60000);
  v.classList.toggle('idle', st.phase === 'idle');
}
setInterval(renderTimer, 100);

function render() {
  if (!st) return;
  const ts = $('tState');
  ts.textContent = st.phase === 'paused' ? '一時停止中' : st.phase === 'idle' ? 'スタート前' : '';
  ts.className = 'tstate ' + st.phase;
  renderTimer();

  const pl = $('progLikes');
  if (pl) pl.style.width = (st.counters.likes.progress / st.counters.likes.perStep) * 100 + '%';
  const pc = $('progCmts');
  if (pc) pc.style.width = (st.counters.comments.progress / st.counters.comments.perStep) * 100 + '%';

  // 配信終了の表示（リロードしても出たままにする）
  if (st.phase === 'ended') { showFinal(celebrateEnd); celebrateEnd = false; }
  else $('final').classList.add('hidden');
}

function bump(el, cls) {
  if (!el) return;
  el.classList.remove('up', 'down', 'hit');
  void el.offsetWidth;
  el.classList.add(cls);
}

// ---------- イベント演出 ----------
function onEvent(ev) {
  switch (ev.type) {
    case 'gift': if (ev.mapped && ev.active) gift(ev); break;
    case 'time': timeChanged(ev); break;
    case 'milestone': milestone(ev); break;
    case 'start': showBanner({ cls: 'start', b1: 'スタート！', b2: `残り ${fmtTime(ev.remainingMs)}`, b3: '0 になったら配信終了…！', ms: 2600 }); break;
    case 'ended': celebrateEnd = true; break; // 直後に届く最新の状態で大きく出す
    case 'reset': $('final').classList.add('hidden'); clearBanners(); break;
  }
}

// 時間が動いた瞬間：数字を揺らして、増減の量をふわっと出す
function timeChanged(ev) {
  const sec = ev.seconds;
  renderTimer();
  bump($('tValue'), sec > 0 ? 'up' : 'down');
  bump($('timer'), sec > 0 ? 'up' : 'down');
  const f = document.createElement('span');
  f.className = signCls(sec);
  f.textContent = fmtDelta(sec);
  $('tFloat').append(f);
  setTimeout(() => f.remove(), 2300);
  // 1時間以上の大きな増減はバナーも出す
  if (ev.reason === 'gift' && Math.abs(sec) >= 3600) {
    const img = ev.image ? `<img src="${giftImg(ev.image)}" alt="">` : '';
    showBanner({ cls: signCls(sec), html: `${img}<div class="b1">${fmtDelta(sec)}！</div><div class="b2">${esc(ev.nickname)} さんの${esc(ev.label)}${ev.count > 1 ? ' ×' + ev.count : ''}</div>`, ms: 3500 });
    confetti(60, ['#3ee08f', '#9ef5c6', '#fff', '#ffd23f']);
  }
}

function gift(ev) {
  const img = ev.image ? `<img src="${giftImg(ev.image)}" alt="">` : '';
  const isR = ev.effect === 'roulette';
  const eff = isR ? `チャレンジ${ev.spins?.length > 1 ? ` ×${ev.spins.length}` : ''}！` : fmtDelta(ev.seconds * ev.count);
  addToast(`toast ${isR ? 'c' : signCls(ev.seconds)}`,
    `${img}<span class="nm">${esc(ev.nickname)}</span><span>${ev.count > 1 ? '×' + ev.count : ''}</span><span class="eff">${eff}</span>`, 4500);
  if (isR) rouletteBanner(ev);
}

function addToast(cls, html, ms) {
  if (hide.includes('feed')) return;
  const div = document.createElement('div');
  div.className = cls;
  div.innerHTML = html;
  const feed = $('feed');
  feed.prepend(div);
  while (feed.children.length > 3) feed.lastChild.remove();
  setTimeout(() => { div.classList.add('out'); setTimeout(() => div.remove(), 500); }, ms);
}

function milestone(ev) {
  const mark = ev.kind === 'likes' ? '❤' : '💬';
  const what = `${mark} ${ev.perStep * ev.steps}${ev.kind === 'likes' ? 'いいね' : 'コメント'}`;
  const eff = fmtDelta(ev.seconds * ev.steps);
  bump($(ev.kind === 'likes' ? 'cellLikes' : 'cellCmts'), 'hit');
  addToast('toast milestone', `<span>${what}達成！</span><span class="eff">${eff}</span>`, 5000);
  showBanner({ cls: 'milestone', b1: `${what}達成！`, b2: `配信時間 ${eff}`, b3: ev.nickname ? `ラストは ${esc(ev.nickname)} さん` : '', ms: 2600 });
}

// ---- チャレンジ（横に3つのマス） ----
// 止まると「1 / 秒・分 / 追加・短縮」で文章ができ、その通りに時間が動く（時間はアプリ側が止まる瞬間に動かす）
const ROULETTE_DEFAULT = {
  boxes: [['1'], ['秒', '分'], ['追加', '短縮']],
  outcomes: [{ pick: [0, 0, 0], seconds: 1 }, { pick: [0, 1, 0], seconds: 60 }, { pick: [0, 1, 1], seconds: -60 }, { pick: [0, 0, 1], seconds: -1 }],
  stopMs: 3000,
  showMs: 5200,
};
const SPIN_CELLS = 16; // 止まるまでに流れるマスの数（だいたい）

function rouletteBanner(ev) {
  if (hide.includes('roulette')) return;
  (ev.spins || []).forEach((spin, i) => setTimeout(() => playRoulette(ev, spin, i, ev.spins.length), spin.startIn));
}

let rHideTimer = null;
function playRoulette(ev, spin, i, n) {
  const R = cfg?.roulette || ROULETTE_DEFAULT;
  const el = $('roulette');
  clearTimeout(rHideTimer);
  const img = ev.image ? `<img class="dimg" src="${giftImg(ev.image)}" alt="">` : '';
  const loopsOf = (list) => Math.ceil(SPIN_CELLS / list.length);
  const stripHtml = (list) => {
    let h = '';
    for (let k = 0; k < loopsOf(list) + 2; k++) for (const t of list) h += `<div class="sym">${esc(t)}</div>`;
    return h;
  };
  el.className = '';
  el.innerHTML = `
    <div class="dhead">${img}<span>${esc(ev.label || 'バラ')} <b>${esc(ev.nickname)}</b> さんのチャレンジ${n > 1 ? `（${i + 1}/${n}）` : ''}</span></div>
    <div class="machine">
      ${R.boxes.map((list, k) => `<div class="win${list.some((t) => t.length > 1) ? ' wide' : ''}"><div class="strip" id="rs${k}">${stripHtml(list)}</div></div>`).join('')}
    </div>
    <div class="dres">&nbsp;</div>`;
  // 何周も回して、決まったマスで止める（左から順番に止まる）
  const parts = [0.55, 0.78, 1];
  requestAnimationFrame(() => requestAnimationFrame(() => {
    R.boxes.forEach((list, k) => {
      const s = $('rs' + k);
      const h = parseFloat(getComputedStyle(s.firstElementChild).height);
      s.style.transition = `transform ${(R.stopMs * parts[k]) / 1000}s cubic-bezier(.15, .7, .2, 1)`;
      s.style.transform = `translateY(${-(loopsOf(list) * list.length + spin.pick[k]) * h}px)`;
    });
  }));
  // 結果（アプリ側も同じ瞬間に時間を動かす）
  setTimeout(() => {
    const res = el.querySelector('.dres');
    res.innerHTML = `<span class="${signCls(spin.seconds)}">${esc(spin.text)}！</span>`;
    res.classList.add('pop');
    el.classList.add('done');
  }, R.stopMs);
  // 次のチャレンジが続かなければ消す
  rHideTimer = setTimeout(() => {
    el.classList.add('out');
    rHideTimer = setTimeout(() => el.classList.add('hidden'), 450);
  }, R.showMs - 450);
}

// バナーは重ならないよう順番に出す
const queue = [];
let showing = false;
function showBanner(item) {
  if (hide.includes('banner')) return;
  queue.push(item);
  if (!showing) nextBanner();
}
function nextBanner() {
  const item = queue.shift();
  const el = $('banner');
  if (!item) { showing = false; el.classList.add('hidden'); return; }
  showing = true;
  el.className = item.cls || '';
  el.innerHTML = item.html || `<div class="b1">${item.b1}</div>${item.b2 ? `<div class="b2">${item.b2}</div>` : ''}${item.b3 ? `<div class="b3">${item.b3}</div>` : ''}`;
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(nextBanner, 400);
  }, item.ms);
}
function clearBanners() { queue.length = 0; }

// 残り時間が0になったら「配信終了」を大きく出す
function showFinal(celebrate) {
  if (!cfg || !st || hide.includes('final')) return;
  const el = $('final');
  const wasHidden = el.classList.contains('hidden');
  if (!wasHidden && !celebrate) return;
  clearBanners();
  $('banner').classList.add('hidden');
  $('roulette').classList.add('hidden');
  const total = st.endedAt && st.startedAt ? fmtTime(st.endedAt - st.startedAt) : '';
  el.className = '';
  el.innerHTML = `
    <div class="f0">⏰ TIME UP ⏰</div>
    <div class="f1">${esc(cfg.endText || '配信終了')}</div>
    ${cfg.endSub ? `<div class="f2">${esc(cfg.endSub)}</div>` : ''}
    <div class="f3">${total ? `配信時間 ${total}<br>` : ''}みんなで <span class="p">${fmtDelta(st.added || 0)}</span> ／ <span class="m">${st.removed ? fmtDelta(-st.removed) : '-0秒'}</span></div>`;
  if (celebrate && wasHidden) confetti(140, ['#ffd23f', '#ff4d6a', '#3ee08f', '#fff']);
}

function confetti(n, colors) {
  if (hide.includes('banner')) return;
  for (let i = 0; i < n; i++) {
    const c = document.createElement('div');
    c.className = 'confetti';
    c.style.left = Math.random() * 100 + 'vw';
    c.style.background = colors[i % colors.length];
    c.style.animationDuration = 2.5 + Math.random() * 2.5 + 's';
    c.style.animationDelay = Math.random() * 0.8 + 's';
    $('stage').append(c);
    setTimeout(() => c.remove(), 6000);
  }
}

connect();

// 見た目の確認用：?demo=roulette を付けると、この画面の中だけでチャレンジを回す（時間は動かない）
//   ?demo=roulette&n=3 で3回続けて ／ &o=0〜3 で結果を指定（0:1秒追加 1:1分追加 2:1分短縮 3:1秒短縮）
if (params.get('demo') === 'roulette') {
  setTimeout(() => {
    const R = cfg?.roulette || ROULETTE_DEFAULT;
    const n = Math.max(1, Math.min(5, Number(params.get('n')) || 1));
    const spins = Array.from({ length: n }, (_, i) => {
      const o = params.has('o') ? Number(params.get('o')) : Math.floor(Math.random() * R.outcomes.length);
      const out = R.outcomes[o];
      return { pick: out.pick, seconds: out.seconds, text: out.pick.map((p, k) => R.boxes[k][p]).join(''), startIn: i * R.showMs };
    });
    const rose = cfg?.gifts.find((g) => g.effect === 'roulette');
    onEvent({ type: 'gift', mapped: true, active: true, effect: 'roulette', nickname: 'プレビュー', label: rose?.label || 'バラ', image: rose?.image || '', count: n, spins });
  }, 600);
}
