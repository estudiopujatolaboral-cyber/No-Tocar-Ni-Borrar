// Código de acceso del estudio (distingue mayúsculas y minúsculas), sesiones de clientes y contraseñas
import crypto from 'node:crypto';
import { ErrorHttp } from './reglas.mjs';
import { q, uno } from './db.mjs';

const secreto = () => {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 20) throw new Error('Falta configurar SESSION_SECRET (al menos 20 caracteres)');
  return s;
};
const b64 = b => Buffer.from(b).toString('base64url');
const firma = datos => crypto.createHmac('sha256', secreto()).update(datos).digest('base64url');

export function firmar(obj, horas) {
  const datos = b64(JSON.stringify({ ...obj, exp: Date.now() + horas * 3600e3 }));
  return datos + '.' + firma(datos);
}
export function leer(token, tipo) {
  const [datos, f] = String(token || '').split('.');
  if (!datos || !f) return null;
  const esperada = firma(datos);
  if (f.length !== esperada.length || !crypto.timingSafeEqual(Buffer.from(f), Buffer.from(esperada))) return null;
  const obj = JSON.parse(Buffer.from(datos, 'base64url').toString('utf8'));
  return obj.t === tipo && obj.exp > Date.now() ? obj : null;
}

/* ---------- Código de acceso del estudio (lo controla el servidor) ---------- */
const MAX_INTENTOS = 5, ESPERA_SEG = 15 * 60; // 5 códigos mal seguidos → 15 minutos de espera

export async function validarAcceso(codigo, recordar, ip) {
  const real = String(process.env.ACCESO_CODIGO || '').trim();
  if (!real) throw new ErrorHttp(503, 'Falta configurar el código de acceso del estudio (ACCESO_CODIGO)');
  const reg = await uno('SELECT n, hasta FROM intentos_acceso WHERE ip = $1', [ip]);
  if (reg?.hasta && new Date(reg.hasta) > new Date()) {
    throw new ErrorHttp(429, `Demasiados intentos. Probá de nuevo en ${Math.ceil((new Date(reg.hasta) - Date.now()) / 1000)} segundos.`);
  }
  const h = s => crypto.createHash('sha256').update(s).digest();
  const ok = crypto.timingSafeEqual(h(String(codigo || '').trim()), h(real));
  if (!ok) {
    const n = (reg?.n || 0) + 1;
    const bloquear = n >= MAX_INTENTOS;
    await q(`INSERT INTO intentos_acceso (ip, n, hasta) VALUES ($1, $2, $3)
             ON CONFLICT (ip) DO UPDATE SET n = $2, hasta = $3`,
      [ip, bloquear ? 0 : n, bloquear ? new Date(Date.now() + ESPERA_SEG * 1000) : null]);
    throw new ErrorHttp(401, bloquear ? 'Demasiados intentos. Esperá 15 minutos.' : 'Código incorrecto.');
  }
  if (reg) await q('DELETE FROM intentos_acceso WHERE ip = $1', [ip]);
  return firmar({ t: 'acceso' }, recordar ? 24 * 90 : 12);
}

/* ---------- Ingreso de los clientes sin el código del estudio: 5 errores seguidos → 15 minutos de espera ---------- */
export async function frenoLogin(ip) {
  const reg = await uno('SELECT n, hasta FROM intentos_acceso WHERE ip = $1', ['cli:' + ip]);
  if (reg?.hasta && new Date(reg.hasta) > new Date()) {
    throw new ErrorHttp(429, `Demasiados intentos. Probá de nuevo en ${Math.ceil((new Date(reg.hasta) - Date.now()) / 60000)} minutos.`);
  }
  return {
    async fallo() {
      const n = (reg?.n || 0) + 1, bloquear = n >= MAX_INTENTOS;
      await q(`INSERT INTO intentos_acceso (ip, n, hasta) VALUES ($1, $2, $3) ON CONFLICT (ip) DO UPDATE SET n = $2, hasta = $3`,
        ['cli:' + ip, bloquear ? 0 : n, bloquear ? new Date(Date.now() + ESPERA_SEG * 1000) : null]);
      if (bloquear) throw new ErrorHttp(429, 'Demasiados intentos. Esperá 15 minutos.');
    },
    async ok() { if (reg) await q('DELETE FROM intentos_acceso WHERE ip = $1', ['cli:' + ip]); },
  };
}

/* ---------- Contraseñas de los clientes (scrypt) ---------- */
export function hashClave(clave) {
  const sal = crypto.randomBytes(16);
  return 'scrypt$' + sal.toString('base64') + '$' + crypto.scryptSync(clave, sal, 32).toString('base64');
}
export function claveOk(clave, guardado) {
  const [, sal, hash] = String(guardado).split('$');
  if (!sal || !hash) return false;
  const calc = crypto.scryptSync(String(clave), Buffer.from(sal, 'base64'), 32);
  return crypto.timingSafeEqual(calc, Buffer.from(hash, 'base64'));
}

// Sesión de un cliente: se invalida si le cambian la contraseña
// modo: 'estudio' (entró un empleado con el código del estudio) o 'cliente' (entró el cliente con su CUIT y contraseña)
export const abrirSesion = (c, modo = 'estudio') => ({ token: firmar({ t: 'sesion', cuit: c.cuit, v: c.pw_version, m: modo }, 12), nombre: c.razon_social, modo });
