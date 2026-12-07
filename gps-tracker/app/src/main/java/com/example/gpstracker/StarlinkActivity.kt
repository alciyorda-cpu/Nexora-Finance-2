package com.example.gpstracker

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Color
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import java.io.BufferedReader
import java.io.File
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlin.math.PI
import kotlin.math.asin
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

// Escáner de satélites Starlink visibles sobre tu posición.
// Funciona SIN internet: usa el catálogo Starlink guardado en el teléfono
// (archivo starlink.tle, incluido en la app y actualizable cuando hay
// conexión). Las posiciones se calculan en el teléfono con tu ubicación GPS.

private data class Tle(
    val name: String,
    val epochMillis: Long,
    val inclinationDeg: Double,
    val raanDeg: Double,
    val ecc: Double,
    val argPerigeeDeg: Double,
    val meanAnomalyDeg: Double,
    val meanMotionRevPerDay: Double
)

private data class VisibleSat(
    val name: String,
    val elevationDeg: Double,
    val azimuthDeg: Double,
    val rangeKm: Double,
    val altitudeKm: Double
)

class StarlinkActivity : Activity() {

    private var lat: Double? = null
    private var lon: Double? = null
    private var altM: Double = 0.0

    private lateinit var locationText: TextView
    private lateinit var statusText: TextView
    private lateinit var catalogText: TextView
    private lateinit var countText: TextView
    private lateinit var resultsContainer: LinearLayout
    private lateinit var scanButton: Button
    private lateinit var updateButton: Button

    private val mainHandler = Handler(Looper.getMainLooper())
    private var cachedTles: List<Tle>? = null
    private var cachedNewestEpoch: Long = 0L

    companion object {
        private const val CATALOG_FILE = "starlink.tle"
        private const val PREFS = "starlink_prefs"
        private const val KEY_CATALOG_TIME = "catalog_time"
        // CelesTrak solo permite descargar el mismo catálogo una vez cada 2 horas
        private const val MIN_UPDATE_INTERVAL_MS = 2L * 60 * 60 * 1000
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_starlink)

        locationText = findViewById(R.id.locationText)
        statusText = findViewById(R.id.statusText)
        catalogText = findViewById(R.id.catalogText)
        countText = findViewById(R.id.countText)
        resultsContainer = findViewById(R.id.resultsContainer)
        scanButton = findViewById(R.id.scanButton)
        updateButton = findViewById(R.id.updateButton)

        if (intent.hasExtra("lat") && intent.hasExtra("lon")) {
            lat = intent.getDoubleExtra("lat", 0.0)
            lon = intent.getDoubleExtra("lon", 0.0)
            altM = intent.getDoubleExtra("alt", 0.0)
            showLocation()
        } else {
            findLocation()
        }

        scanButton.setOnClickListener { scan() }
        updateButton.setOnClickListener { updateCatalog() }
        findViewById<Button>(R.id.backButton).setOnClickListener { finish() }

        // Carga el catálogo guardado en segundo plano para mostrar su fecha
        Thread {
            try {
                val tles = loadTles()
                mainHandler.post { showCatalogInfo(tles.size) }
            } catch (e: Exception) {
                mainHandler.post {
                    catalogText.text = "No se pudo cargar el catálogo guardado."
                    catalogText.setTextColor(Color.parseColor("#FF5252"))
                }
            }
        }.start()
    }

    private fun showLocation() {
        val la = lat ?: return
        val lo = lon ?: return
        locationText.text = String.format(
            Locale.US, "Tu posición: %.5f, %.5f", la, lo
        )
        locationText.setTextColor(Color.parseColor("#00E676"))
    }

    @SuppressLint("MissingPermission")
    private fun findLocation() {
        locationText.text = "Buscando tu ubicación GPS…"
        val lm = getSystemService(Context.LOCATION_SERVICE) as LocationManager
        try {
            val last = lm.getLastKnownLocation(LocationManager.GPS_PROVIDER)
            if (last != null) {
                lat = last.latitude
                lon = last.longitude
                altM = last.altitude
                showLocation()
                return
            }
        } catch (e: SecurityException) {
            locationText.text = "Sin permiso de ubicación"
            return
        }
        val listener = object : LocationListener {
            override fun onLocationChanged(loc: Location) {
                lat = loc.latitude
                lon = loc.longitude
                altM = loc.altitude
                showLocation()
                try { lm.removeUpdates(this) } catch (e: Exception) { }
            }
            override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
            override fun onProviderEnabled(provider: String) {}
            override fun onProviderDisabled(provider: String) {}
        }
        try {
            lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000L, 0f, listener)
        } catch (e: SecurityException) {
            locationText.text = "Sin permiso de ubicación"
        }
    }

    // Catálogo: primero la copia actualizada guardada en el teléfono;
    // si no hay, el catálogo incluido en la app. Sin internet en ningún caso.
    private fun loadTles(): List<Tle> {
        cachedTles?.let { return it }
        val lines: List<String> = try {
            val f = File(filesDir, CATALOG_FILE)
            if (f.exists() && f.length() > 1000) {
                f.readLines()
            } else {
                assets.open(CATALOG_FILE).bufferedReader().readLines()
            }
        } catch (e: Exception) {
            assets.open(CATALOG_FILE).bufferedReader().readLines()
        }
        val tles = parseTles(lines)
        if (tles.isEmpty()) throw RuntimeException("Catálogo vacío")
        cachedTles = tles
        cachedNewestEpoch = tles.maxOf { it.epochMillis }
        return tles
    }

    private fun parseTles(lines: List<String>): List<Tle> {
        val out = ArrayList<Tle>()
        var i = 0
        while (i + 2 < lines.size) {
            val name = lines[i].trim()
            val l1 = lines[i + 1]
            val l2 = lines[i + 2]
            if (l1.startsWith("1 ") && l2.startsWith("2 ")) {
                try {
                    out.add(parseTle(name, l1, l2))
                } catch (e: Exception) {
                    // Línea TLE mal formada: se salta ese satélite
                }
                i += 3
            } else {
                i += 1
            }
        }
        return out
    }

    private fun showCatalogInfo(total: Int) {
        val dateFmt = SimpleDateFormat("d MMM yyyy, HH:mm", Locale("es", "ES"))
        dateFmt.timeZone = TimeZone.getTimeZone("UTC")
        val dateStr = dateFmt.format(Date(cachedNewestEpoch))
        val ageHours = (System.currentTimeMillis() - cachedNewestEpoch) / 3600000.0
        val ageStr = if (ageHours < 48) {
            "hace ${ageHours.toInt()} h"
        } else {
            "hace ${(ageHours / 24).toInt()} días"
        }
        catalogText.text = "Catálogo: $total satélites · datos del $dateStr UTC ($ageStr)"
        catalogText.setTextColor(
            if (ageHours > 72) Color.parseColor("#FFC400") else Color.parseColor("#9FB3D9")
        )
    }

    private fun scan() {
        if (lat == null || lon == null) {
            Toast.makeText(this, "Espera a tener ubicación GPS para escanear", Toast.LENGTH_LONG).show()
            return
        }
        scanButton.isEnabled = false
        statusText.text = "Calculando satélites sobre ti… (sin internet)"
        statusText.setTextColor(Color.parseColor("#9FB3D9"))
        countText.text = ""
        resultsContainer.removeAllViews()

        val myLat = lat!!
        val myLon = lon!!
        val myAltKm = altM / 1000.0

        Thread {
            try {
                val tles = loadTles()
                val visible = computeVisible(tles, myLat, myLon, myAltKm, System.currentTimeMillis())
                mainHandler.post { showResults(tles.size, visible) }
            } catch (e: Exception) {
                mainHandler.post {
                    scanButton.isEnabled = true
                    statusText.text = "No se pudo cargar el catálogo guardado."
                    statusText.setTextColor(Color.parseColor("#FF5252"))
                }
            }
        }.start()
    }

    // Actualizar el catálogo: solo con internet, y como mucho una vez cada
    // 2 horas, que es lo que permite CelesTrak para el mismo catálogo.
    private fun updateCatalog() {
        val prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val lastUpdate = prefs.getLong(KEY_CATALOG_TIME, 0L)
        val sinceLast = System.currentTimeMillis() - lastUpdate
        if (sinceLast < MIN_UPDATE_INTERVAL_MS) {
            val mins = (MIN_UPDATE_INTERVAL_MS - sinceLast) / 60000
            Toast.makeText(
                this,
                "El catálogo ya está actualizado. CelesTrak solo deja descargar cada 2 horas (faltan $mins min).",
                Toast.LENGTH_LONG
            ).show()
            return
        }
        updateButton.isEnabled = false
        statusText.text = "Descargando catálogo nuevo…"
        statusText.setTextColor(Color.parseColor("#9FB3D9"))
        Thread {
            try {
                val lines = downloadFrom("https://celestrak.org/NORAD/elements/gp.php?GROUP=starlink&FORMAT=tle")
                val tles = parseTles(lines)
                if (tles.isEmpty()) throw RuntimeException("Catálogo vacío")
                File(filesDir, CATALOG_FILE).writeText(lines.joinToString("\n"))
                prefs.edit().putLong(KEY_CATALOG_TIME, System.currentTimeMillis()).apply()
                cachedTles = tles
                cachedNewestEpoch = tles.maxOf { it.epochMillis }
                mainHandler.post {
                    updateButton.isEnabled = true
                    showCatalogInfo(tles.size)
                    statusText.text = "Catálogo actualizado: ${tles.size} satélites. Ya puedes escanear sin internet."
                    statusText.setTextColor(Color.parseColor("#00E676"))
                }
            } catch (e: Exception) {
                mainHandler.post {
                    updateButton.isEnabled = true
                    val msg = e.message ?: ""
                    statusText.text = if (msg.contains("403")) {
                        "CelesTrak te bloqueó temporalmente (solo permite descargar cada 2 horas). Se sigue usando el catálogo guardado."
                    } else {
                        "No se pudo actualizar (revisa tu internet). Se sigue usando el catálogo guardado."
                    }
                    statusText.setTextColor(Color.parseColor("#FFC400"))
                }
            }
        }.start()
    }

    private fun downloadFrom(urlStr: String): List<String> {
        val url = URL(urlStr)
        val conn = url.openConnection() as HttpURLConnection
        conn.connectTimeout = 30000
        conn.readTimeout = 60000
        conn.setRequestProperty("User-Agent", "GPS-Tracker-Starlink-Scanner/1.0")
        conn.connect()
        if (conn.responseCode != HttpURLConnection.HTTP_OK) {
            throw RuntimeException("HTTP ${conn.responseCode}")
        }
        val lines = BufferedReader(InputStreamReader(conn.inputStream)).readLines()
        conn.disconnect()
        return lines
    }

    private fun parseTle(name: String, l1: String, l2: String): Tle {
        val epochYear = l1.substring(18, 20).trim().toInt()
        val epochDay = l1.substring(20, 32).trim().toDouble()
        val year = if (epochYear < 57) 2000 + epochYear else 1900 + epochYear
        val cal = Calendar.getInstance(TimeZone.getTimeZone("UTC"))
        cal.set(Calendar.YEAR, year)
        cal.set(Calendar.DAY_OF_YEAR, epochDay.toInt())
        cal.set(Calendar.HOUR_OF_DAY, 0)
        cal.set(Calendar.MINUTE, 0)
        cal.set(Calendar.SECOND, 0)
        cal.set(Calendar.MILLISECOND, 0)
        val epochMillis = cal.timeInMillis + ((epochDay - epochDay.toInt()) * 86400000.0).toLong()
        return Tle(
            name = name,
            epochMillis = epochMillis,
            inclinationDeg = l2.substring(8, 16).trim().toDouble(),
            raanDeg = l2.substring(17, 25).trim().toDouble(),
            ecc = ("0." + l2.substring(26, 33).trim()).toDouble(),
            argPerigeeDeg = l2.substring(34, 42).trim().toDouble(),
            meanAnomalyDeg = l2.substring(43, 51).trim().toDouble(),
            meanMotionRevPerDay = l2.substring(52, 63).trim().toDouble()
        )
    }

    private fun computeVisible(
        tles: List<Tle>,
        myLatDeg: Double,
        myLonDeg: Double,
        myAltKm: Double,
        nowMillis: Long
    ): List<VisibleSat> {
        val mu = 398600.4418 // km^3/s^2
        val latRad = Math.toRadians(myLatDeg)
        val lonRad = Math.toRadians(myLonDeg)
        val sinLat = sin(latRad)
        val cosLat = cos(latRad)
        val sinLon = sin(lonRad)
        val cosLon = cos(lonRad)

        // Posición del usuario en ECEF (WGS84, km)
        val aWgs = 6378.137
        val e2 = 0.00669437999014
        val nPrime = aWgs / sqrt(1.0 - e2 * sinLat * sinLat)
        val ux = (nPrime + myAltKm) * cosLat * cosLon
        val uy = (nPrime + myAltKm) * cosLat * sinLon
        val uz = (nPrime * (1.0 - e2) + myAltKm) * sinLat

        // Tiempo sidéreo de Greenwich (rad)
        val jd = nowMillis / 86400000.0 + 2440587.5
        val d = jd - 2451545.0
        var gmstHours = (18.697374558 + 24.06570982441908 * d) % 24.0
        if (gmstHours < 0) gmstHours += 24.0
        val gmst = Math.toRadians(gmstHours * 15.0)
        val cosG = cos(gmst)
        val sinG = sin(gmst)

        val visible = ArrayList<VisibleSat>()
        for (tle in tles) {
            val dtMin = (nowMillis - tle.epochMillis) / 60000.0
            val nRadPerMin = tle.meanMotionRevPerDay * 2.0 * PI / 1440.0
            val nRadPerSec = tle.meanMotionRevPerDay * 2.0 * PI / 86400.0
            val a = Math.cbrt(mu / (nRadPerSec * nRadPerSec)) // semieje mayor, km
            val e = tle.ecc
            var mAnom = Math.toRadians(tle.meanAnomalyDeg) + nRadPerMin * dtMin
            mAnom %= (2.0 * PI)
            if (mAnom < 0) mAnom += 2.0 * PI

            // Ecuación de Kepler (Newton)
            var eccAnom = mAnom
            repeat(8) {
                eccAnom -= (eccAnom - e * sin(eccAnom) - mAnom) / (1.0 - e * cos(eccAnom))
            }
            val xp = a * (cos(eccAnom) - e)
            val yp = a * sqrt(1.0 - e * e) * sin(eccAnom)
            val rKm = sqrt(xp * xp + yp * yp)

            val cosO = cos(Math.toRadians(tle.raanDeg))
            val sinO = sin(Math.toRadians(tle.raanDeg))
            val cosI = cos(Math.toRadians(tle.inclinationDeg))
            val sinI = sin(Math.toRadians(tle.inclinationDeg))
            val cosW = cos(Math.toRadians(tle.argPerigeeDeg))
            val sinW = sin(Math.toRadians(tle.argPerigeeDeg))

            // ECI (km)
            val xEci = (cosO * cosW - sinO * sinW * cosI) * xp + (-cosO * sinW - sinO * cosW * cosI) * yp
            val yEci = (sinO * cosW + cosO * sinW * cosI) * xp + (-sinO * sinW + cosO * cosW * cosI) * yp
            val zEci = (sinW * sinI) * xp + (cosW * sinI) * yp

            // ECI -> ECEF
            val xEcef = cosG * xEci + sinG * yEci
            val yEcef = -sinG * xEci + cosG * yEci
            val zEcef = zEci

            val dx = xEcef - ux
            val dy = yEcef - uy
            val dz = zEcef - uz
            val east = -sinLon * dx + cosLon * dy
            val north = -sinLat * cosLon * dx - sinLat * sinLon * dy + cosLat * dz
            val up = cosLat * cosLon * dx + cosLat * sinLon * dy + sinLat * dz
            val range = sqrt(east * east + north * north + up * up)
            if (range <= 0) continue
            val elev = Math.toDegrees(asin((up / range).coerceIn(-1.0, 1.0)))
            if (elev <= 10.0) continue
            val azim = (Math.toDegrees(atan2(east, north)) + 360.0) % 360.0
            visible.add(
                VisibleSat(
                    name = tle.name,
                    elevationDeg = elev,
                    azimuthDeg = azim,
                    rangeKm = range,
                    altitudeKm = rKm - 6371.0
                )
            )
        }
        return visible.sortedByDescending { it.elevationDeg }.take(50)
    }

    private fun showResults(total: Int, visible: List<VisibleSat>) {
        scanButton.isEnabled = true
        val time = SimpleDateFormat("HH:mm:ss", Locale.getDefault()).format(Date())
        val ageHours = (System.currentTimeMillis() - cachedNewestEpoch) / 3600000.0
        statusText.text = "Último escaneo: $time  •  Catálogo: $total satélites" +
            if (ageHours > 72) "  •  Datos de hace más de 3 días: las posiciones son aproximadas." else ""
        statusText.setTextColor(Color.parseColor("#9FB3D9"))
        countText.text = if (visible.isEmpty()) {
            "Ningún Starlink sobre el horizonte ahora mismo. Prueba de nuevo en unos minutos."
        } else {
            "${visible.size} Starlink visibles sobre ti ahora"
        }
        countText.setTextColor(
            if (visible.isEmpty()) Color.parseColor("#FFC400") else Color.parseColor("#00E676")
        )
        resultsContainer.removeAllViews()
        for (s in visible) {
            val row = LinearLayout(this)
            row.orientation = LinearLayout.VERTICAL
            row.setBackgroundResource(R.drawable.card_bg)
            row.setPadding(24, 20, 24, 20)
            val lp = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            )
            lp.setMargins(0, 0, 0, 12)
            row.layoutParams = lp

            val name = TextView(this)
            name.text = s.name
            name.setTextColor(Color.WHITE)
            name.textSize = 16f
            name.setTypeface(name.typeface, android.graphics.Typeface.BOLD)
            row.addView(name)

            val detail = TextView(this)
            detail.text = String.format(
                Locale.US,
                "Elevación %.0f°  •  Dirección %.0f°  •  Distancia %.0f km  •  Altura %.0f km",
                s.elevationDeg, s.azimuthDeg, s.rangeKm, s.altitudeKm
            )
            detail.setTextColor(Color.parseColor("#00E5FF"))
            detail.textSize = 13f
            detail.setPadding(0, 6, 0, 0)
            row.addView(detail)

            resultsContainer.addView(row)
        }
    }
}
