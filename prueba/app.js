/* Facturá Fácil — página web del estudio (versión de prueba).
   Antes de todo pide el código de acceso del estudio (para quien llegue por el link).
   La usa el personal del estudio: entra con el CUIT y la contraseña de un cliente y hace sus facturas.
   En el ingreso, junto a "Agregar cliente", están "Cambiar datos" (también la contraseña) y "Dar de baja":
   piden el CUIT y la contraseña del cliente. La baja borra al cliente si no tiene facturas; si tiene, se
   conservan y no se le puede facturar más. Para reactivarlo, se entra con su CUIT y contraseña.
   Cada cliente tiene las facturas que le corresponden según su condición frente al IVA:
   Responsable Inscripto (o autónomo) → A y B; Monotributista o Exento → C.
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
const COND_CORTA = {'IVA Responsable Inscripto': 'Responsable Inscripto', 'Responsable Monotributo': 'Monotributo', 'IVA Sujeto Exento': 'IVA Exento'};
const TIPO_HINT = {
  A: 'Para receptores Responsables Inscriptos o Monotributistas. Se carga el importe sin IVA y el IVA se suma aparte.',
  B: 'Para consumidores finales, exentos y no categorizados. Se carga el precio final, con el IVA incluido. ¿El receptor es Responsable Inscripto o Monotributista? Elegí Factura A.',
};
const letrasTxt = (tipos, une) => 'Factura ' + tipos.map(t => t.letra).join(une);

let token = null, me = null, params = null, ultimaFactura = null, receptores = [], facturasCache = [];
let recienEmitida = false;
let accion = null, acceso = null; // "Cambiar datos" o "Dar de baja": el CUIT y la contraseña del cliente que se está modificando
try { token = localStorage.getItem('ff_token'); } catch (e) {}

async function api(path, opts = {}) {
  const r = await Simulador.fetch('/api' + path, { // en la versión real: fetch('/api' + path, ...)
    ...opts,
    headers: {'Content-Type': 'application/json', ...(token ? {Authorization: 'Bearer ' + token} : {}), ...(opts.headers || {})},
  });
  // En el ingreso y en los clientes, 401 es CUIT o contraseña mal escritos; en lo demás, que venció la sesión
  const publica = path.startsWith('/auth/') || path.startsWith('/clientes');
  if (r.status === 401 && !publica) { salir(false); throw new Error('La sesión venció. Ingresá de nuevo.'); }
  if (!r.ok) {
    let msg = 'Error ' + r.status;
    try { const j = await r.json(); msg = typeof j.detail === 'string' ? j.detail : (j.detail?.[0]?.msg || msg); } catch (e) {}
    const err = new Error(msg); err.status = r.status; throw err;
  }
  return opts.raw ? r : r.json();
}

function toast(t) { const e = $('#toast'); e.textContent = t; e.style.display = 'block'; clearTimeout(e._t); e._t = setTimeout(() => e.style.display = 'none', 3500); }

/* ---------- Ver la contraseña: botón con un ojo en cada campo de contraseña ---------- */
const OJO = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';
const OJO_TACHADO = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="M3 3l18 18M10.6 5.1A10.4 10.4 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6A17.4 17.4 0 0 0 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
function mostrarClave(input, ver) {
  input.type = ver ? 'text' : 'password';
  const b = input.nextElementSibling;
  b.innerHTML = ver ? OJO_TACHADO : OJO;
  b.setAttribute('aria-label', ver ? 'Ocultar contraseña' : 'Mostrar contraseña');
  b.title = b.getAttribute('aria-label');
  b.setAttribute('aria-pressed', ver);
}
$$('input[type=password]').forEach(input => {
  const caja = document.createElement('div'); caja.className = 'pw';
  input.replaceWith(caja); caja.appendChild(input);
  const b = document.createElement('button'); b.type = 'button'; b.className = 'pw-ver';
  b.addEventListener('mousedown', e => e.preventDefault()); // que no se pierda el cursor del campo
  b.addEventListener('click', () => mostrarClave(input, input.type === 'password'));
  caja.appendChild(b); mostrarClave(input, false);
});
const ocultarClaves = (donde = document) => donde.querySelectorAll('.pw input').forEach(i => mostrarClave(i, false));
document.addEventListener('reset', e => ocultarClaves(e.target), true); // al vaciar un formulario vuelven a quedar ocultas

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
  const marcada = vista === 'factura' ? 'historial' : vista;
  $$('[data-nav]').forEach(a => a.classList.toggle('on', a.dataset.nav === marcada));
  window.scrollTo(0, 0);
}

function render() {
  const [vista, arg] = location.hash.slice(1).split('/');
  cerrarSheets(); ocultarClaves();
  $('#nav').hidden = !me || !accesoOk;
  $('#usuario').hidden = !me || !accesoOk;
  if (!accesoOk) { mostrar('puerta'); $('#pCodigo').focus(); return; }
  if (!me) return mostrar('login');
  if (vista === 'nueva') { mostrar('nueva'); prepararNueva(); }
  else if (vista === 'historial') { mostrar('historial'); cargarHistorial(); }
  else if (vista === 'factura') verFactura(arg);
  else {
    if (vista !== 'home') history.replaceState(null, '', '#home');
    mostrar('home'); cargarHome();
  }
}

/* ---------- Acceso del estudio: un código antes de todo ----------
   La página no guarda el código, solo su huella (PBKDF2-SHA256), así no se lee en el código fuente.
   En esta versión de prueba lo controla el navegador: frena a quien llegue por el link, pero alguien que sepa
   programar podría saltearlo. En la versión real lo tiene que controlar el servidor. */
const ACCESO = {sal: 'ff-quacquarini-acceso-v1', vueltas: 210000, huella: 'fb804ef692fbf13c4470c403dd43d3ef0b4588ddcec3407df1f854ee52322763'};
const MAX_INTENTOS = 5, ESPERA_MS = 60000;
const leerDe = (donde, k) => { try { return window[donde].getItem(k); } catch (e) { return null; } };
const anotar = (k, v) => { try { localStorage.setItem(k, String(v)); } catch (e) {} };
let accesoOk = [leerDe('localStorage', 'ff_acceso'), leerDe('sessionStorage', 'ff_acceso')].includes(ACCESO.huella);

async function huellaDe(codigo) {
  const enc = new TextEncoder();
  const clave = await crypto.subtle.importKey('raw', enc.encode(codigo), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({name: 'PBKDF2', salt: enc.encode(ACCESO.sal), iterations: ACCESO.vueltas, hash: 'SHA-256'}, clave, 256);
  return [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, '0')).join('');
}
$('#fPuerta').addEventListener('submit', async e => {
  e.preventDefault();
  const msg = t => $('#pMsg').textContent = t;
  const hasta = +(leerDe('localStorage', 'ff_acceso_espera') || 0);
  if (Date.now() < hasta) return msg(`Demasiados intentos. Probá de nuevo en ${Math.ceil((hasta - Date.now()) / 1000)} segundos.`);
  const codigo = $('#pCodigo').value.trim().toLowerCase(); // da igual mayúsculas o minúsculas
  let ok = false;
  $('#btnPuerta').disabled = true; msg('');
  try { ok = (await huellaDe(codigo)) === ACCESO.huella; }
  catch (err) { msg('Este navegador no permite verificar el código. Probá con Chrome, Edge o Firefox actualizados.'); return; }
  finally { $('#btnPuerta').disabled = false; }
  if (!ok) {
    const n = +(leerDe('localStorage', 'ff_acceso_intentos') || 0) + 1;
    if (n >= MAX_INTENTOS) { anotar('ff_acceso_espera', Date.now() + ESPERA_MS); anotar('ff_acceso_intentos', 0); msg('Demasiados intentos. Esperá un minuto.'); }
    else { anotar('ff_acceso_intentos', n); msg('Código incorrecto.'); }
    $('#pCodigo').select(); return;
  }
  accesoOk = true; anotar('ff_acceso_intentos', 0);
  try { ($('#pRecordar').checked ? localStorage : sessionStorage).setItem('ff_acceso', ACCESO.huella); } catch (err) { /* vale hasta cerrar la pestaña */ }
  $('#pCodigo').value = '';
  arrancar();
});
// Para una computadora compartida: vuelve a pedir el código
$('#btnCerrarAcceso').onclick = () => {
  try { localStorage.removeItem('ff_acceso'); sessionStorage.removeItem('ff_acceso'); } catch (e) {}
  accesoOk = false; salir(false); toast('Se cerró el acceso en esta computadora');
};

/* ---------- Ingreso con el CUIT y la contraseña del cliente ---------- */
function guardarToken(t) { token = t; try { localStorage.setItem('ff_token', t); } catch (e) {} }
$('#fLogin').addEventListener('submit', async e => {
  e.preventDefault();
  const datos = JSON.stringify({usuario: $('#lCuit').value, password: $('#lPw').value});
  try {
    guardarToken((await api('/auth/login', {method: 'POST', body: datos})).token);
  } catch (err) {
    if (err.status !== 403) { toast(err.message); return; }
    // Cliente dado de baja: con su contraseña se lo puede reactivar
    if (!confirm(`${err.message}.\n\n¿Querés reactivarlo para volver a hacerle facturas?`)) return;
    try { guardarToken((await api('/auth/reactivar', {method: 'POST', body: datos})).token); toast('Cliente reactivado'); }
    catch (err2) { toast(err2.message); return; }
  }
  $('#lPw').value = '';
  try { await entrar(); } catch (err) { toast(err.message); }
});
// Clientes de ejemplo: un toque y entra
$$('.demo-cuenta').forEach(b => b.onclick = () => {
  $('#lCuit').value = b.dataset.cuit; $('#lPw').value = 'prueba123';
  $('#fLogin button[type=submit]').click();
});

async function entrar() {
  me = await api('/me');
  pintarCliente();
  const ruta = location.hash.slice(1);
  if (!ruta || ruta === 'login') go('home'); else render();
}

function pintarCliente() {
  $('#uNombre').textContent = me.razon_social;
  $('#uCuit').textContent = 'CUIT ' + fmtCuit(me.cuit);
  $('#cuentaTxt').innerHTML = `<b style="color:var(--ink)">${esc(me.razon_social)}</b><br>CUIT ${esc(fmtCuit(me.cuit))} · Punto de venta ${me.punto_venta}`
    + `<br>${esc(me.condicion_iva)} · Emite ${esc(letrasTxt(me.tipos_cbte, ' y '))}`;
}

function salir(aviso = true) {
  token = null; me = null; try { localStorage.removeItem('ff_token'); } catch (e) {}
  cerrarSheets(); go('login'); if (aviso) toast('Saliste. Ingresá con otro cliente o agregá uno nuevo.');
}
$('#btnSalir').onclick = () => salir();
$('#btnReiniciar').onclick = () => {
  if (!confirm('Se borran los clientes y las facturas que cargaste y vuelven los datos de ejemplo. ¿Seguimos?')) return;
  Simulador.reiniciar(); salir(false); toast('Datos de prueba reiniciados');
};

/* ---------- Clientes (en el ingreso): agregar, cambiar datos y dar de baja ---------- */
// "Cambiar datos" y "Dar de baja" primero piden el CUIT y la contraseña del cliente
function pedirAcceso(que) {
  accion = que; acceso = null;
  $('#fAcceso').reset();
  $('#accTit').textContent = que === 'baja' ? 'Dar de baja un cliente' : 'Cambiar datos de un cliente';
  $('#btnAcceso').textContent = que === 'baja' ? 'Continuar' : 'Ver sus datos';
  $('#aCuit').value = $('#lCuit').value; $('#aPw').value = $('#lPw').value; // si ya los escribió en el ingreso
  cerrarSheets(); abrir('acceso');
  (!$('#aCuit').value ? $('#aCuit') : !$('#aPw').value ? $('#aPw') : $('#btnAcceso')).focus();
}
$('#btnCambiar').onclick = () => pedirAcceso('editar');
$('#btnBajaCli').onclick = () => pedirAcceso('baja');
$('#fAcceso').addEventListener('submit', async e => {
  e.preventDefault();
  const cuit = $('#aCuit').value.replace(/\D/g, ''), password = $('#aPw').value;
  let cli;
  try { cli = await api('/clientes/acceso', {method: 'POST', body: JSON.stringify({usuario: cuit, password})}); }
  catch (err) { toast(err.message); return; }
  acceso = {cuit, password};
  if (accion === 'editar') { abrirFormCliente(cli); return; }
  darDeBaja(cli);
});

// Baja: sin facturas se borra por completo; con facturas se conservan y no se le puede facturar más
async function darDeBaja(cli) {
  const n = cli.facturas_emitidas, quien = `${cli.razon_social} (CUIT ${fmtCuit(cli.cuit)})`;
  if (n && !cli.activo) return toast(`${cli.razon_social} ya está dado de baja`);
  const msg = n
    ? `¿Dar de baja a ${quien}?\n\n• Tiene ${n} ${n === 1 ? 'factura' : 'facturas'}: quedan guardadas.\n• No se le van a poder hacer más facturas.\n• Para reactivarlo, se ingresa con su CUIT y contraseña.`
    : `¿Dar de baja a ${quien}?\n\nNo tiene facturas, así que se borra por completo. No se puede deshacer.`;
  if (!confirm(msg + '\n\nOjo: si deja el estudio, tiene que revocar en ARCA la delegación de "Facturación Electrónica".')) return;
  try {
    const r = await api(`/clientes/${acceso.cuit}/baja`, {method: 'POST', body: JSON.stringify({password: acceso.password})});
    cerrarSheets(); acceso = null; $('#lCuit').value = ''; $('#lPw').value = '';
    toast(r.eliminado ? `Se dio de baja y se borró a ${r.nombre}` : `Se dio de baja a ${r.nombre}. Sus facturas quedan guardadas.`);
  } catch (err) { toast(err.message); }
}

// Formulario del cliente. Sin cliente: agregar (pide contraseña). Con cliente: cambiar sus datos (contraseña nueva opcional).
function camposCondicion() { const mono = $('#cCond').value === 'Responsable Monotributo'; $$('.solo-mono').forEach(d => d.hidden = !mono); } // categoría y tope: solo monotributo
$('#cCond').onchange = camposCondicion;
function abrirFormCliente(cli) {
  const f = $('#fCli'); f.reset();
  f.dataset.modo = cli ? 'editar' : 'alta';
  $('#cPw').required = $('#cPw2').required = !cli;
  $('#cCuit').disabled = !!cli;
  $('#cPwLbl').textContent = cli ? 'Contraseña nueva (opcional)' : 'Contraseña para entrar (mín. 6)';
  $('#cPw2Lbl').textContent = cli ? 'Repetir contraseña nueva' : 'Repetir contraseña';
  $('#cPwHint').textContent = (cli ? 'Dejala vacía para que siga la misma. ' : 'Es la contraseña para entrar a esta página con el CUIT del cliente. ')
    + 'No es la clave fiscal de ARCA.';
  if (cli) {
    for (const el of f.elements) if (el.name && el.name !== 'password' && cli[el.name] != null) el.value = cli[el.name];
    $('#cCuit').value = fmtCuit(cli.cuit);
  }
  $('#mCliTit').textContent = cli ? 'Cambiar datos de ' + cli.razon_social : 'Agregar cliente';
  $('#btnGuardarCli').textContent = cli ? 'Guardar cambios' : 'Agregar y entrar a facturar';
  camposCondicion(); cerrarSheets(); abrir('mCli');
  (cli ? $('#cNombre') : $('#cCuit')).focus();
}
$('#btnAgregar').onclick = () => abrirFormCliente(null);
$('#fCli').addEventListener('submit', async e => {
  e.preventDefault();
  if ($('#cPw').value !== $('#cPw2').value) return toast('Las contraseñas no coinciden');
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
    if (e.target.dataset.modo === 'editar') {
      const {password: nueva, ...datos} = d;
      const body = {...datos, password: acceso.password, ...(nueva ? {nueva_password: nueva} : {})};
      const cli = await api(`/clientes/${acceso.cuit}`, {method: 'PATCH', body: JSON.stringify(body)});
      cerrarSheets(); acceso = null;
      if (nueva) $('#lPw').value = '';
      toast(`Se guardaron los datos de ${cli.razon_social}` + (nueva ? ' y su contraseña nueva' : '') + `: emite ${letrasTxt(cli.tipos_cbte, ' y ')}`);
    } else {
      const r = await api('/clientes', {method: 'POST', body: JSON.stringify(d)});
      guardarToken(r.token); cerrarSheets();
      toast(`Se agregó a ${r.cliente.razon_social}: emite ${letrasTxt(r.cliente.tipos_cbte, ' y ')}`);
      await entrar();
    }
  } catch (err) { toast(err.message); }
});

/* ---------- Inicio ---------- */
const fila = f => {
  const cls = f.estado === 'autorizada' ? '' : f.estado === 'pendiente' ? 'pend' : 'rech';
  const txt = f.estado === 'autorizada' ? f.letra : f.estado === 'pendiente' ? '…' : '✕';
  const d = f.fecha.split('-').reverse().slice(0, 2).join('/');
  return `<div class="row" data-fac="${f.id}"><div class="ic ${cls}">${txt}</div><div class="t"><b>${esc(f.receptor)}</b><small>${d} · N° ${f.numero} · ${esc(f.detalle)}${f.estado !== 'autorizada' ? ' · ' + f.estado : ''}</small></div><div class="m">${fmt(f.importe_total)}</div></div>`;
};
async function cargarHome() {
  try {
    me = await api('/me');
    pintarCliente();
    $('#hNombre').textContent = me.razon_social;
    $('#hBadge').textContent = (COND_CORTA[me.condicion_iva] || me.condicion_iva) + (me.categoria ? ' · Categoría ' + me.categoria : '')
      + ' · Emite ' + letrasTxt(me.tipos_cbte, ' y ');
    $('#bigSub').textContent = letrasTxt(me.tipos_cbte, ' o ') + ' en 3 pasos';
    pintarMedidor();
    facturasCache = await api('/facturas?limite=100');
    $('#ultimas').innerHTML = facturasCache.slice(0, 5).map(fila).join('') || '<div class="vacio">Todavía no tiene facturas</div>';
  } catch (err) { toast(err.message); }
}
function pintarMedidor() {
  const b = $('#barra'), av = $('#aviso');
  av.hidden = true; $('#barWrap').hidden = true; b.style.width = '0';
  if (me.condicion_iva === 'Responsable Monotributo' && me.tope_anual > 0) { // cuánto falta para el tope de la categoría
    $('#meterLbl').textContent = 'Facturado últimos 12 meses';
    $('#fact12').textContent = fmt(me.facturado_12m);
    $('#barWrap').hidden = false;
    const pct = Math.min(100, me.facturado_12m / me.tope_anual * 100);
    b.className = pct >= 90 ? 'tope' : pct >= 75 ? 'alto' : '';
    setTimeout(() => b.style.width = pct + '%', 100);
    $('#meterTxt').innerHTML = me.facturado_12m < me.tope_anual
      ? `Le quedan <b>${fmt(me.tope_anual - me.facturado_12m)}</b> antes del tope de su categoría (${pct.toFixed(0)}%).`
      : `<b style="color:var(--bad)">Superó el tope de su categoría.</b> Revisar la recategorización.`;
    av.hidden = pct < 80;
    av.textContent = 'Este cliente está cerca del tope de su categoría: revisar la recategorización.';
  } else if (me.condicion_iva === 'IVA Responsable Inscripto') { // lo del mes y su IVA
    $('#meterLbl').textContent = 'Facturado este mes (sin IVA)';
    $('#fact12').textContent = fmt(me.facturado_mes_neto);
    $('#meterTxt').innerHTML = `IVA débito fiscal del mes: <b>${fmt(me.iva_debito_mes)}</b>. Para la declaración de IVA.`;
  } else {
    $('#meterLbl').textContent = 'Facturado últimos 12 meses';
    $('#fact12').textContent = fmt(me.facturado_12m);
    $('#meterTxt').textContent = me.condicion_iva === 'Responsable Monotributo'
      ? 'Falta cargar el tope de su categoría: salí y usá "Cambiar datos" en el ingreso.'
      : 'Por ser exento, sus facturas C no llevan IVA.';
  }
}

/* ---------- Facturas del cliente ---------- */
const filaTabla = f => `<tr data-fac="${f.id}"><td style="white-space:nowrap">${fechaAR(f.fecha)}</td><td style="white-space:nowrap">${f.letra} ${f.numero}</td><td>${esc(f.receptor)}</td>`
  + `<td class="col-detalle">${esc(f.detalle)}</td><td><span class="estado ${f.estado}">${ESTADOS[f.estado] || esc(f.estado)}</span></td><td class="num">${fmt(f.importe_total)}</td></tr>`;
async function cargarHistorial() {
  try { facturasCache = await api('/facturas?limite=1000'); } catch (err) { toast(err.message); }
  $('#todas').innerHTML = facturasCache.map(filaTabla).join('') || '<tr class="vacio"><td colspan="6">Todavía no tiene facturas</td></tr>';
  const total = facturasCache.filter(f => f.estado === 'autorizada').reduce((s, f) => s + f.importe_total, 0), n = facturasCache.length;
  $('#tResumen').textContent = n ? `${me.razon_social} · ${n} ${n === 1 ? 'factura' : 'facturas'} · ${fmt(total)} facturado` : me.razon_social;
}
function abrirFactura(id) {
  const f = facturasCache.find(x => String(x.id) === String(id));
  if (!f) return;
  if (f.estado === 'autorizada') go('factura/' + f.id);
  else toast(f.estado === 'pendiente' ? 'Pendiente: se está verificando con ARCA' : 'Rechazada: ' + (f.observaciones || ''));
}

/* ---------- Nueva factura ---------- */
let modo = 'cf', tipo = null; // tipo = código de ARCA del comprobante elegido (1 = A, 6 = B, 11 = C)
const letra = () => (me.tipos_cbte.find(t => t.id === tipo) || {letra: 'C'}).letra;

function ponerModo(v) {
  modo = v;
  $$('#segCli button').forEach(x => x.classList.toggle('on', x.dataset.v === v));
  $('#docBox').hidden = modo !== 'doc';
}
$$('#segCli button').forEach(b => b.onclick = () => ponerModo(b.dataset.v));

// Al elegir la letra se acomoda el formulario: a quién se le puede facturar y cómo se carga el importe
function aplicarTipo(id) {
  tipo = id;
  const L = letra(), esA = L === 'A';
  $$('#segTipo button').forEach(b => b.classList.toggle('on', +b.dataset.t === id));
  $('#nLetra').textContent = L;
  $('#tipoHint').textContent = L !== 'C' ? TIPO_HINT[L]
    : me.condicion_iva === 'IVA Sujeto Exento' ? 'Por ser exento, este cliente emite siempre Factura C, sin IVA.'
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
  if (!me || !params) { c.hidden = true; return; }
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

async function prepararNueva() {
  try {
    params = params || await api('/parametros');
    if (!$('#pago').options.length) {
      $('#pago').innerHTML = params.condiciones_venta.map(c => `<option>${esc(c)}</option>`).join('');
      $('#alicuota').innerHTML = params.alicuotas_iva.map(a => `<option value="${a.id}">${pctTxt(a.pct)}</option>`).join('');
      $('#pagoHint').textContent = HINTS[$('#pago').value] || '';
    }
    // Las letras de este cliente (Responsable Inscripto: A y B; Monotributo o Exento: C)
    $('#segTipo').innerHTML = me.tipos_cbte.map(t => `<button type="button" data-t="${t.id}">${esc(t.nombre)}</button>`).join('');
    $('#segTipo').classList.toggle('unico', me.tipos_cbte.length === 1);
    $$('#segTipo button').forEach(b => b.onclick = () => aplicarTipo(+b.dataset.t));
    const sigue = me.tipos_cbte.some(t => t.id === tipo);
    aplicarTipo(sigue ? tipo : (me.tipos_cbte.find(t => t.letra === 'B') || me.tipos_cbte[0]).id);

    receptores = await api('/receptores');
    $('#frecuentes').innerHTML = receptores.slice(0, 8).map(r => `<span class="chip" data-r="${r.id}">${esc(r.nombre)}</span>`).join('');
    $$('#frecuentes .chip').forEach(c => c.onclick = () => {
      const r = receptores.find(x => x.id == c.dataset.r);
      if (me.tipos_cbte.length > 1) { // Responsable Inscripto: la letra la define el receptor
        const L = params.condiciones_por_letra.A.includes(r.condicion_iva_receptor_id) ? 'A' : 'B';
        const t = me.tipos_cbte.find(x => x.letra === L);
        if (t && t.id !== tipo) { aplicarTipo(t.id); toast(`A ${r.nombre} le corresponde Factura ${L}`); }
      }
      ponerModo('doc');
      $$('#frecuentes .chip').forEach(x => x.classList.toggle('on', x === c));
      $('#docTipo').value = r.doc_tipo; $('#docNro').value = r.doc_nro; $('#recNombre').value = r.nombre; $('#condIva').value = r.condicion_iva_receptor_id;
    });
    $('#detalle').focus();
  } catch (err) { toast(err.message); }
}

$('#btnEmitir').onclick = async () => {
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
    const f = await api('/facturas', {method: 'POST', body: JSON.stringify(body)});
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
  if (!f || f.estado !== 'autorizada') { toast('No encontramos esa factura'); go('historial'); return; }
  mostrarFactura(f);
  $('#okBox').hidden = !recienEmitida;
  $('#fTitulo').hidden = recienEmitida;
  $('#fTitulo').textContent = f.tipo_nombre + ' ' + f.numero;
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

/* ---------- Arranque: primero el código del estudio, después el ingreso del cliente ---------- */
async function arrancar() {
  if (accesoOk && token) { try { await entrar(); return; } catch (e) { /* sesión vencida o cliente dado de baja: se muestra el ingreso */ } }
  render();
}
arrancar();
