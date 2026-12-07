// Conexión con ARCA: WSAA (autenticación con el certificado del estudio) + WSFEv1 (factura electrónica).
// El certificado es del estudio; cada cliente delega "Facturación Electrónica" al estudio y en cada
// pedido se manda la CUIT del cliente como representada.
// La clave privada se genera acá y se guarda cifrada en la base de datos: nunca sale del servidor.
import https from 'node:https';
import crypto from 'node:crypto';
import forge from 'node-forge';
import { XMLParser } from 'fast-xml-parser';
import { q, uno } from './db.mjs';

export class ArcaError extends Error {
  constructor(msg, codigos = []) { super(msg); this.codigos = codigos; }
}
export class ArcaSinRespuesta extends Error {}

const URLS = {
  homologacion: { wsaa: 'https://wsaahomo.afip.gov.ar/ws/services/LoginCms', wsfe: 'https://wswhomo.afip.gov.ar/wsfev1/service.asmx' },
  produccion: { wsaa: 'https://wsaa.afip.gov.ar/ws/services/LoginCms', wsfe: 'https://servicios1.afip.gov.ar/wsfev1/service.asmx' },
};
if (process.env.ARCA_URLS_PRUEBA) Object.assign(URLS.homologacion, JSON.parse(process.env.ARCA_URLS_PRUEBA)); // solo para pruebas en una PC

// 'simulado' (sin ARCA, CAE inventado), 'homologacion' (pruebas de ARCA) o 'produccion'
// Se elige en la página "Conexión con ARCA" (queda guardado en la base). Si nunca se eligió, vale ARCA_ENTORNO de Netlify.
const ENTORNOS = ['simulado', 'homologacion', 'produccion'];
let elegido = null, leido = 0;
export const entorno = () => {
  const e = (elegido || process.env.ARCA_ENTORNO || 'simulado').toLowerCase();
  return ENTORNOS.includes(e) ? e : 'simulado';
};
// Se llama al empezar cada pedido: relee la elección guardada (como mucho cada 15 segundos)
export async function cargarEntorno() {
  if (Date.now() - leido < 15000) return;
  const r = await uno("SELECT valor FROM ajustes WHERE clave = 'entorno'");
  elegido = r ? r.valor : null; leido = Date.now();
}
export async function elegirEntorno(e) {
  if (!ENTORNOS.includes(e)) throw new ArcaError('Entorno inválido');
  if (e !== 'simulado') {
    const cfg = await configuracion(e);
    if (!cfg?.certificado) throw new ArcaError(`Primero cargá el certificado de ${e === 'produccion' ? 'producción' : 'homologación'}`);
  }
  await q(`INSERT INTO ajustes (clave, valor) VALUES ('entorno', $1) ON CONFLICT (clave) DO UPDATE SET valor = $1`, [e]);
  elegido = e; leido = Date.now();
}

/* ---------- Clave privada cifrada en la base ---------- */
const llaveCifrado = () => {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 20) throw new Error('Falta configurar SESSION_SECRET (al menos 20 caracteres)');
  return crypto.createHash('sha256').update('arca-clave:' + s).digest();
};
function cifrar(texto) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', llaveCifrado(), iv);
  const datos = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), datos].map(b => b.toString('base64')).join('.');
}
function descifrar(guardado) {
  const [iv, tag, datos] = guardado.split('.').map(s => Buffer.from(s, 'base64'));
  const d = crypto.createDecipheriv('aes-256-gcm', llaveCifrado(), iv); d.setAuthTag(tag);
  return Buffer.concat([d.update(datos), d.final()]).toString('utf8');
}

export async function configuracion(ent = entorno()) {
  return uno('SELECT * FROM arca_config WHERE entorno = $1', [ent]);
}

// Paso 1: genera la clave privada y el pedido de certificado (CSR) para pegar en ARCA
export async function generarPedido(ent, cuit) {
  const claves = forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 });
  const csr = forge.pki.createCertificationRequest();
  csr.publicKey = claves.publicKey;
  csr.setSubject([
    { name: 'countryName', value: 'AR' },
    { name: 'organizationName', value: 'Estudio Quacquarini' },
    { name: 'commonName', value: 'facturafacil' + (ent === 'produccion' ? '' : 'homo') },
    { type: '2.5.4.5', value: 'CUIT ' + cuit }, // serialNumber
  ]);
  csr.sign(claves.privateKey, forge.md.sha256.create());
  const csrPem = forge.pki.certificationRequestToPem(csr);
  await q(`INSERT INTO arca_config (entorno, cuit, clave_cifrada, csr, certificado, cert_vence, actualizado)
           VALUES ($1, $2, $3, $4, NULL, NULL, now())
           ON CONFLICT (entorno) DO UPDATE SET cuit = $2, clave_cifrada = $3, csr = $4, certificado = NULL, cert_vence = NULL, actualizado = now()`,
    [ent, cuit, cifrar(forge.pki.privateKeyToPem(claves.privateKey)), csrPem]);
  await q('DELETE FROM ticket_arca WHERE entorno = $1', [ent]);
  return csrPem;
}

// Paso 2: guarda el certificado que devuelve ARCA (tiene que corresponder a la clave generada)
export async function guardarCertificado(ent, pem) {
  const cfg = await configuracion(ent);
  if (!cfg) throw new ArcaError('Primero generá el pedido de certificado');
  let cert;
  try { cert = forge.pki.certificateFromPem(String(pem).trim()); }
  catch (e) { throw new ArcaError('Eso no parece un certificado. Pegá el texto completo, desde -----BEGIN CERTIFICATE----- hasta -----END CERTIFICATE-----'); }
  const clave = forge.pki.privateKeyFromPem(descifrar(cfg.clave_cifrada));
  if (cert.publicKey.n.compareTo(clave.n) !== 0) {
    throw new ArcaError('Ese certificado no corresponde al último pedido generado acá. Usá el certificado emitido con el pedido que se muestra en esta página.');
  }
  await q('UPDATE arca_config SET certificado = $2, cert_vence = $3, actualizado = now() WHERE entorno = $1',
    [ent, forge.pki.certificateToPem(cert), cert.validity.notAfter.toISOString()]);
  await q('DELETE FROM ticket_arca WHERE entorno = $1', [ent]);
  return { vence: cert.validity.notAfter.toISOString().slice(0, 10), titular: cert.subject.getField('CN')?.value || '' };
}

/* ---------- Pedidos SOAP ---------- */
// Los servidores de ARCA usan claves DH cortas: se baja el nivel de seguridad solo para estas conexiones
const agente = new https.Agent({ keepAlive: true, ciphers: 'DEFAULT@SECLEVEL=1' });

function soap(url, accion, cuerpo, ms = 9000) {
  return new Promise((ok, mal) => {
    const datos = Buffer.from(cuerpo, 'utf8');
    const r = https.request(url, {
      method: 'POST', agent: agente, timeout: ms,
      headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: `"${accion}"`, 'Content-Length': datos.length },
    }, res => {
      const partes = [];
      res.on('data', d => partes.push(d));
      res.on('end', () => ok(Buffer.concat(partes).toString('utf8')));
    });
    r.on('timeout', () => r.destroy(new ArcaSinRespuesta('ARCA no respondió a tiempo')));
    r.on('error', e => mal(e instanceof ArcaSinRespuesta ? e : new ArcaSinRespuesta('No se pudo conectar con ARCA: ' + e.message)));
    r.end(datos);
  });
}

const parser = new XMLParser({ removeNSPrefix: true, ignoreAttributes: true, parseTagValue: false, trimValues: true });
const lista = x => x == null ? [] : Array.isArray(x) ? x : [x];
const esc = s => String(s).replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
const desesc = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

function cuerpoSoap(xml) {
  const doc = parser.parse(xml);
  const body = doc?.Envelope?.Body;
  if (!body) throw new ArcaSinRespuesta('Respuesta inesperada de ARCA');
  if (body.Fault) throw new ArcaError('ARCA: ' + (body.Fault.faultstring || body.Fault.Reason?.Text || 'error'));
  return body;
}

/* ---------- WSAA: ticket de acceso (dura 12 horas y se reutiliza) ---------- */
async function pedirTicket(ent, cfg) {
  const ahora = Date.now();
  const iso = t => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const tra = '<?xml version="1.0" encoding="UTF-8"?><loginTicketRequest version="1.0"><header>'
    + `<uniqueId>${Math.floor(ahora / 1000)}</uniqueId><generationTime>${iso(ahora - 600000)}</generationTime>`
    + `<expirationTime>${iso(ahora + 600000)}</expirationTime></header><service>wsfe</service></loginTicketRequest>`;

  const cert = forge.pki.certificateFromPem(cfg.certificado);
  const clave = forge.pki.privateKeyFromPem(descifrar(cfg.clave_cifrada));
  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(tra, 'utf8');
  p7.addCertificate(cert);
  p7.addSigner({
    key: clave, certificate: cert, digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
      { type: forge.pki.oids.signingTime, value: new Date() },
    ],
  });
  p7.sign();
  const cms = forge.util.encode64(forge.asn1.toDer(p7.toAsn1()).getBytes());

  const xml = await soap(URLS[ent].wsaa, '',
    '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:wsaa="http://wsaa.view.sua.dvadac.desein.afip.gov">'
    + `<soapenv:Header/><soapenv:Body><wsaa:loginCms><wsaa:in0>${cms}</wsaa:in0></wsaa:loginCms></soapenv:Body></soapenv:Envelope>`);
  const body = cuerpoSoap(xml);
  const ret = body.loginCmsResponse?.loginCmsReturn;
  if (!ret) throw new ArcaError('WSAA: respuesta sin ticket');
  const ta = parser.parse(desesc(ret)).loginTicketResponse;
  return { token: ta.credentials.token, sign: ta.credentials.sign, vence: ta.header.expirationTime };
}

async function ticket(ent) {
  const guardado = await uno("SELECT * FROM ticket_arca WHERE entorno = $1 AND vence > now() + interval '10 minutes'", [ent]);
  if (guardado) return guardado;
  const cfg = await configuracion(ent);
  if (!cfg?.certificado) throw new ArcaError(`Falta cargar el certificado de ${ent} (página Conexión con ARCA)`);
  let ta;
  try { ta = await pedirTicket(ent, cfg); }
  catch (e) {
    // Otro pedido sacó el ticket al mismo tiempo: se espera un momento y se usa ese
    if (/ya posee un TA valido/i.test(e.message)) {
      await new Promise(r => setTimeout(r, 1500));
      const otro = await uno('SELECT * FROM ticket_arca WHERE entorno = $1 AND vence > now()', [ent]);
      if (otro) return otro;
      throw new ArcaError('ARCA todavía tiene vigente un ticket anterior que se perdió. Se libera solo en unas horas.');
    }
    throw e;
  }
  await q(`INSERT INTO ticket_arca (entorno, token, sign, vence) VALUES ($1, $2, $3, $4)
           ON CONFLICT (entorno) DO UPDATE SET token = $2, sign = $3, vence = $4`, [ent, ta.token, ta.sign, ta.vence]);
  return ta;
}

/* ---------- WSFEv1 ---------- */
async function wsfe(metodo, cuitCliente, interior, ent = entorno()) {
  const ta = await ticket(ent);
  const auth = `<Auth><Token>${esc(ta.token)}</Token><Sign>${esc(ta.sign)}</Sign><Cuit>${cuitCliente}</Cuit></Auth>`;
  const xml = await soap(URLS[ent].wsfe, 'http://ar.gov.afip.dif.FEV1/' + metodo,
    '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>'
    + `<${metodo} xmlns="http://ar.gov.afip.dif.FEV1/">${auth}${interior}</${metodo}></soap:Body></soap:Envelope>`);
  return cuerpoSoap(xml)[metodo + 'Response'][metodo + 'Result'];
}
const errores = r => lista(r?.Errors?.Err).map(e => ({ code: +e.Code, msg: e.Msg }));
const textoErr = es => es.map(e => `${e.code}: ${e.msg}`).join(' | ');

export async function estadoServidores(ent = entorno()) {
  const xml = await soap(URLS[ent].wsfe, 'http://ar.gov.afip.dif.FEV1/FEDummy',
    '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><FEDummy xmlns="http://ar.gov.afip.dif.FEV1/"/></soap:Body></soap:Envelope>');
  const r = cuerpoSoap(xml).FEDummyResponse.FEDummyResult;
  return { app: r.AppServer, base: r.DbServer, autenticacion: r.AuthServer };
}

export async function ultimoAutorizado(cuit, pv, tipo, ent = entorno()) {
  const r = await wsfe('FECompUltimoAutorizado', cuit, `<PtoVta>${pv}</PtoVta><CbteTipo>${tipo}</CbteTipo>`, ent);
  const es = errores(r);
  if (es.length) throw new ArcaError(textoErr(es), es.map(e => e.code));
  return +r.CbteNro;
}

// Busca una factura en ARCA. Devuelve null si no existe.
export async function consultar(cuit, pv, tipo, numero) {
  const r = await wsfe('FECompConsultar', cuit,
    `<FeCompConsReq><CbteTipo>${tipo}</CbteTipo><CbteNro>${numero}</CbteNro><PtoVta>${pv}</PtoVta></FeCompConsReq>`);
  const es = errores(r);
  if (es.some(e => e.code === 602)) return null; // no existe
  if (es.length) throw new ArcaError(textoErr(es), es.map(e => e.code));
  const g = r.ResultGet;
  return { cae: g.CodAutorizacion, cae_vto: fechaIso(g.FchVto), importe_total: +g.ImpTotal };
}

const fechaIso = f => f ? `${f.slice(0, 4)}-${f.slice(4, 6)}-${f.slice(6, 8)}` : null;
const imp = n => Number(n).toFixed(2);

// Pide el CAE. f viene de prepararFactura() con el número ya asignado.
export async function solicitarCae(f) {
  const fecha = f.fecha.replace(/-/g, ''), esC = [11, 12, 13].includes(f.tipo_cbte); // factura, nota de débito y nota de crédito C: sin IVA
  // El orden de los campos es el del WSDL de ARCA: no cambiarlo
  let det = `<Concepto>${f.concepto}</Concepto><DocTipo>${f.doc_tipo}</DocTipo><DocNro>${f.doc_tipo === 99 ? 0 : f.doc_nro}</DocNro>`
    + `<CbteDesde>${f.numero}</CbteDesde><CbteHasta>${f.numero}</CbteHasta><CbteFch>${fecha}</CbteFch>`
    + `<ImpTotal>${imp(f.importe_total)}</ImpTotal><ImpTotConc>0.00</ImpTotConc>`
    + `<ImpNeto>${imp(esC ? f.importe_total : f.importe_neto)}</ImpNeto><ImpOpEx>0.00</ImpOpEx><ImpTrib>0.00</ImpTrib>`
    + `<ImpIVA>${imp(esC ? 0 : f.importe_iva)}</ImpIVA>`;
  if (f.concepto === 2 || f.concepto === 3) { // servicios: período facturado (el mes) y vencimiento del pago
    // En la nota de crédito, el período es el de la factura que corrige
    const [a, m] = (f.asociado ? f.asociado.fecha : f.fecha).split('-'), ultimo = new Date(Date.UTC(+a, +m, 0)).getUTCDate();
    det += `<FchServDesde>${a}${m}01</FchServDesde><FchServHasta>${a}${m}${String(ultimo).padStart(2, '0')}</FchServHasta><FchVtoPago>${fecha}</FchVtoPago>`;
  }
  det += `<MonId>PES</MonId><MonCotiz>1</MonCotiz><CondicionIVAReceptorId>${f.condicion_iva_receptor_id}</CondicionIVAReceptorId>`;
  if (f.asociado) { // nota de crédito: la factura que corrige
    const s = f.asociado;
    det += `<CbtesAsoc><CbteAsoc><Tipo>${s.tipo}</Tipo><PtoVta>${s.punto_venta}</PtoVta><Nro>${s.numero}</Nro>`
      + `<Cuit>${s.cuit}</Cuit><CbteFch>${s.fecha.replace(/-/g, '')}</CbteFch></CbteAsoc></CbtesAsoc>`;
  }
  if (!esC) det += `<Iva><AlicIva><Id>${f.alicuota_id}</Id><BaseImp>${imp(f.importe_neto)}</BaseImp><Importe>${imp(f.importe_iva)}</Importe></AlicIva></Iva>`;

  const r = await wsfe('FECAESolicitar', f.cuit,
    `<FeCAEReq><FeCabReq><CantReg>1</CantReg><PtoVta>${f.punto_venta}</PtoVta><CbteTipo>${f.tipo_cbte}</CbteTipo></FeCabReq>`
    + `<FeDetReq><FECAEDetRequest>${det}</FECAEDetRequest></FeDetReq></FeCAEReq>`);

  const resp = lista(r?.FeDetResp?.FECAEDetResponse)[0];
  const obs = lista(resp?.Observaciones?.Obs).map(o => ({ code: +o.Code, msg: o.Msg }));
  if (!resp || resp.Resultado !== 'A') {
    const todos = [...errores(r), ...obs];
    throw new ArcaError('ARCA rechazó la factura: ' + (textoErr(todos) || 'sin detalle'), todos.map(e => e.code));
  }
  return { cae: resp.CAE, cae_vto: fechaIso(resp.CAEFchVto), observaciones: textoErr(obs) };
}

// Para las pruebas sin ARCA
export function caeSimulado(fecha) {
  let s = '7'; for (let i = 0; i < 13; i++) s += crypto.randomInt(10);
  const d = new Date(fecha + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 10);
  return { cae: s, cae_vto: d.toISOString().slice(0, 10), observaciones: '' };
}
