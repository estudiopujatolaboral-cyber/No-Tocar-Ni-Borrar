// Base de datos Postgres (Netlify DB / Neon). Las tablas se crean solas la primera vez.
import pg from 'pg';

let pool, listo;

export function db() {
  if (!pool) {
    const url = process.env.DATABASE_URL || process.env.NETLIFY_DATABASE_URL;
    if (!url) throw new Error('Falta configurar la base de datos (variable DATABASE_URL)');
    const local = /localhost|127\.0\.0\.1/.test(url) || process.env.DB_SIN_SSL === '1'; // pruebas en una PC
    pool = new pg.Pool({ connectionString: url, max: 2, ssl: local ? false : { rejectUnauthorized: false } });
  }
  return pool;
}

export async function q(sql, params = []) {
  await preparar();
  return (await db().query(sql, params)).rows;
}
export const uno = async (sql, params) => (await q(sql, params))[0] || null;

async function preparar() {
  if (!listo) listo = db().query(ESQUEMA).catch(e => { listo = null; throw e; });
  return listo;
}

const ESQUEMA = `
CREATE TABLE IF NOT EXISTS clientes (
  cuit text PRIMARY KEY,
  razon_social text NOT NULL,
  domicilio text NOT NULL DEFAULT '',
  iibb text NOT NULL DEFAULT '',
  condicion_iva text NOT NULL,
  categoria text NOT NULL DEFAULT '',
  tope_anual numeric NOT NULL DEFAULT 0,
  ajuste_facturado_12m numeric NOT NULL DEFAULT 0,
  punto_venta int NOT NULL,
  concepto int NOT NULL DEFAULT 2,
  inicio_actividades text,
  password_hash text NOT NULL,
  pw_version int NOT NULL DEFAULT 1,
  activo boolean NOT NULL DEFAULT true,
  baja_en timestamptz,
  creado timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS nombre_fantasia text NOT NULL DEFAULT '';
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS email text NOT NULL DEFAULT '';
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS celular text NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS receptores (
  id serial PRIMARY KEY,
  cuit_cliente text NOT NULL REFERENCES clientes(cuit) ON DELETE CASCADE,
  doc_tipo int NOT NULL, doc_nro text NOT NULL, nombre text NOT NULL,
  domicilio text NOT NULL DEFAULT '', condicion_iva_receptor_id int NOT NULL,
  UNIQUE (cuit_cliente, doc_tipo, doc_nro)
);
CREATE TABLE IF NOT EXISTS facturas (
  id serial PRIMARY KEY,
  cuit_cliente text NOT NULL REFERENCES clientes(cuit),
  entorno text NOT NULL,
  tipo_cbte int NOT NULL, punto_venta int NOT NULL, numero int NOT NULL,
  fecha text NOT NULL, concepto int NOT NULL,
  doc_tipo int NOT NULL, doc_nro text NOT NULL, receptor_nombre text NOT NULL, receptor_domicilio text NOT NULL DEFAULT '',
  condicion_iva_receptor_id int NOT NULL, detalle text NOT NULL,
  importe_neto numeric NOT NULL, importe_iva numeric NOT NULL, importe_total numeric NOT NULL, alicuota_id int,
  condicion_venta text NOT NULL,
  estado text NOT NULL,            -- pendiente | autorizada | rechazada
  cae text, cae_vto text, observaciones text NOT NULL DEFAULT '',
  creado timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE facturas ADD COLUMN IF NOT EXISTS asociada_id int;
CREATE INDEX IF NOT EXISTS facturas_cliente ON facturas (cuit_cliente, id DESC);
CREATE TABLE IF NOT EXISTS arca_config (
  entorno text PRIMARY KEY, cuit text NOT NULL, clave_cifrada text NOT NULL, csr text NOT NULL,
  certificado text, cert_vence timestamptz, actualizado timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ajustes (clave text PRIMARY KEY, valor text NOT NULL);
CREATE TABLE IF NOT EXISTS ticket_arca (entorno text PRIMARY KEY, token text NOT NULL, sign text NOT NULL, vence timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS intentos_acceso (ip text PRIMARY KEY, n int NOT NULL DEFAULT 0, hasta timestamptz);
`;
