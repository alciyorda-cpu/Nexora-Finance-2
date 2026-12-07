package com.example.gpstracker

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.net.wifi.WifiManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// Escáner de satélites que brindan internet (Starlink, OneWeb, Iridium,
// Globalstar). Funciona SIN internet, con los catálogos guardados en el
// teléfono.
//
// IMPORTANTE Y HONESTO: el teléfono NO se puede conectar directo a estos
// satélites. No tienen nada que ver con el WiFi del teléfono: hablan en
// frecuencias que el móvil no tiene, y el servicio es de pago con su
// antena. Lo que esta pantalla hace es mostrarte cuáles están sobre ti
// ahora y qué necesitarías para usarlos. El botón "Buscar WiFi Starlink"
// busca el WiFi de una antena Starlink encendida cerca de ti: a eso sí te
// puedes conectar, como a cualquier WiFi, con su contraseña.

class InternetSatsActivity : Activity() {

    private var lat: Double? = null
    private var lon: Double? = null
    private var altM: Double = 0.0

    private lateinit var locationText: TextView
    private lateinit var statusText: TextView
    private lateinit var catalogText: TextView
    private lateinit var countText: TextView
    private lateinit var resultsContainer: LinearLayout
    private lateinit var scanButton: Button
    private lateinit var wifiText: TextView

    private val mainHandler = Handler(Looper.getMainLooper())

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_internet_sats)

        locationText = findViewById(R.id.locationText)
        statusText = findViewById(R.id.statusText)
        catalogText = findViewById(R.id.catalogText)
        countText = findViewById(R.id.countText)
        resultsContainer = findViewById(R.id.resultsContainer)
        scanButton = findViewById(R.id.scanButton)
        wifiText = findViewById(R.id.wifiText)

        if (intent.hasExtra("lat") && intent.hasExtra("lon")) {
            lat = intent.getDoubleExtra("lat", 0.0)
            lon = intent.getDoubleExtra("lon", 0.0)
            altM = intent.getDoubleExtra("alt", 0.0)
            showLocation()
        } else {
            findLocation()
        }

        scanButton.setOnClickListener { scan() }
        findViewById<Button>(R.id.wifiButton).setOnClickListener { scanWifi() }
        findViewById<Button>(R.id.backButton).setOnClickListener { finish() }

        Thread {
            try {
                val total = loadAllTles().size
                mainHandler.post {
                    catalogText.text = "Catálogos guardados: $total satélites de internet (Starlink, OneWeb, Iridium, Globalstar) · sin internet"
                    catalogText.setTextColor(Color.parseColor("#9FB3D9"))
                }
            } catch (e: Exception) {
                mainHandler.post {
                    catalogText.text = "No se pudieron cargar los catálogos guardados."
                    catalogText.setTextColor(Color.parseColor("#FF5252"))
                }
            }
        }.start()
    }

    private fun showLocation() {
        val la = lat ?: return
        val lo = lon ?: return
        locationText.text = String.format(Locale.US, "Tu posición: %.5f, %.5f", la, lo)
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

    private fun loadAllTles(): List<Tle> {
        val all = ArrayList<Tle>()
        // Starlink: copia actualizada si existe, si no el catálogo incluido
        val starlinkLines: List<String> = try {
            val f = File(filesDir, "starlink.tle")
            if (f.exists() && f.length() > 1000) f.readLines()
            else assets.open("starlink.tle").bufferedReader().readLines()
        } catch (e: Exception) {
            assets.open("starlink.tle").bufferedReader().readLines()
        }
        all.addAll(parseTles(starlinkLines))
        all.addAll(parseTles(assets.open("oneweb.tle").bufferedReader().readLines()))
        all.addAll(parseTles(assets.open("iridium.tle").bufferedReader().readLines()))
        all.addAll(parseTles(assets.open("globalstar.tle").bufferedReader().readLines()))
        return all
    }

    private fun constellationOf(name: String): Pair<String, String> {
        return when {
            name.startsWith("STARLINK") -> "Starlink" to
                "Internet de banda ancha · Necesita antena Starlink + plan de pago. El teléfono no se conecta directo al satélite."
            name.startsWith("ONEWEB") -> "OneWeb" to
                "Internet de banda ancha · Necesita antena OneWeb + plan de pago."
            name.startsWith("IRIDIUM") -> "Iridium" to
                "Voz y datos para teléfonos satelitales · No es internet de banda ancha para un móvil normal."
            name.startsWith("GLOBALSTAR") -> "Globalstar" to
                "Voz, datos y mensajes SOS para teléfonos satelitales · No es internet para un móvil normal."
            else -> "Satélite" to ""
        }
    }

    private fun scan() {
        if (lat == null || lon == null) {
            Toast.makeText(this, "Espera a tener ubicación GPS para escanear", Toast.LENGTH_LONG).show()
            return
        }
        scanButton.isEnabled = false
        statusText.text = "Calculando satélites de internet sobre ti… (sin internet)"
        statusText.setTextColor(Color.parseColor("#9FB3D9"))
        countText.text = ""
        resultsContainer.removeAllViews()

        val myLat = lat!!
        val myLon = lon!!
        val myAltKm = altM / 1000.0

        Thread {
            try {
                val tles = loadAllTles()
                val visible = computeVisible(tles, myLat, myLon, myAltKm, System.currentTimeMillis())
                mainHandler.post { showResults(tles.size, visible) }
            } catch (e: Exception) {
                mainHandler.post {
                    scanButton.isEnabled = true
                    statusText.text = "No se pudieron cargar los catálogos guardados."
                    statusText.setTextColor(Color.parseColor("#FF5252"))
                }
            }
        }.start()
    }

    private fun showResults(total: Int, visible: List<VisibleSat>) {
        scanButton.isEnabled = true
        val time = SimpleDateFormat("HH:mm:ss", Locale.getDefault()).format(Date())
        statusText.text = "Último escaneo: $time  •  Catálogo: $total satélites"
        statusText.setTextColor(Color.parseColor("#9FB3D9"))
        countText.text = if (visible.isEmpty()) {
            "Ningún satélite de internet sobre el horizonte ahora mismo. Prueba de nuevo en unos minutos."
        } else {
            "${visible.size} satélites de internet visibles sobre ti ahora"
        }
        countText.setTextColor(
            if (visible.isEmpty()) Color.parseColor("#FFC400") else Color.parseColor("#00E676")
        )
        resultsContainer.removeAllViews()
        for (s in visible) {
            val (constellation, info) = constellationOf(s.name)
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
            name.text = "$constellation · ${s.name}"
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

            if (info.isNotEmpty()) {
                val infoView = TextView(this)
                infoView.text = info
                infoView.setTextColor(Color.parseColor("#9FB3D9"))
                infoView.textSize = 12f
                infoView.setPadding(0, 6, 0, 0)
                row.addView(infoView)
            }

            resultsContainer.addView(row)
        }
    }

    // Busca el WiFi de una antena Starlink encendida cerca de ti. Eso es
    // lo único a lo que el teléfono se puede "conectar": al WiFi de la
    // antena, no al satélite. Necesita el WiFi encendido.
    private fun scanWifi() {
        val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
        if (!wm.isWifiEnabled) {
            wifiText.text = "El WiFi está apagado. Enciéndelo para buscar redes Starlink cercanas."
            wifiText.setTextColor(Color.parseColor("#FFC400"))
            return
        }
        wifiText.text = "Buscando redes WiFi cercanas…"
        wifiText.setTextColor(Color.parseColor("#9FB3D9"))
        Thread {
            try { wm.startScan() } catch (e: Exception) { }
            try { Thread.sleep(3000) } catch (e: Exception) { }
            val results = try {
                wm.scanResults
            } catch (e: SecurityException) {
                null
            }
            val found = results?.filter {
                val ssid = it.SSID ?: ""
                ssid.contains("STARLINK", ignoreCase = true) || ssid.contains("STINKY", ignoreCase = true)
            } ?: emptyList()
            mainHandler.post {
                if (found.isNotEmpty()) {
                    val best = found.maxByOrNull { it.level }
                    wifiText.text = "¡Hay un WiFi Starlink cerca! Red: \"${best?.SSID}\" (señal ${best?.level} dBm). Toca el botón de abajo para abrir el WiFi y conectarte con su contraseña."
                    wifiText.setTextColor(Color.parseColor("#00E676"))
                    val openBtn = Button(this)
                    openBtn.text = "ABRIR AJUSTES WIFI"
                    openBtn.setBackgroundResource(R.drawable.btn_start)
                    openBtn.setTextColor(Color.WHITE)
                    openBtn.textSize = 15f
                    openBtn.setTypeface(openBtn.typeface, android.graphics.Typeface.BOLD)
                    val lp = LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.MATCH_PARENT, 112
                    )
                    lp.setMargins(0, 16, 0, 0)
                    openBtn.layoutParams = lp
                    openBtn.setOnClickListener {
                        startActivity(Intent(Settings.ACTION_WIFI_SETTINGS))
                    }
                    (wifiText.parent as LinearLayout).addView(openBtn)
                } else {
                    wifiText.text = "No se encontró ningún WiFi Starlink cerca. Eso solo aparece si hay una antena Starlink encendida cerca de ti."
                    wifiText.setTextColor(Color.parseColor("#FFC400"))
                }
            }
        }.start()
    }
}
