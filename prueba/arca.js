/* Conexión con ARCA: generar el pedido de certificado, cargar el certificado y probar la conexión.
   Necesita el código de acceso del estudio (se ingresa en la página principal). */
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
  if (r.status === 401) { location.href = './'; throw new Error('Ingresá el código del estudio'); }
  if (!r.ok) throw new Error(j && typeof j.detail === 'string' ? j.detail : 'Error ' + r.status);
  return j;
}

const NOMBRES_CORTOS = {simulado: 'modo simulado', homologacion: 'homologación', produccion: 'producción'};
const NOMBRES = {homologacion: 'Homologación (pruebas)', produccion: 'Producción (facturas reales)'};
const ACTIVO = {simulado: 'El servidor está en modo simulado: todavía no usa ARCA', homologacion: 'Facturá Fácil usa ARCA en homologación', produccion: 'Facturá Fácil usa ARCA en producción'};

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
      <div class="fila"><button class="btn probar" type="button">Probar conexión</button></div>
      <div class="salida" hidden></div>
    </div>` : ''}
  </section>`;
}

async function cargar() {
  if (!acceso) { location.href = './'; return; }
  try {
    const r = await api('/arca');
    $('#activo').textContent = ACTIVO[r.activo] || '';
    const op = (e, txt, sub) => `<button type="button" class="${r.activo === e ? 'on' : ''}" data-activo="${e}"${e !== 'simulado' && !r.entornos[e]?.certificado ? ' disabled title="Primero cargá el certificado"' : ''}>${txt}<small>${sub}</small></button>`;
    $('#cuerpo').innerHTML = `<section class="panel ent"><h2>Con qué trabaja Facturá Fácil</h2>
        <p class="hint">Cambia al instante para todo el estudio. Las facturas de cada modo se guardan por separado.</p>
        <div class="seg activo">${op('simulado', 'Simulado', 'sin ARCA, CAE inventado')}${op('homologacion', 'Homologación', 'ARCA de prueba, sin validez')}${op('produccion', 'Producción', 'facturas reales')}</div></section>`
      + ['homologacion', 'produccion'].map(e => bloque(e, r.entornos[e])).join('');
  } catch (e) { $('#cuerpo').innerHTML = `<p class="salida mal">${esc(e.message)}</p>`; }
}

document.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.activo) {
    const ent = b.dataset.activo;
    if (b.classList.contains('on')) return;
    if (ent === 'produccion' && !confirm('Desde ahora las facturas que se emitan van a ser REALES, con validez fiscal. ¿Seguimos?')) return;
    try { await api('/arca/activo', {entorno: ent}); toast('Listo: Facturá Fácil trabaja en ' + NOMBRES_CORTOS[ent]); cargar(); }
    catch (err) { toast(err.message); }
    return;
  }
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
