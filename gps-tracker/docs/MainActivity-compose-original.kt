package com.example.gpstracker

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.GnssStatus
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import java.util.Locale

enum class Mode(val label: String, val maxKmh: Float) {
    WALK("Caminando", 10f),
    BIKE("Bicicleta", 50f),
    MOTO("Moto", 180f),
    CAR("Auto", 220f)
}

data class Sat(val id: Int, val constellation: String, val cn0: Float, val used: Boolean)

class Tracker(ctx: Context) {
    private val lm = ctx.getSystemService(Context.LOCATION_SERVICE) as LocationManager

    var running by mutableStateOf(false)
    var speedKmh by mutableStateOf(0.0)
    var maxKmh by mutableStateOf(0.0)
    var avgKmh by mutableStateOf(0.0)
    var distanceM by mutableStateOf(0.0)
    var accuracyM by mutableStateOf<Float?>(null)
    var sats by mutableStateOf(listOf<Sat>())

    private var last: Location? = null
    private var movingMs = 0L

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
    }

    @SuppressLint("MissingPermission")
    @Suppress("DEPRECATION")
    fun start() {
        if (running) return
        lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000L, 0f, locListener)
        lm.registerGnssStatusCallback(gnss, Handler(Looper.getMainLooper()))
        running = true
    }

    fun stop() {
        if (!running) return
        lm.removeUpdates(locListener)
        lm.unregisterGnssStatusCallback(gnss)
        running = false
        speedKmh = 0.0
    }

    fun reset() {
        speedKmh = 0.0; maxKmh = 0.0; avgKmh = 0.0; distanceM = 0.0
        movingMs = 0L; last = null
    }
}

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        setContent { MaterialTheme { Surface { TrackerScreen() } } }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TrackerScreen() {
    val ctx = LocalContext.current
    val tracker = remember { Tracker(ctx) }
    var mode by remember { mutableStateOf(Mode.WALK) }
    var hasPermission by remember {
        mutableStateOf(
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION)
                    == PackageManager.PERMISSION_GRANTED
        )
    }
    val launcher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        hasPermission = granted
        if (granted) tracker.start()
    }

    DisposableEffect(Unit) { onDispose { tracker.stop() } }

    Column(
        Modifier.fillMaxSize().padding(16.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        // Selector de modo
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            Mode.values().forEach { m ->
                FilterChip(
                    selected = mode == m,
                    onClick = { mode = m; tracker.reset() },
                    label = { Text(m.label, fontSize = 12.sp) }
                )
            }
        }

        Spacer(Modifier.height(24.dp))
        Text(
            String.format(Locale.US, "%.1f", tracker.speedKmh),
            fontSize = 72.sp
        )
        Text("km/h")
        Spacer(Modifier.height(8.dp))
        LinearProgressIndicator(
            progress = (tracker.speedKmh.toFloat() / mode.maxKmh).coerceIn(0f, 1f),
            modifier = Modifier.fillMaxWidth()
        )

        Spacer(Modifier.height(16.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
            Stat("Máx", String.format(Locale.US, "%.1f km/h", tracker.maxKmh))
            Stat("Prom", String.format(Locale.US, "%.1f km/h", tracker.avgKmh))
            Stat("Dist", String.format(Locale.US, "%.2f km", tracker.distanceM / 1000))
        }

        Spacer(Modifier.height(16.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = {
                if (tracker.running) tracker.stop()
                else if (hasPermission) tracker.start()
                else launcher.launch(Manifest.permission.ACCESS_FINE_LOCATION)
            }) { Text(if (tracker.running) "Detener" else "Iniciar") }
            OutlinedButton(onClick = { tracker.reset() }) { Text("Reiniciar") }
        }

        Spacer(Modifier.height(16.dp))
        val used = tracker.sats.count { it.used }
        Text(
            "Satélites: $used en uso / ${tracker.sats.size} visibles" +
                    (tracker.accuracyM?.let { "  •  ±${it.toInt()} m" } ?: ""),
            style = MaterialTheme.typography.titleSmall
        )
        Spacer(Modifier.height(8.dp))
        LazyColumn(Modifier.fillMaxWidth()) {
            items(tracker.sats) { s ->
                Row(
                    Modifier.fillMaxWidth().padding(vertical = 3.dp),
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text("${s.constellation} #${s.id}")
                    Text("${s.cn0.toInt()} dB-Hz")
                    Text(if (s.used) "✔ en uso" else "—")
                }
            }
        }
    }
}

@Composable
fun Stat(label: String, value: String) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Text(label, style = MaterialTheme.typography.labelMedium)
        Text(value, style = MaterialTheme.typography.titleMedium)
    }
}
