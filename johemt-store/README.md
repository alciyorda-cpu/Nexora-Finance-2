# Johemt Store — versión desplegable (Seenode)

Tienda online propia de Johemt, para Cuba, precios en CUP. Reconstrucción
independiente de la tienda web de Muse (v12) como app Node.js lista para
desplegar en Seenode. **No es la tienda de Muse**: cuentas, productos y
pedidos de esta versión viven en su propia base de datos de Seenode.

## Qué hace (igual que la v12)

- Entrada obligatoria con cuenta: registro / inicio de sesión con correo o
  teléfono de Cuba (+53, 8 dígitos) y contraseña (mínimo 4 caracteres).
- Perfil con foto (se achica sola a 1280 px antes de subir), nombre, correo,
  teléfono, provincia, dirección, y "Mis pedidos".
- Catálogo por categorías (Alimentos, Electrónica, Hogar, Cocina, Ropa,
  Otros) en CUP, búsqueda, carrito con contador siempre visible, fondo con
  las fotos de los productos cambiando cada 2 segundos (casi transparente).
- Pedidos con Transfermóvil / Zelle / Efectivo al entregar; los datos de
  cobro los pone Johemt y solo se muestran al pagar.
- Visor de fotos a pantalla completa (flechas, puntos, deslizar) con hasta
  8 fotos por producto; la primera es la portada.
- Panel del dueño oculto: 5 toques en "Johemt Store" + clave de dueño.
  Pestañas Productos / Pedidos (cambiar estado, llamar, WhatsApp) /
  Clientes (foto, contacto, pedidos, total gastado) / Cobros (datos de pago
  y cambio de clave de dueño).
- Modo oscuro / modo blanco, guardado en el teléfono.

## Productos reales incluidos (los únicos)

| Producto | Precio | Stock |
|---|---|---|
| Linterna | 8.000 CUP | 4 |
| Olla eléctrica 2L + espátula de silicona gratis | 30.000 CUP | 1 |

La foto de la olla (`public/img/olla.jpg`) es la foto real que mandó
Johemt. La linterna no tiene foto todavía: se muestra un dibujo con su
emoji hasta que Johemt le suba una desde el panel del dueño.

## Cómo funciona por dentro

- `server.js` — servidor Node.js sin framework (solo depende de `pg`).
  Sirve el frontend (`public/`) y la API `/api/*`.
- Base de datos: **PostgreSQL gestionado de Seenode** cuando existe
  `DATABASE_URL`. Sin esa variable usa `data/data.json` (SOLO para probar
  en local: en Seenode el disco es efímero y todo lo guardado ahí se
  pierde al reiniciar o redesplegar). Las fotos subidas se guardan como
  data-URL en la base de datos, así sobreviven a los redespliegues.
- Sin paso de compilación: `npm ci` (o `npm install`) y `node server.js`.
  Escucha en `0.0.0.0:$PORT` (en Seenode, Port = 80).

## Variables de entorno (en el panel de Seenode, nunca en el repo)

| Variable | Valor |
|---|---|
| `PORT` | 80 (el campo "Port" del servicio) |
| `DATABASE_URL` | Cadena de conexión de la base de datos de Seenode |
| `OWNER_PIN` | Clave inicial del panel del dueño. Johemt la cambia luego en Cobros; después queda guardada con hash en la base de datos. Si no se pone, el panel del dueño queda bloqueado. |

## Probar en local

```bash
npm install
PORT=3000 OWNER_PIN=una-clave-de-prueba DATA_FILE=/tmp/johemt-test.json node server.js
npm test   # 20 pruebas de humo contra http://127.0.0.1:3000
```

## Despliegue

Ver **DEPLOY.md** con los pasos exactos (GitHub → Seenode → base de
datos → dominio).
