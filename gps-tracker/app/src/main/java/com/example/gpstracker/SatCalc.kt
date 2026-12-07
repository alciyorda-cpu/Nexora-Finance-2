package com.example.gpstracker

// Cálculo orbital compartido por el escáner Starlink y el escáner de
// satélites de internet. Propagación kepleriana a partir de TLE:
// suficiente para saber qué satélites están sobre el horizonte.

import java.util.Calendar
import java.util.TimeZone
import kotlin.math.PI
import kotlin.math.asin
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

data class Tle(
    val name: String,
    val epochMillis: Long,
    val inclinationDeg: Double,
    val raanDeg: Double,
    val ecc: Double,
    val argPerigeeDeg: Double,
    val meanAnomalyDeg: Double,
    val meanMotionRevPerDay: Double
)


data class VisibleSat(
    val name: String,
    val elevationDeg: Double,
    val azimuthDeg: Double,
    val rangeKm: Double,
    val altitudeKm: Double
)


fun parseTles(lines: List<String>): List<Tle> {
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

fun parseTle(name: String, l1: String, l2: String): Tle {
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

fun computeVisible(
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
