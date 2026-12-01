// Johemt Store — cliente web (Seenode). La tienda vive en el servidor:
// cuentas, productos, pedidos y fotos se guardan en la base de datos.
const API = '';
let TOKEN = localStorage.getItem('js_token') || '';
let OWNER_TOKEN = localStorage.getItem('js_owner') || '';
let CATS = ['Alimentos', 'Electrónica', 'Hogar', 'Cocina', 'Ropa', 'Otros'];
let PROV = [];
let PAYMENTS = [];
let SETTINGS = {};
let products = [], cart = [], meUser = null;
let curCat = 'Todos', curSearch = '', curPay = 'transfermovil', viewer = null, vIdx = 0, editPhotos = [], taps = 0, tapTimer = null;

async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (opts.owner && OWNER_TOKEN) headers.Authorization = 'Bearer ' + OWNER_TOKEN;
  else if (TOKEN) headers.Authorization = 'Bearer ' + TOKEN;
  const r = await fetch(API + path, { ...opts, headers: { ...headers, ...(opts.headers || {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Error del servidor');
  return d;
}
function $(id) { return document.getElementById(id); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function money(n) { return Number(n || 0).toLocaleString('es-CU') + ' CUP'; }
function normPhone(v) { v = String(v || '').replace(/[\s\-()]/g, ''); if (v.startsWith('+53')) v = v.slice(3); if (v.startsWith('53') && v.length === 10) v = v.slice(2); return v; }
function isPhone(v) { return /^\d{8}$/.test(normPhone(v)); }
function isEmail(v) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v || ''); }

// ---- theme (se guarda en este teléfono) ----
function applyTheme() {
  const t = localStorage.getItem('js_theme') || 'light';
  document.documentElement.setAttribute('data-theme', t);
  $('themeBtn').textContent = t === 'dark' ? '☀️' : '🌙';
  $('modeWhite').classList.toggle('on', t === 'light'); $('modeDark').classList.toggle('on', t === 'dark');
  $('modeWhite2').classList.toggle('on', t === 'light'); $('modeDark2').classList.toggle('on', t === 'dark');
}
function setTheme(t) { localStorage.setItem('js_theme', t); applyTheme(); }

// ---- views ----
let curView = 'auth';
function showView(v, push) {
  curView = v;
  document.querySelectorAll('.view').forEach(x => x.classList.remove('active'));
  $('view-' + v).classList.add('active');
  $('bottombar').style.display = (v === 'store') ? 'flex' : 'none';
  if (push !== false) { try { history.pushState({ v }, '', '#' + v); } catch (e) {} }
  window.scrollTo(0, 0);
  if (v === 'store') renderStore();
  if (v === 'cart') renderCart();
  if (v === 'profile') renderProfile();
  if (v === 'owner') renderOwner();
}
window.addEventListener('popstate', e => { const v = (e.state && e.state.v) || 'store'; if (!meUser && v !== 'auth') { showView('auth', false); return; } showView(v, false); });

// ---- background loop (fotos de los productos, casi transparente, cada 2 s) ----
let bgIdx = 0;
function bgTick() {
  const photos = [];
  products.forEach(p => (p.photos || []).forEach(ph => photos.push(ph)));
  if (!photos.length) return;
  const img = $('bgimg'); img.style.opacity = 0;
  setTimeout(() => { img.src = photos[bgIdx % photos.length]; img.style.opacity = .14; bgIdx++; }, 900);
}
setInterval(bgTick, 2000);

// ---- photo downscale (fotos del teléfono de 3-8 MB) ----
function downscale(file, cb) {
  const r = new FileReader();
  r.onload = e => {
    const im = new Image();
    im.onload = () => {
      const max = 1280; let w = im.width, h = im.height;
      if (w > max || h > max) { const k = Math.min(max / w, max / h); w = Math.round(w * k); h = Math.round(h * k); }
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      c.getContext('2d').drawImage(im, 0, 0, w, h);
      cb(c.toDataURL('image/jpeg', 0.85));
    };
    im.onerror = () => cb(null);
    im.src = e.target.result;
  };
  r.readAsDataURL(file);
}

// ---- auth ----
let regMode = false;
function setRegMode(on) { regMode = on; $('tabLogin').classList.toggle('on', !on); $('tabReg').classList.toggle('on', on); $('regFields').classList.toggle('hidden', !on); $('authBtn').textContent = on ? 'Crear mi cuenta' : 'Entrar'; $('authMsg').textContent = ''; }
async function doAuth() {
  const id = $('auth-id').value.trim(), pass = $('auth-pass').value;
  $('authMsg').textContent = '';
  if (!isEmail(id) && !isPhone(id)) { $('authMsg').textContent = 'Escribe un correo válido o un teléfono de Cuba de 8 dígitos.'; return; }
  if (pass.length < 4) { $('authMsg').textContent = 'La contraseña debe tener al menos 4 caracteres.'; return; }
  try {
    const d = await api(regMode ? '/api/auth/register' : '/api/auth/login', {
      method: 'POST',
      body: regMode ? { id, password: pass, name: $('reg-name').value.trim() } : { id, password: pass },
    });
    TOKEN = d.token; localStorage.setItem('js_token', TOKEN);
    meUser = d.user; enterStore();
  } catch (e) { $('authMsg').textContent = e.message; }
}
function enterStore() { renderHeader(); showView('store'); }
async function logout() {
  try { await api('/api/auth/logout', { method: 'POST' }); } catch (e) {}
  TOKEN = ''; localStorage.removeItem('js_token');
  meUser = null; cart = []; renderHeader(); showView('auth');
}
function renderHeader() {
  $('userChip').classList.toggle('hidden', !meUser);
  if (meUser) $('userChip').textContent = '👤 ' + (meUser.name || 'Mi perfil');
  updateCartBadge();
}
function updateCartBadge() {
  const n = cart.reduce((a, c) => a + c.qty, 0);
  $('cartBadge').textContent = n;
  const tot = cart.reduce((a, c) => { const p = products.find(x => x.id === c.id); return a + (p ? p.priceCup * c.qty : 0); }, 0);
  $('bottomTotal').textContent = 'Total: ' + money(tot);
}
async function refreshProducts() {
  const d = await api('/api/products');
  products = d.products || [];
}

// ---- store ----
function renderStore() {
  const cats = ['Todos'].concat(CATS);
  $('cats').innerHTML = cats.map(c => '<button class="' + (c === curCat ? 'on' : '') + '" data-c="' + c + '">' + esc(c) + '</button>').join('');
  $('cats').querySelectorAll('button').forEach(b => b.onclick = () => { curCat = b.dataset.c; renderStore(); });
  const list = products.filter(p => (curCat === 'Todos' || p.category === curCat) && (!curSearch || p.name.toLowerCase().includes(curSearch)));
  $('emptyState').classList.toggle('hidden', products.length > 0);
  $('catalog').innerHTML = list.map(p => {
    const ph = (p.photos && p.photos[0]) || '';
    return '<div class="pcard"><img class="ph" src="' + ph + '" data-pid="' + p.id + '" alt="' + esc(p.name) + '">'
      + '<div class="body"><b>' + esc(p.name) + '</b>'
      + (p.description ? '<span class="muted">' + esc(p.description) + '</span>' : '')
      + '<span class="photocount">📷 ' + (p.photos ? p.photos.length : 0) + ' foto(s) · Ver foto</span>'
      + '<span class="muted">' + esc(p.category) + '</span>'
      + '<span class="price">' + money(p.priceCup) + '</span>'
      + '<span class="stock">' + (p.stock > 0 ? ('Quedan ' + p.stock) : 'Agotado') + '</span>'
      + '<button class="btn btn-red addcart" data-add="' + p.id + '" ' + (p.stock <= 0 ? 'disabled' : '') + '><span class="ic">🛒</span><span class="tx">Agregar</span></button></div></div>';
  }).join('') || '<p class="muted">No hay productos en esta categoría.</p>';
  document.querySelectorAll('[data-add]').forEach(b => b.onclick = () => addToCart(Number(b.dataset.add)));
  document.querySelectorAll('.ph').forEach(im => im.onclick = () => openViewer(Number(im.dataset.pid), 0));
}
function addToCart(pid) {
  if (!meUser) { showView('auth'); return; }
  const p = products.find(x => x.id === pid); if (!p || p.stock <= 0) return;
  const it = cart.find(c => c.id === pid);
  const cur = it ? it.qty : 0;
  if (cur >= p.stock) { alert('No hay más en stock.'); return; }
  if (it) it.qty++; else cart.push({ id: pid, qty: 1 });
  updateCartBadge();
}

// ---- cart / checkout ----
function renderCart() {
  const box = $('cartItems');
  if (!cart.length) { box.innerHTML = '<p class="muted">Tu carrito está vacío. Agrega productos desde la tienda.</p>'; $('checkoutCard').style.display = 'none'; return; }
  $('checkoutCard').style.display = 'block';
  box.innerHTML = cart.map(c => {
    const p = products.find(x => x.id === c.id); if (!p) return '';
    return '<div class="order"><b>' + esc(p.name) + '</b> — ' + money(p.priceCup) + ' × ' + c.qty + ' = <b>' + money(p.priceCup * c.qty) + '</b><br>'
      + '<button class="btn btn-soft" data-dec="' + p.id + '">−</button> <button class="btn btn-soft" data-inc="' + p.id + '">＋</button> <button class="btn btn-soft" data-del="' + p.id + '">Quitar</button></div>';
  }).join('') + '<p><b>Total: ' + money(cart.reduce((a, c) => { const p = products.find(x => x.id === c.id); return a + (p ? p.priceCup * c.qty : 0); }, 0)) + '</b></p>';
  box.querySelectorAll('[data-inc]').forEach(b => b.onclick = () => { const p = products.find(x => x.id === Number(b.dataset.inc)); const it = cart.find(c => c.id === p.id); if (it.qty < p.stock) it.qty++; updateCartBadge(); renderCart(); });
  box.querySelectorAll('[data-dec]').forEach(b => b.onclick = () => { const it = cart.find(c => c.id === Number(b.dataset.dec)); if (it) { it.qty--; if (it.qty <= 0) cart = cart.filter(c => c.id !== it.id); } updateCartBadge(); renderCart(); });
  box.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { cart = cart.filter(c => c.id !== Number(b.dataset.del)); updateCartBadge(); renderCart(); });
  if (meUser) { $('co-phone').value = meUser.phone || ''; $('co-address').value = meUser.address || ''; }
  renderPay();
}
function renderPay() {
  $('payOpts').innerHTML = PAYMENTS.map(p => '<label class="payopt ' + (curPay === p.id ? 'sel' : '') + '"><input type="radio" name="pay" ' + (curPay === p.id ? 'checked' : '') + ' value="' + p.id + '"><span><b>' + p.name + '</b></span></label>').join('');
  $('payOpts').querySelectorAll('input').forEach(r => r.onchange = () => { curPay = r.value; renderPay(); });
  $('payInfo').innerHTML = '<b>' + PAYMENTS.find(p => p.id === curPay).name + ':</b><br>' + esc(SETTINGS[curPay] || '');
}
async function sendOrder() {
  if (!meUser || !cart.length) return;
  const phone = normPhone($('co-phone').value), addr = $('co-address').value.trim();
  if (!isPhone(phone)) { $('orderMsg').textContent = 'Pon un teléfono de Cuba válido (8 dígitos).'; return; }
  if (addr.length < 5) { $('orderMsg').textContent = 'Pon tu dirección de entrega.'; return; }
  try {
    await api('/api/orders', { method: 'POST', body: { items: cart.map(c => ({ productId: c.id, qty: c.qty })), payment: curPay, phone, address: addr } });
    cart = []; updateCartBadge();
    $('orderMsg').textContent = '✅ Pedido enviado. Johemt lo revisará y te contactará.';
    await refreshProducts(); renderCart(); renderStore();
  } catch (e) { $('orderMsg').textContent = e.message; }
}

// ---- profile ----
async function renderProfile() {
  if (!meUser) return;
  try {
    const d = await api('/api/my-orders');
    $('myOrders').innerHTML = d.orders.length ? d.orders.map(o => '<div class="order"><b>Pedido ' + new Date(o.date || o.createdAt).toLocaleString('es-CU') + '</b> — ' + money(o.total) + ' — ' + esc(o.payment) + ' — <b>' + esc(o.status) + '</b><br>' + o.items.map(i => esc(i.name) + ' × ' + i.qty).join(', ') + '</div>').join('') : '<p class="muted">Aún no tienes pedidos.</p>';
  } catch (e) { $('myOrders').innerHTML = '<p class="muted">No se pudieron cargar tus pedidos.</p>'; }
  const u = meUser;
  $('profPhoto').src = u.photo || '';
  $('prof-name').value = u.name || ''; $('prof-email').value = u.email || ''; $('prof-phone').value = u.phone || ''; $('prof-address').value = u.address || '';
  $('prof-province').innerHTML = '<option value="">— Provincia —</option>' + PROV.map(p => '<option ' + (u.province === p ? 'selected' : '') + '>' + p + '</option>').join('');
}

// ---- fullscreen viewer ----
function openViewer(pid, idx) {
  const p = products.find(x => x.id === pid); if (!p || !p.photos || !p.photos.length) return;
  viewer = p; vIdx = idx || 0; drawViewer(); $('viewer').classList.add('open');
}
function drawViewer() {
  if (!viewer) return;
  $('vImg').src = viewer.photos[vIdx];
  $('vName').textContent = viewer.name;
  $('vPrice').textContent = money(viewer.priceCup) + ' · ' + (viewer.stock > 0 ? ('Quedan ' + viewer.stock) : 'Agotado');
  $('vDots').innerHTML = viewer.photos.map((_, i) => '<span class="' + (i === vIdx ? 'on' : '') + '" data-i="' + i + '"></span>').join('');
  $('vDots').querySelectorAll('span').forEach(d => d.onclick = () => { vIdx = +d.dataset.i; drawViewer(); });
}
let touchX = null;
$('vImg').addEventListener('touchstart', e => { touchX = e.touches[0].clientX; });
$('vImg').addEventListener('touchend', e => { if (touchX == null) return; const dx = e.changedTouches[0].clientX - touchX; if (Math.abs(dx) > 40) { vIdx = (vIdx + (dx < 0 ? 1 : -1) + viewer.photos.length) % viewer.photos.length; drawViewer(); } touchX = null; });

// ---- owner ----
function ownerTap() {
  taps++; clearTimeout(tapTimer); tapTimer = setTimeout(() => { taps = 0; }, 3000);
  if (taps >= 5) { taps = 0; $('pinModal').classList.add('open'); $('pinInput').value = ''; $('pinMsg').textContent = ''; $('pinInput').focus(); }
}
async function renderOwner() {
  try {
    const [pr, or, cl, st] = await Promise.all([
      api('/api/products'), api('/api/owner/orders', { owner: true }),
      api('/api/owner/customers', { owner: true }), api('/api/owner/settings', { owner: true }),
    ]);
    products = pr.products || [];
    $('ownerProducts').innerHTML = products.map(p => '<div class="order"><b>' + esc(p.name) + '</b> — ' + money(p.priceCup) + ' — stock ' + p.stock + ' — ' + esc(p.category) + '<br><button class="btn btn-soft" data-edit="' + p.id + '">Editar</button> <button class="btn btn-soft" data-delp="' + p.id + '">Eliminar</button></div>').join('') || '<p class="muted">No hay productos.</p>';
    $('ownerProducts').querySelectorAll('[data-edit]').forEach(b => b.onclick = () => openProdForm(Number(b.dataset.edit)));
    $('ownerProducts').querySelectorAll('[data-delp]').forEach(b => b.onclick = async () => { if (confirm('¿Eliminar este producto?')) { await api('/api/owner/products/' + b.dataset.delp, { method: 'DELETE', owner: true }); await refreshProducts(); renderOwner(); renderStore(); } });
    $('ownerOrders').innerHTML = or.orders.length ? or.orders.map(o => '<div class="order"><b>' + esc(o.name) + '</b> — ' + esc(o.phone) + ' — ' + money(o.total) + ' — ' + esc(o.payment) + '<br>' + esc(o.address) + '<br>' + o.items.map(i => esc(i.name) + ' × ' + i.qty).join(', ') + '<br>Estado: <select data-st="' + o.id + '">' + ['Pendiente', 'Confirmado', 'Entregado', 'Cancelado'].map(s => '<option ' + (o.status === s ? 'selected' : '') + '>' + s + '</option>').join('') + '</select><br><a class="btn btn-soft" href="tel:+53' + o.phone + '">📞 Llamar</a> <a class="btn btn-soft" href="https://wa.me/53' + o.phone + '" target="_blank">💬 WhatsApp</a></div>').join('') : '<p class="muted">Aún no hay pedidos.</p>';
    $('ownerOrders').querySelectorAll('[data-st]').forEach(s => s.onchange = async () => { await api('/api/owner/orders/' + s.dataset.st + '/status', { method: 'PUT', owner: true, body: { status: s.value } }); });
    $('ownerClients').innerHTML = cl.customers.map(u => '<div class="order"><img class="avatar" style="width:50px;height:50px" src="' + (u.photo || '') + '"> <b>' + esc(u.name) + '</b><br>' + esc(u.email || '') + ' · ' + esc(u.phone || '') + '<br>' + esc(u.province || '') + ' — ' + esc(u.address || '') + '<br>Pedidos: ' + u.orderCount + ' · Total gastado: ' + money(u.totalSpent) + '<br><a class="btn btn-soft" href="tel:+53' + (u.phone || '') + '">📞 Llamar</a> <a class="btn btn-soft" href="https://wa.me/53' + (u.phone || '') + '" target="_blank">💬 WhatsApp</a></div>').join('') || '<p class="muted">Aún no hay clientes.</p>';
    $('cob-tm').value = st.settings.transfermovil || ''; $('cob-zelle').value = st.settings.zelle || ''; $('cob-ef').value = st.settings.efectivo || '';
  } catch (e) { $('ownerProducts').innerHTML = '<p class="muted">' + esc(e.message) + '</p>'; }
}

// ---- product form ----
function openProdForm(id) {
  const p = id ? products.find(x => x.id === id) : null;
  $('prodTitle').textContent = p ? 'Editar producto' : 'Agregar producto';
  $('prod-id').value = p ? p.id : '';
  $('prod-name').value = p ? p.name : ''; $('prod-price').value = p ? p.priceCup : ''; $('prod-stock').value = p ? p.stock : '';
  $('prod-desc').value = p ? (p.description || '') : '';
  $('prod-cat').innerHTML = CATS.map(c => '<option ' + (p && p.category === c ? 'selected' : '') + '>' + c + '</option>').join('');
  editPhotos = p ? [...(p.photos || [])] : [];
  drawProdThumbs();
  $('prodModal').classList.add('open');
}
function drawProdThumbs() {
  $('prodThumbs').innerHTML = editPhotos.map((ph, i) => '<img src="' + ph + '" data-i="' + i + '" class="' + (i === 0 ? 'sel' : '') + '" title="Toca para quitar (la primera es la portada)">').join('');
  $('prodThumbs').querySelectorAll('img').forEach(im => im.onclick = () => { editPhotos.splice(+im.dataset.i, 1); drawProdThumbs(); });
}

// ---- wiring ----
$('themeBtn').onclick = () => setTheme((localStorage.getItem('js_theme') || 'light') === 'dark' ? 'light' : 'dark');
$('modeWhite').onclick = () => setTheme('light'); $('modeDark').onclick = () => setTheme('dark');
$('modeWhite2').onclick = () => setTheme('light'); $('modeDark2').onclick = () => setTheme('dark');
$('tabLogin').onclick = () => setRegMode(false); $('tabReg').onclick = () => setRegMode(true);
$('authBtn').onclick = doAuth;
$('auth-pass').addEventListener('keydown', e => { if (e.key === 'Enter') doAuth(); });
$('storeName').onclick = ownerTap;
$('cartBtn').onclick = () => { if (!meUser) { showView('auth'); return; } showView('cart'); };
$('bottomView').onclick = () => { if (meUser) showView('cart'); else showView('auth'); };
$('userChip').onclick = () => showView('profile');
$('search').addEventListener('input', e => { curSearch = e.target.value.trim().toLowerCase(); renderStore(); });
$('sendOrder').onclick = sendOrder;
$('logoutBtn').onclick = logout;
$('btnPhoto').onclick = () => $('filePhoto').click();
$('filePhoto').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  downscale(f, async url => {
    if (!url) { alert('No se pudo leer esa foto. Prueba con otra.'); return; }
    try { const d = await api('/api/me', { method: 'PUT', body: { photo: url } }); meUser = d.user; renderProfile(); renderHeader(); }
    catch (err) { alert(err.message); }
  });
  e.target.value = '';
});
$('saveProfile').onclick = async () => {
  if (!meUser) return;
  const ph = normPhone($('prof-phone').value);
  if ($('prof-phone').value && !isPhone(ph)) { $('profMsg').textContent = 'El teléfono debe tener 8 dígitos.'; return; }
  try {
    const d = await api('/api/me', { method: 'PUT', body: { name: $('prof-name').value.trim(), email: $('prof-email').value.trim(), phone: ph, province: $('prof-province').value, address: $('prof-address').value.trim() } });
    meUser = d.user; $('profMsg').textContent = '✅ Datos guardados.'; renderHeader();
  } catch (err) { $('profMsg').textContent = err.message; }
};
$('vClose').onclick = () => $('viewer').classList.remove('open');
$('vPrev').onclick = () => { vIdx = (vIdx - 1 + viewer.photos.length) % viewer.photos.length; drawViewer(); };
$('vNext').onclick = () => { vIdx = (vIdx + 1) % viewer.photos.length; drawViewer(); };
$('vAdd').onclick = () => { if (viewer) { addToCart(viewer.id); $('viewer').classList.remove('open'); } };
document.addEventListener('keydown', e => { if (!$('viewer').classList.contains('open') || !viewer) return; if (e.key === 'ArrowRight') $('vNext').click(); if (e.key === 'ArrowLeft') $('vPrev').click(); if (e.key === 'Escape') $('viewer').classList.remove('open'); });
$('pinCancel').onclick = () => $('pinModal').classList.remove('open');
$('pinBtn').onclick = async () => {
  try {
    const d = await api('/api/owner/verify', { method: 'POST', body: { pin: $('pinInput').value.trim() } });
    OWNER_TOKEN = d.token; localStorage.setItem('js_owner', OWNER_TOKEN);
    $('pinModal').classList.remove('open'); showView('owner');
  } catch (e) { $('pinMsg').textContent = e.message; }
};
$('ownerExit').onclick = () => showView('store');
document.querySelectorAll('.otab').forEach(b => b.onclick = () => {
  document.querySelectorAll('.otab').forEach(x => x.classList.remove('on')); b.classList.add('on');
  ['products', 'orders', 'clients', 'cobros'].forEach(t => $('otab-' + t).classList.toggle('hidden', t !== b.dataset.tab));
});
$('btnNewProduct').onclick = () => openProdForm(null);
$('prodCancel').onclick = () => $('prodModal').classList.remove('open');
$('btnProdPhotos').onclick = () => $('fileProdPhotos').click();
$('fileProdPhotos').addEventListener('change', e => {
  const files = [...e.target.files].slice(0, 8 - editPhotos.length);
  if (!files.length) { alert('Ya tienes 8 fotos en este producto.'); e.target.value = ''; return; }
  let i = 0;
  const next = () => { if (i >= files.length) { drawProdThumbs(); return; } downscale(files[i++], url => { if (url) editPhotos.push(url); next(); }); };
  next(); e.target.value = '';
});
$('saveProd').onclick = async () => {
  const name = $('prod-name').value.trim(), priceCup = Number($('prod-price').value), stock = Number($('prod-stock').value);
  if (name.length < 2 || !(priceCup > 0) || isNaN(stock)) { alert('Revisa nombre, precio y stock.'); return; }
  const id = $('prod-id').value;
  const payload = { name, priceCup, stock, category: $('prod-cat').value, description: $('prod-desc').value.trim(), photos: editPhotos };
  try {
    if (id) await api('/api/owner/products/' + id, { method: 'PUT', owner: true, body: payload });
    else await api('/api/owner/products', { method: 'POST', owner: true, body: payload });
    $('prodModal').classList.remove('open'); await refreshProducts(); renderOwner(); renderStore();
  } catch (err) { alert(err.message); }
};
$('saveCobros').onclick = async () => {
  try {
    await api('/api/owner/settings', { method: 'PUT', owner: true, body: { transfermovil: $('cob-tm').value.trim(), zelle: $('cob-zelle').value.trim(), efectivo: $('cob-ef').value.trim() } });
    const d = await api('/api/settings'); SETTINGS = d.settings;
    $('cobMsg').textContent = '✅ Datos de cobro guardados. Eso es lo que verá el cliente al pagar.';
  } catch (err) { $('cobMsg').textContent = err.message; }
};
$('savePin').onclick = async () => {
  try {
    await api('/api/owner/pin', { method: 'PUT', owner: true, body: { currentPin: $('pin-cur').value.trim(), newPin: $('pin-new').value.trim() } });
    $('pinChangeMsg').textContent = '✅ Clave cambiada. Usa la nueva la próxima vez.';
    $('pin-cur').value = ''; $('pin-new').value = '';
  } catch (err) { $('pinChangeMsg').textContent = err.message; }
};

// ---- init ----
(async () => {
  applyTheme();
  try {
    const d = await api('/api/settings');
    SETTINGS = d.settings; PAYMENTS = d.payments; CATS = d.categories; PROV = d.provinces;
  } catch (e) { console.error('No se pudo cargar la configuración', e); }
  try { await refreshProducts(); } catch (e) { console.error(e); }
  if (TOKEN) {
    try { const d = await api('/api/me'); meUser = d.user; } catch (e) { TOKEN = ''; localStorage.removeItem('js_token'); }
  }
  renderHeader();
  if (meUser) showView('store', false); else showView('auth', false);
  bgTick();
})();
