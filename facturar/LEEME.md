# Facturá Fácil — cómo está ordenado

Programa de facturación electrónica del Estudio Contable José A. Quacquarini y Asoc., conectado a ARCA.
Dirección: https://facturar.estudioquacquarini.com.ar (publicado en Netlify; en Netlify, "Base directory" = `facturar`).

## Accesos

- **Administrador**: pide el código del estudio. Entra a cualquier cliente con su CUIT y contraseña, agrega clientes, cambia datos, da de baja, ve la recategorización del monotributo y el certificado.
- **Cliente**: solo su CUIT y su contraseña. Factura y ve sus comprobantes. No puede cambiar su contraseña: se la da y se la cambia el estudio.

## Qué hay en cada lugar

| Archivo / carpeta | Para qué es |
| --- | --- |
| `index.html` | Todas las pantallas del programa |
| `app.js` | Lo que hace cada pantalla |
| `estilos.css` | Diseño |
| `pdf.js`, `qrcode.js`, `logo.png` | PDF del comprobante con su QR |
| `arca.html`, `arca.js` | Página del certificado del estudio (solo administrador) |
| `servidor/rutas.mjs` | Las direcciones `/api` y qué puede hacer cada acceso |
| `servidor/arca.mjs` | Conexión con ARCA (WSAA y factura electrónica) |
| `servidor/reglas.mjs` | Reglas de facturación (tipos, IVA, notas de crédito y débito) |
| `servidor/monotributo.mjs` | Recategorización (toma las categorías de la web del estudio) |
| `servidor/sesion.mjs` | Código del estudio, sesiones, contraseñas y freno de intentos |
| `servidor/db.mjs` | Base de datos (Neon); las tablas se crean solas |
| `netlify/functions/api.mjs` | Entrada del servidor en Netlify |
| `netlify.toml`, `package.json`, `package-lock.json` | Configuración de Netlify y librerías |

Variables en Netlify (Keys and secrets): `ACCESO_CODIGO`, `SESSION_SECRET`, `DATABASE_URL`.

## Reglas para mantenerlo ordenado

1. **Juntar los cambios y subirlos de una vez.** Cada Commit + Push que toca la carpeta `facturar` es una publicación y gasta 15 de los 300 créditos mensuales de Netlify (unas 20 por mes). Los créditos se renuevan una vez por mes (la fecha figura en Netlify, en Usage & billing).
2. **No guardar acá archivos sueltos** (capturas, pruebas, copias, PDFs): todo lo que está en esta carpeta se sube a GitHub y queda público.
3. **Nada de contraseñas ni claves en los archivos.** Van solo en las variables de Netlify.
4. **El código del estudio, el certificado y los cambios al programa los maneja solo el administrador.**
5. Antes de subir, abrir la página y probar: entrar como cliente, entrar como administrador y hacer una factura.
