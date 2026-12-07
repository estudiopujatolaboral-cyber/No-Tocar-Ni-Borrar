/* Conexión con ARCA: generar el pedido de certificado, cargar el certificado y probar la conexión.
   Necesita el código de acceso del estudio (se ingresa en la página principal). */
// Solo funciona en su dirección: abierta desde otro lado, lleva a la real
if (!/^facturar\.estudioquacquarini\.com\.ar$|\.netlify\.app$|^localhost$|^127\.0\.0\.1$/.test(location.hostname)) location.replace('https://facturar.estudioquacquarini.com.ar/arca.html');
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const fmtCuit = c => (c && c.length === 11) ? `${c.slice(0, 2)}-${c.slice(2, 10)}-${c.slice(10)}` : (c || '');
let acceso = null;
try { acceso = localStorage.getItem('ff_acceso_srv') || sessionStorage.getItem('ff_acceso_srv'); } catch (e) {}

function toast(t) { const e = $('#toast'); e.textContent = t; e.style.display = 'block'; clearTimeout(e._t); e._t = setTimeout(() => e.style.display = 'none', 4000); }

async function api(path, body) {
  const r = await fetch('/api' + path, {
    method: body ? 'POST' : 'GET',
    headers: {'Content-Type': 'application/json', 'X-Acceso': acceso || ''},
    body: body ? JSON.stringify(body) : undefined,
  });
  let j = null; try { j = await r.json(); } catch (e) {}
  if (r.status === 401 && !path.startsWith('/acceso')) { pedirCodigo(); throw new Error('Ingresá el código del estudio'); }
  if (!r.ok) throw new Error(j && typeof j.detail === 'string' ? j.detail : 'Error ' + r.status);
  return j;
}

const NOMBRES = {produccion: 'Certificado del estudio'};
// Franja de arriba: si está conectado a ARCA
async function estado() {
  const t = $('#activo');
  try {
    const r = await api('/arca/estado');
    t.textContent = r.conectado ? '● Conectado a ARCA' : '● Sin conexión con ARCA: ' + r.motivo;
    t.className = 'topbar-prueba ' + (r.conectado ? 'real' : 'sin');
  } catch (e) { t.textContent = '● Sin conexión con el servidor'; t.className = 'topbar-prueba sin'; }
}

function bloque(ent, d) {
  const homo = ent === 'homologacion';
  const estado = !d ? '<span class="estado">Sin configurar</span>'
    : d.certificado ? `<span class="estado ok">Certificado cargado · vence ${esc(String(d.cert_vence).slice(0, 10).split('-').reverse().join('/'))}</span>`
    : '<span class="estado">Falta el certificado</span>';
  return `<section class="panel ent" data-ent="${ent}">
    <h2>${NOMBRES[ent]} ${estado}</h2>
    <div class="paso">
      <h3>1. Pedido de certificado</h3>
      <p class="hint">Se genera una vez. Si generás otro, el certificado anterior deja de servir y hay que pedir uno nuevo en ARCA.</p>
      <label>CUIT del estudio (titular del certificado)</label>
      <div class="fila"><input class="cuit" style="flex:1;min-width:200px" inputmode="numeric" placeholder="20-12345678-9" value="${esc(fmtCuit(d?.cuit || ''))}">
        <button class="btn ${d ? 'sec' : ''} generar" type="button">${d ? 'Generar uno nuevo' : 'Generar pedido'}</button></div>
      ${d ? `<label>Pedido (CSR): copialo entero y pegalo en ARCA</label><textarea class="csr" readonly>${esc(d.csr)}</textarea>
        <div class="fila"><button class="btn sec copiar" type="button">Copiar pedido</button><button class="btn sec bajar" type="button">Descargar como archivo .csr</button></div>
        <ol class="hint">${homo
          ? '<li>Entrá a ARCA con la clave fiscal del estudio y abrí <b>WSASS – Autogestión Certificados Homologación</b> (si no aparece, agregalo en el Administrador de Relaciones de Clave Fiscal).</li><li>En <b>Nuevo certificado</b>, poné un nombre (por ejemplo <i>facturafacilhomo</i>), pegá el pedido y tocá <b>Crear DN y obtener certificado</b>.</li><li>Copiá el certificado que aparece y pegalo en el paso 2.</li><li>En <b>Crear autorización a servicio</b>, elegí ese certificado y el servicio <b>wsfe</b>.</li>'
          : '<li>Entrá a ARCA con la clave fiscal del estudio y abrí <b>Administración de Certificados Digitales</b>.</li><li>Agregá un alias (por ejemplo <i>facturafacil</i>), subí el pedido guardado como archivo <b>.csr</b> y descargá el certificado.</li><li>Abrí el certificado con el Bloc de notas, copiá todo y pegalo en el paso 2.</li><li>En <b>Administrador de Relaciones de Clave Fiscal</b> → Nueva relación → ARCA → Web Services → <b>Facturación Electrónica</b>, elegí como representante ese certificado (computador fiscal).</li>'}</ol>` : ''}
    </div>
    ${d ? `<div class="paso">
      <h3>2. Certificado de ARCA</h3>
      <label>Pegá el certificado (desde -----BEGIN CERTIFICATE----- hasta -----END CERTIFICATE-----)</label>
      <textarea class="cert" placeholder="-----BEGIN CERTIFICATE-----"></textarea>
      <div class="fila"><button class="btn guardar" type="button">Guardar certificado</button></div>
    </div>` : ''}
    ${d?.certificado ? `<div class="paso">
      <h3>3. Probar la conexión</h3>
      <p class="hint">${homo ? 'En homologación se prueba con el CUIT del estudio y cualquier punto de venta.' : 'Con el CUIT de un cliente que ya haya delegado el servicio y su punto de venta Web Services.'}</p>
      <div class="fila-3">
        <div><label>CUIT a probar</label><input class="pcuit" inputmode="numeric" value="${esc(fmtCuit(d.cuit))}"></div>
        <div><label>Punto de venta</label><input class="ppv" type="number" min="1" value="1"></div>
        <div><label>Tipo</label><select class="ptipo"><option value="11">Factura C</option><option value="1">Factura A</option><option value="6">Factura B</option></select></div>
      </div>
      <div class="fila"><button class="btn probar" type="button">Probar conexión</button><button class="btn sec borrar" type="button">Borrar todo</button></div>
      <div class="salida" hidden></div>
    </div>` : ''}
  </section>`;
}

// Sin el código del estudio guardado en esta pestaña: se pide acá mismo (antes mandaba a la página principal)
function pedirCodigo() {
  acceso = null;
  try { localStorage.removeItem('ff_acceso_srv'); sessionStorage.removeItem('ff_acceso_srv'); } catch (e) {}
  $('#activo').textContent = '';
  $('#cuerpo').innerHTML = `<form class="panel ent" id="fCodigo" style="max-width:460px">
      <h2>Código del estudio</h2>
      <label for="cod">Código de acceso</label><input id="cod" type="password" autocomplete="off" required>
      <div class="fila"><button class="btn" type="submit">Entrar</button></div>
      <p class="hint" id="codMsg"></p></form>`;
  $('#cod').focus();
  $('#fCodigo').onsubmit = async e => {
    e.preventDefault();
    try {
      const r = await api('/acceso', {codigo: $('#cod').value});
      acceso = r.acceso;
      try { sessionStorage.setItem('ff_acceso_srv', acceso); } catch (err) {}
      cargar();
    } catch (err) { $('#codMsg').textContent = err.message; $('#cod').select(); }
  };
}

async function cargar() {
  if (!acceso) return pedirCodigo();
  try {
    const r = await api('/arca');
    $('#cuerpo').innerHTML = bloque('produccion', r.produccion);
    estado();
  } catch (e) { if (acceso) $('#cuerpo').innerHTML = `<p class="salida mal">${esc(e.message)}</p>`; }
}

document.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  const s = b.closest('[data-ent]'), ent = s && s.dataset.ent;
  if (!ent) return;
  try {
    if (b.classList.contains('generar')) {
      const cuit = s.querySelector('.cuit').value.replace(/\D/g, '');
      if (b.classList.contains('sec') && !confirm('Se va a generar un pedido nuevo y el certificado actual deja de servir. ¿Seguimos?')) return;
      b.disabled = true; b.textContent = 'Generando…';
      await api('/arca/pedido', {entorno: ent, cuit});
      toast('Pedido generado: copialo y pegalo en ARCA'); return cargar();
    }
    if (b.classList.contains('copiar')) {
      const t = s.querySelector('.csr'); t.select();
      try { await navigator.clipboard.writeText(t.value); } catch (err) { document.execCommand('copy'); }
      return toast('Pedido copiado');
    }
    if (b.classList.contains('bajar')) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([s.querySelector('.csr').value], {type: 'application/pkcs10'}));
      a.download = ent === 'produccion' ? 'facturafacil.csr' : 'facturafacilhomo.csr'; a.click();
      return;
    }
    if (b.classList.contains('guardar')) {
      const r = await api('/arca/certificado', {entorno: ent, certificado: s.querySelector('.cert').value});
      toast(`Certificado guardado: vence el ${r.vence.split('-').reverse().join('/')}`); return cargar();
    }
    if (b.classList.contains('borrar')) {
      s.querySelector('.pcuit').value = ''; s.querySelector('.ppv').value = ''; s.querySelector('.ptipo').value = '11';
      const out = s.querySelector('.salida'); out.hidden = true; out.textContent = ''; out.className = 'salida';
      s.querySelector('.pcuit').focus(); return;
    }
    if (b.classList.contains('probar')) {
      const out = s.querySelector('.salida');
      b.disabled = true; out.hidden = false; out.className = 'salida'; out.textContent = 'Conectando con ARCA…';
      try {
        const r = await api('/arca/probar', {entorno: ent, cuit: s.querySelector('.pcuit').value, punto_venta: +s.querySelector('.ppv').value, tipo_cbte: +s.querySelector('.ptipo').value});
        out.textContent = r.pasos.join('\n'); out.classList.add(r.ok ? 'bien' : 'mal');
      } finally { b.disabled = false; }
    }
  } catch (err) { toast(err.message); b.disabled = false; if (b.classList.contains('generar')) cargar(); }
});

cargar();
