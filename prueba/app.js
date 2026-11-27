/* Facturá Fácil — página web del estudio (versión de prueba).
   La usa el personal del estudio: administra la lista de clientes (alta, edición, baja, reactivación y
   eliminación) y emite las facturas a nombre de cada cliente. Cada cliente tiene las facturas que le
   corresponden según su condición frente al IVA: Responsable Inscripto (o autónomo) → A y B;
   Monotributista o Exento → C.
   Las respuestas las da simulador.js (no hay servidor ni conexión con ARCA). */
const $ = s => document.querySelector(s);
const $$ = s => document.querySelectorAll(s);
const fmt = n => '$ ' + Number(n || 0).toLocaleString('es-AR', {minimumFractionDigits: 0, maximumFractionDigits: 2});
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fechaAR = f => f ? f.slice(0, 10).split('-').reverse().join('/') : '';
const fmtCuit = c => (c && c.length === 11) ? `${c.slice(0, 2)}-${c.slice(2, 10)}-${c.slice(10)}` : (c || '');
const pctTxt = p => String(p).replace('.', ',') + '%';
const r2 = x => Math.round(x * 100) / 100;
const HINTS = {
  'Contado': 'Efectivo.',
  'Transferencia Bancaria': 'Transferencia, DEBIN o pago con CBU/CVU.',
  'Otros medios de pago electrónico': 'QR, Mercado Pago, Ualá, billeteras virtuales, tarjetas prepagas o eCheq.',
  'Tiquet': 'Tickets o vales de alimentación.',
};
const CONCEPTOS_RAPIDOS = ['Honorarios profesionales', 'Servicios prestados', 'Venta de productos'];
const ESTADOS = {autorizada: 'Autorizada', pendiente: 'Pendiente', rechazada: 'Rechazada'};
const COND_CORTA = {'IVA Responsable Inscripto': 'Responsable Inscripto', 'Responsable Monotributo': 'Monotributo', 'IVA Sujeto Exento': 'Exento'};
const TIPO_HINT = {
  A: 'Para receptores Responsables Inscriptos o Monotributistas. Se carga el importe sin IVA y el IVA se suma aparte.',
  B: 'Para consumidores finales, exentos y no categorizados. Se carga el precio final, con el IVA incluido. ¿El receptor es Responsable Inscripto o Monotributista? Elegí Factura A.',
};
const letrasTxt = (tipos, une) => 'Factura ' + tipos.map(t => t.letra).join(une);

let token = null, me = null, params = null, clientes = [], facturasCache = [], ultimaFactura = null, receptores = [];
let recienEmitida = false, editId = null;
try { token = localStorage.getItem('ff_token'); } catch (e) {}

async function api(path, opts = {}) {
  const r = await Simulador.fetch('/api' + path, { // en la versión real: fetch('/api' + path, ...)
    ...opts,
    headers: {'Content-Type': 'application/json', ...(token ? {Authorization: 'Bearer ' + token} : {}), ...(opts.headers || {})},
  });
  if (r.status === 401 && path !== '/auth/login') { salir(false); throw new Error('Tu sesión venció. Ingresá de nuevo.'); }
  if (!r.ok) {
    let msg = 'Error ' + r.status;
    try { const j = await r.json(); msg = typeof j.detail === 'string' ? j.detail : (j.detail?.[0]?.msg || msg); } catch (e) {}
    throw new Error(msg);
  }
  return opts.raw ? r : r.json();
}

function toast(t) { const e = $('#toast'); e.textContent = t; e.style.display = 'block'; clearTimeout(e._t); e._t = setTimeout(() => e.style.display = 'none', 3500); }

/* ---------- Ventanas emergentes ---------- */
const abrir = id => $('#' + id).classList.add('on');
const cerrar = s => s && s.classList.remove('on');
const cerrarSheets = () => $$('.sheet').forEach(cerrar);
document.addEventListener('click', e => {
  const g = e.target.closest('[data-go]'); if (g) { e.preventDefault(); go(g.dataset.go); return; }
  const sh = e.target.closest('[data-sheet]'); if (sh) { e.preventDefault(); cerrarSheets(); abrir(sh.dataset.sheet); return; }
  const c = e.target.closest('[data-close]'); if (c) { cerrar(c.closest('.sheet')); return; }
  if (e.target.classList.contains('sheet')) { cerrar(e.target); return; } // clic en el fondo oscuro
  const r = e.target.closest('[data-fac]'); if (r) abrirFactura(r.dataset.fac);
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') $$('.sheet.on').forEach(cerrar); });

/* ---------- Navegación (funciona el botón Atrás del navegador) ---------- */
function go(ruta) { if (location.hash.slice(1) === ruta) render(); else location.hash = ruta; }
window.addEventListener('hashchange', render);

function mostrar(vista) {
  $$('.vista').forEach(s => { s.hidden = s.id !== 'v-' + vista; });
  const marcada = vista === 'factura' ? 'facturas' : vista;
  $$('[data-nav]').forEach(a => a.classList.toggle('on', a.dataset.nav === marcada));
  window.scrollTo(0, 0);
}

function render() {
  const [vista, arg] = location.hash.slice(1).split('/');
  cerrarSheets();
  $('#nav').hidden = !me;
  $('#usuario').hidden = !me;
  if (!me) return mostrar('login');
  if (vista === 'clientes') { mostrar('clientes'); cargarClientes(); }
  else if (vista === 'nueva') { mostrar('nueva'); prepararNueva(arg); }
  else if (vista === 'facturas') { mostrar('facturas'); cargarFacturas(arg); }
  else if (vista === 'factura') verFactura(arg);
  else {
    if (vista !== 'home') history.replaceState(null, '', '#home');
    mostrar('home'); cargarHome();
  }
}

/* ---------- Sesión ---------- */
$('#fLogin').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    const r = await api('/auth/login', {method: 'POST', body: JSON.stringify({usuario: $('#lUsr').value, password: $('#lPw').value})});
    token = r.token; try { localStorage.setItem('ff_token', token); } catch (e) {}
    $('#lPw').value = '';
    await entrar();
  } catch (err) { toast(err.message); }
});
$('#entrarDemo').onclick = () => { $('#lUsr').value = 'estudio'; $('#lPw').value = 'estudio123'; $('#fLogin button[type=submit]').click(); };

async function entrar() {
  me = await api('/me');
  $('#uNombre').textContent = me.nombre;
  $('#cuentaTxt').innerHTML = `<b style="color:var(--ink)">${esc(me.nombre)}</b><br>Usuario: ${esc(me.usuario)}`;
  const ruta = location.hash.slice(1);
  if (!ruta || ruta === 'login') go('home'); else render();
}

function salir(aviso = true) {
  token = null; me = null; try { localStorage.removeItem('ff_token'); } catch (e) {}
  cerrarSheets(); go('login'); if (aviso) toast('Sesión cerrada');
}
$('#btnSalir').onclick = () => salir();
$('#btnReiniciar').onclick = () => {
  if (!confirm('Se borran los clientes y las facturas que cargaste y vuelven los datos de ejemplo. ¿Seguimos?')) return;
  Simulador.reiniciar(); salir(false); toast('Datos de prueba reiniciados');
};

async function traerClientes() { clientes = await api('/clientes'); return clientes; }

/* ---------- Inicio ---------- */
const fila = f => {
  const cls = f.estado === 'autorizada' ? '' : f.estado === 'pendiente' ? 'pend' : 'rech';
  const txt = f.estado === 'autorizada' ? f.letra : f.estado === 'pendiente' ? '…' : '✕';
  return `<div class="row" data-fac="${f.id}"><div class="ic ${cls}">${txt}</div><div class="t"><b>${esc(f.cliente)}</b><small>${fechaAR(f.fecha)} · ${f.tipo_nombre} ${f.numero} · a ${esc(f.receptor)}</small></div><div class="m">${fmt(f.importe_total)}</div></div>`;
};
async function cargarHome() {
  try {
    $('#hNombre').textContent = me.nombre;
    $('#hFecha').textContent = new Date().toLocaleDateString('es-AR', {weekday: 'long', day: 'numeric', month: 'long'});
    await traerClientes();
    const act = clientes.filter(c => c.activo);
    $('#kAct').textContent = act.length;
    $('#kFac').textContent = clientes.reduce((s, c) => s + c.facturas_mes, 0);
    $('#kMes').textContent = fmt(clientes.reduce((s, c) => s + c.facturado_mes, 0));
    const cerca = act.filter(c => (c.pct_tope || 0) >= 75).sort((a, b) => b.pct_tope - a.pct_tope);
    $('#topes').innerHTML = cerca.map(c => `<div class="tope-fila"><span><b>${esc(c.razon_social)}</b><small> · Cat. ${esc(c.categoria)}</small></span>`
      + `<span class="bar"><i class="${c.pct_tope >= 90 ? 'tope' : 'alto'}" style="width:${Math.min(100, c.pct_tope)}%"></i></span><b>${c.pct_tope}%</b></div>`).join('')
      || '<p class="mut chico">Ningún monotributista está cerca del tope (75 % o más).</p>';
    facturasCache = await api('/facturas?limite=100');
    $('#ultimas').innerHTML = facturasCache.slice(0, 6).map(fila).join('') || '<div class="vacio">Todavía no se emitieron facturas</div>';
  } catch (err) { toast(err.message); }
}

/* ---------- Clientes ---------- */
async function cargarClientes() {
  try { await traerClientes(); } catch (err) { toast(err.message); return; }
  pintarClientes();
}
function pintarClientes() {
  const q = $('#buscar').value.toLowerCase().replace(/-/g, ''), est = $('#fEst').value;
  const fs = clientes.filter(c => (!q || c.razon_social.toLowerCase().includes(q) || c.cuit.includes(q))
    && (!est || (est === 'activos' ? c.activo : !c.activo)));
  const vacio = !clientes.length ? 'Todavía no hay clientes cargados' : est === 'baja' ? 'No hay clientes dados de baja' : 'No hay clientes para ese filtro';
  $('#tbCli').innerHTML = fs.map(c => {
    // Facturar y dar de baja si está activo; reactivar si está de baja; eliminar solo si nunca se le facturó
    const acc = c.activo
      ? `<a class="btn chico" href="#nueva/${c.id}">Facturar</a><a class="btn sec chico" href="#facturas/${c.id}">Facturas</a><button class="btn sec chico" type="button" onclick="editar(${c.id})">Editar</button><button class="btn sec chico peligro-sec" type="button" onclick="darBaja(${c.id})">Dar de baja</button>`
      : `<button class="btn chico" type="button" onclick="reactivar(${c.id})">Reactivar</button><a class="btn sec chico" href="#facturas/${c.id}">Facturas</a><button class="btn sec chico" type="button" onclick="editar(${c.id})">Editar</button>`;
    const borrar = c.facturas_emitidas === 0
      ? `<button class="btn sec chico peligro-sec" type="button" onclick="eliminar(${c.id})" title="Se puede porque no tiene facturas">Eliminar</button>` : '';
    const estado = c.activo ? '<span class="estado">Activo</span>' : `<span class="estado baja">De baja${c.baja_en ? ' desde ' + fechaAR(c.baja_en) : ''}</span>`;
    return `<tr class="${c.activo ? '' : 'de-baja'}"><td><b>${esc(c.razon_social)}</b><br><small class="mut">PV ${c.punto_venta} · ${c.facturas_emitidas} ${c.facturas_emitidas === 1 ? 'factura' : 'facturas'}</small>`
      + `<div class="estado-movil">${estado}</div></td>` // en celular el estado va acá, debajo del nombre
      + `<td style="white-space:nowrap">${fmtCuit(c.cuit)}</td>`
      + `<td>${esc(COND_CORTA[c.condicion_iva] || c.condicion_iva)}<span class="letras" title="Facturas que se le pueden hacer">${c.letras.join(' y ')}</span>${c.categoria ? `<br><small class="mut">Categoría ${esc(c.categoria)}</small>` : ''}</td>`
      + `<td class="num col-detalle">${fmt(c.facturado_12m)}${c.pct_tope != null ? `<br><small class="mut">${c.pct_tope}% del tope</small>` : ''}</td>`
      + `<td>${estado}</td>`
      + `<td><div class="acciones-cli">${acc}${borrar}</div></td></tr>`;
  }).join('') || `<tr class="vacio"><td colspan="6">${vacio}</td></tr>`;
}
$('#buscar').oninput = pintarClientes;
$('#fEst').onchange = pintarClientes;

// Alta y edición. Categoría y tope solo aplican al monotributo
function camposCondicion() { const mono = $('#cCond').value === 'Responsable Monotributo'; $$('.solo-mono').forEach(d => d.hidden = !mono); }
$('#cCond').onchange = camposCondicion;
$('#nuevoCli').onclick = () => {
  editId = null; $('#fCli').reset(); $('#cCuit').disabled = false;
  $('#mCliTit').textContent = 'Alta de cliente'; camposCondicion(); abrir('mCli'); $('#cCuit').focus();
};
window.editar = id => {
  const c = clientes.find(x => x.id === id), f = $('#fCli');
  editId = id; f.reset();
  for (const el of f.elements) if (el.name && c[el.name] != null) el.value = c[el.name];
  $('#cCuit').value = fmtCuit(c.cuit); $('#cCuit').disabled = true;
  $('#mCliTit').textContent = 'Editar ' + c.razon_social; camposCondicion(); abrir('mCli');
};
$('#fCli').addEventListener('submit', async e => {
  e.preventDefault();
  const d = {};
  for (const el of e.target.elements) {
    if (!el.name || el.disabled) continue;
    let v = el.value;
    if (el.name === 'punto_venta' || el.name === 'concepto') v = parseInt(v, 10);
    else if (el.name === 'tope_anual') v = parseFloat(v || 0);
    else if (el.name === 'inicio_actividades' && !v) v = null;
    d[el.name] = v;
  }
  try {
    if (editId) { await api('/clientes/' + editId, {method: 'PATCH', body: JSON.stringify(d)}); toast('Cliente actualizado'); }
    else { const c = await api('/clientes', {method: 'POST', body: JSON.stringify(d)}); toast(`Se dio de alta a ${c.razon_social} (${letrasTxt(c.tipos_cbte, ' y ')})`); }
    cerrar($('#mCli'));
    cargarClientes();
  } catch (err) { toast(err.message); }
});

// Baja: no se le puede facturar, pero sus facturas se conservan. Se puede reactivar.
window.darBaja = async id => {
  const c = clientes.find(x => x.id === id);
  if (!confirm(`¿Dar de baja a ${c.razon_social}?\n\n• No se le van a poder hacer facturas.\n• Sus facturas quedan guardadas.\n• Se puede reactivar cuando quieras.\n\nOjo: la autorización en ARCA sigue vigente. Si deja el estudio, tiene que revocar la delegación de "Facturación Electrónica".`)) return;
  try { await api(`/clientes/${id}/baja`, {method: 'POST'}); toast('Se dio de baja a ' + c.razon_social); cargarClientes(); } catch (err) { toast(err.message); }
};
window.reactivar = async id => {
  const c = clientes.find(x => x.id === id);
  if (!confirm(`¿Reactivar a ${c.razon_social}?\n\nSe le van a poder volver a hacer facturas.`)) return;
  try { await api(`/clientes/${id}/alta`, {method: 'POST'}); toast('Se reactivó a ' + c.razon_social); cargarClientes(); } catch (err) { toast(err.message); }
};
// Eliminar: solo clientes sin facturas (por ejemplo, cargados por error)
window.eliminar = async id => {
  const c = clientes.find(x => x.id === id);
  if (!confirm(`¿Eliminar definitivamente a ${c.razon_social} (CUIT ${fmtCuit(c.cuit)})?\n\nNo tiene facturas, así que se borra por completo. No se puede deshacer.`)) return;
  try { await api(`/clientes/${id}`, {method: 'DELETE'}); toast('Se eliminó a ' + c.razon_social); cargarClientes(); } catch (err) { toast(err.message); }
};

/* ---------- Facturas ---------- */
const filaTabla = f => `<tr data-fac="${f.id}"><td style="white-space:nowrap">${fechaAR(f.fecha)}</td><td>${esc(f.cliente)}</td><td style="white-space:nowrap">${f.letra} ${f.numero}</td>`
  + `<td class="col-detalle">${esc(f.receptor)}<br><small class="mut">${esc(f.detalle)}</small></td><td><span class="estado ${f.estado}">${ESTADOS[f.estado] || esc(f.estado)}</span></td><td class="num">${fmt(f.importe_total)}</td></tr>`;
async function cargarFacturas(cid) {
  try {
    await traerClientes();
    $('#fCliFac').innerHTML = '<option value="">Todos los clientes</option>' + clientes.map(c => `<option value="${c.id}">${esc(c.razon_social)}</option>`).join('');
    $('#fCliFac').value = cid || '';
    facturasCache = await api('/facturas?limite=1000' + (cid ? '&cliente_id=' + cid : ''));
  } catch (err) { toast(err.message); }
  $('#todas').innerHTML = facturasCache.map(filaTabla).join('') || '<tr class="vacio"><td colspan="6">No hay facturas</td></tr>';
  const aut = facturasCache.filter(f => f.estado === 'autorizada'), n = facturasCache.length;
  $('#tResumen').textContent = n ? `${n} ${n === 1 ? 'factura' : 'facturas'} · ${fmt(aut.reduce((s, f) => s + f.importe_total, 0))} facturado` : '';
}
$('#fCliFac').onchange = () => go('facturas' + ($('#fCliFac').value ? '/' + $('#fCliFac').value : ''));
function abrirFactura(id) {
  const f = facturasCache.find(x => String(x.id) === String(id));
  if (!f) return;
  if (f.estado === 'autorizada') go('factura/' + f.id);
  else toast(f.estado === 'pendiente' ? 'Pendiente: se está verificando con ARCA' : 'Rechazada: ' + (f.observaciones || ''));
}

/* ---------- Nueva factura ---------- */
let modo = 'cf', tipo = null, cli = null; // cli = cliente elegido; tipo = código de ARCA (1 = A, 6 = B, 11 = C)
const letra = () => ((cli && cli.tipos_cbte.find(t => t.id === tipo)) || {letra: 'C'}).letra;

function ponerModo(v) {
  modo = v;
  $$('#segCli button').forEach(x => x.classList.toggle('on', x.dataset.v === v));
  $('#docBox').hidden = modo !== 'doc';
}
$$('#segCli button').forEach(b => b.onclick = () => ponerModo(b.dataset.v));

// Al elegir el cliente aparecen las facturas que le corresponden y sus receptores frecuentes
async function elegirCliente(id) {
  cli = clientes.find(c => c.id === +id && c.activo) || null;
  $('#formFactura').hidden = !cli;
  $('#nLetra').hidden = !cli;
  if (!cli) { $('#cliInfo').textContent = 'Elegí el cliente: según su condición frente al IVA aparecen las facturas que le corresponden.'; return; }
  $('#cliInfo').innerHTML = `CUIT ${fmtCuit(cli.cuit)} · ${esc(COND_CORTA[cli.condicion_iva] || cli.condicion_iva)} · Punto de venta ${cli.punto_venta} · <b>Emite ${letrasTxt(cli.tipos_cbte, ' y ')}</b>`
    + (cli.pct_tope != null && cli.pct_tope >= 80 ? ` · <span class="ph">${cli.pct_tope}% del tope de su categoría</span>` : '');
  $('#segTipo').innerHTML = cli.tipos_cbte.map(t => `<button type="button" data-t="${t.id}">${esc(t.nombre)}</button>`).join('');
  $('#segTipo').classList.toggle('unico', cli.tipos_cbte.length === 1);
  $$('#segTipo button').forEach(b => b.onclick = () => aplicarTipo(+b.dataset.t));
  aplicarTipo((cli.tipos_cbte.find(t => t.letra === 'B') || cli.tipos_cbte[0]).id);
  ponerModo('cf');
  $('#docNro').value = ''; $('#recNombre').value = '';
  try {
    receptores = await api(`/clientes/${cli.id}/receptores`);
    $('#frecuentes').innerHTML = receptores.slice(0, 8).map(r => `<span class="chip" data-r="${r.id}">${esc(r.nombre)}</span>`).join('');
    $$('#frecuentes .chip').forEach(c => c.onclick = () => elegirReceptor(c));
  } catch (err) { toast(err.message); }
}
$('#selCli').onchange = () => elegirCliente($('#selCli').value);

// Receptor frecuente: si el cliente es Responsable Inscripto, la letra la define el receptor
function elegirReceptor(chip) {
  const r = receptores.find(x => x.id == chip.dataset.r);
  if (cli.tipos_cbte.length > 1) {
    const L = params.condiciones_por_letra.A.includes(r.condicion_iva_receptor_id) ? 'A' : 'B';
    const t = cli.tipos_cbte.find(x => x.letra === L);
    if (t && t.id !== tipo) { aplicarTipo(t.id); toast(`A ${r.nombre} le corresponde Factura ${L}`); }
  }
  ponerModo('doc');
  $$('#frecuentes .chip').forEach(x => x.classList.toggle('on', x === chip));
  $('#docTipo').value = r.doc_tipo; $('#docNro').value = r.doc_nro; $('#recNombre').value = r.nombre; $('#condIva').value = r.condicion_iva_receptor_id;
}

// Al elegir la letra se acomoda el formulario: a quién se le puede facturar y cómo se carga el importe
function aplicarTipo(id) {
  tipo = id;
  const L = letra(), esA = L === 'A';
  $$('#segTipo button').forEach(b => b.classList.toggle('on', +b.dataset.t === id));
  $('#nLetra').textContent = L;
  $('#tipoHint').textContent = L !== 'C' ? TIPO_HINT[L]
    : cli.condicion_iva === 'IVA Sujeto Exento' ? 'Por ser exento, este cliente emite siempre Factura C, sin IVA.'
    : 'Por ser monotributista, este cliente emite siempre Factura C, sin IVA.';
  // La Factura A siempre va con el CUIT del receptor
  $('#lblCli').hidden = $('#segCli').hidden = esA;
  if (esA) { ponerModo('doc'); $('#docTipo').value = '80'; }
  $('#docTipo').disabled = esA;
  // Condiciones del receptor que admite esta letra
  const permitidas = params.condiciones_por_letra[L], actual = +$('#condIva').value;
  $('#condIva').innerHTML = params.condiciones_iva_receptor.filter(c => permitidas.includes(c.id))
    .map(c => `<option value="${c.id}">${esc(c.nombre)}</option>`).join('');
  $('#condIva').value = String(permitidas.includes(actual) ? actual : L === 'B' ? 5 : 1);
  // Importe: en la A sin IVA, en la B con IVA incluido, en la C sin IVA
  $('#lblImporte').textContent = esA ? 'Importe sin IVA' : L === 'B' ? 'Precio final (IVA incluido)' : 'Importe';
  $('#alicBox').hidden = L === 'C';
  $('#filaImp').classList.toggle('sin-iva', L === 'C');
  calcular();
}

// Muestra cómo queda el total con el IVA (A y B)
function calcular() {
  const c = $('#calc');
  if (!cli || !params) { c.hidden = true; return; }
  const L = letra(), v = parseFloat(($('#importe').value || '0').replace(',', '.')) || 0;
  if (L === 'C' || !v) { c.hidden = true; return; }
  const a = params.alicuotas_iva.find(x => x.id === +$('#alicuota').value), p = a.pct / 100;
  if (L === 'A') {
    const neto = r2(v), iva = r2(neto * p);
    c.innerHTML = `Sin IVA ${fmt(neto)} + IVA ${pctTxt(a.pct)} ${fmt(iva)} = <b>Total ${fmt(r2(neto + iva))}</b>`;
  } else {
    const total = r2(v), neto = r2(total / (1 + p));
    c.innerHTML = `<b>Total ${fmt(total)}</b> · incluye IVA ${pctTxt(a.pct)} de ${fmt(r2(total - neto))}`;
  }
  c.hidden = false;
}

$('#conceptos').innerHTML = CONCEPTOS_RAPIDOS.map(n => `<span class="chip">${n}</span>`).join('');
$$('#conceptos .chip').forEach(c => c.onclick = () => $('#detalle').value = c.textContent);
$('#pago').addEventListener('change', () => $('#pagoHint').textContent = HINTS[$('#pago').value] || '');
$('#docTipo').addEventListener('change', () => { if ($('#docTipo').value === '96') $('#condIva').value = '5'; });
$('#importe').addEventListener('input', e => { e.target.value = e.target.value.replace(/[^\d,]/g, '').replace(/,(?=.*,)/g, ''); calcular(); });
$('#alicuota').addEventListener('change', calcular);

async function prepararNueva(cid) {
  try {
    params = params || await api('/parametros');
    if (!$('#pago').options.length) {
      $('#pago').innerHTML = params.condiciones_venta.map(c => `<option>${esc(c)}</option>`).join('');
      $('#alicuota').innerHTML = params.alicuotas_iva.map(a => `<option value="${a.id}">${pctTxt(a.pct)}</option>`).join('');
      $('#pagoHint').textContent = HINTS[$('#pago').value] || '';
    }
    await traerClientes();
    const act = clientes.filter(c => c.activo);
    $('#selCli').innerHTML = '<option value="">Elegí un cliente…</option>'
      + act.map(c => `<option value="${c.id}">${esc(c.razon_social)} · ${fmtCuit(c.cuit)} · ${letrasTxt(c.tipos_cbte, ' y ')}</option>`).join('');
    const pedido = cid && act.some(c => c.id === +cid) ? cid : (cli && act.some(c => c.id === cli.id) ? cli.id : '');
    if (cid && !act.some(c => c.id === +cid)) toast('Ese cliente está dado de baja: reactivalo para poder facturarle');
    $('#selCli').value = String(pedido);
    await elegirCliente(pedido);
    (pedido ? $('#detalle') : $('#selCli')).focus();
  } catch (err) { toast(err.message); }
}

$('#btnEmitir').onclick = async () => {
  if (!cli) return toast('Elegí el cliente');
  const importe = parseFloat(($('#importe').value || '0').replace(',', '.'));
  if (!importe) return toast('Ingresá un importe');
  if (!$('#detalle').value.trim()) return toast('Completá el concepto');
  const L = letra();
  const body = {tipo_cbte: tipo, detalle: $('#detalle').value.trim(), condicion_venta: $('#pago').value};
  body[L === 'A' ? 'importe_neto' : 'importe_total'] = importe;
  if (L !== 'C') body.alicuota_id = +$('#alicuota').value;
  if (modo === 'doc') {
    Object.assign(body, {doc_tipo: +$('#docTipo').value, doc_nro: $('#docNro').value.replace(/\D/g, ''),
      receptor_nombre: $('#recNombre').value.trim(), condicion_iva_receptor_id: +$('#condIva').value});
    if (!body.doc_nro || !body.receptor_nombre) return toast('Completá el documento y el nombre del receptor');
  }
  const Ld = $('#load'); Ld.style.display = 'flex'; $('#loadTxt').textContent = 'Conectando con ARCA…';
  const t = setTimeout(() => $('#loadTxt').textContent = 'Obteniendo CAE…', 900);
  $('#btnEmitir').disabled = true;
  try {
    const f = await api(`/clientes/${cli.id}/facturas`, {method: 'POST', body: JSON.stringify(body)});
    ultimaFactura = f;
    $('#importe').value = ''; $('#docNro').value = ''; $('#recNombre').value = ''; calcular();
    $$('#frecuentes .chip').forEach(x => x.classList.remove('on'));
    recienEmitida = true;
    go('factura/' + f.id);
  } catch (err) { toast(err.message); }
  finally { clearTimeout(t); Ld.style.display = 'none'; $('#btnEmitir').disabled = false; }
};

/* ---------- Ver factura ---------- */
async function verFactura(id) {
  let f = ultimaFactura && String(ultimaFactura.id) === id ? ultimaFactura : facturasCache.find(x => String(x.id) === id);
  if (!f) {
    try { facturasCache = await api('/facturas?limite=1000'); } catch (err) { toast(err.message); }
    f = facturasCache.find(x => String(x.id) === id);
  }
  if (!f || f.estado !== 'autorizada') { toast('No encontramos esa factura'); go('facturas'); return; }
  mostrarFactura(f);
  $('#okBox').hidden = !recienEmitida;
  $('#fTitulo').hidden = recienEmitida;
  $('#fTitulo').textContent = f.tipo_nombre + ' ' + f.numero;
  $('#btnOtra').href = '#nueva/' + f.cliente_id;
  recienEmitida = false;
  mostrar('factura');
}

function mostrarFactura(f) {
  ultimaFactura = f;
  const vto = f.cae_vto ? f.cae_vto.split('-').reverse().join('/') : '';
  const linea = (k, v) => `<div class="r"><span>${k}</span><b>${v}</b></div>`;
  $('#inv').innerHTML = `
    <div class="hd"><div><b>${esc(f.cliente)}</b><br><span class="mut">CUIT ${esc(fmtCuit(f.cuit))} · ${esc(COND_CORTA[f.emisor_condicion] || '')}</span></div><div class="lt">${f.letra}</div></div>`
    + linea('Comprobante', f.numero)
    + linea('Fecha', fechaAR(f.fecha))
    + linea('Receptor', esc(f.receptor))
    + (f.letra === 'A' ? linea('Condición frente al IVA', esc(f.condicion_iva_receptor)) : '')
    + linea('Concepto', esc(f.detalle))
    + linea('Cond. de venta', esc(f.condicion_venta))
    + (f.letra === 'A' ? linea('Importe sin IVA', fmt(f.importe_neto)) + linea('IVA ' + pctTxt(f.alicuota), fmt(f.importe_iva)) : '')
    + `<div class="tot"><span>Total</span><span>${fmt(f.importe_total)}</span></div>`
    + (f.letra === 'B' ? `<div class="iva-cont">Régimen de Transparencia Fiscal al Consumidor (Ley 27.743) · IVA contenido: <b>${fmt(f.importe_iva)}</b></div>` : '')
    + `<div class="cae">CAE <b>${f.cae}</b> · Vto. ${vto}${f.entorno !== 'produccion' ? '<br><span class="ph">Entorno de ' + f.entorno + ': sin validez fiscal</span>' : ''}</div>`;
}

async function pdfBlob(f) {
  const r = await api(`/facturas/${f.id}/pdf`, {raw: true});
  return new File([await r.blob()], `${f.cuit}_Factura_${f.letra}_${f.numero}.pdf`, {type: 'application/pdf'});
}
$('#btnVerPdf').onclick = async () => {
  try { const file = await pdfBlob(ultimaFactura); const url = URL.createObjectURL(file); const a = document.createElement('a'); a.href = url; a.download = file.name; a.target = '_blank'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60000); }
  catch (err) { toast(err.message); }
};
$('#btnCompartir').onclick = async () => {
  try {
    const file = await pdfBlob(ultimaFactura);
    if (navigator.canShare && navigator.canShare({files: [file]})) {
      await navigator.share({files: [file], title: ultimaFactura.tipo_nombre + ' ' + ultimaFactura.numero});
    } else {
      $('#btnVerPdf').click();
      toast('Este navegador no permite compartir archivos: se descargó el PDF');
    }
  } catch (err) { if (err.name !== 'AbortError') toast(err.message); }
};

/* ---------- Arranque ---------- */
(async () => {
  if (token) { try { await entrar(); return; } catch (e) { /* sesión vencida: se muestra el ingreso */ } }
  render();
})();
