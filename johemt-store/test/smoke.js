// Smoke test for Johemt Store (JSON backend). Run: npm test
// Requires the server running on http://127.0.0.1:3000 with OWNER_PIN set.
const BASE = process.env.BASE_URL || 'http://127.0.0.1:3000';
let failures = 0;
async function check(name, cond, extra) {
  console.log((cond ? 'PASS' : 'FAIL') + ' - ' + name + (extra ? ' | ' + extra : ''));
  if (!cond) failures++;
}
async function api(path, opts = {}) {
  const r = await fetch(BASE + path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.token ? { Authorization: 'Bearer ' + opts.token } : {}), ...(opts.owner ? { Authorization: 'Bearer ' + opts.owner } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
(async () => {
  const health = await api('/api/health');
  check('health', health.status === 200 && health.data.ok, JSON.stringify(health.data));

  const prods = await api('/api/products');
  check('seeded products = 2, only real ones', prods.data.products?.length === 2, JSON.stringify(prods.data.products?.map(p => [p.name, p.priceCup, p.stock])));
  const olla = prods.data.products?.find(p => p.name.includes('Olla'));
  check('olla 30000 CUP stock 1, photo /img/olla.jpg', olla && olla.priceCup === 30000 && olla.stock === 1 && olla.photos?.includes('/img/olla.jpg'));
  const linterna = prods.data.products?.find(p => p.name === 'Linterna');
  check('linterna 8000 CUP stock 4', linterna && linterna.priceCup === 8000 && linterna.stock === 4);

  // login gate: orders without session must fail
  const noAuth = await api('/api/orders', { method: 'POST', body: { items: [], payment: 'efectivo', phone: '51234567', address: 'Calle 1' } });
  check('order without login rejected (401)', noAuth.status === 401);

  const reg = await api('/api/auth/register', { method: 'POST', body: { id: 'cliente@prueba.cu', password: 'clave1234', name: 'Cliente Prueba' } });
  check('register customer', reg.status === 200 && !!reg.data.token, JSON.stringify(reg.data).slice(0, 120));
  const token = reg.data.token;

  const badLogin = await api('/api/auth/login', { method: 'POST', body: { id: 'cliente@prueba.cu', password: 'malaclave' } });
  check('wrong password rejected', badLogin.status === 401);

  const order = await api('/api/orders', { method: 'POST', token, body: { items: [{ productId: olla.id, qty: 1 }], payment: 'transfermovil', phone: '51234567', address: 'Calle Falsa 123, La Habana' } });
  check('create order (olla, Transfermóvil)', order.status === 200 && order.data.order?.total === 30000, JSON.stringify(order.data).slice(0, 200));

  const after = await api('/api/products');
  const ollaAfter = after.data.products?.find(p => p.name.includes('Olla'));
  check('stock decremented: olla 1 -> 0', ollaAfter && ollaAfter.stock === 0);

  const myOrders = await api('/api/my-orders', { token });
  check('my orders lists the order', myOrders.data.orders?.length === 1 && myOrders.data.orders[0].status === 'Pendiente');

  const ownerBad = await api('/api/owner/verify', { method: 'POST', body: { pin: '0000' } });
  check('wrong owner PIN rejected', ownerBad.status === 401);

  const owner = await api('/api/owner/verify', { method: 'POST', body: { pin: process.env.OWNER_PIN || '' } });
  check('owner PIN accepted', owner.status === 200 && !!owner.data.token, JSON.stringify(owner.data).slice(0, 80));
  const ot = owner.data.token;

  const orders = await api('/api/owner/orders', { owner: ot });
  check('owner sees 1 order', orders.data.orders?.length === 1);
  const oid = orders.data.orders?.[0]?.id;
  const st = await api(`/api/owner/orders/${oid}/status`, { method: 'PUT', owner: ot, body: { status: 'Confirmado' } });
  check('owner changes order status', st.status === 200 && st.data.order?.status === 'Confirmado');

  const customers = await api('/api/owner/customers', { owner: ot });
  check('owner sees customer with total spent 30000', customers.data.customers?.[0]?.totalSpent === 30000);

  const settings = await api('/api/owner/settings', { method: 'PUT', owner: ot, body: { transfermovil: 'TM prueba 5555-1234' } });
  check('owner updates Cobros settings', settings.status === 200);
  const pub = await api('/api/settings');
  check('public settings show new Transfermóvil text', pub.data.settings?.transfermovil === 'TM prueba 5555-1234');

  const created = await api('/api/owner/products', { method: 'POST', owner: ot, body: { name: 'Producto Temporal', priceCup: 100, stock: 5, category: 'Otros', description: 'solo prueba', emoji: '📦', photos: [] } });
  check('owner creates product', created.status === 200 && !!created.data.product?.id);
  const pid = created.data.product?.id;
  const deleted = await api(`/api/owner/products/${pid}`, { method: 'DELETE', owner: ot });
  check('owner deletes product', deleted.status === 200);

  console.log(failures === 0 ? '\nALL SMOKE TESTS PASSED' : `\n${failures} FAILURES`);
  process.exit(failures === 0 ? 0 : 1);
})().catch(e => { console.error('smoke test crashed:', e); process.exit(2); });
