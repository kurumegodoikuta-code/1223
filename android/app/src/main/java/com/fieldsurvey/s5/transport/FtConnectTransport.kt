package com.fieldsurvey.s5.transport

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Message
import android.os.Messenger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.channels.Channel
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicLong

/**
 * IPC client for Fukui Computer FTConnect (`jp.co.fukuicompu.FTConnect.Service`),
 * allowing Trimble S5 / S9 / FOCUS 35 / FOCUS 50 control via the installed FTConnect
 * Android Messenger service without needing proprietary 0xA1 SLIP keys directly.
 */
class FtConnectTransport(
    private val context: Context,
    private val scope: CoroutineScope
) {
    companion object {
        const val FTCONNECT_PACKAGE = "jp.co.fukuicompu.ftconnect"
        const val FTCONNECT_SERVICE = "jp.co.fukuicompu.FTConnect.Service"

        // Handshake & Session
        const val MSG_CHECK_PERMISSION = 10015
        const val MSG_CHECK_PERMISSION_RESPONSE = 10016
        const val MSG_CONNECT_TS_BLUETOOTH = 10050
        const val MSG_CONNECT_TS_BLUETOOTH_RADIO = 10051
        const val MSG_CONNECT_TS_BLUETOOTH_RESPONSE = 10055
        const val MSG_CONNECT_TS_WIFI = 10060
        const val MSG_CONNECT_TS_WIFI_RESPONSE = 10065
        const val MSG_REQUEST_RECONNECT_WIFI = 10066
        const val MSG_DISCONNECT_TRIMBLE_TS = 10100
        const val MSG_DISCONNECT_TRIMBLE_TS_RESPONSE = 10101
        const val MSG_LINKDOWN_TRIMBLE_TS = 10102
        const val MSG_ERROR_RESPONSE_MODE = 20000

        // Parameters & Target / Lights
        const val MSG_GET_SETTING_PARAM = 10200
        const val MSG_GET_SETTING_PARAM_RESPONSE = 10201
        const val MSG_SET_SETTING_PARAM = 10210
        const val MSG_SET_SETTING_PARAM_RESPONSE = 10211
        const val MSG_SET_LOCK_MODE = 10244
        const val MSG_SET_LOCK_MODE_RESPONSE = 10245
        const val MSG_CHANGE_PRISM_TARGET = 10250
        const val MSG_CHANGE_PRISM_TARGET_RESPONSE = 10251
        const val MSG_GET_PRISM_TARGET = 10252
        const val MSG_GET_PRISM_TARGET_RESPONSE = 10253
        const val SEARCH_TOTAL_TIMEOUT_MS = 45000L
        const val SEARCH_MIN_RANGE_DEG = 2.0f
        const val WIRE_TARGET_PRISM_DEFAULT = 5
        const val MSG_PRISM_WORKINGMODE_FIX = 10255
        const val MSG_PRISM_WORKINGMODE_FIX_RESPONSE = 10256
        const val MSG_SET_GUIDELIGHT = 10260
        const val MSG_SET_GUIDELIGHT_RESPONSE = 10261
        const val MSG_SET_STATUS_LIGHT = 10280
        const val MSG_SET_STATUS_LIGHT_RESPONSE = 10281
        const val MSG_SET_ZERO_HORIZON_ANGLE = 10290
        const val MSG_SET_SEARCH_RANGE = 10291

        // Search & Observation
        const val MSG_SEARCH_START = 10300
        const val MSG_SEARCH_START_RESPONSE = 10301
        const val MSG_SEARCH_STATE = 10305
        const val MSG_SEARCH_STOP = 10350
        const val MSG_SEARCH_STOP_RESPONSE = 10351
        const val MSG_OBSERVE_VHSD = 10500
        const val MSG_OBSERVE_VH = 10501
        const val MSG_OBSERVE_RESPONSE = 10510
        const val MSG_OBSERVE_STOP = 10520
        const val MSG_OBSERVE_STOP_RESPONSE = 10521

        // Tracking & Monitoring
        const val MSG_TRACKING_START = 10550
        const val MSG_TRACKING_START_RESPONSE = 10551
        const val MSG_TRACKING_STATE_CHANGED = 10556
        const val MSG_TRACKING_STOP = 10600
        const val MSG_TRACKING_STOP_RESPONSE = 10601
        const val MSG_MONITORING_START = 10800
        const val MSG_MONITORING_START_RESPONSE = 10801
        const val MSG_MONITORING_STOP = 10805
        const val MSG_MONITORING_STOP_RESPONSE = 10806
        const val MSG_MONITORING_GET = 10810

        // Servo & Joystick
        const val MSG_JOYSTICK_TURN_START = 10700
        const val MSG_JOYSTICK_TURN_START_RESPONSE = 10701
        const val MSG_JOYSTICK_TURN_STOP = 10702
        const val MSG_JOYSTICK_TURN_STOP_RESPONSE = 10703
        const val MSG_ROTATE_START = 10900
        const val MSG_ROTATE_START_RESPONSE = 10901
        const val MSG_ROTATE_TO_STOP = 10910
        const val MSG_ROTATE_TO_STOP_RESPONSE = 10911
        const val MSG_ROTATE_BY_START = 10920
        const val MSG_ROTATE_BY_START_RESPONSE = 10921
    }

    private val _events = MutableSharedFlow<String>(extraBufferCapacity = 128)
    val events: SharedFlow<String> = _events

    @Volatile
    var isConnected: Boolean = false
        private set

    @Volatile
    var connectionLabel: String = "FTConnect未接続"
        private set

    private data class IpcResponse(
        val arg1: Int,
        val arg2: Int,
        val data: Bundle
    )

    private data class SearchAttemptResult(
        val locked: Boolean,
        val startOk: Boolean,
        val error: String?,
        val attemptElapsedMs: Long,
        val sawTerminalFalse: Boolean
    )

    private var serviceMessenger: Messenger? = null
    private var serviceBound = false
    private var bindDeferred: CompletableDeferred<Boolean>? = null
    private val pendingResponses = ConcurrentHashMap<Int, CompletableDeferred<IpcResponse>>()
    private val requestToResponseMap = ConcurrentHashMap<Int, Int>()
    private val sendMutex = Mutex()
    private val opMutex = Mutex()
    private val joystickMutex = Mutex()

    private val joystickStartEpoch = AtomicLong(0L)
    private val joystickStopEpoch = AtomicLong(0L)
    @Volatile private var lastJoystickStopAtMs: Long = 0L
    @Volatile private var activeJoystickDir: Int = Int.MIN_VALUE
    @Volatile private var activeJoystickSpeed: Int = Int.MIN_VALUE

    @Volatile private var wantMonitoring: Boolean = false
    @Volatile private var isMonitoringActive: Boolean = false
    @Volatile private var lastMonitoringRxAtMs: Long = 0L
    @Volatile private var lastMonitoringPacketAtMs: Long = 0L
    private var monitoringWatchdogJob: Job? = null
    @Volatile private var loggedFirstMonitoringBundle: Boolean = false
    @Volatile private var loggedFirstTrackingBundle: Boolean = false
    @Volatile private var loggedFirstTrackingSd: Boolean = false
    @Volatile private var lastLoggedTrackingState: String? = null
    @Volatile private var lastTrackingLogAtMs: Long = 0L
    @Volatile private var isTrackingSessionActive: Boolean = false
    @Volatile private var isTrackingRpcStarted: Boolean = false
    @Volatile private var lastTrackingSample: IpcResponse? = null
    @Volatile private var lastTrackingSampleAtMs: Long = 0L
    @Volatile private var lastTrackingSampleConsumed: Boolean = true
    @Volatile private var lastTrackingSampleChanged: Boolean = false
    @Volatile private var lastTrackingSdValue: Double = Double.NaN
    @Volatile private var lastTrackingSdChangedAtMs: Long = 0L
    @Volatile private var lastReturnedFastSd: Double = Double.NaN
    @Volatile private var fastTrackingUnsupported: Boolean = false
    @Volatile private var fastTrackingMissCount: Int = 0
    @Volatile private var isJoystickActive: Boolean = false
    @Volatile private var isRotating: Boolean = false
    @Volatile private var isSearching: Boolean = false
    @Volatile private var isObserving: Boolean = false
    private val observeEpoch = AtomicLong(0L)
    private val searchEpoch = AtomicLong(0L)
    @Volatile private var observeChannel: Channel<IpcResponse>? = null
    @Volatile private var trackingChannel: Channel<IpcResponse>? = null
    @Volatile private var searchStateChannel: Channel<IpcResponse>? = null
    @Volatile private var searchIdleWaiter: CompletableDeferred<Unit>? = null
    @Volatile private var isSearchHardwareBusy: Boolean = false
    @Volatile private var observePrefersMonitoringOn: Boolean = false
    @Volatile private var idleMonitoringHasSd: Boolean = false
    @Volatile private var loggedObserveMonitoringKeys: Boolean = false
    @Volatile private var monitoringLockWaiter: CompletableDeferred<Boolean>? = null
    @Volatile private var lastKnownPrismLocked: Boolean? = null
    @Volatile private var lastLoggedAutoLockRaw: String? = null
    @Volatile private var lastTargetSwitchAtMs: Long = 0L
    @Volatile private var lastLinkDownAtMs: Long = 0L
    @Volatile private var lastDisconnectAtMs: Long = 0L

    private fun clearCachedTrackingSample() {
        lastTrackingSample = null
        lastTrackingSampleAtMs = 0L
        lastTrackingSampleConsumed = true
        lastTrackingSampleChanged = false
        lastTrackingSdValue = Double.NaN
        lastTrackingSdChangedAtMs = 0L
        lastReturnedFastSd = Double.NaN
    }

    // Cached FTConnect settings from MSG_GET_SETTING_PARAM_RESPONSE
    @Volatile private var cachedTargetType: Int = 0
    @Volatile private var cachedWireTargetType: Int = WIRE_TARGET_PRISM_DEFAULT
    @Volatile private var prismWireType: Int = WIRE_TARGET_PRISM_DEFAULT
    @Volatile private var cachedActiveTargetId: Int = 0
    @Volatile private var cachedPrismTargetId: Int = 0
    @Volatile private var cachedUseLaser: Boolean = false
    @Volatile private var cachedGuideLight: Boolean = false
    @Volatile private var guideLightExplicitByUser: Boolean = false
    @Volatile private var serviceReportedGuideLightOn: Boolean = false
    @Volatile private var cachedTargetLockMode: Int = 0
    @Volatile private var targetLockExplicitByUser: Boolean = false
    @Volatile private var serviceReportedAutolockOn: Boolean = false
    @Volatile private var settingsLoadedFromService: Boolean = false
    @Volatile private var settingsCommitted: Boolean = false
    @Volatile private var autolockConfirmed: Boolean = false

    private val incomingHandler = object : Handler(Looper.getMainLooper()) {
        override fun handleMessage(msg: Message) {
            val rawData = msg.data?.apply { classLoader = context.classLoader }
            val resp = IpcResponse(msg.arg1, msg.arg2, rawData ?: Bundle())
            val waiter = pendingResponses.remove(msg.what)
            if (waiter != null) {
                waiter.complete(resp)
            } else {
                val mappedRespWhat = requestToResponseMap.remove(msg.what)
                if (mappedRespWhat != null) {
                    pendingResponses.remove(mappedRespWhat)?.complete(resp)
                }
            }
            if (msg.what == MSG_OBSERVE_RESPONSE) {
                observeChannel?.trySend(resp)
            } else if (msg.what == MSG_TRACKING_STATE_CHANGED) {
                trackingChannel?.trySend(resp)
            } else if (msg.what == MSG_SEARCH_STATE) {
                searchStateChannel?.trySend(resp)
            } else if (msg.what == MSG_SEARCH_START_RESPONSE) {
                isSearchHardwareBusy = false
                searchIdleWaiter?.complete(Unit)
            }
            handleServiceNotification(msg.what, msg.arg1, msg.arg2, rawData)
        }
    }

    private val clientMessenger = Messenger(incomingHandler)

    private val serviceConnection = object : ServiceConnection {
        override fun onServiceConnected(name: ComponentName?, service: IBinder?) {
            serviceMessenger = Messenger(service)
            serviceBound = true
            bindDeferred?.complete(true)
        }

        override fun onServiceDisconnected(name: ComponentName?) {
            serviceMessenger = null
            serviceBound = false
            val wasConnected = isConnected
            isConnected = false
            wantMonitoring = false
            isMonitoringActive = false
            lastMonitoringRxAtMs = 0L
            monitoringWatchdogJob?.cancel()
            monitoringWatchdogJob = null
            loggedFirstMonitoringBundle = false
            loggedFirstTrackingBundle = false
            loggedFirstTrackingSd = false
            lastLoggedTrackingState = null
            lastTrackingLogAtMs = 0L
            isTrackingSessionActive = false
            isTrackingRpcStarted = false
            fastTrackingUnsupported = false
            fastTrackingMissCount = 0
            clearCachedTrackingSample()
            isJoystickActive = false
            isRotating = false
            isSearching = false
            isSearchHardwareBusy = false
            searchIdleWaiter?.cancel()
            searchIdleWaiter = null
            isObserving = false
            observePrefersMonitoringOn = false
            idleMonitoringHasSd = false
            loggedObserveMonitoringKeys = false
            settingsLoadedFromService = false
            settingsCommitted = false
            autolockConfirmed = false
            cachedGuideLight = false
            guideLightExplicitByUser = false
            serviceReportedGuideLightOn = false
            cachedTargetLockMode = 0
            targetLockExplicitByUser = false
            serviceReportedAutolockOn = false
            lastKnownPrismLocked = null
            lastLoggedAutoLockRaw = null
            observeEpoch.incrementAndGet()
            pendingResponses.values.forEach { it.cancel() }
            pendingResponses.clear()
            requestToResponseMap.clear()
            bindDeferred?.complete(false)
            if (wasConnected) {
                emitJsonEvent("linkdown") {
                    put("reason", "FTConnectサービスとの接続が切断されました")
                }
            }
        }
    }

    fun isInstalled(): Boolean {
        return runCatching {
            val pm = context.packageManager
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageInfo(FTCONNECT_PACKAGE, PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                pm.getPackageInfo(FTCONNECT_PACKAGE, 0)
            }
            true
        }.getOrDefault(false)
    }

    private fun emitJsonEvent(type: String, builder: JSONObject.() -> Unit) {
        val json = JSONObject().apply {
            put("type", type)
            builder()
        }.toString()
        // バグレポート(logcat)にもアプリ側の判断が残るようにする。測距値・座標は ft_log に含めない。
        if (type == "ft_log" || type == "linkdown") {
            Log.i("S5FT", JSONObject(json).optString("message", json).take(400))
        }
        scope.launch {
            _events.emit(json)
        }
    }

    private fun readDoubleCompat(data: Bundle, key: String): Double {
        if (!data.containsKey(key)) return Double.NaN
        @Suppress("DEPRECATION")
        val raw = data.get(key) ?: return Double.NaN
        return when (raw) {
            is Double -> raw
            is Float -> raw.toDouble()
            is Number -> raw.toDouble()
            is String -> raw.toDoubleOrNull() ?: Double.NaN
            else -> Double.NaN
        }
    }

    private fun isValidFtAnglePair(ha: Double, va: Double): Boolean {
        if (ha.isFinite() && va.isFinite() && kotlin.math.abs(ha) < 1e-9 && kotlin.math.abs(va) < 1e-9) {
            return false
        }
        return true
    }

    private fun isValidFtVa(va: Double): Boolean {
        return va.isFinite() && kotlin.math.abs(kotlin.math.sin(va)) > 1e-4
    }

    private fun readSlantDistanceCompat(data: Bundle): Double {
        val keys = listOf(
            "observe_slant_distance",
            "slant_distance",
            "tracking_slant_distance",
            "slope_distance",
            "distance",
            "sd"
        )
        for (k in keys) {
            val v = readDoubleCompat(data, k)
            if (v.isFinite() && v > 0.001) return v
        }
        return Double.NaN
    }

    private fun readBooleanCompat(data: Bundle, key: String, defaultValue: Boolean = false): Boolean {
        if (!data.containsKey(key)) return defaultValue
        @Suppress("DEPRECATION")
        val raw = data.get(key) ?: return defaultValue
        return when (raw) {
            is Boolean -> raw
            is Number -> raw.toInt() != 0
            is String -> {
                val s = raw.trim().lowercase()
                when {
                    s == "true" || s == "1" || s == "yes" || s == "on" || s == "ok" -> true
                    s == "false" || s == "0" || s == "no" || s == "off" || s == "ng" || s.isEmpty() -> false
                    s.contains("unlock") ||
                        s.contains("lost") ||
                        s.contains("none") ||
                        s.contains("no_lock") ||
                        s.contains("not_lock") ||
                        s.contains("no_target") ||
                        s.contains("not_found") ||
                        s.contains("untrack") ||
                        s == "idle" ||
                        s == "standby" -> false
                    s.contains("lock") ||
                        s.contains("catch") ||
                        s.contains("found") ||
                        s.contains("tracking") ||
                        s.contains("homing") ||
                        s.contains("acquir") ||
                        s.contains("detect") ||
                        s == "active" -> true
                    else -> s.toIntOrNull()?.let { it != 0 } ?: defaultValue
                }
            }
            else -> defaultValue
        }
    }

    private fun readIntCompat(data: Bundle, key: String, defaultValue: Int): Int {
        if (!data.containsKey(key)) return defaultValue
        @Suppress("DEPRECATION")
        val raw = data.get(key) ?: return defaultValue
        return when (raw) {
            is Number -> raw.toInt()
            is Boolean -> if (raw) 1 else 0
            is String -> raw.trim().toIntOrNull() ?: defaultValue
            else -> defaultValue
        }
    }

    private fun readBatteryPctCompat(data: Bundle): Int? {
        if (!data.containsKey("battery_state")) return null
        @Suppress("DEPRECATION")
        val raw = data.get("battery_state") ?: return null
        return when (raw) {
            is Number -> raw.toInt()
            is String -> raw.trim().toIntOrNull()
            else -> null
        }
    }

    private fun isInProgressStateString(raw: Any?): Boolean {
        val s = (raw as? String)?.trim()?.lowercase() ?: return false
        return s.contains("searching") ||
            s.contains("in_progress") ||
            s.contains("progress") ||
            s.contains("running") ||
            s.contains("busy") ||
            s.contains("wait") ||
            s == "-1"
    }

    private fun readLockStateCompat(data: Bundle, key: String): Boolean? {
        if (!data.containsKey(key)) return null
        @Suppress("DEPRECATION")
        val raw = data.get(key) ?: return null
        if (isInProgressStateString(raw)) return null
        return when (raw) {
            is Boolean -> raw
            is Number -> {
                // Only unambiguous 0/1 are treated as unlocked/locked.
                // Multi-state vendor enums (e.g. 2 = homing/armed/searching) must NOT fake prism lock.
                when (raw.toInt()) {
                    0 -> false
                    1 -> true
                    else -> null
                }
            }
            is String -> {
                val s = raw.trim().lowercase()
                when {
                    s.isEmpty() ||
                        s == "false" || s == "0" || s == "no" || s == "off" || s == "ng" ||
                        s.contains("unlock") ||
                        s.contains("lost") ||
                        s.contains("none") ||
                        s.contains("no_lock") ||
                        s.contains("not_lock") ||
                        s.contains("no_target") ||
                        s.contains("no_prism") ||
                        s.contains("not_found") ||
                        s.contains("not_caught") ||
                        s.contains("notcaught") ||
                        s.contains("no_signal") ||
                        s == "miss" ||
                        s.contains("untrack") ||
                        s.contains("unacquir") ||
                        s.contains("search") ||
                        s.contains("homing") ||
                        s.contains("manual") ||
                        s.contains("motor") ||
                        s.contains("disabl") ||
                        s == "idle" ||
                        s == "standby" ||
                        s == "ready" ||
                        s == "armed" ||
                        s == "stopped" -> false
                    s == "true" || s == "1" ||
                        s == "locked" ||
                        s == "acquired" ||
                        s == "lock_ok" ||
                        s == "fine_lock" ||
                        s == "finelocked" ||
                        s.contains("prism_locked") ||
                        s.contains("target_locked") ||
                        s.contains("auto_locked") ||
                        s.contains("autolocked") ||
                        s.contains("lock_on") ||
                        s.contains("on_target") ||
                        s.contains("caught") -> true
                    else -> s.toIntOrNull()?.let {
                        when (it) {
                            0 -> false
                            1 -> true
                            else -> null
                        }
                    }
                }
            }
            else -> null
        }
    }

    private fun readAutoLockState(data: Bundle?): Boolean? {
        if (data == null) return null
        val keys = listOf(
            "auto_lock_state",
            "prism_lock",
            "prism_lock_state",
            "prism_lock_status",
            "prism_locked",
            "autolock_state",
            "autolock_status",
            "is_autolocked",
            "tracking_lock_state",
            "is_prism_locked",
            "lock_state"
        )
        for (key in keys) {
            if (data.containsKey(key)) {
                @Suppress("DEPRECATION")
                val raw = data.get(key)
                // On the ambiguous fallback key "lock_state", ignore raw numeric 1 because some firmware
                // uses it for "mode armed/enabled" rather than actual optical prism lock.
                val parsed = if (key == "lock_state" && (raw is Number || (raw is String && raw.trim().toIntOrNull() != null))) {
                    null
                } else {
                    readLockStateCompat(data, key)
                }
                val rawDesc = "$key=${raw}(${raw?.javaClass?.simpleName ?: "null"})->$parsed"
                if (rawDesc != lastLoggedAutoLockRaw) {
                    lastLoggedAutoLockRaw = rawDesc
                    emitJsonEvent("ft_log") {
                        put("message", "IPC AUTO_LOCK_STATE $rawDesc")
                    }
                }
                if (parsed != null) return parsed
            }
        }
        // Fallback scan for prism-specific lock keys only (exclude mode/result/setting/target_lock/lock_status flags)
        for (key in data.keySet().orEmpty()) {
            val lower = key.lowercase()
            if (
                lower.contains("mode") ||
                lower.contains("result") ||
                lower.contains("setting") ||
                lower.contains("target_lock") ||
                lower == "lock_status"
            ) continue
            val isLockKey =
                lower.contains("prism_lock") ||
                    lower.contains("autolock")
            if (!isLockKey) continue
            @Suppress("DEPRECATION")
            val raw = data.get(key) ?: continue
            val parsed = readLockStateCompat(data, key)
            val rawDesc = "$key=${raw}(${raw.javaClass.simpleName})->$parsed"
            if (rawDesc != lastLoggedAutoLockRaw) {
                lastLoggedAutoLockRaw = rawDesc
                emitJsonEvent("ft_log") {
                    put("message", "IPC AUTO_LOCK_STATE(scan) $rawDesc")
                }
            }
            if (parsed != null) return parsed
        }
        return null
    }

    private fun readSearchOrLockState(data: Bundle?): Boolean? {
        if (data == null) return null
        readAutoLockState(data)?.let { return it }
        // IMPORTANT: Do NOT treat generic command/search completion or mode-armed keys as prism lock.
        val extraKeys = listOf("prism_detected")
        for (key in extraKeys) {
            if (data.containsKey(key)) {
                @Suppress("DEPRECATION")
                val raw = data.get(key) ?: continue
                val parsed = readLockStateCompat(data, key) ?: continue
                val rawDesc = "$key=${raw}(${raw.javaClass.simpleName})->$parsed"
                if (rawDesc != lastLoggedAutoLockRaw) {
                    lastLoggedAutoLockRaw = rawDesc
                    emitJsonEvent("ft_log") {
                        put("message", "IPC SEARCH_STATE_PARSED $rawDesc")
                    }
                }
                return parsed
            }
        }
        return null
    }

    private fun readTrackingLockState(data: Bundle?): Boolean? {
        if (data == null) return null
        readAutoLockState(data)?.let { return it }
        val explicitLockKeys = listOf("prism_detected")
        for (key in explicitLockKeys) {
            if (data.containsKey(key)) {
                @Suppress("DEPRECATION")
                val raw = data.get(key) ?: continue
                val parsed = readLockStateCompat(data, key) ?: continue
                val rawDesc = "$key=${raw}(${raw.javaClass.simpleName})->$parsed"
                if (rawDesc != lastLoggedAutoLockRaw) {
                    lastLoggedAutoLockRaw = rawDesc
                    emitJsonEvent("ft_log") {
                        put("message", "IPC TRACKING_LOCK_STATE $rawDesc")
                    }
                }
                return parsed
            }
        }
        return null
    }

    private fun readResultFlag(data: Bundle?, vararg keys: String): Boolean? {
        if (data == null) return null
        for (key in keys) {
            if (data.containsKey(key)) {
                return readBooleanCompat(data, key, false)
            }
        }
        return null
    }

    private fun readTrackingStartResult(res: Bundle?): Boolean {
        if (res == null) return false
        readResultFlag(
            res,
            "tracking_start_result",
            "start_tracking_result",
            "tracking_result",
            "working_mode_change_result",
            "result"
        )?.let { return it }
        return res.getString("error_message").isNullOrEmpty()
    }

    private fun summarizeBundle(data: Bundle?): String {
        if (data == null) return "null"
        return runCatching {
            val keys = data.keySet().orEmpty()
            if (keys.isEmpty()) return@runCatching "{}"
            keys.joinToString(", ") { k ->
                @Suppress("DEPRECATION")
                val v = data.get(k)
                "$k=$v"
            }
        }.getOrDefault("{bundle}")
    }

    private fun appendExtraTiltAndErrorFields(target: JSONObject, arg1: Int, arg2: Int, data: Bundle?) {
        if (arg1 != 0) target.put("arg1", arg1)
        if (arg2 != 0) target.put("arg2", arg2)
        if (data == null) return
        val knownKeys = setOf(
            "observe_angle_h",
            "observe_angle_v",
            "observe_slant_distance",
            "auto_lock_state",
            "battery_state",
            "error_message"
        )
        for (k in data.keySet().orEmpty()) {
            if (k in knownKeys) continue
            val lower = k.lowercase()
            @Suppress("DEPRECATION")
            val raw = data.get(k) ?: continue
            if (lower.contains("tilt") || lower.contains("level") || lower.contains("comp") || lower.contains("bubble")) {
                when (raw) {
                    is Boolean -> if (raw && (lower.contains("err") || lower.contains("out") || lower.contains("warn") || lower.contains("tilt"))) {
                        target.put("tiltOutOfRange", true)
                    }
                    is Number -> {
                        val d = raw.toDouble()
                        if (lower.contains("x") && d.isFinite()) target.put("tiltXSec", d)
                        else if (lower.contains("y") && d.isFinite()) target.put("tiltYSec", d)
                        else if ((lower.contains("err") || lower.contains("state")) && raw.toInt() != 0) {
                            target.put("extraState", "$k=${raw.toInt()}")
                        }
                    }
                    is String -> if (raw.isNotBlank()) target.put("extraTilt", "$k=$raw")
                }
            } else if ((lower.contains("err") || lower.contains("warn") || lower.contains("status")) && raw.toString().isNotBlank()) {
                if (raw is Number && raw.toInt() != 0) {
                    target.put("errorCode", raw.toInt())
                } else if (raw is String) {
                    val norm = raw.trim().lowercase()
                    val isStatusOnly = lower.contains("status") && !lower.contains("err") && !lower.contains("warn")
                    val isBenignStatus = isStatusOnly && (
                        norm == "ok" || norm == "none" || norm == "normal" ||
                            norm == "0" || norm == "1" || norm == "true" ||
                            norm == "success" || norm == "ready" || norm == "locked" ||
                            norm == "unlocked" || norm == "searching" || norm == "idle" ||
                            norm == "active" || norm == "complete" || norm == "completed" ||
                            norm == "done"
                        )
                    if (!isBenignStatus) {
                        val existing = target.optString("error", "")
                        if (existing.isEmpty()) target.put("error", raw)
                    }
                }
            }
        }
    }

    private fun handleServiceNotification(what: Int, arg1: Int, arg2: Int, data: Bundle?) {
        val nowMs = System.currentTimeMillis()
        val notifErr = data?.getString("error_message")
        val trkStateNow = if (what == MSG_TRACKING_STATE_CHANGED) data?.getString("tracking_state")?.trim() else null
        val trkHasSdNow = if (what == MSG_TRACKING_STATE_CHANGED && data != null) readSlantDistanceCompat(data).let { it.isFinite() && it > 0.001 } else false
        val shouldEmitFtLog = when (what) {
            MSG_MONITORING_GET -> (!loggedFirstMonitoringBundle && data != null) || !notifErr.isNullOrEmpty() || arg1 != 0 || arg2 != 0
            MSG_TRACKING_STATE_CHANGED -> (!loggedFirstTrackingBundle && data != null) ||
                (!loggedFirstTrackingSd && trkHasSdNow) ||
                (trkStateNow != null && trkStateNow != lastLoggedTrackingState) ||
                !notifErr.isNullOrEmpty() || arg1 != 0 || arg2 != 0 || (nowMs - lastTrackingLogAtMs >= 3000L)
            else -> true
        }
        if (shouldEmitFtLog) {
            if (what == MSG_MONITORING_GET && data != null) loggedFirstMonitoringBundle = true
            if (what == MSG_TRACKING_STATE_CHANGED && data != null) {
                loggedFirstTrackingBundle = true
                if (trkHasSdNow) loggedFirstTrackingSd = true
                if (trkStateNow != null) lastLoggedTrackingState = trkStateNow
                lastTrackingLogAtMs = nowMs
            }
            emitJsonEvent("ft_log") {
                put("message", "IPC RX what=$what arg1=$arg1 arg2=$arg2 ${summarizeBundle(data)}")
            }
        }

        when (what) {
            MSG_MONITORING_GET -> {
                if (data == null) return
                lastMonitoringRxAtMs = nowMs
                lastMonitoringPacketAtMs = nowMs
                val autoLockAllowed = targetLockExplicitByUser && cachedTargetLockMode != 0 && cachedTargetType != 1
                val locked = if (!autoLockAllowed) {
                    false
                } else {
                    readAutoLockState(data)
                }
                if (locked != null) {
                    lastKnownPrismLocked = locked
                    if (autoLockAllowed && isSearching) {
                        monitoringLockWaiter?.complete(locked)
                        monitoringLockWaiter = null
                    }
                }
                val monSd = readSlantDistanceCompat(data)
                val monHasSd = monSd.isFinite() && monSd > 0.001
                val monHa = readDoubleCompat(data, "observe_angle_h")
                val monVa = readDoubleCompat(data, "observe_angle_v")
                val trackingActiveNow = isTrackingSessionActive || isTrackingRpcStarted
                if (trackingActiveNow && monHasSd) {
                    val sdChanged =
                        !lastTrackingSdValue.isFinite() ||
                            kotlin.math.abs(monSd - lastTrackingSdValue) > 0.0005
                    lastTrackingSdValue = monSd
                    if (sdChanged) {
                        lastTrackingSdChangedAtMs = nowMs
                    }
                    lastTrackingSample = IpcResponse(arg1, arg2, data)
                    lastTrackingSampleAtMs = nowMs
                    lastTrackingSampleChanged = sdChanged
                    lastTrackingSampleConsumed = false
                    if (!loggedFirstTrackingSd) {
                        loggedFirstTrackingSd = true
                        emitJsonEvent("ft_log") {
                            put("message", "IPC RX 10810(tracking) 初回SD受信 sd=${String.format("%.4f", monSd)}")
                        }
                    }
                }
                if (trackingChannel != null && (monHasSd || (trackingActiveNow && isValidFtAnglePair(monHa, monVa)))) {
                    trackingChannel?.trySend(IpcResponse(arg1, arg2, data))
                }
                if (!isObserving && !isTrackingSessionActive) {
                    idleMonitoringHasSd = monHasSd
                } else if (isObserving && !isTrackingSessionActive) {
                    if (!loggedObserveMonitoringKeys) {
                        loggedObserveMonitoringKeys = true
                        emitJsonEvent("ft_log") {
                            put("message", "IPC RX 10810(observing) hasSd=$monHasSd keys=${data.keySet().orEmpty().joinToString(",")}")
                        }
                    }
                    if (monHasSd && !idleMonitoringHasSd) {
                        observeChannel?.trySend(IpcResponse(arg1, arg2, data))
                    }
                }
                emitJsonEvent("monitoring") {
                    val anglesValid = isValidFtAnglePair(monHa, monVa)
                    if (anglesValid && monHa.isFinite()) put("haRad", monHa)
                    if (anglesValid && isValidFtVa(monVa)) put("vaRad", monVa)
                    if (trackingActiveNow && monHasSd) put("sd", monSd)
                    if (locked != null) {
                        put("prismLocked", locked)
                    }
                    readBatteryPctCompat(data)?.let { put("batteryPct", it) }
                    val err = data.getString("error_message")
                    if (!err.isNullOrEmpty()) put("error", err)
                    appendExtraTiltAndErrorFields(this, arg1, arg2, data)
                }
            }

            MSG_OBSERVE_RESPONSE -> {
                if (data == null) return
                val ha = readDoubleCompat(data, "observe_angle_h")
                val va = readDoubleCompat(data, "observe_angle_v")
                val sd = readSlantDistanceCompat(data)
                val err = data.getString("error_message")
                val hasValidSd = sd.isFinite() && sd > 0.001
                val autoLockAllowed = targetLockExplicitByUser && cachedTargetLockMode != 0 && cachedTargetType != 1
                val locked = if (!autoLockAllowed) false else readAutoLockState(data)
                if (locked != null) {
                    lastKnownPrismLocked = locked
                }
                emitJsonEvent("observe") {
                    val anglesValid = isValidFtAnglePair(ha, va)
                    if (anglesValid && ha.isFinite()) put("haRad", ha)
                    if (anglesValid && isValidFtVa(va)) put("vaRad", va)
                    if ((isObserving || isTrackingSessionActive) && hasValidSd) put("sd", sd)
                    if (locked != null) {
                        put("prismLocked", locked)
                    }
                    readBatteryPctCompat(data)?.let { put("batteryPct", it) }
                    if (!err.isNullOrEmpty()) put("error", err)
                    appendExtraTiltAndErrorFields(this, arg1, arg2, data)
                }
            }

            MSG_GET_SETTING_PARAM_RESPONSE -> {
                if (data != null) {
                    val wireType = readIntCompat(data, "target_type", cachedWireTargetType)
                    cachedWireTargetType = wireType
                    if (wireType == 3 || wireType == 5 || wireType == 15 || wireType == 16 || wireType == 18 || wireType == 19) {
                        prismWireType = wireType
                    }
                    cachedTargetType = wireTypeToApp(wireType)
                    val gotTargetId = readIntCompat(data, "active_target_id", cachedActiveTargetId)
                    cachedActiveTargetId = gotTargetId
                    if (cachedTargetType != 1 && gotTargetId > 0) {
                        cachedPrismTargetId = gotTargetId
                    }
                    cachedUseLaser = readBooleanCompat(data, "use_laser", cachedUseLaser)
                    val serviceGuideLight = readBooleanCompat(data, "guide_light", false)
                    serviceReportedGuideLightOn = serviceGuideLight
                    if (!guideLightExplicitByUser) {
                        cachedGuideLight = false
                    }
                    val lockKeyUsed = when {
                        data.containsKey("working_mode") -> "working_mode"
                        data.containsKey("target_lock_mode") -> "target_lock_mode"
                        else -> null
                    }
                    val rawLockMode = if (lockKeyUsed != null) {
                        readIntCompat(data, lockKeyUsed, appLockToWire(cachedTargetLockMode))
                    } else {
                        appLockToWire(cachedTargetLockMode)
                    }
                    val serviceLockMode = wireLockToApp(rawLockMode)
                    serviceReportedAutolockOn = serviceLockMode != 0
                    if (targetLockExplicitByUser) {
                        cachedTargetLockMode = serviceLockMode
                    } else {
                        cachedTargetLockMode = 0
                        lastKnownPrismLocked = false
                    }
                    if (!settingsLoadedFromService) {
                        emitJsonEvent("ft_log") {
                            put("message", "IPC SETTINGS key=${lockKeyUsed ?: "none"} raw=$rawLockMode -> serviceLock=$serviceLockMode explicit=$targetLockExplicitByUser")
                        }
                    }
                    settingsLoadedFromService = true
                    emitJsonEvent("settings") {
                        put("targetType", cachedTargetType)
                        put("activeTargetId", cachedActiveTargetId)
                        put("prismTargetId", cachedPrismTargetId)
                        put("useLaser", cachedUseLaser)
                        put("guideLight", cachedGuideLight)
                        put("targetLockMode", cachedTargetLockMode)
                    }
                }
            }

            MSG_GET_PRISM_TARGET_RESPONSE -> {
                if (data != null) {
                    var tid = listOf("active_target_id", "prism_target_id", "target_id", "id", "target")
                        .firstNotNullOfOrNull { k ->
                            if (data.containsKey(k)) readIntCompat(data, k, 0).takeIf { it > 0 } else null
                        } ?: 0
                    if (tid <= 0) {
                        for (arrKey in listOf("target_ids", "prism_target_ids", "targets")) {
                            if (!data.containsKey(arrKey)) continue
                            @Suppress("DEPRECATION")
                            val rawArr = data.get(arrKey)
                            val firstPos = when (rawArr) {
                                is IntArray -> rawArr.firstOrNull { it > 0 }
                                is List<*> -> rawArr.mapNotNull { (it as? Number)?.toInt() ?: it?.toString()?.toIntOrNull() }.firstOrNull { it > 0 }
                                else -> null
                            }
                            if (firstPos != null && firstPos > 0) {
                                tid = firstPos
                                break
                            }
                        }
                    }
                    if (tid > 0) {
                        cachedPrismTargetId = tid
                        if (cachedTargetType != 1) {
                            cachedActiveTargetId = tid
                        }
                    }
                }
            }

            MSG_SEARCH_STATE -> {
                val rawSearchState = data?.getString("search_state")?.trim()?.lowercase()
                if (rawSearchState == "searching") {
                    isSearchHardwareBusy = true
                } else if (rawSearchState == "notsearching") {
                    isSearchHardwareBusy = false
                    searchIdleWaiter?.complete(Unit)
                }
                val autoLockAllowed = targetLockExplicitByUser && cachedTargetLockMode != 0 && cachedTargetType != 1
                val locked = if (!autoLockAllowed) false else readSearchOrLockState(data)
                if (locked != null) {
                    lastKnownPrismLocked = locked
                }
                emitJsonEvent("search_state") {
                    if (locked != null) {
                        put("prismLocked", locked)
                    }
                    val err = data?.getString("error_message")
                    if (!err.isNullOrEmpty()) put("error", err)
                    appendExtraTiltAndErrorFields(this, arg1, arg2, data)
                }
            }

            MSG_TRACKING_STATE_CHANGED -> {
                val rawTrkState = data?.getString("tracking_state")?.trim()?.lowercase()
                val isTransitioning = rawTrkState == "starting" || rawTrkState == "stopping"
                val autoLockAllowed = targetLockExplicitByUser && cachedTargetLockMode != 0 && cachedTargetType != 1
                val explicitLocked = readTrackingLockState(data)
                val err = data?.getString("error_message")
                val ha = if (data != null) readDoubleCompat(data, "observe_angle_h") else Double.NaN
                val va = if (data != null) readDoubleCompat(data, "observe_angle_v") else Double.NaN
                val sd = if (data != null) readSlantDistanceCompat(data) else Double.NaN
                val hasValidSd = ha.isFinite() && va.isFinite() && sd.isFinite() && sd > 0.001
                val emitDistance = isTrackingSessionActive || isObserving
                // Ignore transient auto_lock_state=false emitted during 10550 Starting/Stopping transitions
                val locked = when {
                    !autoLockAllowed -> false
                    isTransitioning && explicitLocked == false -> null
                    else -> explicitLocked
                }
                if (locked != null) {
                    lastKnownPrismLocked = locked
                }
                if (locked == false && cachedTargetLockMode != 0) {
                    clearCachedTrackingSample()
                } else if (emitDistance && data != null && err.isNullOrEmpty() && hasValidSd) {
                    val sdChanged =
                        !lastTrackingSdValue.isFinite() ||
                            kotlin.math.abs(sd - lastTrackingSdValue) > 0.0005
                    lastTrackingSdValue = sd
                    if (sdChanged) {
                        lastTrackingSdChangedAtMs = nowMs
                    }
                    lastTrackingSample = IpcResponse(arg1, arg2, data)
                    lastTrackingSampleAtMs = nowMs
                    lastTrackingSampleChanged = sdChanged
                    lastTrackingSampleConsumed = false
                }
                val anglesValid = isValidFtAnglePair(ha, va)
                emitJsonEvent("tracking_state") {
                    if (anglesValid && ha.isFinite()) put("haRad", ha)
                    if (anglesValid && isValidFtVa(va)) put("vaRad", va)
                    if (emitDistance && sd.isFinite() && sd > 0.001) put("sd", sd)
                    if (locked != null) {
                        put("prismLocked", locked)
                    }
                    if (data != null) {
                        readBatteryPctCompat(data)?.let { put("batteryPct", it) }
                    }
                    if (!err.isNullOrEmpty()) put("error", err)
                    appendExtraTiltAndErrorFields(this, arg1, arg2, data)
                }
            }

            MSG_LINKDOWN_TRIMBLE_TS -> {
                lastLinkDownAtMs = System.currentTimeMillis()
                isConnected = false
                wantMonitoring = false
                isMonitoringActive = false
                lastMonitoringRxAtMs = 0L
                monitoringWatchdogJob?.cancel()
                monitoringWatchdogJob = null
                loggedFirstMonitoringBundle = false
                loggedFirstTrackingBundle = false
                loggedFirstTrackingSd = false
                lastLoggedTrackingState = null
                lastTrackingLogAtMs = 0L
                isTrackingSessionActive = false
                isTrackingRpcStarted = false
                fastTrackingUnsupported = false
                fastTrackingMissCount = 0
                clearCachedTrackingSample()
                isJoystickActive = false
                isRotating = false
                isSearching = false
                isSearchHardwareBusy = false
                searchIdleWaiter?.cancel()
                searchIdleWaiter = null
                isObserving = false
                observePrefersMonitoringOn = false
                idleMonitoringHasSd = false
                loggedObserveMonitoringKeys = false
                settingsLoadedFromService = false
                settingsCommitted = false
                autolockConfirmed = false
                cachedGuideLight = false
                guideLightExplicitByUser = false
                serviceReportedGuideLightOn = false
                cachedTargetLockMode = 0
                targetLockExplicitByUser = false
                serviceReportedAutolockOn = false
                lastKnownPrismLocked = null
                lastLoggedAutoLockRaw = null
                observeEpoch.incrementAndGet()
                searchEpoch.incrementAndGet()
                observeChannel?.close()
                observeChannel = null
                trackingChannel?.close()
                trackingChannel = null
                searchStateChannel?.close()
                searchStateChannel = null
                monitoringLockWaiter?.cancel()
                monitoringLockWaiter = null
                pendingResponses.values.forEach { it.cancel() }
                pendingResponses.clear()
                requestToResponseMap.clear()
                emitJsonEvent("linkdown") {
                    put("reason", "FTConnect経由のTS通信が切断されました (LINKDOWN)")
                }
            }

            MSG_REQUEST_RECONNECT_WIFI -> {
                emitJsonEvent("warning") {
                    put("message", "FTConnectからWi-Fi再接続要求を受信しました")
                }
            }

            else -> {
                val err = data?.getString("error_message")
                if (!err.isNullOrEmpty()) {
                    emitJsonEvent("ft_error") {
                        put("what", what)
                        put("message", err)
                    }
                }
            }
        }
    }

    private suspend fun ensureBound(): Boolean {
        if (serviceBound && serviceMessenger != null) return true
        if (!isInstalled()) {
            throw IllegalStateException("FTConnectアプリ (jp.co.fukuicompu.ftconnect) がインストールされていません")
        }

        val deferred = CompletableDeferred<Boolean>()
        bindDeferred = deferred
        val intent = Intent().apply {
            component = ComponentName(FTCONNECT_PACKAGE, FTCONNECT_SERVICE)
        }
        val started = runCatching {
            context.bindService(intent, serviceConnection, Context.BIND_AUTO_CREATE or Context.BIND_IMPORTANT)
        }.getOrElse { err ->
            bindDeferred = null
            throw IllegalStateException("FTConnectサービスへのバインドに失敗しました: ${err.message}")
        }
        if (!started) {
            bindDeferred = null
            throw IllegalStateException("FTConnectサービスを起動できませんでした")
        }

        val ok = withTimeout(6000) { deferred.await() }
        bindDeferred = null
        return ok && serviceMessenger != null
    }

    private suspend fun sendFireAndForget(what: Int, bundle: Bundle? = null) {
        sendMutex.withLock {
            val messenger = serviceMessenger ?: throw IllegalStateException("FTConnect未バインド")
            val msg = Message.obtain(null, what).apply {
                replyTo = clientMessenger
                data = bundle ?: Bundle()
            }
            try {
                messenger.send(msg)
            } catch (e: android.os.RemoteException) {
                serviceMessenger = null
                serviceBound = false
                val wasConn = isConnected
                isConnected = false
                if (wasConn) {
                    emitJsonEvent("linkdown") {
                        put("reason", "FTConnect IPC送信中に切断されました (${e.javaClass.simpleName})")
                    }
                }
                throw IllegalStateException("FTConnectサービスとのIPC通信が切断されました", e)
            }
        }
    }

    private suspend fun requestRawIpc(
        what: Int,
        responseWhat: Int,
        bundle: Bundle? = null,
        timeoutMs: Long = 8000
    ): IpcResponse {
        val deferred = CompletableDeferred<IpcResponse>()
        pendingResponses.remove(responseWhat)?.cancel()
        pendingResponses[responseWhat] = deferred
        requestToResponseMap[what] = responseWhat
        try {
            sendFireAndForget(what, bundle)
            return withTimeout(timeoutMs) { deferred.await() }
        } catch (t: Throwable) {
            pendingResponses.remove(responseWhat, deferred)
            throw t
        } finally {
            requestToResponseMap.remove(what, responseWhat)
        }
    }

    private suspend fun requestRaw(
        what: Int,
        responseWhat: Int,
        bundle: Bundle? = null,
        timeoutMs: Long = 8000
    ): Bundle? = requestRawIpc(what, responseWhat, bundle, timeoutMs).data

    private suspend fun request(
        what: Int,
        responseWhat: Int,
        bundle: Bundle? = null,
        timeoutMs: Long = 8000
    ): Bundle? = opMutex.withLock {
        requestRaw(what, responseWhat, bundle, timeoutMs)
    }

    private fun ensureConnected() {
        if (!isConnected || !serviceBound || serviceMessenger == null) {
            throw IllegalStateException("FTConnect TS未接続のため指示できません")
        }
    }

    suspend fun connectBluetooth(address: String, deviceType: Int = 2): String {
        if (!ensureBound()) {
            throw IllegalStateException("FTConnectサービスとの接続に失敗しました")
        }

        // 1. Check FTConnect permission
        val permRes = request(MSG_CHECK_PERMISSION, MSG_CHECK_PERMISSION_RESPONSE, null, 6000)
        val permOk = permRes?.let { readBooleanCompat(it, "check_permission_result", false) } ?: false
        if (!permOk) {
            val err = permRes?.getString("error_message")
            throw IllegalStateException(
                if (!err.isNullOrEmpty()) "FTConnect権限エラー: $err"
                else "FTConnectのライセンス/利用権限チェックに失敗しました (FTConnectアプリ側で初期設定を確認してください)"
            )
        }

        // 2. Enable detailed error message strings
        runCatching {
            sendFireAndForget(MSG_ERROR_RESPONSE_MODE, Bundle().apply {
                putBoolean("error_response_flag", true)
            })
        }

        // 3. Wait after LINKDOWN or disconnect(10101) so FTConnect finishes releasing the old RFCOMM socket
        val nowBeforeConn = System.currentTimeMillis()
        val waitLinkDown = if (lastLinkDownAtMs > 0L) (4500L - (nowBeforeConn - lastLinkDownAtMs)).coerceAtLeast(0L) else 0L
        val waitDisconnect = if (lastDisconnectAtMs > 0L) (2000L - (nowBeforeConn - lastDisconnectAtMs)).coerceAtLeast(0L) else 0L
        val waitMs = maxOf(waitLinkDown, waitDisconnect)
        if (waitMs > 0L) {
            delay(waitMs)
        }

        // 4. Connect Bluetooth TS via FTConnect
        val connBundle = Bundle().apply {
            putString("connect_bluetooth_address", address)
            putInt("connect_device_type", deviceType)
        }
        emitJsonEvent("ft_log") {
            put("message", "IPC TX CONNECT_TS_BLUETOOTH(10050) addr=$address type=$deviceType")
        }
        val connRes = try {
            request(
                MSG_CONNECT_TS_BLUETOOTH,
                MSG_CONNECT_TS_BLUETOOTH_RESPONSE,
                connBundle,
                15000
            )
        } catch (_: TimeoutCancellationException) {
            throw IllegalStateException("FTConnect BT接続応答がタイムアウトしました (15秒 · FTConnect側の接続状態を確認してください)")
        }
        val connOk = connRes?.let { readBooleanCompat(it, "connect_bluetooth_result", false) } ?: false
        emitJsonEvent("ft_log") {
            put("message", "IPC RX CONNECT_TS_BLUETOOTH_RESPONSE(10055) ok=$connOk ${summarizeBundle(connRes)}")
        }
        if (!connOk) {
            val errMsg = connRes?.getString("error_message")
            throw IllegalStateException(
                if (!errMsg.isNullOrEmpty()) "FTConnect BT接続失敗: $errMsg"
                else "FTConnect経由でTS ($address) に接続できませんでした"
            )
        }

        lastLinkDownAtMs = 0L
        lastDisconnectAtMs = 0L
        isConnected = true
        settingsLoadedFromService = false
        settingsCommitted = false
        autolockConfirmed = false
        cachedUseLaser = false
        cachedGuideLight = false
        guideLightExplicitByUser = false
        serviceReportedGuideLightOn = false
        cachedTargetLockMode = 0
        targetLockExplicitByUser = false
        serviceReportedAutolockOn = false
        lastKnownPrismLocked = null
        lastLoggedAutoLockRaw = null
        isSearchHardwareBusy = false
        observePrefersMonitoringOn = false
        idleMonitoringHasSd = false
        loggedObserveMonitoringKeys = false
        fastTrackingUnsupported = false
        fastTrackingMissCount = 0
        val modelName = when (deviceType) {
            0 -> "FOCUS 35"
            1 -> "FOCUS 50"
            else -> "Trimble S5/S9"
        }
        connectionLabel = "FTConnect ($modelName · $address)"

        // 4. Query current instrument settings and start live angle monitoring
        wantMonitoring = true
        loggedFirstMonitoringBundle = false
        runCatching {
            request(MSG_GET_SETTING_PARAM, MSG_GET_SETTING_PARAM_RESPONSE, null, 5000)
        }
        if (serviceReportedGuideLightOn && !guideLightExplicitByUser) {
            val glRes = runCatching {
                request(MSG_SET_GUIDELIGHT, MSG_SET_GUIDELIGHT_RESPONSE, Bundle().apply {
                    putBoolean("guide_light", false)
                }, 2500)
            }.getOrNull()
            emitJsonEvent("ft_log") {
                put("message", "IPC CONNECT 起動時のガイドライト消灯 res=${summarizeBundle(glRes)}")
            }
            serviceReportedGuideLightOn = false
        }
        if (cachedPrismTargetId <= 0) {
            runCatching {
                request(MSG_GET_PRISM_TARGET, MSG_GET_PRISM_TARGET_RESPONSE, null, 2000)
            }
        }
        // Always start connected sessions in MANUAL so S5 never auto-locks before user enables auto-tracking
        if (serviceReportedAutolockOn && !targetLockExplicitByUser) {
            val disarmed = runCatching {
                opMutex.withLock { setLockModeRaw(0) }
            }.getOrDefault(false)
            serviceReportedAutolockOn = false
            emitJsonEvent("ft_log") {
                put("message", "IPC CONNECT 起動時の自動追尾を解除(MANUAL化) ok=$disarmed")
            }
        }
        // Commit settings once during connect (before monitoring starts) so the first 観測 fires immediately
        runCatching {
            opMutex.withLock {
                ensureSettingsCommittedLocked()
            }
        }
        val monRes = runCatching {
            opMutex.withLock {
                requestRawIpc(MSG_MONITORING_START, MSG_MONITORING_START_RESPONSE, null, 5000)
            }
        }.getOrNull()
        lastMonitoringRxAtMs = System.currentTimeMillis()
        lastMonitoringPacketAtMs = lastMonitoringRxAtMs
        isMonitoringActive = isMonitoringStartOk(monRes)
        startMonitoringWatchdog()

        return connectionLabel
    }

    private fun isMonitoringStartOk(res: IpcResponse?): Boolean {
        if (res == null) return false
        val err = res.data.getString("error_message")
        if (!err.isNullOrEmpty()) return false
        val flag = readResultFlag(
            res.data,
            "monitoring_start_result",
            "start_monitoring_result",
            "monitoring_result",
            "result"
        )
        return flag ?: true
    }

    private fun startMonitoringWatchdog() {
        monitoringWatchdogJob?.cancel()
        monitoringWatchdogJob = scope.launch {
            var consecutiveMonFailures = 0
            while (isConnected) {
                delay(1200)
                if (!isConnected || !wantMonitoring) {
                    consecutiveMonFailures = 0
                    continue
                }
                if (isTrackingSessionActive || isObserving || isRotating || isSearching || isJoystickActive) {
                    consecutiveMonFailures = 0
                    continue
                }
                val now = System.currentTimeMillis()
                val stale = !isMonitoringActive || (lastMonitoringRxAtMs > 0L && now - lastMonitoringRxAtMs > 2000L)
                if (!stale) {
                    consecutiveMonFailures = 0
                    continue
                }
                if (opMutex.tryLock()) {
                    try {
                        if (
                            isConnected &&
                            wantMonitoring &&
                            !isTrackingSessionActive &&
                            !isObserving &&
                            !isRotating &&
                            !isSearching &&
                            !isJoystickActive
                        ) {
                            val stillStale =
                                !isMonitoringActive ||
                                    (lastMonitoringRxAtMs > 0L &&
                                        System.currentTimeMillis() - lastMonitoringRxAtMs > 2000L)
                            if (stillStale) {
                                isMonitoringActive = false
                                resumeMonitoringLocked()
                                if (!isMonitoringActive) {
                                    consecutiveMonFailures += 1
                                } else if (lastMonitoringPacketAtMs > 0L && System.currentTimeMillis() - lastMonitoringPacketAtMs > 7000L) {
                                    consecutiveMonFailures += 1
                                } else {
                                    consecutiveMonFailures = 0
                                }
                                if (consecutiveMonFailures >= 3 && isConnected) {
                                    lastLinkDownAtMs = System.currentTimeMillis()
                                    isConnected = false
                                    wantMonitoring = false
                                    isMonitoringActive = false
                                    emitJsonEvent("linkdown") {
                                        put("reason", "TSからの応答が途絶えたため切断されました")
                                    }
                                    break
                                }
                            }
                        }
                    } finally {
                        opMutex.unlock()
                    }
                }
            }
        }
    }

    suspend fun getSettings(): JSONObject = opMutex.withLock {
        ensureConnected()
        if (settingsLoadedFromService && settingsCommitted) {
            return@withLock JSONObject().apply {
                put("ok", true)
                put("targetType", cachedTargetType)
                put("activeTargetId", cachedActiveTargetId)
                put("prismTargetId", cachedPrismTargetId)
                put("useLaser", cachedUseLaser)
                put("guideLight", cachedGuideLight)
                put("targetLockMode", cachedTargetLockMode)
                if (cachedTargetLockMode == 0 || cachedTargetType == 1) {
                    put("prismLocked", false)
                } else {
                    lastKnownPrismLocked?.let { put("prismLocked", it) }
                }
            }
        }
        pauseMonitoringLocked()
        try {
            runCatching {
                requestRawIpc(MSG_GET_SETTING_PARAM, MSG_GET_SETTING_PARAM_RESPONSE, null, 4000)
            }
            if (cachedPrismTargetId <= 0) {
                runCatching {
                    requestRawIpc(MSG_GET_PRISM_TARGET, MSG_GET_PRISM_TARGET_RESPONSE, null, 1800)
                }
            }
            return@withLock JSONObject().apply {
                put("ok", true)
                put("targetType", cachedTargetType)
                put("activeTargetId", cachedActiveTargetId)
                put("prismTargetId", cachedPrismTargetId)
                put("useLaser", cachedUseLaser)
                put("guideLight", cachedGuideLight)
                put("targetLockMode", cachedTargetLockMode)
                if (cachedTargetLockMode == 0 || cachedTargetType == 1) {
                    put("prismLocked", false)
                } else {
                    lastKnownPrismLocked?.let { put("prismLocked", it) }
                }
            }
        } finally {
            resumeMonitoringLocked()
        }
    }

    private suspend fun pauseMonitoringLocked() {
        if (!isMonitoringActive) return
        runCatching {
            requestRawIpc(MSG_MONITORING_STOP, MSG_MONITORING_STOP_RESPONSE, null, 700)
        }
        isMonitoringActive = false
        kotlinx.coroutines.delay(60)
    }

    private suspend fun resumeMonitoringLocked() {
        if (!wantMonitoring || isMonitoringActive || isTrackingSessionActive || !isConnected) return
        val backoffs = longArrayOf(0L, 120L, 260L)
        var started = false
        var lastSummary = "null"
        for (waitBeforeMs in backoffs) {
            if (!wantMonitoring || isTrackingSessionActive || !isConnected) return
            if (waitBeforeMs > 0L) kotlinx.coroutines.delay(waitBeforeMs)
            val res = runCatching {
                requestRawIpc(MSG_MONITORING_START, MSG_MONITORING_START_RESPONSE, null, 1600)
            }.getOrNull()
            lastSummary = summarizeBundle(res?.data)
            if (isMonitoringStartOk(res)) {
                started = true
                lastMonitoringRxAtMs = System.currentTimeMillis()
                break
            }
        }
        isMonitoringActive = started
        if (!started) {
            emitJsonEvent("ft_log") {
                put("message", "IPC MONITORING_START(10800) 再開未完了 ($lastSummary) -> 監視ウォッチャで再試行予定")
            }
        }
    }

    private suspend fun stopActiveJoystickLocked() {
        val wasActive = isJoystickActive
        joystickStartEpoch.incrementAndGet()
        joystickStopEpoch.incrementAndGet()
        isJoystickActive = false
        activeJoystickDir = Int.MIN_VALUE
        activeJoystickSpeed = Int.MIN_VALUE
        if (!wasActive) {
            val sinceStop = System.currentTimeMillis() - lastJoystickStopAtMs
            if (lastJoystickStopAtMs > 0L && sinceStop in 0L until 240L) {
                kotlinx.coroutines.delay(240L - sinceStop)
            }
            return
        }
        runCatching { requestRaw(MSG_JOYSTICK_TURN_STOP, MSG_JOYSTICK_TURN_STOP_RESPONSE, null, 700) }
        lastJoystickStopAtMs = System.currentTimeMillis()
        kotlinx.coroutines.delay(240)
    }

    suspend fun startTrackingSession(enableAutolock: Boolean = true): JSONObject = opMutex.withLock {
        ensureConnected()
        stopActiveJoystickLocked()
        ensureSettingsCommittedLocked()
        pauseMonitoringLocked()
        if (enableAutolock && cachedTargetType != 1) {
            targetLockExplicitByUser = true
            if (cachedTargetLockMode == 0 || !autolockConfirmed) {
                runCatching { setLockModeRaw(1) }
            }
        }
        clearCachedTrackingSample()
        loggedFirstTrackingBundle = false
        loggedFirstTrackingSd = false
        lastLoggedTrackingState = null
        lastTrackingLogAtMs = 0L
        fastTrackingUnsupported = false
        fastTrackingMissCount = 0
        // Mark RPC started whenever 10550 is transmitted so stopTrackingSession always sends 10600,
        // even if 10551 returns false/timeout (real S5 can still begin emitting 10556 ~1s later).
        isTrackingRpcStarted = true
        val trkRes = runCatching {
            requestRaw(MSG_TRACKING_START, MSG_TRACKING_START_RESPONSE, null, 2500)
        }.getOrNull()
        val trkOk = readTrackingStartResult(trkRes)
        isTrackingSessionActive = trkOk
        if (!trkOk) {
            resumeMonitoringLocked()
        }
        emitJsonEvent("ft_log") {
            put("message", "IPC TX TRACKING_START(10550) ok=$trkOk (fastObserve=$trkOk) ${summarizeBundle(trkRes)}")
        }
        return@withLock JSONObject().apply {
            put("ok", true)
            put("trackingStarted", trkOk)
        }
    }

    suspend fun stopTrackingSession(): JSONObject = opMutex.withLock {
        val hadTrk = isTrackingRpcStarted || isTrackingSessionActive
        isTrackingSessionActive = false
        clearCachedTrackingSample()
        if (hadTrk && isConnected) {
            val stopOk = runCatching {
                requestRaw(MSG_TRACKING_STOP, MSG_TRACKING_STOP_RESPONSE, null, 2500)
                true
            }.getOrDefault(false)
            if (stopOk) {
                isTrackingRpcStarted = false
                kotlinx.coroutines.delay(180)
            }
        } else {
            isTrackingRpcStarted = false
        }
        if (isConnected) {
            runCatching { requestRaw(MSG_OBSERVE_STOP, MSG_OBSERVE_STOP_RESPONSE, null, 500) }
            if (hadTrk && cachedTargetLockMode != 0) {
                runCatching {
                    requestRawIpc(MSG_PRISM_WORKINGMODE_FIX, MSG_PRISM_WORKINGMODE_FIX_RESPONSE, null, 1200)
                }
            }
            resumeMonitoringLocked()
        }
        emitJsonEvent("ft_log") {
            put("message", "IPC TX TRACKING_STOP(10600) resumedMonitoring=$isMonitoringActive")
        }
        return@withLock JSONObject().apply {
            put("ok", true)
        }
    }

    // ------------------------------------------------------------------
    // FTConnect(wire) <-> アプリ内(app-level) 値の変換
    //   根拠: 公式クライアント FIELD POCKET の送信実装 + FTConnect ログ
    //   target_lock_mode : 0=Manual / 1=Motor(サーボ。ロックしない) / 2=Homing(=Autolock)
    //   target_type      : 0=DirectReflex / 3,5,18=プリズム / 7(18)=反射シート / 15=アクティブターゲット
    //                      16=360°プリズム / 19=360°キャッツアイ
    //   アプリ内(JS)    : lock 0=MANUAL 1=AUTOLOCK 2=FINELOCK, type 0=プリズム 1=DR 2=シート
    // ------------------------------------------------------------------
    private fun appLockToWire(appLock: Int): Int = if (appLock == 0) 0 else 2
    private fun wireLockToApp(wireLock: Int): Int = if (wireLock == 2) 1 else 0

    private fun appTypeToWire(appType: Int): Int = when (appType) {
        1 -> 0
        2 -> if (prismWireType == 18) 18 else 7
        else -> prismWireType
    }

    private fun wireTypeToApp(wireType: Int): Int = when (wireType) {
        0 -> 1
        7 -> 2
        else -> 0 // 3/5/18/15/16/19 はプリズム系として扱う（生値は cachedWireTargetType に保持）
    }

    /** 現在のキャッシュ種別に変更が無ければ生値（16 等）をそのまま、変更ならアプリ値から変換 */
    private fun wireTypeFor(appType: Int): Int =
        if (appType == cachedTargetType) cachedWireTargetType else appTypeToWire(appType)

    private suspend fun setLockModeRaw(lockMode: Int): Boolean {
        val wasLocked = lastKnownPrismLocked == true
        val prevLock = cachedTargetLockMode
        val lockRes = runCatching {
            requestRawIpc(MSG_SET_LOCK_MODE, MSG_SET_LOCK_MODE_RESPONSE, Bundle().apply {
                putInt("target_lock_mode", appLockToWire(lockMode))
            }, 3500)
        }.getOrNull()
        var ok = readResultFlag(
            lockRes?.data,
            "working_mode_change_result",
            "lock_mode_result",
            "set_lock_mode_result",
            "result"
        ) ?: false
        var usedSettingParam = false
        if (!ok) {
            val targetTypeForLock = if (lockMode != 0 && cachedTargetType == 1) 0 else cachedTargetType
            val wireTypeForLock = wireTypeFor(targetTypeForLock)
            val targetIdForLock = if (targetTypeForLock != 1) {
                if (cachedActiveTargetId > 0) cachedActiveTargetId else cachedPrismTargetId
            } else {
                0
            }
            val paramRes = runCatching {
                requestRawIpc(MSG_SET_SETTING_PARAM, MSG_SET_SETTING_PARAM_RESPONSE, Bundle().apply {
                    putInt("target_type", wireTypeForLock)
                    putInt("active_target_id", targetIdForLock)
                    putBoolean("use_laser", cachedUseLaser)
                    putBoolean("guide_light", cachedGuideLight)
                    putInt("target_lock_mode", appLockToWire(lockMode))
                }, 4000)
            }.getOrNull()
            ok = readResultFlag(paramRes?.data, "set_parameter_result", "result") ?: false
            if (ok) {
                usedSettingParam = true
                cachedTargetType = targetTypeForLock
                cachedWireTargetType = wireTypeForLock
                cachedActiveTargetId = targetIdForLock
                settingsCommitted = true
            }
        }
        if (ok) {
            // When unlocking a prism that was actually locked in hardware, commit 10210(lock=0)
            // because 10244 alone can leave Trimble S5 autolock latched until 10210 is sent.
            if (lockMode == 0 && !usedSettingParam && (wasLocked || prevLock != 0)) {
                val unlockId = if (cachedTargetType == 1) 0 else {
                    if (cachedActiveTargetId > 0) cachedActiveTargetId else cachedPrismTargetId
                }
                val unlockRes = runCatching {
                    sendSettingParamRaw(
                        cachedTargetType,
                        unlockId,
                        cachedUseLaser,
                        cachedGuideLight,
                        0,
                        cachedWireTargetType
                    )
                }.getOrNull()
                val unlockOk = unlockRes?.let { readResultFlag(it, "set_parameter_result", "result") } ?: false
                emitJsonEvent("ft_log") {
                    put(
                        "message",
                        "IPC TX SET_SETTING_PARAM(unlock-commit) ok=$unlockOk wireType=$cachedWireTargetType id=$unlockId ${unlockRes?.let { summarizeBundle(it) } ?: "timeout"}"
                    )
                }
            }
            cachedTargetLockMode = lockMode
            autolockConfirmed = lockMode != 0
            if (lockMode == 0) {
                lastKnownPrismLocked = false
                clearCachedTrackingSample()
            }
            emitJsonEvent("settings") {
                put("targetType", cachedTargetType)
                put("activeTargetId", cachedActiveTargetId)
                put("prismTargetId", cachedPrismTargetId)
                put("useLaser", cachedUseLaser)
                put("guideLight", cachedGuideLight)
                put("targetLockMode", cachedTargetLockMode)
            }
            if (lockMode == 0 && prevLock != 0) {
                kotlinx.coroutines.delay(120)
            }
        }
        return ok
    }

    /**
     * 接続ごとに一度だけ、現在のターゲット設定を SET_SETTING_PARAM(10210) で確定させる。
     * ログ上、10210 を送らずに測距/サーチした場合は FTConnect 内で NullReferenceException
     * (測距) / manual lock 拒否(サーチ) になり、10210 の後だけ成功していたため。
     * 失敗しても例外は投げない（次回の操作でもう一度試す）。
     */
    private suspend fun ensureSettingsCommittedLocked() {
        if (settingsCommitted || !isConnected) return
        pauseMonitoringLocked()
        if (!settingsLoadedFromService) {
            runCatching { requestRawIpc(MSG_GET_SETTING_PARAM, MSG_GET_SETTING_PARAM_RESPONSE, null, 3000) }
        }
        val id = if (cachedTargetType == 1) 0 else {
            if (cachedActiveTargetId > 0) cachedActiveTargetId else cachedPrismTargetId
        }
        val res = runCatching {
            sendSettingParamRaw(cachedTargetType, id, cachedUseLaser, cachedGuideLight, cachedTargetLockMode)
        }.getOrNull()
        val ok = res?.let { readResultFlag(it, "set_parameter_result", "result") } ?: false
        emitJsonEvent("ft_log") {
            put("message", "IPC TX SET_SETTING_PARAM(commit) ok=$ok wireType=$cachedWireTargetType lock=$cachedTargetLockMode ${res?.let { summarizeBundle(it) } ?: "timeout"}")
        }
        if (ok) {
            settingsCommitted = true
            kotlinx.coroutines.delay(150)
        }
    }

    private fun extractRotateResult(res: Bundle): Boolean {
        val err = res.getString("error_message")
        if (res.containsKey("rotate_result")) return readBooleanCompat(res, "rotate_result", false)
        if (res.containsKey("rotate_to_result")) return readBooleanCompat(res, "rotate_to_result", false)
        if (res.containsKey("rotate_start_result")) return readBooleanCompat(res, "rotate_start_result", false)
        if (res.containsKey("rotate_by_result")) return readBooleanCompat(res, "rotate_by_result", false)
        if (res.containsKey("result")) return readBooleanCompat(res, "result", false)
        return err.isNullOrEmpty()
    }

    suspend fun stopObserve() {
        observeEpoch.incrementAndGet()
        isObserving = false
        observeChannel?.trySend(
            IpcResponse(-1, 0, Bundle().apply { putBoolean("aborted", true) })
        )
        trackingChannel?.trySend(
            IpcResponse(-1, 0, Bundle().apply { putBoolean("aborted", true) })
        )
        pendingResponses.remove(MSG_OBSERVE_RESPONSE)?.complete(
            IpcResponse(-1, 0, Bundle().apply { putBoolean("aborted", true) })
        )
        if (isConnected) {
            runCatching {
                requestRawIpc(MSG_OBSERVE_STOP, MSG_OBSERVE_STOP_RESPONSE, null, 1200)
            }
        }
        isJoystickActive = false
        activeJoystickDir = Int.MIN_VALUE
        activeJoystickSpeed = Int.MIN_VALUE
    }

    private suspend fun awaitObserveShot(
        what: Int,
        withDistance: Boolean,
        timeoutMs: Long,
        myObserveEpoch: Long,
        isRetry: Boolean = false
    ): IpcResponse? {
        val ch = Channel<IpcResponse>(Channel.UNLIMITED)
        observeChannel = ch
        pendingResponses.remove(MSG_OBSERVE_RESPONSE)?.cancel()
        try {
            sendFireAndForget(what, null)
            emitJsonEvent("ft_log") {
                put("message", "IPC TX OBSERVE SENT what=$what monitoring=$isMonitoringActive retry=$isRetry timeoutMs=$timeoutMs")
            }
            var lastPartial: IpcResponse? = null
            val startMs = System.currentTimeMillis()
            var deadlineMs = startMs + timeoutMs
            while (true) {
                val remaining = deadlineMs - System.currentTimeMillis()
                if (remaining <= 0L) {
                    break
                }
                val msg = withTimeoutOrNull(remaining) { ch.receive() } ?: break
                if (observeEpoch.get() != myObserveEpoch || msg.data.getBoolean("aborted", false)) {
                    return msg
                }
                val err = msg.data.getString("error_message")
                val explicitReject =
                    (msg.data.containsKey("observe_result") && !readBooleanCompat(msg.data, "observe_result", true)) ||
                        (msg.data.containsKey("result") && !readBooleanCompat(msg.data, "result", true))
                val sdVal = readSlantDistanceCompat(msg.data)
                val hasSd = sdVal.isFinite() && sdVal > 0.001
                if (!withDistance || !err.isNullOrEmpty() || explicitReject || hasSd) {
                    return msg
                }
                lastPartial = msg
                // Angles already arrived while EDM is still integrating: allow up to 6s more instead of aborting early
                deadlineMs = maxOf(deadlineMs, System.currentTimeMillis() + 6000L)
                emitJsonEvent("ft_log") {
                    put("message", "IPC OBSERVE 中間応答(SD未確定): ${summarizeBundle(msg.data)} -> 測距完了待機")
                }
            }
            return lastPartial
        } finally {
            if (observeChannel === ch) {
                observeChannel = null
            }
            ch.close()
        }
    }

    private suspend fun awaitFastTrackingSample(
        timeoutMs: Long,
        myObserveEpoch: Long,
        allowCachedFallback: Boolean = false
    ): Pair<IpcResponse?, Int> {
        val ch = Channel<IpcResponse>(Channel.UNLIMITED)
        trackingChannel = ch
        var sawPackets = 0
        var lastValidMsg: IpcResponse? = null
        var lastValidHa = Double.NaN
        var lastValidVa = Double.NaN
        var lastValidSd = Double.NaN
        try {
            val startMs = System.currentTimeMillis()
            while (true) {
                val nowMs = System.currentTimeMillis()
                val remaining = timeoutMs - (nowMs - startMs)
                if (remaining <= 0L) break
                val msg = withTimeoutOrNull(remaining) { ch.receive() } ?: break
                if (observeEpoch.get() != myObserveEpoch || msg.data.getBoolean("aborted", false)) {
                    return msg to sawPackets
                }
                sawPackets += 1
                val err = msg.data.getString("error_message")
                if (!err.isNullOrEmpty()) continue
                val locked = readTrackingLockState(msg.data)
                if (locked == false && cachedTargetLockMode != 0) continue
                val ha = readDoubleCompat(msg.data, "observe_angle_h")
                val va = readDoubleCompat(msg.data, "observe_angle_v")
                val sd = readSlantDistanceCompat(msg.data)
                if (ha.isFinite() && va.isFinite() && sd.isFinite() && sd > 0.001) {
                    lastValidMsg = msg
                    lastValidHa = ha
                    lastValidVa = va
                    lastValidSd = sd
                    val sdChanged =
                        !lastReturnedFastSd.isFinite() ||
                            kotlin.math.abs(sd - lastReturnedFastSd) > 0.0005
                    val waitedEnoughForSteadyPacket =
                        (System.currentTimeMillis() - startMs) >= 200L
                    if (sdChanged || waitedEnoughForSteadyPacket) {
                        lastReturnedFastSd = sd
                        lastTrackingSampleConsumed = true
                        return msg to sawPackets
                    }
                }
            }
            if (lastValidMsg != null && observeEpoch.get() == myObserveEpoch && lastValidHa.isFinite() && lastValidVa.isFinite() && lastValidSd.isFinite()) {
                lastReturnedFastSd = lastValidSd
                lastTrackingSampleConsumed = true
                return lastValidMsg to sawPackets
            }
            if (allowCachedFallback && observeEpoch.get() == myObserveEpoch) {
                val cached = lastTrackingSample
                val ageMs = System.currentTimeMillis() - lastTrackingSampleAtMs
                val cachedSd = cached?.data?.let { readSlantDistanceCompat(it) } ?: Double.NaN
                val sdChangedSinceLast =
                    cachedSd.isFinite() &&
                        cachedSd > 0.001 &&
                        (!lastReturnedFastSd.isFinite() ||
                            kotlin.math.abs(cachedSd - lastReturnedFastSd) > 0.0005)
                if (
                    cached != null &&
                    !lastTrackingSampleConsumed &&
                    (lastTrackingSampleChanged || sdChangedSinceLast) &&
                    ageMs in 0L until 1200L
                ) {
                    lastReturnedFastSd = cachedSd
                    lastTrackingSampleConsumed = true
                    return cached to sawPackets
                }
            }
            return null to sawPackets
        } finally {
            if (trackingChannel === ch) {
                trackingChannel = null
            }
            ch.close()
        }
    }

    private suspend fun runFastFstdAveragedShotLocked(
        myObserveEpoch: Long,
        timeoutMs: Long
    ): IpcResponse? {
        if (!isConnected || cachedTargetType == 1 || observeEpoch.get() != myObserveEpoch) return null
        val ch = Channel<IpcResponse>(Channel.UNLIMITED)
        trackingChannel = ch
        loggedFirstTrackingBundle = false
        loggedFirstTrackingSd = false
        lastLoggedTrackingState = null
        emitJsonEvent("ft_log") {
            put("message", "IPC FSTD 10550(TRACKING)高速角度平均測距開始 lockMode=$cachedTargetLockMode targetType=$cachedTargetType timeoutMs=$timeoutMs")
        }
        var started = false
        try {
            isTrackingRpcStarted = true
            val trkRes = runCatching {
                requestRawIpc(MSG_TRACKING_START, MSG_TRACKING_START_RESPONSE, null, 2200)
            }.getOrNull()
            started = trkRes != null && readTrackingStartResult(trkRes.data)
            val startErr = trkRes?.data?.getString("error_message")
            emitJsonEvent("ft_log") {
                put("message", "IPC FSTD 10550開始応答 ok=$started ${trkRes?.let { summarizeBundle(it.data) } ?: "timeout"}")
            }
            if (!started && !startErr.isNullOrEmpty()) {
                return null
            }

            val overallDeadline = System.currentTimeMillis() + timeoutMs
            var firstSdAtMs = 0L
            var collectDeadline = overallDeadline
            var lastSdMsg: IpcResponse? = null
            var sinHa = 0.0
            var cosHa = 0.0
            var sinVa = 0.0
            var cosVa = 0.0
            var angleCount = 0
            var sdSum = 0.0
            var sdCount = 0
            val maxAngleSamples = 3
            val avgWindowMs = 650L

            while (System.currentTimeMillis() < collectDeadline) {
                if (observeEpoch.get() != myObserveEpoch) {
                    return IpcResponse(-1, 0, Bundle().apply { putBoolean("aborted", true) })
                }
                val rem = (collectDeadline - System.currentTimeMillis()).coerceAtLeast(1L)
                val msg = withTimeoutOrNull(rem) { ch.receive() } ?: break
                if (observeEpoch.get() != myObserveEpoch || msg.data.getBoolean("aborted", false)) {
                    return msg
                }

                val sd = readSlantDistanceCompat(msg.data)
                val hasValidSd = sd.isFinite() && sd > 0.001
                val ha = readDoubleCompat(msg.data, "observe_angle_h")
                val va = readDoubleCompat(msg.data, "observe_angle_v")
                val explicitLocked = readTrackingLockState(msg.data)
                val st = msg.data.getString("tracking_state")?.trim()?.lowercase()

                if (hasValidSd) {
                    if (firstSdAtMs == 0L) {
                        firstSdAtMs = System.currentTimeMillis()
                        collectDeadline = minOf(overallDeadline, firstSdAtMs + avgWindowMs)
                    }
                    lastSdMsg = msg
                    sdSum += sd
                    sdCount += 1
                }

                // Accumulate angles only once SD is being produced and lock isn't explicitly lost
                if (firstSdAtMs > 0L && explicitLocked != false && isValidFtAnglePair(ha, va)) {
                    sinHa += kotlin.math.sin(ha)
                    cosHa += kotlin.math.cos(ha)
                    sinVa += kotlin.math.sin(va)
                    cosVa += kotlin.math.cos(va)
                    angleCount += 1
                    if (angleCount >= maxAngleSamples) {
                        break
                    }
                }

                if (firstSdAtMs == 0L && started && st == "nottracking") {
                    emitJsonEvent("ft_log") {
                        put("message", "IPC FSTD 10556 NotTracking検出のため待機終了")
                    }
                    break
                }
            }

            val baseMsg = lastSdMsg ?: return null
            val outBundle = Bundle(baseMsg.data)
            val meanSd = if (sdCount > 0) sdSum / sdCount else readSlantDistanceCompat(baseMsg.data)
            val twoPi = kotlin.math.PI * 2.0
            if (angleCount > 0) {
                var meanHa = kotlin.math.atan2(sinHa, cosHa)
                if (meanHa < 0.0) meanHa += twoPi
                var meanVa = kotlin.math.atan2(sinVa, cosVa)
                if (meanVa < 0.0) meanVa += twoPi
                outBundle.putDouble("observe_angle_h", meanHa)
                outBundle.putDouble("observe_angle_v", meanVa)
            }
            if (meanSd.isFinite() && meanSd > 0.001) {
                outBundle.putDouble("observe_slant_distance", meanSd)
            }
            outBundle.putInt("fstd_avg_count", angleCount)
            emitJsonEvent("ft_log") {
                put(
                    "message",
                    "IPC FSTD 10556高速角度平均成功 avgCount=$angleCount sdCount=$sdCount sd=${String.format("%.4f", meanSd)}"
                )
            }
            return IpcResponse(baseMsg.arg1, baseMsg.arg2, outBundle)
        } finally {
            if (trackingChannel === ch) {
                trackingChannel = null
            }
            ch.close()
            if (isConnected) {
                withContext(NonCancellable) {
                    val stopOk = runCatching {
                        requestRawIpc(MSG_TRACKING_STOP, MSG_TRACKING_STOP_RESPONSE, null, 2500)
                        true
                    }.getOrDefault(false)
                    if (stopOk) {
                        isTrackingRpcStarted = false
                        kotlinx.coroutines.delay(180)
                    }
                }
            }
        }
    }

    private suspend fun tryObserveWithFallbackLocked(
        what: Int,
        withDistance: Boolean,
        myObserveEpoch: Long
    ): Pair<IpcResponse?, Boolean> {
        if (!isConnected || observeEpoch.get() != myObserveEpoch) {
            return null to false
        }
        val trkFb = runFastFstdAveragedShotLocked(myObserveEpoch, 8000L)
        return trkFb to (trkFb != null)
    }

    suspend fun observe(withDistance: Boolean, fastRequested: Boolean = false): JSONObject {
        val myObserveEpoch = observeEpoch.get()
        return opMutex.withLock {
            ensureConnected()
            if (observeEpoch.get() != myObserveEpoch) {
                throw CancellationException("観測を中止しました")
            }
            stopActiveJoystickLocked()
            ensureSettingsCommittedLocked()
            val what = if (withDistance) MSG_OBSERVE_VHSD else MSG_OBSERVE_VH
            val useTrackingFast =
                withDistance &&
                fastRequested &&
                cachedTargetType != 1 &&
                isTrackingSessionActive &&
                !fastTrackingUnsupported
            val useFstdBurst =
                withDistance &&
                fastRequested &&
                cachedTargetType != 1 &&
                cachedTargetLockMode != 0 &&
                !isTrackingSessionActive &&
                !fastTrackingUnsupported

            if ((isTrackingSessionActive || isTrackingRpcStarted) && (!useTrackingFast || cachedTargetType == 1 || !fastRequested)) {
                isTrackingSessionActive = false
                clearCachedTrackingSample()
                val stopOk = runCatching {
                    requestRawIpc(MSG_TRACKING_STOP, MSG_TRACKING_STOP_RESPONSE, null, 2500)
                    true
                }.getOrDefault(false)
                if (stopOk) {
                    isTrackingRpcStarted = false
                }
                kotlinx.coroutines.delay(250)
            }
            val fastMode = isTrackingSessionActive && useTrackingFast
            val attempt1MonitoringOn = observePrefersMonitoringOn
            if (useFstdBurst) {
                val wasMonActive = isMonitoringActive
                pauseMonitoringLocked()
                if (wasMonActive) {
                    kotlinx.coroutines.delay(60)
                }
            } else if (!fastMode) {
                emitJsonEvent("ft_log") {
                    put("message", "IPC TX OBSERVE what=$what (withDistance=$withDistance, fast=$fastRequested, targetType=$cachedTargetType, targetId=$cachedActiveTargetId, lockMode=$cachedTargetLockMode, monitoring=$isMonitoringActive, preferMonOn=$attempt1MonitoringOn)")
                }
                if (attempt1MonitoringOn) {
                    resumeMonitoringLocked()
                } else {
                    val wasMonActive = isMonitoringActive
                    // Pause monitoring briefly so continuous angle polling does not collide with EDM shot
                    pauseMonitoringLocked()
                    if (wasMonActive) {
                        kotlinx.coroutines.delay(80)
                    }
                }
            }
            val sinceSwitch = System.currentTimeMillis() - lastTargetSwitchAtMs
            if (lastTargetSwitchAtMs > 0L && sinceSwitch in 0L until 140L) {
                kotlinx.coroutines.delay(140L - sinceSwitch)
            }
            val timeoutMs = when {
                cachedTargetType == 1 -> 12000L
                fastRequested -> 5000L
                else -> 7000L
            }
            val retryTimeoutMs = when {
                cachedTargetType == 1 -> 13000L
                fastRequested -> 6500L
                else -> 8500L
            }
            var retried = false
            var retryMonitoringOn = attempt1MonitoringOn
            var usedTrackingFallback = false
            var usedFastFstdBurst = false
            loggedObserveMonitoringKeys = false
            isObserving = true
            try {
                if (observeEpoch.get() != myObserveEpoch) {
                    throw CancellationException("観測を中止しました")
                }
                val cachedSd = lastTrackingSample?.data?.let { readSlantDistanceCompat(it) } ?: Double.NaN
                val hasFreshCachedSample =
                    fastMode &&
                    lastTrackingSample != null &&
                    !lastTrackingSampleConsumed &&
                    (lastTrackingSampleChanged ||
                        (cachedSd.isFinite() &&
                            (!lastReturnedFastSd.isFinite() ||
                                kotlin.math.abs(cachedSd - lastReturnedFastSd) > 0.0005))) &&
                    (System.currentTimeMillis() - lastTrackingSampleAtMs) in 0L until 1200L
                val fastWaitMs = if (hasFreshCachedSample) 350L else 1200L
                val (fastTrackingSample, sawTrkPackets) = if (fastMode) {
                    awaitFastTrackingSample(
                        fastWaitMs,
                        myObserveEpoch,
                        allowCachedFallback = hasFreshCachedSample
                    )
                } else {
                    null to 0
                }
                if (observeEpoch.get() != myObserveEpoch || fastTrackingSample?.data?.getBoolean("aborted", false) == true) {
                    throw CancellationException("観測を中止しました")
                }
                val fstdBurstSample = if (fastTrackingSample == null && useFstdBurst) {
                    val burst = runFastFstdAveragedShotLocked(myObserveEpoch, 4200L)
                    if (observeEpoch.get() != myObserveEpoch || burst?.data?.getBoolean("aborted", false) == true) {
                        throw CancellationException("観測を中止しました")
                    }
                    if (burst != null) {
                        usedFastFstdBurst = true
                        fastTrackingMissCount = 0
                    } else {
                        if (isTrackingRpcStarted && isConnected) {
                            emitJsonEvent("ft_log") {
                                put("message", "IPC FSTD 10600未完了のため停止再試行後に10500フォールバック")
                            }
                            val stopRetryOk = runCatching {
                                requestRawIpc(MSG_TRACKING_STOP, MSG_TRACKING_STOP_RESPONSE, null, 1500)
                                true
                            }.getOrDefault(false)
                            if (stopRetryOk) {
                                isTrackingRpcStarted = false
                            }
                            kotlinx.coroutines.delay(220)
                        }
                        emitJsonEvent("ft_log") {
                            put("message", "IPC FSTD 10550/10556 SD未受信 -> OBSERVE(10500)フォールバック実行")
                        }
                        if (attempt1MonitoringOn) {
                            resumeMonitoringLocked()
                        } else {
                            val wasMonActive = isMonitoringActive
                            pauseMonitoringLocked()
                            if (wasMonActive) {
                                kotlinx.coroutines.delay(80)
                            }
                        }
                    }
                    burst
                } else {
                    null
                }
                if (fastTrackingSample != null) {
                    fastTrackingMissCount = 0
                } else if (fastMode) {
                    fastTrackingMissCount += 1
                    if (fastTrackingMissCount >= 3) {
                        fastTrackingUnsupported = true
                    }
                    emitJsonEvent("ft_log") {
                        put("message", "IPC FSTD 10556 SD未受信(${fastWaitMs}ms, packets=$sawTrkPackets, misses=$fastTrackingMissCount) -> OBSERVE(10500)実行")
                    }
                    isTrackingSessionActive = false
                    isTrackingRpcStarted = false
                    clearCachedTrackingSample()
                    runCatching { requestRawIpc(MSG_TRACKING_STOP, MSG_TRACKING_STOP_RESPONSE, null, 1200) }
                    if (cachedTargetLockMode != 0 && lastKnownPrismLocked != true) {
                        runCatching {
                            requestRawIpc(MSG_PRISM_WORKINGMODE_FIX, MSG_PRISM_WORKINGMODE_FIX_RESPONSE, null, 1200)
                        }
                    }
                    kotlinx.coroutines.delay(50)
                    if (observeEpoch.get() != myObserveEpoch) {
                        throw CancellationException("観測を中止しました")
                    }
                }
                var ipcRes = fastTrackingSample ?: fstdBurstSample ?: try {
                    awaitObserveShot(what, withDistance, timeoutMs, myObserveEpoch, isRetry = false) ?: run {
                        if (observeEpoch.get() != myObserveEpoch) {
                            throw CancellationException("観測を中止しました")
                        }
                        retryMonitoringOn = !attempt1MonitoringOn
                        emitJsonEvent("ft_log") {
                            put("message", "IPC OBSERVE what=$what タイムアウト(${timeoutMs}ms) -> STOP後にmonitoring=${if (retryMonitoringOn) "ON" else "OFF"}で即再試行")
                        }
                        runCatching { requestRawIpc(MSG_OBSERVE_STOP, MSG_OBSERVE_STOP_RESPONSE, null, 800) }
                        if (!withDistance) {
                            throw IllegalStateException("FTConnect 測角応答タイムアウト")
                        }
                        retried = true
                        if (cachedTargetLockMode != 0) {
                            runCatching {
                                requestRawIpc(MSG_PRISM_WORKINGMODE_FIX, MSG_PRISM_WORKINGMODE_FIX_RESPONSE, null, 1200)
                            }
                        }
                        if (retryMonitoringOn) {
                            loggedObserveMonitoringKeys = false
                            resumeMonitoringLocked()
                        } else {
                            pauseMonitoringLocked()
                        }
                        kotlinx.coroutines.delay(250)
                        if (observeEpoch.get() != myObserveEpoch) throw CancellationException("観測を中止しました")
                        awaitObserveShot(what, withDistance, retryTimeoutMs, myObserveEpoch, isRetry = true) ?: run {
                            runCatching { requestRawIpc(MSG_OBSERVE_STOP, MSG_OBSERVE_STOP_RESPONSE, null, 800) }
                            if (observeEpoch.get() != myObserveEpoch) throw CancellationException("観測を中止しました")
                            throw IllegalStateException("FTConnect 精密測距(10500)が応答しませんでした (FTConnect・TS本体の状態と視準を確認してください)")
                        }
                    }
                } catch (_: CancellationException) {
                    throw CancellationException("観測を中止しました")
                }

                var res = ipcRes.data
                if (observeEpoch.get() != myObserveEpoch || res.getBoolean("aborted", false)) {
                    throw CancellationException("観測を中止しました")
                }

                var err = res.getString("error_message")
                var haVal = readDoubleCompat(res, "observe_angle_h")
                var vaVal = readDoubleCompat(res, "observe_angle_v")
                var sdVal = readSlantDistanceCompat(res)
                var hasHa = haVal.isFinite()
                var hasSd = sdVal.isFinite() && sdVal > 0.001

                var explicitReject =
                    (res.containsKey("observe_result") && !readBooleanCompat(res, "observe_result", true)) ||
                        (res.containsKey("result") && !readBooleanCompat(res, "result", true))

                val needsRetry =
                    !retried &&
                    !usedTrackingFallback &&
                    !usedFastFstdBurst &&
                    observeEpoch.get() == myObserveEpoch &&
                    ((withDistance && !hasSd && err.isNullOrEmpty()) ||
                        (explicitReject && !hasSd && err.isNullOrEmpty()))

                if (needsRetry) {
                    retried = true
                    retryMonitoringOn = if (explicitReject) !attempt1MonitoringOn else attempt1MonitoringOn
                    runCatching { requestRawIpc(MSG_OBSERVE_STOP, MSG_OBSERVE_STOP_RESPONSE, null, 800) }
                    if (cachedTargetLockMode != 0) {
                        runCatching {
                            requestRawIpc(MSG_PRISM_WORKINGMODE_FIX, MSG_PRISM_WORKINGMODE_FIX_RESPONSE, null, 1200)
                        }
                    }
                    if (retryMonitoringOn) {
                        loggedObserveMonitoringKeys = false
                        resumeMonitoringLocked()
                    } else {
                        pauseMonitoringLocked()
                    }
                    kotlinx.coroutines.delay(220)
                    if (observeEpoch.get() != myObserveEpoch) throw CancellationException("観測を中止しました")
                    ipcRes = try {
                        awaitObserveShot(what, withDistance, retryTimeoutMs, myObserveEpoch, isRetry = true) ?: run {
                            runCatching { requestRawIpc(MSG_OBSERVE_STOP, MSG_OBSERVE_STOP_RESPONSE, null, 800) }
                            if (observeEpoch.get() != myObserveEpoch) throw CancellationException("観測を中止しました")
                            throw IllegalStateException("FTConnect 精密測距(10500)が応答しませんでした (FTConnect・TS本体の状態と視準を確認してください)")
                        }
                    } catch (_: CancellationException) {
                        throw CancellationException("観測を中止しました")
                    }
                    res = ipcRes.data
                    if (observeEpoch.get() != myObserveEpoch || res.getBoolean("aborted", false)) {
                        throw CancellationException("観測を中止しました")
                    }
                    err = res.getString("error_message")
                    haVal = readDoubleCompat(res, "observe_angle_h")
                    vaVal = readDoubleCompat(res, "observe_angle_v")
                    sdVal = readSlantDistanceCompat(res)
                    hasHa = haVal.isFinite()
                    hasSd = sdVal.isFinite() && sdVal > 0.001
                    explicitReject =
                        (res.containsKey("observe_result") && !readBooleanCompat(res, "observe_result", true)) ||
                            (res.containsKey("result") && !readBooleanCompat(res, "result", true))
                }

                if (!err.isNullOrEmpty()) {
                    if (cachedTargetLockMode != 0 && Regex("lock|prism|target|lost|not found|no target", RegexOption.IGNORE_CASE).containsMatchIn(err)) {
                        lastKnownPrismLocked = false
                    }
                    throw IllegalStateException(err)
                }
                if (explicitReject && !hasSd) {
                    if (cachedTargetLockMode != 0) {
                        lastKnownPrismLocked = false
                    }
                    throw IllegalStateException("FTConnect 測距が拒否されました (${summarizeBundle(res)})")
                }
                if (withDistance && !hasSd) {
                    throw IllegalStateException("FTConnect 測距値(SD)を取得できませんでした")
                }

                if (!fastMode && !usedTrackingFallback && !usedFastFstdBurst && retried && retryMonitoringOn != attempt1MonitoringOn && hasSd) {
                    observePrefersMonitoringOn = retryMonitoringOn
                    emitJsonEvent("ft_log") {
                        put("message", "IPC OBSERVE 成功モード学習: preferMonOn=$observePrefersMonitoringOn")
                    }
                }

                val autoLockAllowed = targetLockExplicitByUser && cachedTargetLockMode != 0 && cachedTargetType != 1
                val obsLocked = if (!autoLockAllowed) false else readTrackingLockState(res)
                if (obsLocked != null) {
                    lastKnownPrismLocked = obsLocked
                }

                val anglesValid = isValidFtAnglePair(haVal, vaVal)
                return@withLock JSONObject().apply {
                    if (anglesValid && hasHa) put("haRad", haVal)
                    if (anglesValid && isValidFtVa(vaVal)) put("vaRad", vaVal)
                    if (hasSd) put("sd", sdVal)
                    if (obsLocked != null) put("prismLocked", obsLocked)
                    if (res.containsKey("fstd_avg_count")) put("avgCount", res.getInt("fstd_avg_count"))
                    readBatteryPctCompat(res)?.let { put("batteryPct", it) }
                }
            } finally {
                isObserving = false
                if (wantMonitoring && !isTrackingSessionActive && isConnected) {
                    scope.launch {
                        opMutex.withLock {
                            if (
                                isConnected &&
                                wantMonitoring &&
                                !isMonitoringActive &&
                                !isObserving &&
                                !isTrackingSessionActive &&
                                !isSearching &&
                                !isRotating &&
                                !isJoystickActive
                            ) {
                                withTimeoutOrNull(2000) {
                                    resumeMonitoringLocked()
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    private suspend fun runSearchAttempt(
        stateCh: Channel<IpcResponse>,
        mySearchEpoch: Long,
        totalSearchDeadlineMs: Long,
        bundle: Bundle,
        label: String
    ): SearchAttemptResult {
        while (stateCh.tryReceive().isSuccess) { /* drain stale state events */ }
        isSearchHardwareBusy = true
        emitJsonEvent("ft_log") {
            put("message", "IPC TX SEARCH_START(10300) [$label] lockMode=$cachedTargetLockMode targetType=$cachedTargetType targetId=$cachedActiveTargetId")
        }
        val t0 = System.currentTimeMillis()
        val startTimeoutMs = (totalSearchDeadlineMs - t0).coerceIn(3000L, SEARCH_TOTAL_TIMEOUT_MS)
        val ipcRes = requestRawIpc(MSG_SEARCH_START, MSG_SEARCH_START_RESPONSE, bundle, startTimeoutMs)
        val elapsed = System.currentTimeMillis() - t0
        isSearchHardwareBusy = false
        emitJsonEvent("ft_log") {
            put("message", "IPC RX SEARCH_START_RESPONSE(10301) [$label] ${elapsed}ms arg1=${ipcRes.arg1} arg2=${ipcRes.arg2} ${summarizeBundle(ipcRes.data)}")
        }
        val err = ipcRes.data.getString("error_message")
        val startOk = when {
            ipcRes.data.containsKey("search_start_result") -> readBooleanCompat(ipcRes.data, "search_start_result", false)
            ipcRes.data.containsKey("result") -> readBooleanCompat(ipcRes.data, "result", false)
            !err.isNullOrEmpty() -> false
            else -> ipcRes.arg1 >= 0
        }
        if (!startOk || searchEpoch.get() != mySearchEpoch) {
            return SearchAttemptResult(
                locked = false,
                startOk = startOk,
                error = err,
                attemptElapsedMs = System.currentTimeMillis() - t0,
                sawTerminalFalse = false
            )
        }

        // 10301 succeeded: only accept inline lock=true when 10301 was a synchronous search completion
        // (>=400ms). Fast async ACKs (<400ms) can carry a stale pre-search lock flag, so wait for 10305/10810.
        val inlineLock = readSearchOrLockState(ipcRes.data)
        if (inlineLock == true && elapsed >= 400L) {
            lastKnownPrismLocked = true
            return SearchAttemptResult(
                locked = true,
                startOk = true,
                error = null,
                attemptElapsedMs = System.currentTimeMillis() - t0,
                sawTerminalFalse = false
            )
        }

        // Wait for MSG_SEARCH_STATE (10305) when 10301 returns quickly as an async ACK
        val budgetLeft = (totalSearchDeadlineMs - System.currentTimeMillis()).coerceAtLeast(1500L)
        val stateWaitMs = minOf(if (elapsed < 1000L) 16000L else 1200L, budgetLeft)
        val waitStart = System.currentTimeMillis()
        var sawSearching = false
        var sawNotSearching = false
        var sawExplicitLockFalse = false
        var sawFalseAtMs = 0L
        while (System.currentTimeMillis() - waitStart < stateWaitMs) {
            if (searchEpoch.get() != mySearchEpoch) {
                return SearchAttemptResult(false, true, null, System.currentTimeMillis() - t0, sawExplicitLockFalse || sawNotSearching)
            }
            val remainingWait = (stateWaitMs - (System.currentTimeMillis() - waitStart)).coerceAtLeast(1L)
            val sliceMs = if (sawExplicitLockFalse && (sawFalseAtMs - t0 >= 900L)) {
                minOf(remainingWait, 250L)
            } else if (sawExplicitLockFalse) {
                minOf(remainingWait, 1400L)
            } else {
                remainingWait
            }
            val stMsg = withTimeoutOrNull(sliceMs) { stateCh.receive() } ?: break
            val stErr = stMsg.data.getString("error_message")
            if (!stErr.isNullOrEmpty()) {
                return SearchAttemptResult(
                    locked = false,
                    startOk = true,
                    error = stErr,
                    attemptElapsedMs = System.currentTimeMillis() - t0,
                    sawTerminalFalse = true
                )
            }
            val rawState = stMsg.data.getString("search_state")?.trim()?.lowercase()
            if (rawState == "searching") {
                sawSearching = true
                continue
            }
            val stLocked = readSearchOrLockState(stMsg.data)
            if (stLocked == true) {
                lastKnownPrismLocked = true
                return SearchAttemptResult(true, true, null, System.currentTimeMillis() - t0, false)
            }
            if (rawState == "notsearching") {
                if (!sawSearching && (System.currentTimeMillis() - t0 < 1500L)) {
                    // Ignore initial NotSearching emitted immediately before Searching on Trimble S5
                    continue
                }
                sawNotSearching = true
                if (stLocked == false) {
                    sawExplicitLockFalse = true
                    sawFalseAtMs = System.currentTimeMillis()
                }
                break
            }
            if (stLocked == false) {
                sawExplicitLockFalse = true
                sawFalseAtMs = System.currentTimeMillis()
            }
        }

        if (searchEpoch.get() != mySearchEpoch) {
            return SearchAttemptResult(false, true, null, System.currentTimeMillis() - t0, sawExplicitLockFalse || sawNotSearching)
        }

        // 10301/10305 on Trimble S5 often omit auto_lock_state even when the prism WAS caught!
        // Always resume monitoring briefly to read a fresh 10810 auto_lock_state when no explicit lock state arrived.
        if (inlineLock == null && !sawExplicitLockFalse) {
            val monStartMs = System.currentTimeMillis()
            val monDeadlineMs = monStartMs + 3200L
            resumeMonitoringLocked()
            var finalMonLocked: Boolean? = null
            while (System.currentTimeMillis() < monDeadlineMs && searchEpoch.get() == mySearchEpoch) {
                val rem = (monDeadlineMs - System.currentTimeMillis()).coerceAtLeast(1L)
                val lockDeferred = CompletableDeferred<Boolean>()
                monitoringLockWaiter = lockDeferred
                val got = withTimeoutOrNull(rem) { lockDeferred.await() }
                if (monitoringLockWaiter === lockDeferred) {
                    monitoringLockWaiter = null
                }
                if (got == null) break
                finalMonLocked = got
                if (got) break
                // If an early false arrives right after search ends, wait briefly for a delayed auto_lock_state=true
                if (System.currentTimeMillis() - monStartMs >= 1400L) break
            }
            if (finalMonLocked != null) {
                lastKnownPrismLocked = finalMonLocked
                emitJsonEvent("ft_log") {
                    put("message", "IPC SEARCH 完了後の10810ロック確認: locked=$finalMonLocked (${System.currentTimeMillis() - monStartMs}ms)")
                }
                return SearchAttemptResult(
                    locked = finalMonLocked,
                    startOk = true,
                    error = null,
                    attemptElapsedMs = System.currentTimeMillis() - t0,
                    sawTerminalFalse = !finalMonLocked
                )
            }
            return SearchAttemptResult(
                locked = false,
                startOk = true,
                error = null,
                attemptElapsedMs = System.currentTimeMillis() - t0,
                sawTerminalFalse = sawNotSearching
            )
        }

        return SearchAttemptResult(
            locked = false,
            startOk = true,
            error = null,
            attemptElapsedMs = System.currentTimeMillis() - t0,
            sawTerminalFalse = sawExplicitLockFalse || sawNotSearching
        )
    }

    private suspend fun pauseTrackingForConfigLocked(): Boolean {
        val wasActiveSession = isTrackingSessionActive
        val hadPendingRpc = isTrackingRpcStarted
        if (!wasActiveSession && !hadPendingRpc) return false
        isTrackingSessionActive = false
        clearCachedTrackingSample()
        val stopOk = runCatching {
            requestRawIpc(MSG_TRACKING_STOP, MSG_TRACKING_STOP_RESPONSE, null, 2500)
            true
        }.getOrDefault(false)
        if (stopOk) {
            isTrackingRpcStarted = false
            kotlinx.coroutines.delay(180)
        }
        runCatching { requestRawIpc(MSG_OBSERVE_STOP, MSG_OBSERVE_STOP_RESPONSE, null, 500) }
        return wasActiveSession
    }

    private suspend fun restoreTrackingAfterConfigLocked(wasTracking: Boolean) {
        if (wasTracking && isConnected && cachedTargetType != 1 && cachedTargetLockMode != 0) {
            clearCachedTrackingSample()
            loggedFirstTrackingBundle = false
            lastTrackingLogAtMs = 0L
            val trkRes = runCatching {
                requestRaw(MSG_TRACKING_START, MSG_TRACKING_START_RESPONSE, null, 2000)
            }.getOrNull()
            val trkOk = readTrackingStartResult(trkRes)
            isTrackingSessionActive = trkOk
            isTrackingRpcStarted = trkOk
            if (!trkOk) resumeMonitoringLocked()
        } else {
            resumeMonitoringLocked()
        }
    }

    suspend fun search(hRangeDeg: Float = 15.0f, vRangeDeg: Float = 15.0f): Boolean {
        val mySearchEpoch = searchEpoch.get()
        return opMutex.withLock {
            ensureConnected()
            if (searchEpoch.get() != mySearchEpoch) {
                return@withLock false
            }
            stopActiveJoystickLocked()
            val wasTracking = pauseTrackingForConfigLocked()
            pauseMonitoringLocked()
            isSearching = true
            lastKnownPrismLocked = false
            emitJsonEvent("search_state") {
                put("prismLocked", false)
            }
            val stateCh = Channel<IpcResponse>(Channel.UNLIMITED)
            searchStateChannel = stateCh
            var needStop = false
            var searchDispatched = false
            try {
                // 1) 接続ごとに設定を確定（未確定だと FTConnect が NRE / manual lock で拒否する）
                // 2) サーチはプリズムターゲット＋Autolock(wire=2) が前提
                targetLockExplicitByUser = true
                if (cachedTargetType == 1) {
                    var restoreId = if (cachedPrismTargetId > 0) cachedPrismTargetId else 0
                    val initialWire = wireTypeFor(0)
                    var appliedWire = initialWire
                    var appliedLock = 1
                    var res = runCatching {
                        sendSettingParamRaw(0, restoreId, false, cachedGuideLight, 1, initialWire)
                    }.getOrNull()
                    var ok = res?.let { readResultFlag(it, "set_parameter_result", "result") } == true
                    if (!ok) {
                        if (cachedPrismTargetId <= 0) {
                            runCatching {
                                requestRawIpc(MSG_GET_PRISM_TARGET, MSG_GET_PRISM_TARGET_RESPONSE, null, 2000)
                            }
                            kotlinx.coroutines.delay(60)
                        }
                        val fetchedId = if (cachedPrismTargetId > 0) cachedPrismTargetId else restoreId
                        val wireCandidates = listOf(prismWireType, 3, 5, 16, 18, 19).distinct()
                        val lockCandidates = listOf(1, 0)
                        outer@ for (candLock in lockCandidates) {
                            for (candWire in wireCandidates) {
                                if (candWire == initialWire && fetchedId == restoreId && candLock == 1) continue
                                val retryRes = runCatching {
                                    sendSettingParamRaw(0, fetchedId, false, cachedGuideLight, candLock, candWire)
                                }.getOrNull()
                                if (retryRes != null) {
                                    val retryOk = readResultFlag(retryRes, "set_parameter_result", "result") ?: false
                                    emitJsonEvent("ft_log") {
                                        put("message", "IPC RX SEARCH PRISM retry wire=$candWire id=$fetchedId lock=$candLock ok=$retryOk ${summarizeBundle(retryRes)}")
                                    }
                                    if (retryOk) {
                                        restoreId = fetchedId
                                        appliedWire = candWire
                                        prismWireType = candWire
                                        appliedLock = candLock
                                        ok = true
                                        break@outer
                                    }
                                }
                            }
                        }
                    }
                    if (ok) {
                        cachedTargetType = 0
                        cachedWireTargetType = appliedWire
                        cachedActiveTargetId = restoreId
                        cachedUseLaser = false
                        cachedTargetLockMode = appliedLock
                        settingsCommitted = true
                        if (appliedLock != 1) {
                            if (!setLockModeRaw(1)) {
                                throw IllegalStateException("追尾(Autolock)モードに切り替えられませんでした")
                            }
                        } else {
                            autolockConfirmed = true
                        }
                        kotlinx.coroutines.delay(50)
                    } else {
                        throw IllegalStateException("サーチ用のプリズム設定に切り替えられませんでした")
                    }
                } else {
                    ensureSettingsCommittedLocked()
                    if (!autolockConfirmed) {
                        if (!setLockModeRaw(1)) {
                            throw IllegalStateException("追尾(Autolock)モードに切り替えられませんでした")
                        }
                        kotlinx.coroutines.delay(40)
                    }
                }

                if (searchEpoch.get() != mySearchEpoch) {
                    return@withLock false
                }

                // FTConnect が読むのは Float の「度」のみ（Double / ラジアンは無視・誤解釈される）。最小は2°。
                // 実機ログ上、fast6x6の5秒中断直後はSensor is busy(4)になり後続の15x15や10550も失敗するため、
                // 要求範囲で単発のクリーンなサーチのみ実行する。
                val hDeg = hRangeDeg.coerceAtLeast(SEARCH_MIN_RANGE_DEG)
                val vDeg = vRangeDeg.coerceAtLeast(SEARCH_MIN_RANGE_DEG)
                val totalDeadline = System.currentTimeMillis() + SEARCH_TOTAL_TIMEOUT_MS
                searchDispatched = true

                val bundle = Bundle().apply {
                    putFloat("search_param_h", hDeg)
                    putFloat("search_param_v", vDeg)
                }
                val finalRes = try {
                    runSearchAttempt(stateCh, mySearchEpoch, totalDeadline, bundle, "floatDeg=${hDeg}x${vDeg}")
                } catch (e: TimeoutCancellationException) {
                    needStop = true
                    throw IllegalStateException("サーチがタイムアウトしました(${SEARCH_TOTAL_TIMEOUT_MS / 1000}秒)")
                }
                val res = finalRes
                if (searchEpoch.get() != mySearchEpoch) {
                    needStop = true
                    return@withLock false
                }
                if (res.locked) {
                    lastKnownPrismLocked = true
                    emitJsonEvent("search_state") {
                        put("prismLocked", true)
                    }
                    return@withLock true
                }
                lastKnownPrismLocked = false
                emitJsonEvent("search_state") {
                    put("prismLocked", false)
                }
                if (!res.error.isNullOrEmpty()) {
                    throw IllegalStateException(res.error)
                }
                return@withLock false
            } finally {
                isSearching = false
                if (searchStateChannel === stateCh) {
                    searchStateChannel = null
                }
                chCloseSafe(stateCh)
                monitoringLockWaiter = null
                withContext(NonCancellable) {
                    if (needStop || isSearchHardwareBusy || (searchDispatched && lastKnownPrismLocked != true && !isMonitoringActive)) {
                        // サーチ中断/タイムアウト/未確定時のみ 10350→(NotSearching待機)→10255 で確定する
                        pauseMonitoringLocked()
                        withTimeoutOrNull(7500) { sendSearchStopAndFix(waitForIdle = needStop || isSearchHardwareBusy) }
                    }
                    withTimeoutOrNull(2200) {
                        restoreTrackingAfterConfigLocked(wasTracking)
                    }
                }
            }
        }
    }

    /** 10350(SEARCH_STOP) の後、センサが NotSearching になるまで待機してから 10255(WORKINGMODE_FIX) を送る */
    private suspend fun sendSearchStopAndFix(waitForIdle: Boolean = true) {
        val idleWaiter = if (waitForIdle) {
            CompletableDeferred<Unit>().also { searchIdleWaiter = it }
        } else {
            null
        }
        try {
            runCatching { requestRawIpc(MSG_SEARCH_STOP, MSG_SEARCH_STOP_RESPONSE, null, 1500) }
            if (idleWaiter != null && isSearchHardwareBusy) {
                val waited = withTimeoutOrNull(3500L) { idleWaiter.await() }
                if (waited == null) {
                    emitJsonEvent("ft_log") {
                        put("message", "IPC SEARCH_STOP 後の NotSearching 待機タイムアウト(3500ms)")
                    }
                }
                isSearchHardwareBusy = false
            }
            if (cachedTargetLockMode != 0) {
                runCatching { requestRawIpc(MSG_PRISM_WORKINGMODE_FIX, MSG_PRISM_WORKINGMODE_FIX_RESPONSE, null, 1500) }
            }
        } finally {
            if (idleWaiter != null && searchIdleWaiter === idleWaiter) {
                searchIdleWaiter = null
            }
        }
    }

    private fun chCloseSafe(ch: Channel<IpcResponse>) {
        runCatching { ch.close() }
    }

    suspend fun stopSearch(): Boolean {
        searchEpoch.incrementAndGet()
        isSearching = false
        searchStateChannel?.trySend(
            IpcResponse(-1, 0, Bundle().apply { putString("error_message", "サーチを中止しました") })
        )
        pendingResponses.remove(MSG_SEARCH_START_RESPONSE)?.cancel()
        val res = runCatching {
            requestRawIpc(MSG_SEARCH_STOP, MSG_SEARCH_STOP_RESPONSE, null, 1500)
        }.getOrNull()
        if (cachedTargetLockMode != 0) {
            runCatching { requestRawIpc(MSG_PRISM_WORKINGMODE_FIX, MSG_PRISM_WORKINGMODE_FIX_RESPONSE, null, 1500) }
        }
        return res?.data?.let { readBooleanCompat(it, "search_stop_result", false) } ?: false
    }

    suspend fun turnTo(haRad: Double, vaRad: Double): Boolean = opMutex.withLock {
        ensureConnected()
        stopActiveJoystickLocked()
        val wasTracking = isTrackingSessionActive
        clearCachedTrackingSample()
        if (wasTracking) {
            isTrackingSessionActive = false
            isTrackingRpcStarted = false
            runCatching { requestRaw(MSG_TRACKING_STOP, MSG_TRACKING_STOP_RESPONSE, null, 1200) }
            runCatching { requestRaw(MSG_OBSERVE_STOP, MSG_OBSERVE_STOP_RESPONSE, null, 500) }
        }
        pauseMonitoringLocked()
        isRotating = true
        var restoreLockMode: Int? = null
        try {
            emitJsonEvent("ft_log") {
                put("message", "IPC TX ROTATE_START(10900) ha=${"%.5f".format(haRad)} va=${"%.5f".format(vaRad)} lock=$cachedTargetLockMode wasTrk=$wasTracking")
            }
            val bundle = Bundle().apply {
                putDouble("observe_angle_h", haRad)
                putDouble("observe_angle_v", vaRad)
            }
            var res = requestRaw(MSG_ROTATE_START, MSG_ROTATE_START_RESPONSE, bundle, 14000)
                ?: throw IllegalStateException("FTConnect 自動旋回応答タイムアウト")
            var ok = extractRotateResult(res)
            var err = res.getString("error_message")

            // If Autolock / Finelock prevents slewing away from prism, temporarily drop lockMode to Manual (0) and retry once
            if (!ok && cachedTargetLockMode != 0) {
                val prevLock = cachedTargetLockMode
                emitJsonEvent("ft_log") {
                    put("message", "IPC ROTATE_START(10900) 初回失敗 (err=${err ?: "false"}) -> lockMode=0 で再試行")
                }
                if (setLockModeRaw(0)) {
                    restoreLockMode = prevLock
                    kotlinx.coroutines.delay(50)
                    res = requestRaw(MSG_ROTATE_START, MSG_ROTATE_START_RESPONSE, Bundle().apply {
                        putDouble("observe_angle_h", haRad)
                        putDouble("observe_angle_v", vaRad)
                    }, 14000) ?: res
                    ok = extractRotateResult(res)
                    err = res.getString("error_message")
                }
            }

            emitJsonEvent("ft_log") {
                put("message", "IPC RX ROTATE_START_RESPONSE ok=$ok ${summarizeBundle(res)}")
            }
            if (!ok) {
                throw IllegalStateException(
                    err?.takeIf { it.isNotEmpty() } ?: "FTConnect 自動旋回が拒否または完了しませんでした"
                )
            }
            return@withLock true
        } finally {
            isRotating = false
            restoreLockMode?.let { prevLock ->
                if (isConnected) {
                    kotlinx.coroutines.delay(120)
                    if (!setLockModeRaw(prevLock)) {
                        kotlinx.coroutines.delay(180)
                        setLockModeRaw(prevLock)
                    }
                    if (prevLock != 0) {
                        runCatching {
                            requestRawIpc(MSG_PRISM_WORKINGMODE_FIX, MSG_PRISM_WORKINGMODE_FIX_RESPONSE, null, 1200)
                        }
                    }
                }
            }
            if (wasTracking && isConnected) {
                clearCachedTrackingSample()
                loggedFirstTrackingBundle = false
                lastTrackingLogAtMs = 0L
                val trkRes = runCatching {
                    requestRaw(MSG_TRACKING_START, MSG_TRACKING_START_RESPONSE, null, 2000)
                }.getOrNull()
                val trkOk = readTrackingStartResult(trkRes)
                isTrackingSessionActive = trkOk
                isTrackingRpcStarted = trkOk
                if (!trkOk) resumeMonitoringLocked()
            } else {
                resumeMonitoringLocked()
            }
        }
    }

    suspend fun turnBy(
        deltaHaRad: Double,
        deltaVaRad: Double,
        allowLockFallback: Boolean = false
    ): Boolean = opMutex.withLock {
        ensureConnected()
        stopActiveJoystickLocked()
        val wasTracking = isTrackingSessionActive
        clearCachedTrackingSample()
        if (wasTracking) {
            isTrackingSessionActive = false
            isTrackingRpcStarted = false
            runCatching { requestRaw(MSG_TRACKING_STOP, MSG_TRACKING_STOP_RESPONSE, null, 1200) }
            runCatching { requestRaw(MSG_OBSERVE_STOP, MSG_OBSERVE_STOP_RESPONSE, null, 500) }
        }
        pauseMonitoringLocked()
        isRotating = true
        var restoreLockMode: Int? = null
        try {
            emitJsonEvent("ft_log") {
                put("message", "IPC TX ROTATE_BY_START(10920) dHa=${"%.5f".format(deltaHaRad)} dVa=${"%.5f".format(deltaVaRad)} lock=$cachedTargetLockMode wasTrk=$wasTracking")
            }
            var res = requestRaw(MSG_ROTATE_BY_START, MSG_ROTATE_BY_START_RESPONSE, Bundle().apply {
                putDouble("observe_angle_h", deltaHaRad)
                putDouble("observe_angle_v", deltaVaRad)
            }, 14000) ?: throw IllegalStateException("FTConnect 相対旋回応答タイムアウト")
            var ok = extractRotateResult(res)
            var err = res.getString("error_message")

            if (allowLockFallback && !ok && cachedTargetLockMode != 0) {
                val prevLock = cachedTargetLockMode
                emitJsonEvent("ft_log") {
                    put("message", "IPC ROTATE_BY_START(10920) 初回失敗 (err=${err ?: "false"}) -> lockMode=0 で再試行")
                }
                if (setLockModeRaw(0)) {
                    restoreLockMode = prevLock
                    kotlinx.coroutines.delay(50)
                    res = requestRaw(MSG_ROTATE_BY_START, MSG_ROTATE_BY_START_RESPONSE, Bundle().apply {
                        putDouble("observe_angle_h", deltaHaRad)
                        putDouble("observe_angle_v", deltaVaRad)
                    }, 14000) ?: res
                    ok = extractRotateResult(res)
                    err = res.getString("error_message")
                }
            }

            emitJsonEvent("ft_log") {
                put("message", "IPC RX ROTATE_BY_START_RESPONSE ok=$ok ${summarizeBundle(res)}")
            }
            if (!ok) {
                throw IllegalStateException(
                    err?.takeIf { it.isNotEmpty() } ?: "FTConnect 相対旋回が拒否または完了しませんでした"
                )
            }
            return@withLock true
        } finally {
            isRotating = false
            restoreLockMode?.let { prevLock ->
                if (isConnected) {
                    kotlinx.coroutines.delay(120)
                    if (!setLockModeRaw(prevLock)) {
                        kotlinx.coroutines.delay(180)
                        setLockModeRaw(prevLock)
                    }
                    if (prevLock != 0) {
                        runCatching {
                            requestRawIpc(MSG_PRISM_WORKINGMODE_FIX, MSG_PRISM_WORKINGMODE_FIX_RESPONSE, null, 1200)
                        }
                    }
                }
            }
            if (wasTracking && isConnected) {
                clearCachedTrackingSample()
                loggedFirstTrackingBundle = false
                lastTrackingLogAtMs = 0L
                val trkRes = runCatching {
                    requestRaw(MSG_TRACKING_START, MSG_TRACKING_START_RESPONSE, null, 2000)
                }.getOrNull()
                val trkOk = readTrackingStartResult(trkRes)
                isTrackingSessionActive = trkOk
                isTrackingRpcStarted = trkOk
                if (!trkOk) resumeMonitoringLocked()
            } else {
                resumeMonitoringLocked()
            }
        }
    }

    suspend fun startJoystick(direction: Int, speed: Int): Boolean {
        ensureConnected()
        val clampedSpeed = speed.coerceIn(0, 3)
        val myStartEpoch = joystickStartEpoch.incrementAndGet()
        val stopEpochAtEntry = joystickStopEpoch.get()
        return joystickMutex.withLock {
            if (joystickStopEpoch.get() != stopEpochAtEntry || joystickStartEpoch.get() != myStartEpoch) {
                return@withLock false
            }
            if (isObserving || isRotating || isSearching) {
                emitJsonEvent("ft_log") {
                    put("message", "IPC JOYSTICK skipped while operation busy (obs=$isObserving rot=$isRotating search=$isSearching dir=$direction speed=$clampedSpeed)")
                }
                return@withLock false
            }
            val sinceStopMs = System.currentTimeMillis() - lastJoystickStopAtMs
            if (lastJoystickStopAtMs > 0L && sinceStopMs in 0L until 180L) {
                kotlinx.coroutines.delay(180L - sinceStopMs)
                if (joystickStopEpoch.get() != stopEpochAtEntry || joystickStartEpoch.get() != myStartEpoch) {
                    return@withLock false
                }
            }
            clearCachedTrackingSample()
            isJoystickActive = true
            activeJoystickDir = direction
            activeJoystickSpeed = clampedSpeed
            emitJsonEvent("ft_log") {
                put("message", "IPC TX JOYSTICK dir=$direction speed=$clampedSpeed")
            }
            val res = runCatching {
                requestRaw(MSG_JOYSTICK_TURN_START, MSG_JOYSTICK_TURN_START_RESPONSE, Bundle().apply {
                    putInt("joystick_turn_direction", direction)
                    putInt("joystick_turn_speed", clampedSpeed)
                }, 2500)
            }.getOrNull()
            // Only send STOP if an explicit stop was requested while startJoystick was in flight;
            // never stop the servo when superseded by a newer startJoystick (keep-alive or direction change).
            if (joystickStopEpoch.get() != stopEpochAtEntry) {
                isJoystickActive = false
                activeJoystickDir = Int.MIN_VALUE
                activeJoystickSpeed = Int.MIN_VALUE
                runCatching { requestRaw(MSG_JOYSTICK_TURN_STOP, MSG_JOYSTICK_TURN_STOP_RESPONSE, null, 700) }
                lastJoystickStopAtMs = System.currentTimeMillis()
                return@withLock false
            }
            val err = res?.getString("error_message")
            val explicitOk = when {
                res == null -> false
                res.containsKey("joystick_turn_start_result") -> res.getBoolean("joystick_turn_start_result", false)
                res.containsKey("result") -> res.getBoolean("result", false)
                else -> err.isNullOrEmpty()
            }
            if (!err.isNullOrEmpty()) {
                isJoystickActive = false
                activeJoystickDir = Int.MIN_VALUE
                activeJoystickSpeed = Int.MIN_VALUE
                emitJsonEvent("ft_error") {
                    put("what", MSG_JOYSTICK_TURN_START)
                    put("message", err)
                }
                return@withLock false
            }
            if (res != null && !explicitOk) {
                isJoystickActive = false
                activeJoystickDir = Int.MIN_VALUE
                activeJoystickSpeed = Int.MIN_VALUE
                emitJsonEvent("ft_log") {
                    put("message", "IPC RX JOYSTICK_START rejected (dir=$direction speed=$clampedSpeed) ${summarizeBundle(res)}")
                }
                return@withLock false
            }
            if (res != null && !res.isEmpty) {
                emitJsonEvent("ft_log") {
                    put("message", "IPC RX JOYSTICK_START ${summarizeBundle(res)}")
                }
            }
            res != null
        }
    }

    /**
     * Continuous 2-axis diagonal jog for Trimble S5 over FTConnect.
     * Primary path: simultaneous HA+VA relative rotation via MSG_ROTATE_BY_START (10920),
     * pausing monitoring/tracking once at hold start and resuming once on release.
     * Automatic fallback: clean stop-between-axes alternating HA/VA joystick bursts inside Kotlin
     * so FTConnect never rejects axis switches or drops an axis on joystickStartEpoch.
     */
    suspend fun startDiagonalJog(
        haDegPerSec: Double,
        vaDegPerSec: Double,
        dirHa: Int,
        dirVa: Int,
        speed: Int
    ) {
        ensureConnected()
        val clampedSpeed = speed.coerceIn(0, 3)
        val myStartEpoch = joystickStartEpoch.incrementAndGet()
        val stopEpochAtEntry = joystickStopEpoch.get()

        opMutex.withLock {
            if (!isConnected || joystickStopEpoch.get() != stopEpochAtEntry || joystickStartEpoch.get() != myStartEpoch) {
                return@withLock
            }
            if (isObserving || isSearching) {
                emitJsonEvent("ft_log") {
                    put("message", "IPC DIAGONAL_JOG skipped while operation busy (obs=$isObserving search=$isSearching)")
                }
                return@withLock
            }
            if (isJoystickActive) {
                isJoystickActive = false
                activeJoystickDir = Int.MIN_VALUE
                activeJoystickSpeed = Int.MIN_VALUE
                runCatching { requestRaw(MSG_JOYSTICK_TURN_STOP, MSG_JOYSTICK_TURN_STOP_RESPONSE, null, 700) }
                lastJoystickStopAtMs = System.currentTimeMillis()
                kotlinx.coroutines.delay(120)
            }

            val wasTracking = isTrackingSessionActive
            clearCachedTrackingSample()
            if (wasTracking) {
                isTrackingSessionActive = false
                isTrackingRpcStarted = false
                runCatching { requestRaw(MSG_TRACKING_STOP, MSG_TRACKING_STOP_RESPONSE, null, 1200) }
                runCatching { requestRaw(MSG_OBSERVE_STOP, MSG_OBSERVE_STOP_RESPONSE, null, 500) }
            }
            pauseMonitoringLocked()

            val maxSpd = maxOf(kotlin.math.abs(haDegPerSec), kotlin.math.abs(vaDegPerSec)).coerceAtLeast(0.5)
            val fallbackBurstMs: Long = when {
                maxSpd >= 18.0 -> 620L
                maxSpd >= 4.5 -> 500L
                else -> 300L
            }

            var restoreLockMode: Int? = null
            var useJoystickFallback = false
            var rotateFailStreak = 0
            var altHa = true
            var stepIndex = 0
            isRotating = true

            emitJsonEvent("ft_log") {
                put(
                    "message",
                    "IPC TX DIAGONAL_JOG start maxSpd=${"%.1f".format(maxSpd)}°/s dirHa=$dirHa dirVa=$dirVa speed=$clampedSpeed"
                )
            }

            try {
                while (isConnected &&
                    joystickStopEpoch.get() == stopEpochAtEntry &&
                    joystickStartEpoch.get() == myStartEpoch
                ) {
                    if (!useJoystickFallback) {
                        val iterStepSec: Double
                        val iterMaxStepDeg: Double
                        when {
                            maxSpd >= 18.0 -> {
                                iterStepSec = if (stepIndex == 0) 0.65 else 1.00
                                iterMaxStepDeg = if (stepIndex == 0) 16.0 else 24.0
                            }
                            maxSpd >= 4.5 -> {
                                iterStepSec = if (stepIndex == 0) 0.65 else 1.00
                                iterMaxStepDeg = if (stepIndex == 0) 9.0 else 14.0
                            }
                            else -> {
                                iterStepSec = if (stepIndex == 0) 0.55 else 0.90
                                iterMaxStepDeg = if (stepIndex == 0) 3.5 else 5.5
                            }
                        }
                        val iterHaDeg = (haDegPerSec * iterStepSec).coerceIn(-iterMaxStepDeg, iterMaxStepDeg)
                        val iterVaDeg = (vaDegPerSec * iterStepSec).coerceIn(-iterMaxStepDeg, iterMaxStepDeg)
                        val dHaRad = Math.toRadians(iterHaDeg)
                        val dVaRad = Math.toRadians(iterVaDeg)

                        val t0 = System.currentTimeMillis()
                        var res = runCatching {
                            requestRaw(MSG_ROTATE_BY_START, MSG_ROTATE_BY_START_RESPONSE, Bundle().apply {
                                putDouble("observe_angle_h", dHaRad)
                                putDouble("observe_angle_v", dVaRad)
                            }, 8000)
                        }.onFailure { if (it is CancellationException) throw it }.getOrNull()
                        var ok = res != null && extractRotateResult(res)

                        if (!ok && restoreLockMode == null && cachedTargetLockMode != 0 &&
                            joystickStopEpoch.get() == stopEpochAtEntry &&
                            joystickStartEpoch.get() == myStartEpoch
                        ) {
                            val prevLock = cachedTargetLockMode
                            emitJsonEvent("ft_log") {
                                put("message", "IPC DIAGONAL_JOG ROTATE_BY_START(10920) 初回失敗 -> lockMode=0 で再試行")
                            }
                            if (setLockModeRaw(0)) {
                                restoreLockMode = prevLock
                                kotlinx.coroutines.delay(60)
                                res = runCatching {
                                    requestRaw(MSG_ROTATE_BY_START, MSG_ROTATE_BY_START_RESPONSE, Bundle().apply {
                                        putDouble("observe_angle_h", dHaRad)
                                        putDouble("observe_angle_v", dVaRad)
                                    }, 8000)
                                }.onFailure { if (it is CancellationException) throw it }.getOrNull()
                                ok = res != null && extractRotateResult(res)
                            }
                        }

                        if (!ok) {
                            if (joystickStopEpoch.get() != stopEpochAtEntry ||
                                joystickStartEpoch.get() != myStartEpoch ||
                                !isConnected
                            ) {
                                break
                            }
                            rotateFailStreak += 1
                            // On transient busy rejection after a successful step, settle and retry before giving up
                            val maxRotateRetries = if (stepIndex > 0) 3 else 0
                            if (rotateFailStreak <= maxRotateRetries) {
                                val retryDelayMs = 220L + (rotateFailStreak - 1) * 100L
                                val retryUntil = System.currentTimeMillis() + retryDelayMs
                                while (System.currentTimeMillis() < retryUntil &&
                                    isConnected &&
                                    joystickStopEpoch.get() == stopEpochAtEntry &&
                                    joystickStartEpoch.get() == myStartEpoch
                                ) {
                                    kotlinx.coroutines.delay(40L)
                                }
                                continue
                            }
                            emitJsonEvent("ft_log") {
                                put("message", "IPC DIAGONAL_JOG ROTATE_BY_START(10920) 不可 -> 停止後に交互ジョイスティックへ切替")
                            }
                            isRotating = false
                            runCatching {
                                requestRaw(MSG_ROTATE_TO_STOP, MSG_ROTATE_TO_STOP_RESPONSE, null, 700)
                            }
                            useJoystickFallback = true
                            val settleUntil = System.currentTimeMillis() + 180L
                            while (System.currentTimeMillis() < settleUntil &&
                                isConnected &&
                                joystickStopEpoch.get() == stopEpochAtEntry &&
                                joystickStartEpoch.get() == myStartEpoch
                            ) {
                                kotlinx.coroutines.delay(40L)
                            }
                            continue
                        }

                        rotateFailStreak = 0
                        stepIndex += 1
                        val elapsedMs = System.currentTimeMillis() - t0
                        val moveAngleDeg = maxOf(kotlin.math.abs(iterHaDeg), kotlin.math.abs(iterVaDeg))
                        val estMoveMs = ((moveAngleDeg / maxSpd) * 1100.0 + 300.0)
                            .toLong()
                            .coerceIn(450L, 2200L)
                        // If FTConnect returned an immediate ACK (before physical slew completion),
                        // wait for the estimated move duration so the next ROTATE_BY_START does not collide.
                        val waitMs = if (elapsedMs < (estMoveMs * 0.7).toLong()) {
                            (estMoveMs - elapsedMs).coerceAtLeast(180L)
                        } else {
                            60L
                        }
                        val targetWaitUntil = System.currentTimeMillis() + waitMs
                        while (System.currentTimeMillis() < targetWaitUntil &&
                            isConnected &&
                            joystickStopEpoch.get() == stopEpochAtEntry &&
                            joystickStartEpoch.get() == myStartEpoch
                        ) {
                            kotlinx.coroutines.delay(40L)
                        }
                    } else {
                        val dir = if (altHa) dirHa else dirVa
                        altHa = !altHa
                        isJoystickActive = true
                        activeJoystickDir = dir
                        activeJoystickSpeed = clampedSpeed
                        fun isJoyStartOk(b: Bundle?): Boolean {
                            if (b == null) return false
                            return when {
                                b.containsKey("joystick_turn_start_result") ->
                                    b.getBoolean("joystick_turn_start_result", false)
                                b.containsKey("result") ->
                                    b.getBoolean("result", false)
                                else -> b.getString("error_message").isNullOrEmpty()
                            }
                        }
                        var startRes = runCatching {
                            requestRaw(MSG_JOYSTICK_TURN_START, MSG_JOYSTICK_TURN_START_RESPONSE, Bundle().apply {
                                putInt("joystick_turn_direction", dir)
                                putInt("joystick_turn_speed", clampedSpeed)
                            }, 2000)
                        }.getOrNull()
                        var startOk = isJoyStartOk(startRes)
                        if (!startOk && isConnected &&
                            joystickStopEpoch.get() == stopEpochAtEntry &&
                            joystickStartEpoch.get() == myStartEpoch
                        ) {
                            kotlinx.coroutines.delay(180L)
                            startRes = runCatching {
                                requestRaw(MSG_JOYSTICK_TURN_START, MSG_JOYSTICK_TURN_START_RESPONSE, Bundle().apply {
                                    putInt("joystick_turn_direction", dir)
                                    putInt("joystick_turn_speed", clampedSpeed)
                                }, 2000)
                            }.getOrNull()
                            startOk = isJoyStartOk(startRes)
                        }
                        if (startOk) {
                            val burstEndAt = System.currentTimeMillis() + fallbackBurstMs
                            while (System.currentTimeMillis() < burstEndAt &&
                                isConnected &&
                                joystickStopEpoch.get() == stopEpochAtEntry &&
                                joystickStartEpoch.get() == myStartEpoch
                            ) {
                                kotlinx.coroutines.delay(50L)
                            }
                        } else {
                            emitJsonEvent("ft_log") {
                                put(
                                    "message",
                                    "IPC DIAGONAL_JOG fallback JOYSTICK rejected (dir=$dir speed=$clampedSpeed) ${startRes?.let { summarizeBundle(it) } ?: "null"}"
                                )
                            }
                        }
                        isJoystickActive = false
                        activeJoystickDir = Int.MIN_VALUE
                        activeJoystickSpeed = Int.MIN_VALUE
                        runCatching {
                            requestRaw(MSG_JOYSTICK_TURN_STOP, MSG_JOYSTICK_TURN_STOP_RESPONSE, null, 700)
                        }
                        lastJoystickStopAtMs = System.currentTimeMillis()
                        // Allow FTConnect servo controller enough settle time before switching axis
                        val gapEndAt = System.currentTimeMillis() + 150L
                        while (System.currentTimeMillis() < gapEndAt &&
                            isConnected &&
                            joystickStopEpoch.get() == stopEpochAtEntry &&
                            joystickStartEpoch.get() == myStartEpoch
                        ) {
                            kotlinx.coroutines.delay(30L)
                        }
                    }
                }
            } finally {
                withContext(NonCancellable) {
                    val wasRot = isRotating
                    val wasJoy = isJoystickActive
                    isRotating = false
                    isJoystickActive = false
                    activeJoystickDir = Int.MIN_VALUE
                    activeJoystickSpeed = Int.MIN_VALUE
                    if (isConnected) {
                        if (wasRot) {
                            runCatching {
                                requestRaw(MSG_ROTATE_TO_STOP, MSG_ROTATE_TO_STOP_RESPONSE, null, 700)
                            }
                        }
                        if (wasJoy) {
                            runCatching {
                                requestRaw(MSG_JOYSTICK_TURN_STOP, MSG_JOYSTICK_TURN_STOP_RESPONSE, null, 700)
                            }
                            lastJoystickStopAtMs = System.currentTimeMillis()
                        }
                        restoreLockMode?.let { prevLock ->
                            kotlinx.coroutines.delay(120)
                            if (!setLockModeRaw(prevLock)) {
                                kotlinx.coroutines.delay(180)
                                setLockModeRaw(prevLock)
                            }
                            if (prevLock != 0) {
                                runCatching {
                                    requestRawIpc(
                                        MSG_PRISM_WORKINGMODE_FIX,
                                        MSG_PRISM_WORKINGMODE_FIX_RESPONSE,
                                        null,
                                        1200
                                    )
                                }
                            }
                        }
                        if (wasTracking) {
                            clearCachedTrackingSample()
                            loggedFirstTrackingBundle = false
                            lastTrackingLogAtMs = 0L
                            val trkRes = runCatching {
                                requestRaw(MSG_TRACKING_START, MSG_TRACKING_START_RESPONSE, null, 2000)
                            }.getOrNull()
                            val trkOk = readTrackingStartResult(trkRes)
                            isTrackingSessionActive = trkOk
                            isTrackingRpcStarted = trkOk
                            if (!trkOk) resumeMonitoringLocked()
                        } else {
                            resumeMonitoringLocked()
                        }
                    }
                }
            }
        }
    }

    suspend fun stopJoystick() {
        joystickStartEpoch.incrementAndGet()
        joystickStopEpoch.incrementAndGet()
        val wasRotating = isRotating
        val wasSearching = isSearching
        isJoystickActive = false
        activeJoystickDir = Int.MIN_VALUE
        activeJoystickSpeed = Int.MIN_VALUE
        isRotating = false
        isSearching = false
        if (!isConnected) return
        // Never block on joystickMutex or opMutex so release-stop always fires immediately
        runCatching { requestRaw(MSG_JOYSTICK_TURN_STOP, MSG_JOYSTICK_TURN_STOP_RESPONSE, null, 700) }
        lastJoystickStopAtMs = System.currentTimeMillis()
        if (wasRotating) {
            runCatching { requestRaw(MSG_ROTATE_TO_STOP, MSG_ROTATE_TO_STOP_RESPONSE, null, 700) }
        }
        if (wasSearching) {
            runCatching { requestRaw(MSG_SEARCH_STOP, MSG_SEARCH_STOP_RESPONSE, null, 700) }
        }
    }

    suspend fun setLockMode(lockMode: Int): JSONObject = opMutex.withLock {
        ensureConnected()
        stopActiveJoystickLocked()
        val wasTracking = pauseTrackingForConfigLocked()
        pauseMonitoringLocked()
        try {
            emitJsonEvent("ft_log") {
                put("message", "IPC TX SET_LOCK_MODE lockMode=$lockMode (cached=$cachedTargetLockMode targetType=$cachedTargetType targetId=$cachedActiveTargetId committed=$settingsCommitted)")
            }
            val prevExplicit = targetLockExplicitByUser
            targetLockExplicitByUser = lockMode != 0
            if (lockMode != 0 && !settingsCommitted) {
                if (!settingsLoadedFromService) {
                    runCatching { requestRawIpc(MSG_GET_SETTING_PARAM, MSG_GET_SETTING_PARAM_RESPONSE, null, 3000) }
                }
                val commitType = if (cachedTargetType == 1) 0 else cachedTargetType
                val commitWireType = wireTypeFor(commitType)
                val commitId = if (commitType == 1) 0 else {
                    if (cachedActiveTargetId > 0) cachedActiveTargetId else cachedPrismTargetId
                }
                val commitRes = runCatching {
                    sendSettingParamRaw(commitType, commitId, cachedUseLaser, cachedGuideLight, lockMode)
                }.getOrNull()
                val commitOk = commitRes?.let { readResultFlag(it, "set_parameter_result", "result") } ?: false
                emitJsonEvent("ft_log") {
                    put("message", "IPC TX SET_SETTING_PARAM(lock-commit) ok=$commitOk wireType=$commitWireType lock=$lockMode ${commitRes?.let { summarizeBundle(it) } ?: "timeout"}")
                }
                if (commitOk) {
                    cachedTargetType = commitType
                    cachedWireTargetType = commitWireType
                    cachedActiveTargetId = commitId
                    settingsCommitted = true
                    kotlinx.coroutines.delay(80)
                }
            }
            val ok = try {
                setLockModeRaw(lockMode)
            } catch (e: Throwable) {
                targetLockExplicitByUser = prevExplicit
                throw e
            }
            if (!ok) {
                targetLockExplicitByUser = prevExplicit
                throw IllegalStateException("FTConnect 追尾モード変更が拒否されました (lockMode=$lockMode)")
            }
            return@withLock JSONObject().apply {
                put("ok", true)
                put("targetLockMode", cachedTargetLockMode)
                put("targetType", cachedTargetType)
                put("activeTargetId", cachedActiveTargetId)
            }
        } finally {
            withContext(NonCancellable) {
                withTimeoutOrNull(2200) {
                    restoreTrackingAfterConfigLocked(wasTracking && lockMode != 0)
                }
            }
        }
    }

    private suspend fun sendSettingParamRaw(
        targetType: Int,
        targetId: Int,
        useLaser: Boolean,
        guideLight: Boolean,
        lockMode: Int,
        explicitWireType: Int? = null
    ): Bundle? {
        return requestRaw(MSG_SET_SETTING_PARAM, MSG_SET_SETTING_PARAM_RESPONSE, Bundle().apply {
            putInt("target_type", explicitWireType ?: wireTypeFor(targetType))
            putInt("active_target_id", targetId)
            putBoolean("use_laser", useLaser)
            putBoolean("guide_light", guideLight)
            putInt("target_lock_mode", appLockToWire(lockMode))
        }, 5000)
    }

    suspend fun setTargetAndLaser(
        targetType: Int,
        activeTargetId: Int,
        useLaser: Boolean,
        guideLight: Boolean,
        targetLockMode: Int? = null
    ): JSONObject = opMutex.withLock {
        ensureConnected()
        stopActiveJoystickLocked()
        val wasTracking = pauseTrackingForConfigLocked()
        pauseMonitoringLocked()
        try {
            val resolvedTargetId = if (targetType == 1) {
                if (activeTargetId > 0) activeTargetId else cachedActiveTargetId
            } else {
                when {
                    activeTargetId > 0 -> activeTargetId
                    cachedActiveTargetId > 0 -> cachedActiveTargetId
                    cachedPrismTargetId > 0 -> cachedPrismTargetId
                    else -> 0
                }
            }
            var appliedTargetId = resolvedTargetId
            var effectiveLockMode = when {
                targetType == 1 -> 0
                targetLockMode != null -> targetLockMode
                !targetLockExplicitByUser -> 0
                else -> cachedTargetLockMode
            }
            if (targetType == 1 && (cachedTargetLockMode != 0 || cachedTargetType != 1)) {
                val lockRes = runCatching {
                    requestRawIpc(MSG_SET_LOCK_MODE, MSG_SET_LOCK_MODE_RESPONSE, Bundle().apply {
                        putInt("target_lock_mode", 0)
                    }, 3500)
                }.getOrNull()
                if (readResultFlag(lockRes?.data, "working_mode_change_result", "lock_mode_result", "set_lock_mode_result", "result") == true) {
                    cachedTargetLockMode = 0
                    autolockConfirmed = false
                }
                effectiveLockMode = 0
                kotlinx.coroutines.delay(100)
            }

            val initialWireType = wireTypeFor(targetType)
            var appliedWireType = initialWireType
            val effectiveGuideLight = if (guideLightExplicitByUser) guideLight else false
            emitJsonEvent("ft_log") {
                put(
                    "message",
                    "IPC TX SET_SETTING_PARAM targetType=$targetType wireType=$initialWireType targetId=$resolvedTargetId prismId=$cachedPrismTargetId useLaser=$useLaser guideLight=$effectiveGuideLight lockMode=$effectiveLockMode"
                )
            }

            var appliedTargetType = targetType
            var res = sendSettingParamRaw(targetType, resolvedTargetId, useLaser, effectiveGuideLight, effectiveLockMode, initialWireType)
                ?: throw IllegalStateException("FTConnect ターゲット/レーザー設定タイムアウト")
            var ok = readResultFlag(res, "set_parameter_result", "result") ?: false
            var err = res.getString("error_message")

            emitJsonEvent("ft_log") {
                put("message", "IPC RX SET_SETTING_PARAM ok=$ok targetType=$targetType wireType=$initialWireType ${summarizeBundle(res)}")
            }

            // Prism (targetType=0) fallback when switching back from DR/Sheet:
            // fetch real prism target id and try alternate prism wire types / lockMode if rejected
            if (!ok && targetType == 0) {
                if (cachedPrismTargetId <= 0) {
                    runCatching {
                        requestRawIpc(MSG_GET_PRISM_TARGET, MSG_GET_PRISM_TARGET_RESPONSE, null, 2000)
                    }
                    kotlinx.coroutines.delay(60)
                }
                val fetchedId = if (cachedPrismTargetId > 0) cachedPrismTargetId else resolvedTargetId
                val wireCandidates = listOf(prismWireType, 3, 5, 16, 18, 19).distinct()
                val lockCandidates = if (effectiveLockMode == 0) listOf(0, 1) else listOf(effectiveLockMode, 0)
                outer@ for (candLock in lockCandidates) {
                    for (candWire in wireCandidates) {
                        if (candWire == initialWireType && fetchedId == resolvedTargetId && candLock == effectiveLockMode) continue
                        val retryRes = sendSettingParamRaw(0, fetchedId, useLaser, effectiveGuideLight, candLock, candWire)
                        if (retryRes != null) {
                            val retryOk = readResultFlag(retryRes, "set_parameter_result", "result") ?: false
                            emitJsonEvent("ft_log") {
                                put("message", "IPC RX SET_SETTING_PARAM(PRISM retry wire=$candWire id=$fetchedId lock=$candLock) ok=$retryOk ${summarizeBundle(retryRes)}")
                            }
                            if (retryOk) {
                                appliedTargetType = 0
                                appliedWireType = candWire
                                prismWireType = candWire
                                appliedTargetId = fetchedId
                                effectiveLockMode = candLock
                                ok = true
                                err = null
                                break@outer
                            } else {
                                err = retryRes.getString("error_message") ?: err
                            }
                        }
                    }
                }
            }

            // DR (non-prism) fallback: retry with active_target_id = 0 when a prism target id is rejected
            if (!ok && targetType == 1 && resolvedTargetId != 0) {
                val drRetryRes = sendSettingParamRaw(1, 0, useLaser, effectiveGuideLight, 0, 0)
                if (drRetryRes != null) {
                    emitJsonEvent("ft_log") {
                        put("message", "IPC RX SET_SETTING_PARAM(DR targetId=0) ${summarizeBundle(drRetryRes)}")
                    }
                    if (readResultFlag(drRetryRes, "set_parameter_result", "result") == true) {
                        appliedTargetType = 1
                        appliedWireType = 0
                        appliedTargetId = 0
                        effectiveLockMode = 0
                        ok = true
                        err = null
                    } else {
                        err = drRetryRes.getString("error_message") ?: err
                    }
                }
            }

            // Reflective sheet fallback: try manual lock (0) or standard targetType=0 if rejected
            if (!ok && targetType == 2) {
                if (effectiveLockMode != 0) {
                    val lockRes = runCatching {
                        requestRawIpc(MSG_SET_LOCK_MODE, MSG_SET_LOCK_MODE_RESPONSE, Bundle().apply {
                            putInt("target_lock_mode", 0)
                        }, 3000)
                    }.getOrNull()
                    if (readResultFlag(lockRes?.data, "working_mode_change_result", "lock_mode_result", "set_lock_mode_result", "result") == true) {
                        effectiveLockMode = 0
                        cachedTargetLockMode = 0
                        autolockConfirmed = false
                    }
                    res = sendSettingParamRaw(2, resolvedTargetId, useLaser, effectiveGuideLight, effectiveLockMode) ?: res
                    ok = readResultFlag(res, "set_parameter_result", "result") ?: false
                    err = res.getString("error_message")
                }
                if (!ok) {
                    val fallbackRes = sendSettingParamRaw(0, resolvedTargetId, useLaser, effectiveGuideLight, effectiveLockMode)
                    if (fallbackRes != null && readResultFlag(fallbackRes, "set_parameter_result", "result") == true) {
                        appliedTargetType = 0
                        appliedWireType = wireTypeFor(0)
                        ok = true
                        err = null
                    }
                }
            }

            if (ok) {
                cachedWireTargetType = appliedWireType
                cachedTargetType = appliedTargetType
                settingsCommitted = true
                autolockConfirmed = effectiveLockMode != 0
                cachedActiveTargetId = appliedTargetId
                if (appliedTargetType != 1 && appliedTargetId > 0) {
                    cachedPrismTargetId = appliedTargetId
                }
                cachedUseLaser = useLaser
                cachedGuideLight = effectiveGuideLight
                cachedTargetLockMode = effectiveLockMode
                if (appliedTargetType == 1 || effectiveLockMode == 0) {
                    lastKnownPrismLocked = false
                }
                lastTargetSwitchAtMs = System.currentTimeMillis()
            } else {
                throw IllegalStateException(
                    if (!err.isNullOrEmpty()) err else "FTConnect ターゲット/レーザー設定が拒否されました"
                )
            }
            return@withLock JSONObject().apply {
                put("ok", ok)
                put("targetType", appliedTargetType)
                put("activeTargetId", appliedTargetId)
                put("prismTargetId", cachedPrismTargetId)
                put("useLaser", useLaser)
                put("guideLight", effectiveGuideLight)
                put("targetLockMode", cachedTargetLockMode)
            }
        } finally {
            withContext(NonCancellable) {
                withTimeoutOrNull(2200) {
                    restoreTrackingAfterConfigLocked(wasTracking)
                }
            }
        }
    }

    suspend fun setGuideLight(enabled: Boolean): JSONObject = opMutex.withLock {
        ensureConnected()
        stopActiveJoystickLocked()
        val wasTracking = pauseTrackingForConfigLocked()
        pauseMonitoringLocked()
        try {
            emitJsonEvent("ft_log") {
                put("message", "IPC TX SET_GUIDELIGHT enabled=$enabled")
            }
            val res = runCatching {
                requestRaw(MSG_SET_GUIDELIGHT, MSG_SET_GUIDELIGHT_RESPONSE, Bundle().apply {
                    putBoolean("guide_light", enabled)
                }, 4000)
            }.getOrNull()
            val directOk = readResultFlag(res, "guide_light_result", "result") ?: false
            val directErr = res?.getString("error_message")

            if (directOk) {
                guideLightExplicitByUser = enabled
                cachedGuideLight = enabled
                emitJsonEvent("settings") {
                    put("targetType", cachedTargetType)
                    put("activeTargetId", cachedActiveTargetId)
                    put("prismTargetId", cachedPrismTargetId)
                    put("useLaser", cachedUseLaser)
                    put("guideLight", cachedGuideLight)
                    put("targetLockMode", cachedTargetLockMode)
                }
                return@withLock JSONObject().apply {
                    put("ok", true)
                    put("guideLight", enabled)
                    put("method", "MSG_SET_GUIDELIGHT")
                }
            }

            // Fallback: Some Trimble S5 / FTConnect builds apply guide_light via MSG_SET_SETTING_PARAM (10210)
            emitJsonEvent("ft_log") {
                put(
                    "message",
                    "IPC SET_GUIDELIGHT(10260) 未成功 (ok=$directOk err=${directErr ?: "timeout"}) -> SET_SETTING_PARAM(10210) へフォールバック"
                )
            }
            val safeLockMode = if (cachedTargetType == 1) 0 else cachedTargetLockMode
            val paramRes = requestRaw(MSG_SET_SETTING_PARAM, MSG_SET_SETTING_PARAM_RESPONSE, Bundle().apply {
                putInt("target_type", cachedWireTargetType)
                putInt("active_target_id", cachedActiveTargetId)
                putBoolean("use_laser", cachedUseLaser)
                putBoolean("guide_light", enabled)
                putInt("target_lock_mode", appLockToWire(safeLockMode))
            }, 4500)
            val paramOk = readResultFlag(paramRes, "set_parameter_result", "result") ?: false
            val paramErr = paramRes?.getString("error_message")
            if (paramOk) {
                guideLightExplicitByUser = enabled
                cachedGuideLight = enabled
                emitJsonEvent("settings") {
                    put("targetType", cachedTargetType)
                    put("activeTargetId", cachedActiveTargetId)
                    put("prismTargetId", cachedPrismTargetId)
                    put("useLaser", cachedUseLaser)
                    put("guideLight", cachedGuideLight)
                    put("targetLockMode", cachedTargetLockMode)
                }
                return@withLock JSONObject().apply {
                    put("ok", true)
                    put("guideLight", enabled)
                    put("method", "MSG_SET_SETTING_PARAM")
                }
            }

            val errMsg = paramErr?.takeIf { it.isNotEmpty() }
                ?: directErr?.takeIf { it.isNotEmpty() }
                ?: "FTConnect ガイドライト設定が応答しませんでした (10260/10210)"
            throw IllegalStateException(errMsg)
        } finally {
            withContext(NonCancellable) {
                withTimeoutOrNull(2200) {
                    restoreTrackingAfterConfigLocked(wasTracking)
                }
            }
        }
    }

    suspend fun setStatusLight(enabled: Boolean): JSONObject = opMutex.withLock {
        ensureConnected()
        stopActiveJoystickLocked()
        pauseMonitoringLocked()
        try {
            val res = requestRaw(MSG_SET_STATUS_LIGHT, MSG_SET_STATUS_LIGHT_RESPONSE, Bundle().apply {
                putBoolean("status_light", enabled)
            }, 4500) ?: throw IllegalStateException("FTConnect ステータスライト応答タイムアウト")
            val ok = res.getBoolean("status_light_result", false)
            val err = res.getString("error_message")
            if (!ok) {
                throw IllegalStateException(
                    if (!err.isNullOrEmpty()) err else "FTConnect ステータスライト設定が拒否されました"
                )
            }
            return@withLock JSONObject().apply {
                put("ok", true)
                put("statusLight", enabled)
            }
        } finally {
            resumeMonitoringLocked()
        }
    }

    suspend fun setZeroHorizonAngle(angleRad: Double) {
        ensureConnected()
        sendFireAndForget(MSG_SET_ZERO_HORIZON_ANGLE, Bundle().apply {
            putDouble("zero_horizon_Angle", angleRad)
        })
    }

    suspend fun close() {
        val wasConnected = isConnected
        isConnected = false
        wantMonitoring = false
        isMonitoringActive = false
        lastMonitoringRxAtMs = 0L
        monitoringWatchdogJob?.cancel()
        monitoringWatchdogJob = null
        loggedFirstMonitoringBundle = false
        loggedFirstTrackingBundle = false
        loggedFirstTrackingSd = false
        lastLoggedTrackingState = null
        lastTrackingLogAtMs = 0L
        isTrackingSessionActive = false
        isTrackingRpcStarted = false
        clearCachedTrackingSample()
        settingsLoadedFromService = false
        settingsCommitted = false
        autolockConfirmed = false
        cachedUseLaser = false
        cachedGuideLight = false
        guideLightExplicitByUser = false
        serviceReportedGuideLightOn = false
        lastKnownPrismLocked = null
        lastLoggedAutoLockRaw = null
        joystickStartEpoch.incrementAndGet()
        joystickStopEpoch.incrementAndGet()
        isJoystickActive = false
        activeJoystickDir = Int.MIN_VALUE
        activeJoystickSpeed = Int.MIN_VALUE
        isRotating = false
        isSearching = false
        isSearchHardwareBusy = false
        searchIdleWaiter?.cancel()
        searchIdleWaiter = null
        isObserving = false
        observePrefersMonitoringOn = false
        idleMonitoringHasSd = false
        loggedObserveMonitoringKeys = false
        observeEpoch.incrementAndGet()
        searchEpoch.incrementAndGet()
        observeChannel?.close()
        observeChannel = null
        trackingChannel?.close()
        trackingChannel = null
        searchStateChannel?.close()
        searchStateChannel = null
        monitoringLockWaiter?.cancel()
        monitoringLockWaiter = null
        val wasBound = serviceBound && serviceMessenger != null
        val hadRecentLinkDown = lastLinkDownAtMs > 0L && (System.currentTimeMillis() - lastLinkDownAtMs) < 15000L
        if (wasBound) {
            if (wasConnected) {
                runCatching { requestRawIpc(MSG_MONITORING_STOP, MSG_MONITORING_STOP_RESPONSE, null, 800) }
                runCatching { requestRawIpc(MSG_DISCONNECT_TRIMBLE_TS, MSG_DISCONNECT_TRIMBLE_TS_RESPONSE, null, 1200) }
                lastDisconnectAtMs = System.currentTimeMillis()
            } else if (hadRecentLinkDown) {
                runCatching { requestRawIpc(MSG_DISCONNECT_TRIMBLE_TS, MSG_DISCONNECT_TRIMBLE_TS_RESPONSE, null, 900) }
                lastDisconnectAtMs = System.currentTimeMillis()
            }
            runCatching { context.unbindService(serviceConnection) }
        }
        serviceBound = false
        serviceMessenger = null
        pendingResponses.values.forEach { it.cancel() }
        pendingResponses.clear()
        requestToResponseMap.clear()
        connectionLabel = "FTConnect未接続"
        if (wasBound) {
            delay(150)
        }
    }
}
