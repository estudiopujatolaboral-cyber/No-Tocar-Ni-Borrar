# Estudio Quacquarini — sitio web y Facturá Fácil

Este repositorio tiene dos programas que se publican por separado, y lo que usan los dos queda afuera de sus carpetas.

| Carpeta / archivo | Qué es | Dónde se publica |
| --- | --- | --- |
| `pagina-web/` | La página del estudio: `index.html` (inicio) y una carpeta por sección (`estudio/`, `servicios/`, `vencimientos/`, `datos-utiles/`, `novedades/`, `contacto/`); lo que comparten las secciones en `css/`, `js/`, `img/`, `documentos/`; y `404.html`, `CNAME`, `robots.txt`, `sitemap.xml` | GitHub Pages → estudioquacquarini.com.ar |
| `facturar/` | Facturá Fácil (pantallas y servidor). Ver `facturar/LEEME.md` | Netlify → facturar.estudioquacquarini.com.ar |
| `datos/` | Datos oficiales (vencimientos, monotributo, Ganancias, feriados, etc.). Los usa la página web y Facturá Fácil (recategorización) | Se publica junto con la página web, en `/datos` |
| `scripts/` | Programas que actualizan `datos/` desde las fuentes oficiales | No se publica |
| `.github/workflows/` | Tareas automáticas: `actualizar-datos.yml` (todos los días) y `publicar-pagina.yml` (publica la página web) | — |

## Configuración que tiene que coincidir con estas carpetas

- **GitHub → Settings → Pages → Source:** "GitHub Actions" (la página se arma con `pagina-web/` + `datos/`).
- **Netlify → Site configuration → Build & deploy → Base directory:** `facturar`.

## Reglas

1. No dejar archivos sueltos en la raíz: cada cosa va en su carpeta. Si lo usan los dos programas, va afuera (como `datos/`).
2. Las páginas de cada sección cargan los datos con `../../datos/archivo.js` y las imágenes y estilos con `../img/`, `../css/`, etc.
3. Las direcciones viejas (por ejemplo `/vencimientos-iva.html`) llevan solas a la nueva gracias a `404.html`: si se agrega o mueve una página, sumarla ahí.
4. Nada de contraseñas ni claves en los archivos: el repositorio es público.
5. Juntar los cambios de Facturá Fácil antes de subirlos (cada publicación en Netlify gasta créditos).
