# Despliegue de Johemt Store en Seenode — pasos exactos

Estado al preparar esta guía (2026-12-01):
- Cuenta Seenode YA existe: usuario `alci.yorda`, correo
  `alci.yorda@gmail.com`, espacio "Espacio de trabajo de alci.yorda",
  prueba gratis de 7 días empezada el 2026-12-01, **sin tarjeta**.
- La prueba termina ~2026-12-08. Después de la prueba las apps se pausan
  hasta agregar una forma de pago (los datos no se borran). Recarga
  mínima: $10.
- Costo verificado en seenode.com (2026-12-01): app web Basic $4/mes +
  base de datos gestionada Basic $4/mes = **$8/mes** en total, siempre
  encendida, sin dormirse. (Otra página de Seenode muestra $3/mes por la
  app; el precio a pagar es el que muestre el panel al crear el servicio.)
- El pago pasa por Stripe, que bloquea Cuba: para pagar después de la
  prueba probablemente hará falta la persona de confianza fuera de Cuba.
- **No hay dominio comprado todavía.** `johemtstore.shop` ($0.70),
  `.store` ($0.98), `.com` ($9.48) y `.cfd` ($0.61) estaban libres en
  Spaceship el 2026-12-01. El dominio se puede comprar después y agregarse
  sin redesplegar (paso 5).
- El código de esta carpeta NO está subido a ningún sitio todavía.

## Ruta verificada (documentación oficial de Seenode)

Fuente: https://seenode.com/docs/start/first-deploy,
https://seenode.com/docs/services/web-services,
https://seenode.com/docs/data/databases,
https://seenode.com/docs/networking/custom-domains (consultadas
2026-12-01). Resumen:

1. El código vive en un repo de **GitHub o GitLab**. Seenode lo clona,
   corre el build y el start, y lo publica en una URL `*.seenode.app`
   con SSL gratis.
2. **Web service**: Language Node.js, Build `npm ci` (o `npm install`),
   Start `npm start`, **Port 80**. El proceso debe escuchar en
   `0.0.0.0` y en ese puerto exacto (si no, da 502). Auto-deploy está
   apagado por defecto; se enciende en Settings si se quiere redesplegar
   con cada push.
3. **Base de datos**: PostgreSQL o MySQL gestionada. Se crea en el panel
   y se vincula a la app desde la pestaña Environment / Connection: las
   credenciales se copian como variables secretas `DATABASE_*` (o se
   pega la URI como `DATABASE_URL`). Esta app lee `DATABASE_URL`.
4. El disco del servicio es **efímero**: lo que se escriba ahí se pierde
   al reiniciar. Por eso esta app guarda cuentas, productos, pedidos y
   fotos en Postgres, no en archivos.
5. **Dominio propio**: en el servicio, pestaña Domains → Add custom
   domain → escribir el dominio → copiar los registros DNS que muestra
   Seenode (típicamente CNAME para `@` y para `www` apuntando al destino
   que muestra el panel — no adivinarlo) → crearlos en Spaceship →
   Verify domain. Seenode emite el certificado Let's Encrypt gratis; el
   dominio muestra "SSL Active" en minutos (hasta 24 h por propagación).
   En Spaceship el CNAME en el apex (`@`) solo funciona si el proveedor
   lo soporta; si no, usar el subdominio `www` como principal.

Ruta alternativa (no recomendada para este caso): desplegar una imagen
Docker (hay un `Dockerfile` en el repo) o usar el MCP de Seenode
(`https://mcp.seenode.com/mcp`, con OAuth) para que un agente cree el
servicio, la base de datos y el dominio desde el editor. Ambas necesitan
igualmente la cuenta de Seenode y el repo.

## Paso 1 — Crear el repositorio en GitHub (lo hace Johemt o el agente con su login)

Johemt ya tiene login guardado en github.com; **no usar ni pedir su
contraseña** — el inicio de sesión va por el flujo seguro / navegador.

1. En GitHub: New repository, nombre sugerido `johemt-store`,
   **privado** (la tienda no es código abierto), sin README inicial.
2. Subir el contenido de `~/workspace/johemt-store-deploy/` (sin
   `node_modules/` ni `data/`; están en `.gitignore`):
   ```bash
   cd ~/workspace/johemt-store-deploy
   git init && git add . && git commit -m "Johemt Store v1 para Seenode"
   git branch -M main
   git remote add origin https://github.com/<usuario>/johemt-store.git
   git push -u origin main
   ```
   (El nombre de usuario de GitHub de Johemt no está anotado aquí: se
   confirma al crear el repo.)

## Paso 2 — Crear la base de datos en Seenode

1. Entrar a https://seenode.com con la cuenta `alci.yorda`.
2. Dashboard → Databases → Create database → **PostgreSQL** (versión
   por defecto), tier **Basic** ($4/mes, 1 GB, 7 backups, 20 conexiones).
3. Nombre sugerido: `johemt-store-db`. Anotar la cadena de conexión
   (pestaña Connection → URI).

## Paso 3 — Crear el Web Service

1. Dashboard → Web → Create web service → Git repository → GitHub →
   autorizar si lo pide → elegir el repo `johemt-store`, rama `main`.
2. Configuración (Seenode la pre-rellena al detectar Node.js; confirmar):
   - Language: **Node.js**
   - Build command: `npm ci`
   - Start command: `npm start`
   - Port: **80**
   - Instance: **Basic** ($4/mes, 0.5 GB RAM, 0.2 CPU)
3. Environment (pestaña Environment del servicio), añadir:
   - `DATABASE_URL` = la URI copiada en el paso 2 (marcar como Secret)
   - `OWNER_PIN` = la clave de dueño que Johemt elija (marcar como
     Secret). **Es la clave del panel del dueño de la tienda pública**;
     no es la clave de Seenode ni la de GitHub. Johemt podrá cambiarla
     luego dentro del panel, en Cobros.
   - `PORT` = 80 (si el panel no lo pone solo)
4. Click **Create instance** y mirar los **Logs** hasta ver
   "Deploy is live".
5. Abrir la URL `https://<nombre>.seenode.app` y comprobar:
   - Se ve "Entra a la tienda" (login obligatorio).
   - El catálogo muestra solo 2 productos: Linterna (8.000 CUP) y Olla
     eléctrica 2L (30.000 CUP) con su foto.
   - Registrar un cliente de prueba, agregar la olla al carrito y hacer
     un pedido de prueba (luego Johemt lo puede cancelar en el panel).
   - Entrar al panel del dueño con 5 toques en "Johemt Store" + la
     clave de `OWNER_PIN`.

## Paso 4 — Después de la prueba (antes de ~2026-12-08)

Agregar una forma de pago en Seenode (Billing) para que la tienda no
se pause: recarga mínima $10. El pago va por Stripe; si la tarjeta de
Cuba no pasa, lo hace la persona de confianza fuera de Cuba con su
tarjeta/PayPal. Sin pago, la app se pausa al terminar la prueba (los
datos quedan guardados y se reanuda al pagar).

## Paso 5 — Dominio propio (cuando Johemt lo compre en Spaceship)

1. Comprar el dominio en Spaceship (ej. `johemtstore.shop`).
2. En Seenode: servicio → Domains → Add custom domain →
   `johemtstore.shop` → Get DNS config → copiar los registros.
3. En Spaceship: DNS del dominio → crear los registros exactamente
   como los muestra Seenode.
4. En Seenode: Verify domain → esperar a "SSL Active".
5. Opcional: Set as default, para que esa sea la dirección principal.

## Actualizar la tienda después

Cada cambio que Johemt pida se hace en el repo y se redespliega:
con Auto-deploy encendido basta con `git push`; si no, en el servicio
→ Deploy → Deploy latest. Los datos (cuentas, productos, pedidos,
fotos) viven en Postgres y **no se pierden** al redesplegar. No hay
que volver a crear la base de datos.

## Qué falta (necesita a Johemt o una tarea de navegador)

- [ ] Nombre de usuario de GitHub de Johemt + crear el repo y subir el
      código (su login de GitHub guardado; no pedir su contraseña).
- [ ] Crear la base de datos PostgreSQL Basic y copiar su `DATABASE_URL`.
- [ ] Crear el Web Service con los valores del paso 3.
- [ ] Elegir la `OWNER_PIN` inicial de la tienda pública (Johemt la
      dice; no va en archivos ni en el repo).
- [ ] Verificar la URL `*.seenode.app` en vivo (no se ha hecho: esta
      guía prepara el despliegue, no lo ejecuta).
- [ ] Antes del ~2026-12-08: forma de pago para que no se pause.
- [ ] (Opcional, después) Comprar el dominio y conectarlo (paso 5).
