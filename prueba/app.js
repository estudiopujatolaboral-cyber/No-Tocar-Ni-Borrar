/* Facturá Fácil — facturación electrónica del estudio, conectada a ARCA (servidor en Netlify).
   Antes de todo pide el código de acceso del estudio, que controla el servidor.
   La usa el personal del estudio: entra con el CUIT y la contraseña de un cliente y hace sus facturas.
   En el ingreso, junto a "Agregar cliente", están "Cambiar datos" y "Dar de baja" (alcanza con el CUIT).
   La baja borra al cliente si no tiene facturas; si tiene, se conservan y no se le puede facturar más.
   Cada cliente tiene las facturas que le corresponden según su condición frente al IVA:
   Responsable Inscripto (o autónomo) → A y B; Monotributista o Exento → C. */
// Solo funciona en su dirección: abierta desde otro lado (el sitio en GitHub, un archivo), lleva a la real
const DIRECCION = 'https://facturar.estudioquacquarini.com.ar/';
if (!/^facturar\.estudioquacquarini\.com\.ar$|\.netlify\.app$|^localhost$|^127\.0\.0\.1$/.test(location.hostname)) location.replace(DIRECCION);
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
try { localStorage.removeItem('ff_token'); token = sessionStorage.getItem('ff_token'); } catch (e) {} // al abrir la página no queda ningún cliente adentro

let accesoSrv = null; // permiso que da el servidor al poner el código del estudio
try { accesoSrv = localStorage.getItem('ff_acceso_srv') || sessionStorage.getItem('ff_acceso_srv'); } catch (e) {}
// Cómo se entró: 'empleado' (con el código del estudio, ve todo) o 'cliente' (solo su CUIT y contraseña, solo factura)
let modoIngreso = null;
try { modoIngreso = sessionStorage.getItem('ff_modo'); } catch (e) {}
if (accesoSrv) modoIngreso = 'empleado'; else if (modoIngreso !== 'cliente') modoIngreso = null;
function elegirModo(m) { modoIngreso = m; try { m ? sessionStorage.setItem('ff_modo', m) : sessionStorage.removeItem('ff_modo'); } catch (e) {} }

async function api(path, opts = {}) {
  const pedido = {
    ...opts,
    headers: {'Content-Type': 'application/json', ...(token ? {Authorization: 'Bearer ' + token} : {}),
      ...(accesoSrv ? {'X-Acceso': accesoSrv} : {}), ...(opts.headers || {})},
  };
  let r;
  try { r = await fetch('/api' + path, pedido); }
  catch (e) { const err = new Error('No hay conexión con el servidor. Revisá internet y probá de nuevo.'); err.status = 0; throw err; }
  let j = null;
  if (!opts.raw) { try { j = await r.json(); } catch (e) {} }
  // Venció el permiso del código del estudio: se vuelve a pedir
  if (r.status === 401 && j && j.detail === 'acceso') {
    if (modoIngreso === 'cliente') { salir(false); throw new Error('La sesión venció. Ingresá de nuevo.'); }
    cerrarAcceso(false); throw new Error('Volvé a ingresar el código del estudio.');
  }
  // En el ingreso y en los clientes, 401 es CUIT o contraseña mal escritos; en lo demás, que venció la sesión
  const publica = path.startsWith('/auth/') || path.startsWith('/clientes') || path.startsWith('/acceso');
  if (r.status === 401 && !publica) { salir(false); throw new Error('La sesión venció. Ingresá de nuevo.'); }
  if (!r.ok) {
    let msg = r.status >= 502 ? 'El servidor tardó demasiado en responder.' : 'Error ' + r.status;
    if (j) msg = typeof j.detail === 'string' ? j.detail : (j.detail?.[0]?.msg || msg);
    const err = new Error(msg); err.status = r.status; throw err;
  }
  return opts.raw ? r : j;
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
  $('#nav').hidden = !me;
  $('#usuario').hidden = !me;
  if (!me) {
    if (modoIngreso === 'cliente') { mostrar('cliente'); $('#lcCuit').focus(); return; }
    if (modoIngreso !== 'empleado') return mostrar('inicio');
    if (!accesoOk) { mostrar('puerta'); $('#pCodigo').focus(); return; }
    mostrar('login'); cargarRecat(true); return;
  }
  if (vista === 'nueva') { mostrar('nueva'); prepararNueva(); }
  else if (vista === 'historial') { mostrar('historial'); cargarHistorial(); }
  else if (vista === 'factura') verFactura(arg);
  else {
    if (vista !== 'home') history.replaceState(null, '', '#home');
    mostrar('home'); cargarHome();
  }
}

/* ---------- Acceso del estudio: un código antes de todo (lo controla el servidor) ---------- */
let accesoOk = !!accesoSrv;
$('#fPuerta').addEventListener('submit', async e => {
  e.preventDefault();
  const msg = t => $('#pMsg').textContent = t;
  $('#btnPuerta').disabled = true; msg('');
  try {
    const r = await api('/acceso', {method: 'POST', body: JSON.stringify({codigo: $('#pCodigo').value, recordar: $('#pRecordar').checked})});
    accesoSrv = r.acceso;
    try { ($('#pRecordar').checked ? localStorage : sessionStorage).setItem('ff_acceso_srv', accesoSrv); } catch (err) {}
  } catch (err) { msg(err.message); $('#pCodigo').select(); return; }
  finally { $('#btnPuerta').disabled = false; }
  accesoOk = true; $('#pCodigo').value = '';
  arrancar();
});
// Para una computadora compartida: vuelve a pedir el código
function cerrarAcceso(aviso = true) {
  try { ['ff_acceso', 'ff_acceso_srv'].forEach(k => { localStorage.removeItem(k); sessionStorage.removeItem(k); }); } catch (e) {}
  accesoOk = false; accesoSrv = null; elegirModo(null); salir(false); if (aviso) toast('Se cerró el acceso en esta computadora');
}
// Inicio: entrar como cliente o como empleado
$('#btnModoCli').onclick = () => { elegirModo('cliente'); render(); };
$('#btnModoEmp').onclick = () => { elegirModo('empleado'); render(); };
$$('[data-inicio]').forEach(b => b.onclick = () => { elegirModo(null); $('#fLoginCli').reset(); $('#pCodigo').value = ''; render(); });
$('#btnCerrarAcceso').onclick = () => cerrarAcceso();

/* ---------- Ingreso con el CUIT y la contraseña del cliente ---------- */
function guardarToken(t) { token = t; try { sessionStorage.setItem('ff_token', t); } catch (e) {} }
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

// Ingreso del cliente: su CUIT y su contraseña, sin el código del estudio
$('#fLoginCli').addEventListener('submit', async e => {
  e.preventDefault();
  $('#btnLoginCli').disabled = true;
  try {
    guardarToken((await api('/auth/login', {method: 'POST', body: JSON.stringify({usuario: $('#lcCuit').value, password: $('#lcPw').value})})).token);
    $('#lcPw').value = '';
    params = params || await api('/parametros');
    await entrar();
  } catch (err) { toast(err.message); }
  finally { $('#btnLoginCli').disabled = false; }
});

async function entrar() {
  me = await api('/me');
  const esCliente = me.modo === 'cliente';
  $('#btnMiClave').hidden = !esCliente;
  $('#cuentaHint').hidden = esCliente;
  $('#btnSalir').textContent = esCliente ? 'Salir' : 'Salir / cambiar de cliente';
  pintarCliente();
  estadoArca();
  const ruta = location.hash.slice(1);
  if (!ruta || ruta === 'login') go('home'); else render();
}

function pintarCliente() {
  $('#uNombre').textContent = me.razon_social;
  $('#uCuit').textContent = 'CUIT ' + fmtCuit(me.cuit);
  $('#cuentaTxt').innerHTML = `<b style="color:var(--ink)">${esc(me.razon_social)}</b><br>CUIT ${esc(fmtCuit(me.cuit))} · Punto de venta ${me.punto_venta}`
    + `<br>${esc(me.condicion_iva)} · Emite ${esc(letrasTxt(me.tipos_cbte, ' y '))}`
    + `<br>Mail: ${esc(me.email || 'sin cargar')} · Celular: ${esc(me.celular || 'sin cargar')}`;
}

function salir(aviso = true) {
  token = null; me = null; try { sessionStorage.removeItem('ff_token'); localStorage.removeItem('ff_token'); } catch (e) {}
  $('#lCuit').value = ''; $('#lPw').value = ''; $('#lcCuit').value = ''; $('#lcPw').value = '';
  estadoArca(); // en el ingreso la franja queda vacía
  cerrarSheets(); go('login');
  if (aviso) toast(modoIngreso === 'cliente' ? 'Saliste de tu cuenta.' : 'Saliste. Ingresá con otro cliente o agregá uno nuevo.');
}
$('#btnSalir').onclick = () => salir();

/* ---------- Clientes (en el ingreso): agregar, cambiar datos y dar de baja ---------- */
// "Cambiar datos" y "Dar de baja" primero piden el CUIT y la contraseña del cliente
function pedirAcceso(que) {
  accion = que; acceso = null;
  $('#fAcceso').reset();
  $('#accTit').textContent = que === 'baja' ? 'Dar de baja un cliente' : 'Cambiar datos de un cliente';
  $('#btnAcceso').textContent = que === 'baja' ? 'Continuar' : 'Ver sus datos';
  $('#aCuit').value = $('#lCuit').value; $('#aPw').value = $('#lPw').value; // si ya los escribió en el ingreso
  // En la versión conectada alcanza con el CUIT: para llegar acá ya se puso el código del estudio
  const sinClave = true;
  $('#aPw').required = !sinClave;
  [$('#aPw').closest('.pw'), $('label[for=aPw]')].forEach(e => e.style.display = sinClave ? 'none' : '');
  $('#accTxt').textContent = sinClave ? 'Ingresá el CUIT del cliente.' : 'Ingresá el CUIT y la contraseña del cliente.';
  cerrarSheets(); abrir('acceso');
  (!$('#aCuit').value ? $('#aCuit') : !sinClave && !$('#aPw').value ? $('#aPw') : $('#btnAcceso')).focus();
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
// Si ARCA dice que el cliente todavía no puede facturar, se avisa qué falta (los datos igual quedan guardados)
function avisoArca(cli) {
  if (cli.arca && !cli.arca.ok) alert(`${cli.razon_social} quedó guardado, pero todavía no puede facturar:\n\n${cli.arca.mensaje}`);
}
$('#fCli').addEventListener('submit', async e => {
  e.preventDefault();
  if ($('#cPw').value !== $('#cPw2').value) return toast('Las contraseñas no coinciden');
  if ($('#cMail').value.trim() && !mailValido($('#cMail').value.trim())) { $('#cMail').focus(); return toast('Revisá el mail del cliente'); }
  if ($('#cCel').value.trim() && !celularWa($('#cCel').value)) { $('#cCel').focus(); return toast('Revisá el celular: característica sin 0 y número sin 15 (ej.: 341 5123456)'); }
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
      toast(`Se guardaron los datos de ${cli.razon_social}` + (nueva ? ' y su contraseña nueva' : '') + `: emite ${letrasTxt(cli.tipos_cbte, ' y ')}`
        + (cli.arca && cli.arca.ok ? '. ' + cli.arca.mensaje : ''));
      avisoArca(cli);
    } else {
      const r = await api('/clientes', {method: 'POST', body: JSON.stringify(d)});
      guardarToken(r.token); cerrarSheets();
      toast(`Se agregó a ${r.cliente.razon_social}: emite ${letrasTxt(r.cliente.tipos_cbte, ' y ')}` + (r.arca && r.arca.ok ? '. ' + r.arca.mensaje : ''));
      avisoArca({...r.cliente, arca: r.arca});
      await entrar();
    }
  } catch (err) { toast(err.message); }
});

/* ---------- Inicio ---------- */
// Las notas de crédito restan: van con signo menos. Una factura con notas de crédito muestra lo que quedó.
const esNc = f => f.clase === 'nc', esNd = f => f.clase === 'nd', esNota = f => esNc(f) || esNd(f);
const signo = f => esNc(f) ? -1 : 1;
const importeFila = f => esNc(f) ? '− ' + fmt(f.importe_total) : esNd(f) ? '+ ' + fmt(f.importe_total)
  : (f.acreditado || f.debitado) ? `${fmt(f.importe_total)}<br><small class="mut">${f.saldo > 0 ? 'queda ' + fmt(f.saldo) : 'anulada'}</small>` : fmt(f.importe_total);
const fila = f => {
  const cls = f.estado === 'autorizada' ? '' : f.estado === 'pendiente' ? 'pend' : 'rech';
  const txt = f.estado === 'autorizada' ? (esNc(f) ? 'NC' : esNd(f) ? 'ND' : f.letra) : f.estado === 'pendiente' ? '…' : '✕';
  const d = f.fecha.split('-').reverse().slice(0, 2).join('/');
  return `<div class="row" data-fac="${f.id}"><div class="ic ${cls}">${txt}</div><div class="t"><b>${esc(f.receptor)}</b><small>${d} · N° ${f.numero} · ${esc(f.detalle)}${f.estado !== 'autorizada' ? ' · ' + f.estado : ''}</small></div><div class="m">${importeFila(f)}</div></div>`;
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
      ? (me.modo === 'cliente' ? 'Falta cargar tu categoría del monotributo: avisale al estudio.' : 'Falta cargar su categoría: salí y usá "Cambiar datos" en el ingreso.')
      : 'Por ser exento, sus facturas C no llevan IVA.';
  }
}

/* ---------- Facturas del cliente ---------- */
const filaTabla = f => `<tr data-fac="${f.id}"><td style="white-space:nowrap">${fechaAR(f.fecha)}</td><td style="white-space:nowrap">${esNc(f) ? 'NC ' : esNd(f) ? 'ND ' : ''}${f.letra} ${f.numero}</td><td>${esc(f.receptor)}</td>`
  + `<td class="col-detalle">${esc(f.detalle)}</td><td><span class="estado ${f.estado}">${ESTADOS[f.estado] || esc(f.estado)}</span></td><td class="num">${importeFila(f)}</td></tr>`;
async function cargarHistorial() {
  try { facturasCache = await api('/facturas?limite=1000'); } catch (err) { toast(err.message); }
  $('#todas').innerHTML = facturasCache.map(filaTabla).join('') || '<tr class="vacio"><td colspan="6">Todavía no tiene facturas</td></tr>';
  const total = facturasCache.filter(f => f.estado === 'autorizada').reduce((s, f) => s + signo(f) * f.importe_total, 0), n = facturasCache.length;
  $('#tResumen').textContent = n ? `${me.razon_social} · ${n} ${n === 1 ? 'comprobante' : 'comprobantes'} · ${fmt(total)} facturado (con notas de crédito y débito)` : me.razon_social;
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

// La letra la elige el empleado: elegir un receptor nunca la cambia.
// Si el receptor no puede ir con esa letra tal como está guardado (por ejemplo, un Responsable Inscripto en una B),
// va con la condición que admite la letra (en la B, Consumidor Final) y queda un aviso fijo que lo explica.
let receptorElegido = null; // receptor frecuente cargado: se guarda para saber su condición real
function avisoTipo(txt) { const a = $('#tipoAviso'); a.textContent = txt || ''; a.hidden = !txt; }
const condNombre = id => (params.condiciones_iva_receptor.find(c => c.id === +id) || {}).nombre || '';
// Condición real del receptor cargado: la guardada si es un frecuente sin tocar; si no, la elegida en la lista
const condReal = () => receptorElegido && $('#docNro').value === String(receptorElegido.doc_nro)
  ? receptorElegido.condicion_iva_receptor_id : +$('#condIva').value;
function ponerCondicion(L, real) {
  const permitidas = params.condiciones_por_letra[L];
  $('#condIva').value = String(permitidas.includes(real) ? real : L === 'B' ? 5 : 1);
  const nombre = $('#recNombre').value.trim() || 'El receptor';
  const hay = modo === 'doc' && ($('#recNombre').value.trim() || $('#docNro').value.trim());
  if (!hay || L === 'C' || permitidas.includes(real)) return avisoTipo('');
  avisoTipo(L === 'B'
    ? `${nombre} es ${condNombre(real)}: en esta Factura B va como Consumidor Final. Si compra para su actividad, ARCA pide Factura A.`
    : `${nombre} es ${condNombre(real)}: la Factura A es solo para Responsables Inscriptos y Monotributistas. A este receptor le corresponde Factura B.`);
}

// Al elegir la letra se acomoda el formulario: a quién se le puede facturar y cómo se carga el importe
function aplicarTipo(id) {
  const real = condReal(); // antes de rearmar la lista de condiciones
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
  const permitidas = params.condiciones_por_letra[L];
  $('#condIva').innerHTML = params.condiciones_iva_receptor.filter(c => permitidas.includes(c.id))
    .map(c => `<option value="${c.id}">${esc(c.nombre)}</option>`).join('');
  ponerCondicion(L, real);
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
$('#condIva').addEventListener('change', () => avisoTipo('')); // la eligió el empleado a mano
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
    avisoTipo('');
    const sigue = me.tipos_cbte.some(t => t.id === tipo);
    aplicarTipo(sigue ? tipo : (me.tipos_cbte.find(t => t.letra === 'B') || me.tipos_cbte[0]).id);

    receptores = await api('/receptores');
    $('#frecuentes').innerHTML = receptores.slice(0, 8).map(r => `<span class="chip" data-r="${r.id}">${esc(r.nombre)}</span>`).join('');
    $$('#frecuentes .chip').forEach(c => c.onclick = () => {
      const r = receptores.find(x => x.id == c.dataset.r);
      receptorElegido = r; // la letra no cambia: se cargan sus datos en la factura elegida
      ponerModo('doc');
      $$('#frecuentes .chip').forEach(x => x.classList.toggle('on', x === c));
      $('#docTipo').value = r.doc_tipo; $('#docNro').value = r.doc_nro; $('#recNombre').value = r.nombre;
      $('#recDom').value = r.domicilio || '';
      ponerCondicion(letra(), r.condicion_iva_receptor_id);
    });
    $('#detalle').focus();
  } catch (err) { toast(err.message); }
}

$('#btnEmitir').onclick = async () => {
  const importe = parseFloat(($('#importe').value || '0').replace(',', '.'));
  if (!importe) return toast('Ingresá un importe');
  if (!$('#detalle').value.trim()) return toast('Completá el concepto');
  // Factura A a un receptor que no es Responsable Inscripto ni Monotributista: saldría con datos falsos
  if (letra() === 'A' && !$('#tipoAviso').hidden) return toast($('#tipoAviso').textContent);
  const L = letra();
  const body = {tipo_cbte: tipo, detalle: $('#detalle').value.trim(), condicion_venta: $('#pago').value};
  body[L === 'A' ? 'importe_neto' : 'importe_total'] = importe;
  if (L !== 'C') body.alicuota_id = +$('#alicuota').value;
  if (modo === 'doc') {
    Object.assign(body, {doc_tipo: +$('#docTipo').value, doc_nro: $('#docNro').value.replace(/\D/g, ''),
      receptor_nombre: $('#recNombre').value.trim(), receptor_domicilio: $('#recDom').value.trim(), condicion_iva_receptor_id: +$('#condIva').value});
    if (!body.doc_nro || !body.receptor_nombre) return toast('Completá el documento y el nombre del receptor');
  }
  const Ld = $('#load'); Ld.style.display = 'flex'; $('#loadTxt').textContent = 'Conectando con ARCA…';
  const t = setTimeout(() => $('#loadTxt').textContent = 'Obteniendo CAE…', 900);
  $('#btnEmitir').disabled = true;
  try {
    const f = await api('/facturas', {method: 'POST', body: JSON.stringify(body)});
    ultimaFactura = f;
    $('#importe').value = ''; $('#docNro').value = ''; $('#recNombre').value = ''; $('#recDom').value = ''; receptorElegido = null; avisoTipo(''); calcular();
    $$('#frecuentes .chip').forEach(x => x.classList.remove('on'));
    recienEmitida = true;
    go('factura/' + f.id);
  } catch (err) {
    toast(err.message);
    // ARCA no contestó: la factura queda pendiente y se ve en la lista (no hay que volver a emitirla)
    if (err.status >= 502) { $('#importe').value = ''; calcular(); go('historial'); }
  }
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
  $('#okTit').textContent = esNc(f) ? '¡Nota de crédito emitida!' : esNd(f) ? '¡Nota de débito emitida!' : '¡Factura emitida!';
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
    + (esNota(f) && f.asociada ? linea('Corrige a', `${esc(f.asociada.tipo_nombre)} ${esc(f.asociada.numero)} del ${fechaAR(f.asociada.fecha)}`) : '')
    + (!esNota(f) && f.debitado ? linea('Notas de débito', '+ ' + fmt(f.debitado)) : '')
    + (!esNota(f) && f.acreditado ? linea('Notas de crédito', '− ' + fmt(f.acreditado)) : '')
    + (!esNota(f) && (f.acreditado || f.debitado) ? linea(f.saldo > 0 ? 'Queda' : 'Estado', f.saldo > 0 ? fmt(f.saldo) : 'Anulada por completo') : '')
    + (f.letra === 'A' ? linea('Importe sin IVA', fmt(f.importe_neto)) + linea('IVA ' + pctTxt(f.alicuota), fmt(f.importe_iva)) : '')
    + `<div class="tot"><span>Total</span><span>${fmt(f.importe_total)}</span></div>`
    + (f.letra === 'B' ? `<div class="iva-cont">Régimen de Transparencia Fiscal al Consumidor (Ley 27.743) · IVA contenido: <b>${fmt(f.importe_iva)}</b></div>` : '')
    + `<div class="cae">CAE <b>${f.cae}</b> · Vto. ${vto}${f.entorno !== 'produccion' ? '<br><span class="ph">Entorno de ' + f.entorno + ': sin validez fiscal</span>' : ''}</div>`;
  // Nota de crédito: solo sobre facturas, en la versión conectada al servidor y mientras quede saldo
  $('#btnNc').hidden = esNota(f) || !(f.saldo > 0);
  $('#btnNd').hidden = esNota(f);
  // El original va al cliente con el que se factura: su mail y su celular se cargan en "Agregar cliente" / "Cambiar datos"
  $('#envPara').textContent = 'Para: ' + ((me && me.nombre_fantasia) || f.cliente);
  $('#envMail').value = (me && me.email) || '';
  $('#envCel').value = (me && me.celular) || '';
}

// copia: sin nada, las tres hojas; 'ORIGINAL' o 'DUPLICADO', solo esa hoja
async function pdfBlob(f, copia) {
  const nombre = FacturaPdf.nombreArchivo(f, copia); // como el de ARCA: 20123456786_011_00003_00000026.pdf
  return new File([FacturaPdf.generar(f, me, copia ? {copias: [copia]} : {})], nombre, {type: 'application/pdf'}); // con el QR de ARCA
}
function descargar(file) {
  const url = URL.createObjectURL(file), a = document.createElement('a');
  a.href = url; a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/* ---------- Nota de crédito: anular la factura o hacer un descuento ---------- */
// La misma ventana sirve para la nota de débito (notaTipo = 'nd'): suma un importe a la factura
let ncModo = 'anular', notaTipo = 'nc';
function ncPintar() {
  const f = ultimaFactura, esA = f.letra === 'A', nd = notaTipo === 'nd', desc = nd || ncModo === 'descuento';
  $('#ncTit').textContent = nd ? 'Nota de débito' : 'Nota de crédito';
  $('#ncModoLbl').hidden = $('#ncModo').hidden = nd;
  $$('#ncModo button').forEach(b => b.classList.toggle('on', b.dataset.v === ncModo));
  $('#ncImpBox').hidden = !desc;
  const que = nd ? 'recargo' : 'descuento';
  $('#ncImpLbl').textContent = esA ? `Importe del ${que} sin IVA` : `Importe del ${que}`;
  $('#ncImpHint').textContent = nd ? (esA ? `El IVA (${pctTxt(f.alicuota)}) se suma solo.` : 'Va con el mismo IVA que la factura.')
    : esA ? `El IVA (${pctTxt(f.alicuota)}) se suma solo. Queda de la factura: ${fmt(f.saldo)} con IVA.` : `Queda de la factura: ${fmt(f.saldo)}.`;
  $('#ncDetalle').placeholder = nd ? 'Ej.: Intereses por pago fuera de término' : 'Ej.: Bonificación por pago anticipado';
  $('#btnNcEmitir').textContent = nd ? 'Emitir nota de débito' : 'Emitir nota de crédito';
  $('#ncResumen').textContent = nd ? 'Se emite una nota de débito asociada a la factura, que suma ese importe.'
    : desc ? 'Se emite una nota de crédito por el descuento y la factura queda con el resto.'
    : `Se emite una nota de crédito por ${fmt(f.saldo)} y la factura queda anulada${f.acreditado ? ' (lo que quedaba)' : ''}.`;
}
$('#btnNd').onclick = () => abrirNota('nd');
$('#btnNc').onclick = () => abrirNota('nc');
function abrirNota(tipoNota) {
  const f = ultimaFactura; ncModo = 'anular'; notaTipo = tipoNota;
  $('#fNc').reset();
  $('#ncSobre').textContent = `Sobre la ${f.tipo_nombre} N° ${f.numero} del ${fechaAR(f.fecha)} a ${f.receptor}, por ${fmt(f.importe_total)}.`;
  ncPintar(); cerrarSheets(); abrir('mNc');
  if (tipoNota === 'nd') $('#ncImporte').focus();
}
$$('#ncModo button').forEach(b => b.onclick = () => { ncModo = b.dataset.v; ncPintar(); if (ncModo === 'descuento') $('#ncImporte').focus(); });
$('#ncImporte').addEventListener('input', e => { e.target.value = e.target.value.replace(/[^\d,]/g, '').replace(/,(?=.*,)/g, ''); });
$('#fNc').addEventListener('submit', async e => {
  e.preventDefault();
  const f = ultimaFactura, body = {detalle: $('#ncDetalle').value.trim()}, nd = notaTipo === 'nd';
  if (!nd && ncModo === 'anular') body.anular = true;
  else {
    body.importe = parseFloat(($('#ncImporte').value || '0').replace(',', '.'));
    if (!body.importe) return toast(nd ? 'Ingresá el importe del recargo' : 'Ingresá el importe del descuento');
  }
  if (!confirm(nd ? `¿Emitir una nota de débito sobre la ${f.tipo_nombre} N° ${f.numero}? Se emite en ARCA y no se puede deshacer.`
    : ncModo === 'anular' ? `¿Anular la ${f.tipo_nombre} N° ${f.numero}? Se emite la nota de crédito en ARCA y no se puede deshacer.`
    : `¿Emitir una nota de crédito por el descuento? Se emite en ARCA y no se puede deshacer.`)) return;
  const Ld = $('#load'); Ld.style.display = 'flex'; $('#loadTxt').textContent = 'Conectando con ARCA…';
  $('#btnNcEmitir').disabled = true;
  try {
    const nc = await api(`/facturas/${f.id}/${nd ? 'nota-debito' : 'nota-credito'}`, {method: 'POST', body: JSON.stringify(body)});
    cerrarSheets(); facturasCache = []; ultimaFactura = nc; recienEmitida = true;
    go('factura/' + nc.id);
  } catch (err) { toast(err.message); if (err.status >= 502) { cerrarSheets(); go('historial'); } }
  finally { Ld.style.display = 'none'; $('#btnNcEmitir').disabled = false; }
});

/* ---------- Enviar la factura: el original al cliente y el duplicado al estudio ----------
   Una página web no puede mandar mails ni WhatsApp sola: se descarga el PDF y se abre el mail o el WhatsApp
   con el destinatario y el mensaje listos; el empleado adjunta el PDF y envía. */
// Los mismos números que figuran en Contacto del sitio (wa.me/5493464697225 y wa.me/543464553622)
const ESTUDIO = {mail: 'contacto@estudioquacquarini.com.ar', whatsapp: {pujato: '5493464697225', rosario: '543464553622'}};
const mailValido = s => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s);
// Celular argentino para WhatsApp: 549 + característica sin 0 + número sin 15 (10 dígitos)
function celularWa(txt) {
  let d = String(txt || '').replace(/\D/g, '');
  if (d.startsWith('549')) d = d.slice(3); else if (d.startsWith('54')) d = d.slice(2);
  if (d.startsWith('0')) d = d.slice(1);
  if (d.length === 12) for (const n of [4, 3, 2]) if (d.slice(n, n + 2) === '15') { d = d.slice(0, n) + d.slice(n + 2); break; }
  return d.length === 10 ? '549' + d : null;
}
function textoEnvio(f, alEstudio) {
  const datos = `${f.tipo_nombre} N° ${f.numero} del ${fechaAR(f.fecha)} por ${fmt(f.importe_total)}`;
  const doc = f.doc_tipo === 96 ? ` (DNI ${f.doc_nro})` : f.doc_tipo === 80 ? ` (CUIT ${fmtCuit(f.doc_nro)})` : '';
  if (!alEstudio) { // del estudio a su cliente
    return {asunto: `${f.tipo_nombre} N° ${f.numero} - ${f.receptor}`,
      cuerpo: `Hola ${f.cliente}, te enviamos el original de la ${datos}, emitida a ${f.receptor}${doc}. Te adjuntamos el PDF.\n\nSaludos,\nEstudio Contable José A. Quacquarini y Asoc.`};
  }
  return {asunto: `Duplicado ${f.tipo_nombre} N° ${f.numero} - ${f.cliente}`,
    cuerpo: `Duplicado de la ${datos}.\n\nEmitió: ${f.cliente} (CUIT ${fmtCuit(f.cuit)})\nReceptor: ${f.receptor}${doc}\nCAE: ${f.cae}\n\nTe adjunto el PDF.`};
}
async function enviar(alEstudio, canal, sede = 'pujato') {
  const f = ultimaFactura;
  let destino;
  if (alEstudio) destino = canal === 'mail' ? ESTUDIO.mail : ESTUDIO.whatsapp[sede];
  else if (canal === 'mail') {
    destino = $('#envMail').value.trim();
    if (!mailValido(destino)) { $('#envMail').focus(); return toast(destino ? 'Revisá el mail del cliente' : 'El cliente no tiene mail cargado: escribilo acá o cargalo en "Cambiar datos"'); }
  } else {
    const cel = $('#envCel').value.trim();
    destino = celularWa(cel);
    if (!destino) { $('#envCel').focus(); return toast(cel ? 'Revisá el celular: característica sin 0 y número sin 15 (ej.: 341 5123456)' : 'El cliente no tiene celular cargado: escribilo acá o cargalo en "Cambiar datos"'); }
  }
  try {
    const copia = alEstudio ? 'DUPLICADO' : 'ORIGINAL', file = await pdfBlob(f, copia);
    descargar(file);
    const {asunto, cuerpo} = textoEnvio(f, alEstudio), a = document.createElement('a');
    a.href = canal === 'mail' ? `mailto:${destino}?subject=${encodeURIComponent(asunto)}&body=${encodeURIComponent(cuerpo)}`
      : `https://wa.me/${destino}?text=${encodeURIComponent(cuerpo)}`;
    if (canal !== 'mail') { a.target = '_blank'; a.rel = 'noopener'; }
    a.click();
    toast(`Se descargó el ${copia.toLowerCase()} (${file.name}): adjuntalo en el ${canal === 'mail' ? 'mail' : 'chat de WhatsApp'} que se abrió y envialo.`);
  } catch (err) { toast(err.message); }
}
$('#btnMailCli').onclick = () => enviar(false, 'mail');
$('#btnWaCli').onclick = () => enviar(false, 'whatsapp');
$('#btnMailEst').onclick = () => enviar(true, 'mail');
$('#btnWaEst').onclick = () => enviar(true, 'whatsapp', 'pujato');
$('#btnWaEstRos').onclick = () => enviar(true, 'whatsapp', 'rosario');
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
/* Franja de arriba: al entrar con un cliente, si ESE cliente puede facturar en ARCA
   (certificado del estudio vigente, ARCA respondiendo, el cliente autorizó al estudio y su punto de venta es Web Services).
   En el ingreso, antes de elegir cliente, no dice nada. */
async function estadoArca() {
  const t = $('.topbar-prueba'), av = $('#avisoArca');
  t.textContent = ''; t.className = 'topbar-prueba'; av.hidden = true;
  if (!me) return;
  const quien = me.nombre_fantasia || me.razon_social;
  t.textContent = 'Verificando conexión con ARCA…';
  try {
    const r = await api('/me/arca');
    if (!me || (me.nombre_fantasia || me.razon_social) !== quien) return; // cambió de cliente mientras tanto
    t.textContent = r.ok ? `● Conectado a ARCA · ${quien} puede facturar` + (r.cert_dias < 30 ? ` · el certificado del estudio vence en ${r.cert_dias} días` : '')
      : `● ${quien} no puede facturar: ${r.corto}`;
    t.classList.add(r.ok ? 'real' : 'sin');
    if (!r.ok) { av.textContent = r.mensaje; av.hidden = false; }
  } catch (e) { t.textContent = '● Sin conexión con el servidor'; t.classList.add('sin'); }
}
// Verificar a mano si el cliente con el que se entró puede facturar
async function verificarArca() {
  cerrarSheets(); toast('Verificando con ARCA…');
  await estadoArca();
  toast($('.topbar-prueba').textContent.replace('● ', ''));
}
$('#btnVerifArca').onclick = verificarArca;
$('#btnVerifArca2').onclick = verificarArca;
async function arrancar() {
  // El navegador a veces completa solo el CUIT y la contraseña guardados: el ingreso tiene que empezar vacío
  if (!token) setTimeout(() => { if (!me) { $('#lCuit').value = ''; $('#lPw').value = ''; } }, 600);
  if (accesoOk || (modoIngreso === 'cliente' && token)) {
    try { params = params || await api('/parametros'); } catch (e) { if (!accesoOk && modoIngreso !== 'cliente') return render(); toast(e.message); }
  }
  if (token && (accesoOk || modoIngreso === 'cliente')) { try { await entrar(); return; } catch (e) { /* sesión vencida o cliente dado de baja: se muestra el ingreso */ } }
  render();
}
arrancar();


/* ---------- Recategorización del monotributo: panel de la pantalla de ingreso ----------
   Con lo facturado en Facturá Fácil en el período de la próxima recategorización y las categorías vigentes de ARCA. */
let recat = null;
const ESTADO_RECAT = {sube: 'Tiene que subir', baja: 'Puede bajar', igual: 'Se mantiene', excluido: 'Supera la última categoría',
  sin_categoria: 'Falta su categoría', nueva: 'Menos de 6 meses'};
async function cargarRecat(forzar) {
  const panel = $('#recatPanel');
  if (recat && !forzar) return pintarRecat();
  try { recat = await api('/recategorizacion'); } catch (e) { panel.hidden = true; return; }
  pintarRecat();
}
function pintarRecat() {
  const panel = $('#recatPanel');
  if (!recat || !recat.clientes.length) { panel.hidden = true; return; }
  panel.hidden = false;
  $('#recatSub').textContent = `Próxima recategorización: hasta el ${recat.limite_txt}. Período: ${recat.periodo_txt}`
    + (recat.cerrado ? ' (cerrado).' : ' (todavía en curso: los importes van a seguir subiendo).')
    + (recat.tabla_ok ? (recat.vigencia ? ` Categorías vigentes desde el ${recat.vigencia}.` : '') : ' No se pudieron leer las categorías de ARCA: probá Actualizar más tarde.');
  $('#recatFilas').innerHTML = recat.clientes.map((c, i) => {
    const avisar = ['sube', 'baja', 'excluido'].includes(c.cambio);
    const act = c.actual ? c.actual.categoria : 'sin categoría';
    const corr = c.excluido ? 'fuera del monotributo' : c.corresponde ? c.corresponde.categoria : '';
    const cuota = !c.excluido && c.corresponde && c.corresponde.cuota && c.cambio !== 'igual' ? ` · cuota nueva <strong>${fmt(c.corresponde.cuota)}</strong>` : '';
    return `<div class="recat-fila"><div class="recat-fila-h"><b>${esc(c.nombre)}</b><span class="recat-est ${c.cambio || ''}">${ESTADO_RECAT[c.cambio] || ''}</span></div>
      <div class="recat-fila-d">Facturado <strong>${fmt(c.facturado)}</strong> · categoría <strong>${act}</strong>${corr && corr !== act ? ` → <strong>${corr}</strong>` : ''}${cuota}</div>
      ${avisar ? `<div class="recat-av"><button type="button" data-recat="${i}" data-canal="whatsapp">Avisar por WhatsApp</button><button type="button" data-recat="${i}" data-canal="mail">Avisar por mail</button></div>` : ''}</div>`;
  }).join('');
}
function textoRecat(c) {
  const enCurso = !recat.cerrado, hola = `Hola ${c.nombre}, te escribimos por la recategorización del monotributo, que se hace hasta el ${recat.limite_txt}.`;
  const monto = `${enCurso ? 'En lo que va del período' : 'En el período'} (${recat.periodo_txt}) facturaste ${fmt(c.facturado)}.`;
  let cuerpo;
  if (c.excluido) cuerpo = `${monto} Ese monto supera el tope de la última categoría del monotributo, por lo que ${enCurso ? 'si sigue así quedarías' : 'quedás'} fuera del régimen. Necesitamos hablar para ver los pasos a seguir.`;
  else cuerpo = `${monto} Con ese monto ${enCurso ? 'te correspondería' : 'te corresponde'} pasar de la categoría ${c.actual.categoria} a la ${c.corresponde.categoria}`
    + (c.corresponde.cuota ? `, con una cuota mensual de ${fmt(c.corresponde.cuota)}` : '') + (recat.vigencia ? ` (valores vigentes desde el ${recat.vigencia})` : '') + '.'
    + ' Avisanos si cambió la superficie del local, los alquileres o el consumo de energía, porque también cuentan para la categoría.';
  return {asunto: `Recategorización del monotributo - ${c.nombre}`, cuerpo: `${hola}\n\n${cuerpo}\n\nSaludos,\nEstudio Contable José A. Quacquarini y Asoc.`};
}
$('#recatFilas').addEventListener('click', e => {
  const b = e.target.closest('[data-recat]'); if (!b) return;
  const c = recat.clientes[+b.dataset.recat], canal = b.dataset.canal, {asunto, cuerpo} = textoRecat(c);
  let destino;
  if (canal === 'mail') {
    if (!mailValido(c.email)) return toast('El cliente no tiene mail cargado: agregalo en "Cambiar datos"');
    destino = c.email;
  } else {
    destino = celularWa(c.celular);
    if (!destino) return toast('El cliente no tiene celular cargado (o está mal): corregilo en "Cambiar datos"');
  }
  const a = document.createElement('a');
  a.href = canal === 'mail' ? `mailto:${destino}?subject=${encodeURIComponent(asunto)}&body=${encodeURIComponent(cuerpo)}`
    : `https://wa.me/${destino}?text=${encodeURIComponent(cuerpo)}`;
  if (canal !== 'mail') { a.target = '_blank'; a.rel = 'noopener'; }
  a.click();
});
$('#btnRecatAct').onclick = () => cargarRecat(true);


/* ---------- El cliente cambia su contraseña ---------- */
$('#fClave').addEventListener('submit', async e => {
  e.preventDefault();
  if ($('#clNueva').value !== $('#clRepite').value) { $('#clRepite').focus(); return toast('Las dos contraseñas nuevas no coinciden'); }
  $('#btnClave').disabled = true;
  try {
    const r = await api('/me/clave', {method: 'POST', body: JSON.stringify({actual: $('#clActual').value, nueva: $('#clNueva').value})});
    guardarToken(r.token); $('#fClave').reset(); cerrarSheets(); toast('Listo: tu contraseña quedó cambiada');
  } catch (err) { toast(err.message); }
  finally { $('#btnClave').disabled = false; }
});
