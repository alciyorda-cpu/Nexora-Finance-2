# GPS Tracker

Velocímetro GPS para Android: mide la velocidad en tiempo real con el GPS del
teléfono, con modos Caminando, Bicicleta, Moto y Auto, velocidad máxima y
promedio, distancia recorrida y lista de satélites visibles (GPS, GLONASS,
Galileo, BeiDou, QZSS, SBAS) con su señal en dB-Hz.

- Paquete: `com.example.gpstracker`
- Permisos: ubicación precisa (`ACCESS_FINE_LOCATION`) y GPS.
- La pantalla se mantiene encendida mientras la app está abierta.

## Cómo se compila el APK

### En GitHub (automático)
Cada vez que se sube un cambio a la rama `main`, la acción
`.github/workflows/build-apk.yml` compila el APK de depuración y lo deja
descargable en la pestaña **Actions** de este repositorio, como artefacto
`gps-tracker-debug`.

### En Android Studio
1. Abre esta carpeta como proyecto.
2. Espera a que Gradle sincronice.
3. **Build > Build App Bundle(s) / APK(s) > Build APK(s)**.

### Desde la terminal
```bash
gradle assembleDebug
# El APK queda en app/build/outputs/apk/debug/app-debug.apk
```

## Notas sobre el código

El código original que se subió usaba Jetpack Compose (`docs/MainActivity-compose-original.kt`
y `docs/AndroidManifest-original.xml`). La versión que compila aquí mantiene
exacta la lógica de ese código — el `Tracker` con la velocidad por GPS, el
filtro de ruido bajo 0.5 m/s, la distancia, los promedios y la lista de
satélites — pero con la pantalla hecha con vistas nativas de Android, para
que el proyecto compile sin descargar las librerías pesadas de Compose y el
APK salga ligero.

## Novedades v1.1

Diseño oscuro llamativo: fondo azul degradado, velocidad gigante que cambia
de color (verde, ámbar y rojo según lo cerca que estés del máximo del modo),
tarjetas para Máx / Prom / Dist, botones de modo en pastilla cian y botón
grande verde de Iniciar que se vuelve rojo al Detener.

## Novedades v1.2

Botón **Escáner de satélites Starlink**: abre una pantalla que descarga el
catálogo Starlink actual de CelesTrak y calcula, con tu posición GPS, qué
satélites Starlink están sobre el horizonte en ese momento (elevación mayor
de 10°), con su elevación, dirección, distancia y altura. Necesita internet
para descargar el catálogo; sin conexión avisa y no muestra datos viejos.

## Novedades v1.3

El escáner Starlink ahora funciona **sin internet**: el catálogo Starlink
(10.569 satélites, del 7 dic 2026) viene incluido en la app y el escaneo se
hace entero en el teléfono con tu posición GPS. La pantalla muestra la fecha
de los datos y su antigüedad; si tienen más de 3 días, avisa que las
posiciones son aproximadas. El botón **Actualizar catálogo** descarga uno
nuevo solo cuando hay internet, y como mucho una vez cada 2 horas, que es lo
que permite CelesTrak para el mismo catálogo (si lo intentas antes, te dice
cuánto falta).

## Novedades v1.4

Botón **Satélites de internet**: escanea sin internet los satélites que
brindan internet (Starlink, OneWeb, Iridium y Globalstar, con sus catálogos
del 7 dic 2026 incluidos en la app) y te dice cuáles están sobre ti y qué
necesitarías para usarlos. Ojo, y esto va en serio: el teléfono **no** se
puede conectar directo a estos satélites, necesitan su antena y un plan de
pago. Lo que sí puedes hacer es buscar el WiFi de una antena Starlink
encendida cerca de ti con el botón **Buscar WiFi Starlink cercano** y
conectarte a ese WiFi con su contraseña.

## Uso

1. Instala el APK y concede el permiso de ubicación cuando lo pida.
2. Elige el modo (Caminando, Bicicleta, Moto o Auto).
3. Toca **Iniciar**. La velocidad aparece en grande, con la barra de progreso
   según el máximo del modo elegido.
4. **Reiniciar** pone en cero la velocidad máxima, el promedio y la distancia.
