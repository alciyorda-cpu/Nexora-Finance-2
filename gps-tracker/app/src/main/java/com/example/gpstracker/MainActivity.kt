package com.example.gpstracker

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.location.GnssStatus
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import java.util.Locale

enum class Mode(val label: String, val maxKmh: Float) {
    WALK("Caminando", 10f),
    BIKE("Bicicleta", 50f),
    MOTO("Moto", 180f),
    CAR("Auto", 220f)
}

data class Sat(val id: Int, val constellation: String, val cn0: Float, val used: Boolean)

class Tracker(ctx: Context, private val onUpdate: () -> Unit) {
    private val appCtx = ctx.applicationContext
    private val lm = appCtx.getSystemService(Context.LOCATION_SERVICE) as LocationManager
    private val mainHandler = Handler(Looper.getMainLooper())

    var running = false
    var speedKmh = 0.0
    var maxKmh = 0.0
    var avgKmh = 0.0
    var distanceM = 0.0
    var accuracyM: Float? = null
    var sats: List<Sat> = emptyList()

    private var last: Location? = null
    var lastLocation: Location? = null
    private var movingMs = 0L

    private fun notifyUpdate() {
        mainHandler.post { onUpdate() }
    }

    private val locListener = LocationListener { onLocation(it) }

    @Suppress("DEPRECATION")
    private val gnss = object : GnssStatus.Callback() {
        override fun onSatelliteStatusChanged(status: GnssStatus) {
            sats = (0 until status.satelliteCount).map { i ->
                Sat(
                    id = status.getSvid(i),
                    constellation = constellationName(status.getConstellationType(i)),
                    cn0 = status.getCn0DbHz(i),
                    used = status.usedInFix(i)
                )
            }.sortedByDescending { it.cn0 }
            notifyUpdate()
        }
    }

    private fun constellationName(type: Int) = when (type) {
        GnssStatus.CONSTELLATION_GPS -> "GPS"
        GnssStatus.CONSTELLATION_GLONASS -> "GLONASS"
        GnssStatus.CONSTELLATION_GALILEO -> "Galileo"
        GnssStatus.CONSTELLATION_BEIDOU -> "BeiDou"
        GnssStatus.CONSTELLATION_QZSS -> "QZSS"
        GnssStatus.CONSTELLATION_SBAS -> "SBAS"
        else -> "Otro"
    }

    private fun onLocation(loc: Location) {
        accuracyM = if (loc.hasAccuracy()) loc.accuracy else null
        val prev = last
        last = loc
        lastLocation = loc

        // Velocidad: la del GPS (efecto Doppler, más precisa) o calculada
        var ms = when {
            loc.hasSpeed() -> loc.speed.toDouble()
            prev != null -> {
                val dt = (loc.time - prev.time) / 1000.0
                if (dt > 0) loc.distanceTo(prev) / dt else 0.0
            }
            else -> 0.0
        }
        // Filtro de ruido: bajo 0.5 m/s se considera detenido
        if (ms < 0.5) ms = 0.0

        speedKmh = ms * 3.6
        if (speedKmh > maxKmh) maxKmh = speedKmh

        if (prev != null && ms > 0.0 && (loc.accuracy <= 25f)) {
            distanceM += loc.distanceTo(prev)
            movingMs += (loc.time - prev.time).coerceAtLeast(0)
            if (movingMs > 0) avgKmh = distanceM / (movingMs / 1000.0) * 3.6
        }
        notifyUpdate()
    }

    @SuppressLint("MissingPermission")
    @Suppress("DEPRECATION")
    fun start() {
        if (running) return
        lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000L, 0f, locListener)
        lm.registerGnssStatusCallback(gnss, Handler(Looper.getMainLooper()))
        running = true
        notifyUpdate()
    }

    @Suppress("DEPRECATION")
    fun stop() {
        if (!running) return
        lm.removeUpdates(locListener)
        lm.unregisterGnssStatusCallback(gnss)
        running = false
        speedKmh = 0.0
        notifyUpdate()
    }

    fun reset() {
        speedKmh = 0.0; maxKmh = 0.0; avgKmh = 0.0; distanceM = 0.0
        movingMs = 0L; last = null
        notifyUpdate()
    }
}

class MainActivity : Activity() {
    private lateinit var tracker: Tracker
    private var mode = Mode.WALK

    private lateinit var speedText: TextView
    private lateinit var progressBar: ProgressBar
    private lateinit var maxText: TextView
    private lateinit var avgText: TextView
    private lateinit var distText: TextView
    private lateinit var startButton: Button
    private lateinit var satsText: TextView
    private lateinit var satsContainer: LinearLayout
    private lateinit var modeButtons: Map<Mode, Button>

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        setContentView(R.layout.activity_main)

        tracker = Tracker(this) { updateUi() }

        speedText = findViewById(R.id.speedText)
        progressBar = findViewById(R.id.progressBar)
        maxText = findViewById(R.id.maxText)
        avgText = findViewById(R.id.avgText)
        distText = findViewById(R.id.distText)
        startButton = findViewById(R.id.startButton)
        satsText = findViewById(R.id.satsText)
        satsContainer = findViewById(R.id.satsContainer)

        modeButtons = mapOf(
            Mode.WALK to findViewById(R.id.modeWalk),
            Mode.BIKE to findViewById(R.id.modeBike),
            Mode.MOTO to findViewById(R.id.modeMoto),
            Mode.CAR to findViewById(R.id.modeCar)
        )
        modeButtons.forEach { (m, b) -> b.setOnClickListener { setMode(m) } }

        startButton.setOnClickListener {
            if (tracker.running) {
                tracker.stop()
                updateUi()
            } else if (hasPermission()) {
                tracker.start()
                updateUi()
            } else {
                requestPermissions(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION), 1)
            }
        }

        findViewById<Button>(R.id.resetButton).setOnClickListener {
            tracker.reset()
            updateUi()
        }

        findViewById<Button>(R.id.internetButton).setOnClickListener {
            val intent = Intent(this, InternetSatsActivity::class.java)
            tracker.lastLocation?.let {
                intent.putExtra("lat", it.latitude)
                intent.putExtra("lon", it.longitude)
                intent.putExtra("alt", it.altitude)
            }
            startActivity(intent)
        }

        findViewById<Button>(R.id.starlinkButton).setOnClickListener {
            val intent = Intent(this, StarlinkActivity::class.java)
            tracker.lastLocation?.let {
                intent.putExtra("lat", it.latitude)
                intent.putExtra("lon", it.longitude)
                intent.putExtra("alt", it.altitude)
            }
            startActivity(intent)
        }

        updateModeButtons()
        updateUi()
    }

    private fun setMode(m: Mode) {
        mode = m
        tracker.reset()
        updateModeButtons()
        updateUi()
    }

    private fun updateModeButtons() {
        modeButtons.forEach { (m, b) ->
            if (m == mode) {
                b.setBackgroundResource(R.drawable.btn_mode_selected)
                b.setTextColor(Color.parseColor("#06202B"))
            } else {
                b.setBackgroundResource(R.drawable.btn_mode)
                b.setTextColor(Color.parseColor("#B0BEC5"))
            }
        }
    }

    private fun hasPermission(): Boolean {
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == 1 && grantResults.isNotEmpty() &&
            grantResults[0] == PackageManager.PERMISSION_GRANTED
        ) {
            tracker.start()
        } else if (requestCode == 1) {
            Toast.makeText(this, "Se necesita el permiso de ubicación para medir la velocidad", Toast.LENGTH_LONG).show()
        }
        updateUi()
    }

    override fun onDestroy() {
        tracker.stop()
        super.onDestroy()
    }

    private fun updateUi() {
        speedText.text = String.format(Locale.US, "%.1f", tracker.speedKmh)
        // La velocidad cambia de color según lo cerca que esté del máximo del modo
        val ratio = (tracker.speedKmh.toFloat() / mode.maxKmh).coerceIn(0f, 1f)
        speedText.setTextColor(
            when {
                ratio >= 0.85f -> Color.parseColor("#FF5252")
                ratio >= 0.6f -> Color.parseColor("#FFC400")
                else -> Color.parseColor("#00E676")
            }
        )
        progressBar.progress = (ratio * 100).toInt()
        maxText.text = String.format(Locale.US, "%.1f km/h", tracker.maxKmh)
        avgText.text = String.format(Locale.US, "%.1f km/h", tracker.avgKmh)
        distText.text = String.format(Locale.US, "%.2f km", tracker.distanceM / 1000)

        if (tracker.running) {
            startButton.text = "DETENER"
            startButton.setBackgroundResource(R.drawable.btn_stop)
        } else {
            startButton.text = "INICIAR"
            startButton.setBackgroundResource(R.drawable.btn_start)
        }

        val used = tracker.sats.count { it.used }
        satsText.text =
            "Satélites: $used en uso / ${tracker.sats.size} visibles" +
                (tracker.accuracyM?.let { "  •  ±${it.toInt()} m" } ?: "")

        satsContainer.removeAllViews()
        for (s in tracker.sats) {
            val row = LinearLayout(this)
            row.orientation = LinearLayout.HORIZONTAL
            row.setPadding(0, 8, 0, 8)

            val name = TextView(this)
            name.text = "${s.constellation} #${s.id}"
            name.setTextColor(Color.WHITE)
            name.textSize = 14f
            name.layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            row.addView(name)

            val signal = TextView(this)
            signal.text = "${s.cn0.toInt()} dB-Hz"
            signal.setTextColor(Color.parseColor("#00E5FF"))
            signal.textSize = 14f
            signal.gravity = Gravity.CENTER
            signal.layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            row.addView(signal)

            val status = TextView(this)
            if (s.used) {
                status.text = "● EN USO"
                status.setTextColor(Color.parseColor("#00E676"))
            } else {
                status.text = "—"
                status.setTextColor(Color.parseColor("#5A6B8C"))
            }
            status.textSize = 14f
            status.gravity = Gravity.END
            status.layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            row.addView(status)

            satsContainer.addView(row)
        }
    }
}
