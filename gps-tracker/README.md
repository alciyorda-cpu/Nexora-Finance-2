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

## Uso

1. Instala el APK y concede el permiso de ubicación cuando lo pida.
2. Elige el modo (Caminando, Bicicleta, Moto o Auto).
3. Toca **Iniciar**. La velocidad aparece en grande, con la barra de progreso
   según el máximo del modo elegido.
4. **Reiniciar** pone en cero la velocidad máxima, el promedio y la distancia.
