package com.fieldsurvey.s5

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.app.ActivityManager
import android.content.BroadcastReceiver
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.media.audiofx.LoudnessEnhancer
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.provider.Settings
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.speech.tts.Voice
import android.util.Base64
import android.view.KeyEvent
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.lifecycleScope
import androidx.webkit.WebViewAssetLoader
import android.bluetooth.BluetoothDevice
import com.fieldsurvey.s5.transport.BleS5Transport
import com.fieldsurvey.s5.transport.BluetoothDeviceInfo
import com.fieldsurvey.s5.transport.BluetoothSppTransport
import com.fieldsurvey.s5.transport.FtConnectTransport
import com.fieldsurvey.s5.transport.S5Transport
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.tanh

class MainActivity : ComponentActivity(), TextToSpeech.OnInitListener {

    private lateinit var btTransport: BluetoothSppTransport
    private lateinit var bleTransport: BleS5Transport
    private lateinit var ftConnectTransport: FtConnectTransport
    private var activeTransport: S5Transport? = null
    private var connectJob: Job? = null
    private var disconnectJob: Job? = null
    private var rxCollectorJob: Job? = null
    private var lostCollectorJob: Job? = null
    private var txWorkerJob: Job? = null
    private var nativeKeepaliveJob: Job? = null
    private var txChannel: Channel<ByteArray>? = null
    @Volatile
    private var lastTxAtMs: Long = 0L
    private var ftEventCollectorJob: Job? = null
    private var ftJoystickJob: Job? = null
    private var ftObserveJob: Job? = null
    @Volatile
    private var ftJoystickDir: Int = Int.MIN_VALUE
    @Volatile
    private var ftJoystickSpeed: Int = Int.MIN_VALUE
    private var tsWakeLock: PowerManager.WakeLock? = null

    private var tts: TextToSpeech? = null
    @Volatile
    private var ttsReady: Boolean = false
    @Volatile
    private var triedGoogleTtsFallback: Boolean = false
    private var ttsInitStatus: Int = -1
    private var defaultJaVoice: Voice? = null
    private var pendingTtsText: String? = null
    private var pendingTtsGender: String = "female"
    private var pendingTtsVolume: Float = 1.0f
    private var pendingTtsRate: Float = 1.05f
    private var pendingTtsPitch: Float = 1.08f
    private var pendingTtsVoiceName: String = "auto"
    private data class TtsSynthRequest(
        val file: File,
        val gain: Float,
        val text: String,
        val pitch: Float,
        val rate: Float
    )
    private var ttsMediaPlayer: MediaPlayer? = null
    private var ttsLoudnessEnhancer: LoudnessEnhancer? = null
    private var ttsAudioFocusRequest: AudioFocusRequest? = null
    private var ttsTempFile: File? = null
    private var audioMuteReceiver: BroadcastReceiver? = null
    @Volatile
    private var activeTtsUtteranceId: String? = null
    private val ttsSynthIdCounter = AtomicInteger(0)
    private val pendingSynthRequests = ConcurrentHashMap<String, TtsSynthRequest>()
    private val ttsWatchdogJobs = ConcurrentHashMap<String, Job>()
    @Volatile
    private var webPageLoaded: Boolean = false

    private lateinit var webView: WebView
    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null
    private var pendingCameraUri: Uri? = null
    private var pendingSaveContent: String? = null
    private var pendingSaveBytes: ByteArray? = null
    private var pendingSaveMime: String = "application/octet-stream"
    private var pendingSaveFilename: String? = null
    @Volatile
    private var remoteShutterInterceptEnabled: Boolean = false
    @Volatile
    private var remoteKeyCaptureActive: Boolean = false
    @Volatile
    private var immersiveLockEnabled: Boolean = false
    @Volatile
    private var cameraLandscapeRequested: Boolean = false
    @Volatile
    private var observingActive: Boolean = false
    private var lastReportedPinned: Boolean? = null
    private var awaitingPinDialogResult: Boolean = false
    private var pinCheckJob: Job? = null
    private var pinMonitorJob: Job? = null
    private val safWriteLock = Any()

    private val requestBtPermissions = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { results ->
        val allGranted = results.values.all { it }
        evalJs("window.__onAndroidBtPermissionsResult && window.__onAndroidBtPermissionsResult(${if (allGranted) "true" else "false"})")
    }

    private var pendingWebPermissionRequest: PermissionRequest? = null

    private var pendingGeoOrigin: String? = null
    private var pendingGeoCallback: GeolocationPermissions.Callback? = null

    private val requestLocationPermission = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { results ->
        val granted = results[Manifest.permission.ACCESS_FINE_LOCATION] == true ||
            results[Manifest.permission.ACCESS_COARSE_LOCATION] == true
        val origin = pendingGeoOrigin
        val cb = pendingGeoCallback
        pendingGeoOrigin = null
        pendingGeoCallback = null
        cb?.invoke(origin, granted, false)
    }

    private val requestCameraPermission = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        val pending = pendingWebPermissionRequest
        pendingWebPermissionRequest = null
        if (pending != null) {
            if (granted) {
                pending.grant(pending.resources)
            } else {
                pending.deny()
            }
        }
    }

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val cb = fileChooserCallback
        fileChooserCallback = null
        if (cb == null) return@registerForActivityResult

        if (result.resultCode != Activity.RESULT_OK) {
            cb.onReceiveValue(null)
            return@registerForActivityResult
        }

        val data = result.data
        val uris: Array<Uri>? = when {
            data?.clipData != null -> {
                val clip = data.clipData!!
                Array(clip.itemCount) { idx -> clip.getItemAt(idx).uri }
            }
            data?.data != null -> arrayOf(data.data!!)
            pendingCameraUri != null -> arrayOf(pendingCameraUri!!)
            else -> null
        }
        pendingCameraUri = null
        cb.onReceiveValue(uris)
    }

    private val createDocumentLauncher = registerForActivityResult(
        ActivityResultContracts.CreateDocument("*/*")
    ) { uri ->
        val bytes = pendingSaveBytes ?: pendingSaveContent?.toByteArray(Charsets.UTF_8)
        val mime = pendingSaveMime
        val filename = pendingSaveFilename ?: "export.txt"
        pendingSaveContent = null
        pendingSaveBytes = null
        pendingSaveMime = "application/octet-stream"
        pendingSaveFilename = null
        if (uri != null && bytes != null) {
            val writeOk = runCatching {
                val stream = contentResolver.openOutputStream(uri, "wt")
                    ?: contentResolver.openOutputStream(uri)
                    ?: throw IllegalStateException("Cannot open output stream")
                stream.use { out ->
                    out.write(bytes)
                    out.flush()
                }
            }.isSuccess
            if (!writeOk) {
                shareBinaryFileInternal(filename, mime, bytes)
            }
        } else if (uri != null && bytes == null) {
            evalJs("window.__onAndroidS5Error && window.__onAndroidS5Error('ファイル保存データが見つかりません。再度出力してください')")
        }
    }

    private val openExportTreeLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocumentTree()
    ) { treeUri ->
        if (treeUri == null) {
            val payload = JSONObject().apply {
                put("ok", false)
                put("cancelled", true)
            }
            evalJs("window.__onAndroidExportDirPicked && window.__onAndroidExportDirPicked(${JSONObject.quote(payload.toString())})")
            return@registerForActivityResult
        }
        val persistRes = runCatching {
            val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
            contentResolver.takePersistableUriPermission(treeUri, flags)
            val displayName = resolveTreeDisplayName(treeUri)
            getSharedPreferences("s5_export_prefs", Context.MODE_PRIVATE).edit()
                .putString("export_tree_uri", treeUri.toString())
                .putString("export_tree_name", displayName)
                .apply()
            displayName
        }
        val payload = if (persistRes.isSuccess) {
            JSONObject().apply {
                put("ok", true)
                put("cancelled", false)
                put("name", persistRes.getOrThrow())
            }
        } else {
            JSONObject().apply {
                put("ok", false)
                put("cancelled", false)
                put("error", persistRes.exceptionOrNull()?.message ?: "フォルダ権限の取得に失敗しました")
            }
        }
        evalJs("window.__onAndroidExportDirPicked && window.__onAndroidExportDirPicked(${JSONObject.quote(payload.toString())})")
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        volumeControlStream = AudioManager.STREAM_MUSIC
        registerAudioMuteReceiver()
        applyInstantRotationAnimation()
        syncScreenOrientation()
        if (savedInstanceState != null) {
            pendingSaveContent = savedInstanceState.getString("pendingSaveContent")
            pendingSaveBytes = savedInstanceState.getByteArray("pendingSaveBytes")
            pendingSaveMime = savedInstanceState.getString("pendingSaveMime") ?: "application/octet-stream"
            pendingSaveFilename = savedInstanceState.getString("pendingSaveFilename")
        }

        tts = TextToSpeech(this, this)
        btTransport = BluetoothSppTransport(applicationContext, lifecycleScope)
        bleTransport = BleS5Transport(applicationContext, lifecycleScope)
        ftConnectTransport = FtConnectTransport(applicationContext, lifecycleScope)
        ftEventCollectorJob = lifecycleScope.launch {
            ftConnectTransport.events.collect { json ->
                evalJs("window.__onAndroidFtConnectEvent && window.__onAndroidFtConnectEvent($json)")
            }
        }

        val assetLoader = WebViewAssetLoader.Builder()
            .setDomain("appassets.androidplatform.net")
            .addPathHandler("/") { path ->
                serveWebAsset(path)
            }
            .build()

        webView = WebView(this).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                setGeolocationEnabled(true)
                mediaPlaybackRequiresUserGesture = false
                allowFileAccess = false
                allowContentAccess = true
                useWideViewPort = true
                loadWithOverviewMode = true
                setSupportZoom(false)
                builtInZoomControls = false
                displayZoomControls = false
                mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            }

            addJavascriptInterface(AndroidS5Bridge(), "AndroidS5Bridge")

            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView?,
                    request: WebResourceRequest?
                ): WebResourceResponse? {
                    val url = request?.url ?: return null
                    if (url.host == "appassets.androidplatform.net") {
                        return assetLoader.shouldInterceptRequest(url)
                    }
                    return super.shouldInterceptRequest(view, request)
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    webPageLoaded = true
                    notifyScreenPinState(force = true)
                }
            }

            webChromeClient = object : WebChromeClient() {
                override fun onGeolocationPermissionsShowPrompt(
                    origin: String?,
                    callback: GeolocationPermissions.Callback?
                ) {
                    if (callback == null) return
                    val fineGranted = ContextCompat.checkSelfPermission(
                        this@MainActivity,
                        Manifest.permission.ACCESS_FINE_LOCATION
                    ) == PackageManager.PERMISSION_GRANTED
                    val coarseGranted = ContextCompat.checkSelfPermission(
                        this@MainActivity,
                        Manifest.permission.ACCESS_COARSE_LOCATION
                    ) == PackageManager.PERMISSION_GRANTED
                    if (fineGranted || coarseGranted) {
                        callback.invoke(origin, true, false)
                    } else {
                        pendingGeoCallback?.invoke(pendingGeoOrigin, false, false)
                        pendingGeoOrigin = origin
                        pendingGeoCallback = callback
                        requestLocationPermission.launch(
                            arrayOf(
                                Manifest.permission.ACCESS_FINE_LOCATION,
                                Manifest.permission.ACCESS_COARSE_LOCATION
                            )
                        )
                    }
                }

                override fun onPermissionRequest(request: PermissionRequest?) {
                    if (request == null) return
                    val needsCamera = request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
                    if (needsCamera && ContextCompat.checkSelfPermission(
                            this@MainActivity,
                            Manifest.permission.CAMERA
                        ) != PackageManager.PERMISSION_GRANTED
                    ) {
                        pendingWebPermissionRequest = request
                        requestCameraPermission.launch(Manifest.permission.CAMERA)
                    } else {
                        request.grant(request.resources)
                    }
                }

                override fun onShowFileChooser(
                    webView: WebView?,
                    filePathCallback: ValueCallback<Array<Uri>>?,
                    fileChooserParams: FileChooserParams?
                ): Boolean {
                    fileChooserCallback?.onReceiveValue(null)
                    fileChooserCallback = filePathCallback

                    val acceptTypes = fileChooserParams?.acceptTypes.orEmpty()
                    val wantsImage = acceptTypes.any { it.contains("image") }
                    val wantsCamera = fileChooserParams?.isCaptureEnabled == true || wantsImage

                    if (wantsCamera && ContextCompat.checkSelfPermission(
                            this@MainActivity,
                            Manifest.permission.CAMERA
                        ) != PackageManager.PERMISSION_GRANTED
                    ) {
                        requestCameraPermission.launch(Manifest.permission.CAMERA)
                    }

                    val contentIntent = Intent(Intent.ACTION_GET_CONTENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = if (wantsImage) "image/*" else "*/*"
                    }

                    var captureIntent: Intent? = null
                    if (wantsCamera) {
                        runCatching {
                            val photoFile = File(cacheDir, "site_photo_${System.currentTimeMillis()}.jpg")
                            val uri = FileProvider.getUriForFile(
                                this@MainActivity,
                                "${packageName}.fileprovider",
                                photoFile
                            )
                            pendingCameraUri = uri
                            captureIntent = Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
                                putExtra(MediaStore.EXTRA_OUTPUT, uri)
                                addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
                            }
                        }
                    }

                    val chooser = Intent(Intent.ACTION_CHOOSER).apply {
                        putExtra(Intent.EXTRA_INTENT, contentIntent)
                        captureIntent?.let { cap ->
                            putExtra(Intent.EXTRA_INITIAL_INTENTS, arrayOf(cap))
                        }
                    }
                    runCatching {
                        fileChooserLauncher.launch(chooser)
                    }.onFailure {
                        fileChooserCallback?.onReceiveValue(null)
                        fileChooserCallback = null
                    }
                    return true
                }
            }
        }

        setContentView(webView)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else if (webPageLoaded) {
                    evalJs("window.__onAndroidHardwareBack ? window.__onAndroidHardwareBack() : (window.__onAndroidScreenPinBackBlocked && window.__onAndroidScreenPinBackBlocked())")
                } else if (isScreenPinnedInternal()) {
                    evalJs("window.__onAndroidScreenPinBackBlocked && window.__onAndroidScreenPinBackBlocked()")
                } else {
                    moveTaskToBack(true)
                }
            }
        })

        // Request BT permissions cleanly on startup if missing
        ensureBluetoothPermissions(silentIfGranted = true)

        val currentVersionCode = runCatching {
            val info = packageManager.getPackageInfo(packageName, 0)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode
            else @Suppress("DEPRECATION") info.versionCode.toLong()
        }.getOrDefault(-1L)
        val versionPrefs = getSharedPreferences("s5_app_meta", Context.MODE_PRIVATE)
        val lastVersionCode = versionPrefs.getLong("last_version_code", -1L)
        if (currentVersionCode > 0 && lastVersionCode != currentVersionCode) {
            webView.clearCache(true)
            versionPrefs.edit().putLong("last_version_code", currentVersionCode).apply()
        }

        val restoredWebView = savedInstanceState?.getBundle("webViewState")?.let { wvBundle ->
            webView.restoreState(wvBundle) != null
        } ?: false
        if (!restoredWebView) {
            webView.loadUrl("https://appassets.androidplatform.net/index.html")
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val mappedKey = when (event.keyCode) {
            KeyEvent.KEYCODE_VOLUME_UP -> "AudioVolumeUp"
            KeyEvent.KEYCODE_VOLUME_DOWN -> "AudioVolumeDown"
            KeyEvent.KEYCODE_MEDIA_PREVIOUS -> "MediaTrackPrevious"
            KeyEvent.KEYCODE_MEDIA_NEXT -> "MediaTrackNext"
            KeyEvent.KEYCODE_MEDIA_STOP -> "MediaStop"
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE,
            KeyEvent.KEYCODE_MEDIA_PLAY,
            KeyEvent.KEYCODE_MEDIA_PAUSE,
            KeyEvent.KEYCODE_HEADSETHOOK -> "MediaPlayPause"
            KeyEvent.KEYCODE_CAMERA -> "Camera"
            else -> null
        }

        val isVolumeKey =
            event.keyCode == KeyEvent.KEYCODE_VOLUME_UP ||
            event.keyCode == KeyEvent.KEYCODE_VOLUME_DOWN ||
            event.keyCode == KeyEvent.KEYCODE_VOLUME_MUTE

        if (mappedKey != null && (remoteShutterInterceptEnabled || remoteKeyCaptureActive)) {
            if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
                val keyQuoted = JSONObject.quote(mappedKey)
                evalJs(
                    "window.dispatchEvent(new KeyboardEvent('keydown', { key: $keyQuoted, bubbles: true, cancelable: true }))"
                )
            }
            return true
        }

        if (isVolumeKey) {
            val am = getSystemService(Context.AUDIO_SERVICE) as? AudioManager
            if (am != null) {
                if (event.action == KeyEvent.ACTION_DOWN) {
                    val dir = when (event.keyCode) {
                        KeyEvent.KEYCODE_VOLUME_UP -> AudioManager.ADJUST_RAISE
                        KeyEvent.KEYCODE_VOLUME_MUTE -> AudioManager.ADJUST_TOGGLE_MUTE
                        else -> AudioManager.ADJUST_LOWER
                    }
                    am.adjustStreamVolume(
                        AudioManager.STREAM_MUSIC,
                        dir,
                        AudioManager.FLAG_SHOW_UI
                    )
                    if (isDeviceAudioMuted()) {
                        stopTtsPlayback(stopTtsEngine = true)
                    }
                }
                return true
            }
        }
        return super.dispatchKeyEvent(event)
    }

    private fun serveWebAsset(rawPath: String): WebResourceResponse? {
        val clean = rawPath.trimStart('/').ifEmpty { "index.html" }
        val assetPath = "web/$clean"
        val stream: InputStream = runCatching { assets.open(assetPath) }.getOrNull()
            ?: runCatching { assets.open("web/index.html") }.getOrNull()
            ?: return null

        val mime = when {
            clean.endsWith(".html", ignoreCase = true) -> "text/html"
            clean.endsWith(".js", ignoreCase = true) || clean.endsWith(".mjs", ignoreCase = true) -> "application/javascript"
            clean.endsWith(".css", ignoreCase = true) -> "text/css"
            clean.endsWith(".json", ignoreCase = true) || clean.endsWith(".webmanifest", ignoreCase = true) -> "application/json"
            clean.endsWith(".svg", ignoreCase = true) -> "image/svg+xml"
            clean.endsWith(".png", ignoreCase = true) -> "image/png"
            clean.endsWith(".jpg", ignoreCase = true) || clean.endsWith(".jpeg", ignoreCase = true) -> "image/jpeg"
            clean.endsWith(".woff2", ignoreCase = true) -> "font/woff2"
            clean.endsWith(".woff", ignoreCase = true) -> "font/woff"
            clean.endsWith(".ico", ignoreCase = true) -> "image/x-icon"
            else -> "text/plain"
        }
        val response = WebResourceResponse(mime, "UTF-8", stream)
        if (
            clean == "index.html" ||
            clean == "sw.js" ||
            clean == "registerSW.js" ||
            clean == "manifest.webmanifest"
        ) {
            response.responseHeaders = mapOf(
                "Cache-Control" to "no-cache, no-store, must-revalidate",
                "Pragma" to "no-cache",
                "Expires" to "0"
            )
        }
        return response
    }

    private fun evalJs(script: String) {
        runOnUiThread {
            if (::webView.isInitialized) {
                webView.evaluateJavascript(script, null)
            }
        }
    }

    private fun isSmartphoneDevice(): Boolean {
        return resources.configuration.smallestScreenWidthDp < 600
    }

    private fun applyInstantRotationAnimation() {
        runCatching {
            val lp = window.attributes
            if (lp.rotationAnimation != WindowManager.LayoutParams.ROTATION_ANIMATION_JUMPCUT) {
                lp.rotationAnimation = WindowManager.LayoutParams.ROTATION_ANIMATION_JUMPCUT
                window.attributes = lp
            }
        }
    }

    private fun syncScreenOrientation() {
        runOnUiThread {
            applyInstantRotationAnimation()
            if (!isSmartphoneDevice()) {
                requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                return@runOnUiThread
            }
            requestedOrientation = if (cameraLandscapeRequested) {
                ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            } else {
                ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
            }
        }
    }

    private fun isScreenPinnedInternal(): Boolean {
        return runCatching {
            val am = getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
            am != null && am.lockTaskModeState != ActivityManager.LOCK_TASK_MODE_NONE
        }.getOrDefault(false)
    }

    private fun applyImmersiveAndKeepScreenOn(enable: Boolean) {
        runOnUiThread {
            runCatching {
                if (enable) {
                    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                } else {
                    window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                }
                val controller = WindowInsetsControllerCompat(window, window.decorView)
                controller.systemBarsBehavior =
                    WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                if (enable) {
                    controller.hide(WindowInsetsCompat.Type.systemBars())
                } else {
                    controller.show(WindowInsetsCompat.Type.systemBars())
                }
            }
        }
    }

    private fun notifyScreenPinState(force: Boolean = false) {
        val pinned = isScreenPinnedInternal()
        if (pinned && awaitingPinDialogResult) {
            awaitingPinDialogResult = false
            pinCheckJob?.cancel()
            lastReportedPinned = true
            if (immersiveLockEnabled) {
                applyImmersiveAndKeepScreenOn(true)
            }
            evalJs("window.__onAndroidScreenPinChanged && window.__onAndroidScreenPinChanged(true)")
            evalJs("window.__onAndroidScreenPinAttemptResult && window.__onAndroidScreenPinAttemptResult(true)")
            return
        }
        if (!pinned && immersiveLockEnabled && !awaitingPinDialogResult) {
            immersiveLockEnabled = false
            applyImmersiveAndKeepScreenOn(false)
        } else if (pinned && immersiveLockEnabled) {
            applyImmersiveAndKeepScreenOn(true)
        }
        if (force || lastReportedPinned != pinned) {
            lastReportedPinned = pinned
            evalJs("window.__onAndroidScreenPinChanged && window.__onAndroidScreenPinChanged(${if (pinned) "true" else "false"})")
        }
    }

    private fun schedulePinVerification(focusGraceMs: Long = 1800L) {
        pinCheckJob?.cancel()
        pinCheckJob = lifecycleScope.launch {
            var focusedElapsedMs = 0L
            var unfocusedElapsedMs = 0L
            while (isActive && awaitingPinDialogResult) {
                if (isScreenPinnedInternal()) {
                    awaitingPinDialogResult = false
                    notifyScreenPinState(force = true)
                    evalJs("window.__onAndroidScreenPinAttemptResult && window.__onAndroidScreenPinAttemptResult(true)")
                    return@launch
                }
                if (hasWindowFocus()) {
                    focusedElapsedMs += 100L
                    if (focusedElapsedMs >= focusGraceMs) {
                        awaitingPinDialogResult = false
                        if (immersiveLockEnabled) {
                            immersiveLockEnabled = false
                            applyImmersiveAndKeepScreenOn(false)
                        }
                        notifyScreenPinState(force = true)
                        evalJs("window.__onAndroidScreenPinAttemptResult && window.__onAndroidScreenPinAttemptResult(false)")
                        return@launch
                    }
                } else {
                    unfocusedElapsedMs += 100L
                    if (unfocusedElapsedMs >= 20000L) {
                        awaitingPinDialogResult = false
                        if (immersiveLockEnabled) {
                            immersiveLockEnabled = false
                            applyImmersiveAndKeepScreenOn(false)
                        }
                        notifyScreenPinState(force = true)
                        evalJs("window.__onAndroidScreenPinAttemptResult && window.__onAndroidScreenPinAttemptResult(false)")
                        return@launch
                    }
                }
                delay(100L)
            }
        }
    }

    override fun onResume() {
        super.onResume()
        volumeControlStream = AudioManager.STREAM_MUSIC
        notifyScreenPinState()
        if (webPageLoaded) {
            evalJs("window.__onAndroidAppResumed && window.__onAndroidAppResumed()")
        }
        pinMonitorJob?.cancel()
        pinMonitorJob = lifecycleScope.launch {
            while (isActive) {
                delay(500L)
                notifyScreenPinState()
            }
        }
    }

    override fun onPause() {
        pinMonitorJob?.cancel()
        pinMonitorJob = null
        super.onPause()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            if (awaitingPinDialogResult) {
                if (isScreenPinnedInternal()) {
                    awaitingPinDialogResult = false
                    pinCheckJob?.cancel()
                    notifyScreenPinState(force = true)
                    evalJs("window.__onAndroidScreenPinAttemptResult && window.__onAndroidScreenPinAttemptResult(true)")
                } else {
                    // Android updates ActivityManager.lockTaskModeState asynchronously after the confirmation dialog closes
                    schedulePinVerification(focusGraceMs = 2000L)
                }
            } else {
                notifyScreenPinState()
            }
        }
    }

    @SuppressLint("WakelockTimeout")
    private fun acquireTsWakeLock() {
        runCatching {
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
            val wl = tsWakeLock ?: pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "S5FieldSurvey:TsLink").apply {
                setReferenceCounted(false)
            }.also { tsWakeLock = it }
            if (!wl.isHeld) {
                wl.acquire()
            }
        }
    }

    private fun releaseTsWakeLock() {
        runCatching {
            tsWakeLock?.let { wl ->
                if (wl.isHeld) wl.release()
            }
        }
    }

    private fun attachTransport(transport: S5Transport, mode: String) {
        rxCollectorJob?.cancel()
        lostCollectorJob?.cancel()
        txWorkerJob?.cancel()
        nativeKeepaliveJob?.cancel()
        txChannel?.close()
        activeTransport = transport
        lastTxAtMs = System.currentTimeMillis()
        acquireTsWakeLock()
        runOnUiThread {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }

        val ch = Channel<ByteArray>(Channel.UNLIMITED)
        txChannel = ch
        txWorkerJob = lifecycleScope.launch {
            for (payload in ch) {
                if (activeTransport !== transport || !transport.isConnected) continue
                var res = runCatching {
                    transport.write(payload)
                    lastTxAtMs = System.currentTimeMillis()
                }
                if (res.isFailure && activeTransport === transport && transport.isConnected) {
                    delay(50L)
                    res = runCatching {
                        transport.write(payload)
                        lastTxAtMs = System.currentTimeMillis()
                    }
                }
                res.onFailure { err ->
                    val errMsg = err.message ?: "送信エラー"
                    if (!transport.isConnected) {
                        val msg = JSONObject.quote("送信エラー: $errMsg")
                        evalJs("window.__onAndroidS5Error && window.__onAndroidS5Error($msg)")
                    }
                }
            }
        }
        nativeKeepaliveJob = lifecycleScope.launch {
            val slipKeepalive = byteArrayOf(0xFF.toByte(), 0xC0.toByte())
            while (isActive && activeTransport === transport && transport.isConnected) {
                delay(2500L)
                if (activeTransport !== transport || !transport.isConnected) break
                val idleMs = System.currentTimeMillis() - lastTxAtMs
                if (idleMs >= 2300L) {
                    ch.trySend(slipKeepalive)
                }
            }
        }

        rxCollectorJob = lifecycleScope.launch {
            transport.incomingBytes.collect { bytes ->
                val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
                evalJs("window.__onAndroidS5Bytes && window.__onAndroidS5Bytes('$b64')")
            }
        }
        lostCollectorJob = lifecycleScope.launch {
            transport.connectionLost.collect { reason ->
                val escaped = JSONObject.quote(reason)
                evalJs("window.__onAndroidS5Disconnected && window.__onAndroidS5Disconnected($escaped)")
            }
        }

        val labelQuoted = JSONObject.quote(transport.connectionLabel)
        evalJs("window.__onAndroidS5Connected && window.__onAndroidS5Connected('$mode', $labelQuoted)")
    }

    private fun ensureBluetoothPermissions(silentIfGranted: Boolean) {
        val needed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            listOf(
                Manifest.permission.BLUETOOTH_CONNECT,
                Manifest.permission.BLUETOOTH_SCAN
            )
        } else {
            listOf(Manifest.permission.ACCESS_FINE_LOCATION)
        }.filter {
            ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
        }

        if (needed.isNotEmpty()) {
            requestBtPermissions.launch(needed.toTypedArray())
        } else if (!silentIfGranted) {
            evalJs("window.__onAndroidBtPermissionsResult && window.__onAndroidBtPermissionsResult(true)")
        }
    }

    private fun deviceToJson(d: BluetoothDeviceInfo): JSONObject {
        return JSONObject().apply {
            put("name", d.name)
            put("address", d.address)
            put("deviceType", d.deviceType)
            put("bonded", d.bonded)
            if (d.rssi != null) put("rssi", d.rssi)
        }
    }

    inner class AndroidS5Bridge {
        @JavascriptInterface
        fun isAndroidNative(): Boolean = true

        @JavascriptInterface
        fun getBluetoothStatusJson(): String {
            val arr = JSONArray()
            btTransport.getBondedDevices().forEach { arr.put(deviceToJson(it)) }
            return JSONObject().apply {
                put("supported", btTransport.isBluetoothSupported())
                put("enabled", btTransport.isBluetoothEnabled())
                put("hasPermission", btTransport.hasRequiredPermissions())
                put("devices", arr)
            }.toString()
        }

        @JavascriptInterface
        fun requestBluetoothPermissions() {
            runOnUiThread {
                ensureBluetoothPermissions(silentIfGranted = false)
            }
        }

        @JavascriptInterface
        fun openBluetoothSettings() {
            runOnUiThread {
                runCatching {
                    startActivity(Intent(Settings.ACTION_BLUETOOTH_SETTINGS))
                }
            }
        }

        @JavascriptInterface
        fun startBluetoothScan() {
            runOnUiThread {
                if (!btTransport.hasRequiredPermissions()) {
                    ensureBluetoothPermissions(silentIfGranted = false)
                    evalJs("window.__onAndroidBtScanFinished && window.__onAndroidBtScanFinished()")
                    return@runOnUiThread
                }
                btTransport.startDiscovery(
                    onDeviceFound = { info ->
                        val json = deviceToJson(info).toString()
                        evalJs("window.__onAndroidBtDeviceFound && window.__onAndroidBtDeviceFound($json)")
                    },
                    onFinished = {
                        evalJs("window.__onAndroidBtScanFinished && window.__onAndroidBtScanFinished()")
                    }
                )
            }
        }

        @JavascriptInterface
        fun stopBluetoothScan() {
            runOnUiThread {
                btTransport.stopDiscovery()
            }
        }

        @JavascriptInterface
        fun connectBluetooth(address: String) {
            val prevConnect = connectJob
            val prevDisconnect = disconnectJob
            prevConnect?.cancel()
            connectJob = lifecycleScope.launch {
                try {
                    prevDisconnect?.join()
                    prevConnect?.join()
                    rxCollectorJob?.cancel()
                    lostCollectorJob?.cancel()
                    activeTransport = null
                    btTransport.stopDiscovery()
                    runCatching { ftConnectTransport.close() }
                    runCatching { btTransport.close() }
                    runCatching { bleTransport.close() }

                    val device = btTransport.findDeviceByAddress(address)
                        ?: throw IllegalArgumentException("Bluetooth機器が見つかりません ($address)")

                    @SuppressLint("MissingPermission")
                    val devType = runCatching { device.type }.getOrDefault(BluetoothDevice.DEVICE_TYPE_UNKNOWN)

                    if (devType == BluetoothDevice.DEVICE_TYPE_LE) {
                        try {
                            bleTransport.connect(device)
                            attachTransport(bleTransport, "android_bt")
                        } catch (bleErr: Exception) {
                            if (bleErr is CancellationException) throw bleErr
                            // Fallback to Classic SPP in case Android cached stale LE type
                            try {
                                btTransport.connect(device)
                                attachTransport(btTransport, "android_bt")
                            } catch (sppErr: Exception) {
                                if (sppErr is CancellationException) throw sppErr
                                throw IllegalStateException("${bleErr.message} / ${sppErr.message}")
                            }
                        }
                    } else {
                        try {
                            btTransport.connect(device)
                            attachTransport(btTransport, "android_bt")
                        } catch (sppErr: Exception) {
                            if (sppErr is CancellationException) throw sppErr
                            if (devType == BluetoothDevice.DEVICE_TYPE_DUAL || devType == BluetoothDevice.DEVICE_TYPE_UNKNOWN) {
                                try {
                                    bleTransport.connect(device)
                                    attachTransport(bleTransport, "android_bt")
                                } catch (bleErr: Exception) {
                                    if (bleErr is CancellationException) throw bleErr
                                    throw IllegalStateException("${sppErr.message} / ${bleErr.message}")
                                }
                            } else {
                                throw sppErr
                            }
                        }
                    }
                } catch (te: TimeoutCancellationException) {
                    val msg = JSONObject.quote(te.message ?: "Bluetooth接続がタイムアウトしました")
                    evalJs("window.__onAndroidS5Error && window.__onAndroidS5Error($msg)")
                } catch (ce: CancellationException) {
                    throw ce
                } catch (err: Exception) {
                    val msg = JSONObject.quote(err.message ?: "Bluetooth接続に失敗しました")
                    evalJs("window.__onAndroidS5Error && window.__onAndroidS5Error($msg)")
                }
            }
        }

        @JavascriptInterface
        fun isFtConnectInstalled(): Boolean = ftConnectTransport.isInstalled()

        @JavascriptInterface
        fun openFtConnectApp(): Boolean {
            val launchIntent = packageManager.getLaunchIntentForPackage(FtConnectTransport.FTCONNECT_PACKAGE)
                ?: return false
            runOnUiThread {
                runCatching {
                    launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    startActivity(launchIntent)
                }
            }
            return true
        }

        @JavascriptInterface
        fun connectFtConnectBluetooth(address: String, deviceType: Int) {
            val prevConnect = connectJob
            val prevDisconnect = disconnectJob
            prevConnect?.cancel()
            connectJob = lifecycleScope.launch {
                try {
                    prevDisconnect?.join()
                    prevConnect?.join()
                    rxCollectorJob?.cancel()
                    lostCollectorJob?.cancel()
                    activeTransport = null
                    btTransport.stopDiscovery()
                    runCatching { btTransport.close() }
                    runCatching { bleTransport.close() }
                    runCatching { ftConnectTransport.close() }

                    val label = ftConnectTransport.connectBluetooth(address, deviceType)
                    acquireTsWakeLock()
                    runOnUiThread {
                        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    }
                    val labelQuoted = JSONObject.quote(label)
                    evalJs("window.__onAndroidS5Connected && window.__onAndroidS5Connected('android_ftconnect', $labelQuoted)")
                } catch (te: TimeoutCancellationException) {
                    val msg = JSONObject.quote(te.message ?: "FTConnect BT接続がタイムアウトしました")
                    evalJs("window.__onAndroidS5Error && window.__onAndroidS5Error($msg)")
                } catch (ce: CancellationException) {
                    throw ce
                } catch (err: Exception) {
                    val msg = JSONObject.quote(err.message ?: "FTConnect接続に失敗しました")
                    evalJs("window.__onAndroidS5Error && window.__onAndroidS5Error($msg)")
                }
            }
        }

        @JavascriptInterface
        fun ftConnectObserve(requestId: String, withDistance: Boolean) {
            ftConnectObserveFast(requestId, withDistance, false)
        }

        @JavascriptInterface
        fun ftConnectObserveFast(requestId: String, withDistance: Boolean, fastMode: Boolean) {
            ftObserveJob?.cancel()
            ftObserveJob = lifecycleScope.launch {
                val reqQuoted = JSONObject.quote(requestId)
                try {
                    val resultJson = ftConnectTransport.observe(withDistance, fastMode)
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, $resultJson, null)")
                } catch (_: CancellationException) {
                    val errQuoted = JSONObject.quote("観測を中止しました")
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, null, $errQuoted)")
                } catch (err: Exception) {
                    val errQuoted = JSONObject.quote(err.message ?: "FTConnect観測エラー")
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, null, $errQuoted)")
                }
            }
        }

        @JavascriptInterface
        fun ftConnectStartTrackingRpc(requestId: String, enableAutolock: Boolean) {
            lifecycleScope.launch {
                val reqQuoted = JSONObject.quote(requestId)
                runCatching {
                    ftConnectTransport.startTrackingSession(enableAutolock)
                }.onSuccess { resultJson ->
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, $resultJson, null)")
                }.onFailure { err ->
                    val errQuoted = JSONObject.quote(err.message ?: "FTConnect TRK開始エラー")
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, null, $errQuoted)")
                }
            }
        }

        @JavascriptInterface
        fun ftConnectStopTrackingRpc(requestId: String) {
            lifecycleScope.launch {
                val reqQuoted = JSONObject.quote(requestId)
                runCatching {
                    ftConnectTransport.stopTrackingSession()
                }.onSuccess { resultJson ->
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, $resultJson, null)")
                }.onFailure { err ->
                    val errQuoted = JSONObject.quote(err.message ?: "FTConnect TRK停止エラー")
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, null, $errQuoted)")
                }
            }
        }

        @JavascriptInterface
        fun ftConnectSearch(requestId: String, hRangeDeg: Float, vRangeDeg: Float) {
            lifecycleScope.launch {
                val reqQuoted = JSONObject.quote(requestId)
                runCatching {
                    val ok = ftConnectTransport.search(hRangeDeg, vRangeDeg)
                    JSONObject().apply { put("ok", ok) }
                }.onSuccess { resultJson ->
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, $resultJson, null)")
                }.onFailure { err ->
                    val errQuoted = JSONObject.quote(err.message ?: "FTConnectサーチエラー")
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, null, $errQuoted)")
                }
            }
        }

        @JavascriptInterface
        fun ftConnectTurnTo(requestId: String, haRad: Double, vaRad: Double) {
            lifecycleScope.launch {
                val reqQuoted = JSONObject.quote(requestId)
                runCatching {
                    val ok = ftConnectTransport.turnTo(haRad, vaRad)
                    JSONObject().apply { put("ok", ok) }
                }.onSuccess { resultJson ->
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, $resultJson, null)")
                }.onFailure { err ->
                    val errQuoted = JSONObject.quote(err.message ?: "FTConnect旋回エラー")
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, null, $errQuoted)")
                }
            }
        }

        @JavascriptInterface
        fun ftConnectTurnBy(requestId: String, deltaHaRad: Double, deltaVaRad: Double) {
            lifecycleScope.launch {
                val reqQuoted = JSONObject.quote(requestId)
                runCatching {
                    val ok = ftConnectTransport.turnBy(deltaHaRad, deltaVaRad)
                    JSONObject().apply { put("ok", ok) }
                }.onSuccess { resultJson ->
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, $resultJson, null)")
                }.onFailure { err ->
                    val errQuoted = JSONObject.quote(err.message ?: "FTConnect相対旋回エラー")
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, null, $errQuoted)")
                }
            }
        }

        @JavascriptInterface
        fun ftConnectTurnByNoUnlock(requestId: String, deltaHaRad: Double, deltaVaRad: Double) {
            lifecycleScope.launch {
                val reqQuoted = JSONObject.quote(requestId)
                runCatching {
                    val ok = ftConnectTransport.turnBy(deltaHaRad, deltaVaRad, allowLockFallback = false)
                    JSONObject().apply { put("ok", ok) }
                }.onSuccess { resultJson ->
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, $resultJson, null)")
                }.onFailure { err ->
                    val errQuoted = JSONObject.quote(err.message ?: "FTConnect相対旋回エラー")
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, null, $errQuoted)")
                }
            }
        }

        @JavascriptInterface
        fun ftConnectJoystick(direction: Int, speed: Int) {
            if (ftJoystickJob?.isActive == true && ftJoystickDir == direction && ftJoystickSpeed == speed) {
                return
            }
            if (ftJoystickDir == Int.MIN_VALUE && ftJoystickJob?.isActive == true) {
                ftJoystickJob?.cancel()
            }
            ftJoystickDir = direction
            ftJoystickSpeed = speed
            ftJoystickJob = lifecycleScope.launch {
                runCatching {
                    ftConnectTransport.startJoystick(direction, speed)
                }.onFailure { err ->
                    if (err is CancellationException) return@onFailure
                    val ev = JSONObject().apply {
                        put("type", "ft_error")
                        put("message", err.message ?: "FTConnect ジョイスティック旋回エラー")
                    }.toString()
                    evalJs("window.__onAndroidFtConnectEvent && window.__onAndroidFtConnectEvent($ev)")
                }
            }
        }

        @JavascriptInterface
        fun ftConnectDiagonalJog(
            haDegPerSec: Double,
            vaDegPerSec: Double,
            dirHa: Int,
            dirVa: Int,
            speed: Int
        ) {
            ftJoystickJob?.cancel()
            ftJoystickDir = Int.MIN_VALUE
            ftJoystickSpeed = speed
            ftJoystickJob = lifecycleScope.launch {
                runCatching {
                    ftConnectTransport.startDiagonalJog(haDegPerSec, vaDegPerSec, dirHa, dirVa, speed)
                }.onFailure { err ->
                    if (err is CancellationException) return@onFailure
                    val ev = JSONObject().apply {
                        put("type", "ft_error")
                        put("message", err.message ?: "FTConnect 斜め旋回エラー")
                    }.toString()
                    evalJs("window.__onAndroidFtConnectEvent && window.__onAndroidFtConnectEvent($ev)")
                }
            }
        }

        @JavascriptInterface
        fun ftConnectStop() {
            ftJoystickDir = Int.MIN_VALUE
            ftJoystickSpeed = Int.MIN_VALUE
            ftJoystickJob?.cancel()
            ftJoystickJob = null
            lifecycleScope.launch {
                runCatching { ftConnectTransport.stopJoystick() }
            }
        }

        @JavascriptInterface
        fun ftConnectStopSearch() {
            lifecycleScope.launch {
                runCatching { ftConnectTransport.stopSearch() }
            }
        }

        @JavascriptInterface
        fun ftConnectStopObserve() {
            ftObserveJob?.cancel()
            ftObserveJob = null
            lifecycleScope.launch {
                runCatching { ftConnectTransport.stopObserve() }
            }
        }

        @JavascriptInterface
        fun ftConnectSetLockMode(lockMode: Int) {
            lifecycleScope.launch {
                runCatching { ftConnectTransport.setLockMode(lockMode) }.onFailure { err ->
                    val ev = JSONObject().apply {
                        put("type", "ft_error")
                        put("message", err.message ?: "FTConnect 追尾モード設定エラー")
                    }.toString()
                    evalJs("window.__onAndroidFtConnectEvent && window.__onAndroidFtConnectEvent($ev)")
                }
            }
        }

        @JavascriptInterface
        fun ftConnectSetLockModeRpc(requestId: String, lockMode: Int) {
            lifecycleScope.launch {
                val reqQuoted = JSONObject.quote(requestId)
                runCatching {
                    ftConnectTransport.setLockMode(lockMode)
                }.onSuccess { resultJson ->
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, $resultJson, null)")
                }.onFailure { err ->
                    val errQuoted = JSONObject.quote(err.message ?: "FTConnect 追尾モード設定エラー")
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, null, $errQuoted)")
                }
            }
        }

        @JavascriptInterface
        fun ftConnectGetSettingsRpc(requestId: String) {
            lifecycleScope.launch {
                val reqQuoted = JSONObject.quote(requestId)
                runCatching {
                    ftConnectTransport.getSettings()
                }.onSuccess { resultJson ->
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, $resultJson, null)")
                }.onFailure { err ->
                    val errQuoted = JSONObject.quote(err.message ?: "FTConnect 設定取得エラー")
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, null, $errQuoted)")
                }
            }
        }

        @JavascriptInterface
        fun ftConnectSetTarget(targetType: Int, activeTargetId: Int, useLaser: Boolean, guideLight: Boolean) {
            lifecycleScope.launch {
                runCatching {
                    ftConnectTransport.setTargetAndLaser(targetType, activeTargetId, useLaser, guideLight)
                }.onFailure { err ->
                    val ev = JSONObject().apply {
                        put("type", "ft_error")
                        put("message", err.message ?: "FTConnect ターゲット/レーザー設定エラー")
                    }.toString()
                    evalJs("window.__onAndroidFtConnectEvent && window.__onAndroidFtConnectEvent($ev)")
                }
            }
        }

        @JavascriptInterface
        fun ftConnectSetTargetRpc(
            requestId: String,
            targetType: Int,
            activeTargetId: Int,
            useLaser: Boolean,
            guideLight: Boolean
        ) {
            lifecycleScope.launch {
                val reqQuoted = JSONObject.quote(requestId)
                runCatching {
                    ftConnectTransport.setTargetAndLaser(targetType, activeTargetId, useLaser, guideLight)
                }.onSuccess { resultJson ->
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, $resultJson, null)")
                }.onFailure { err ->
                    val errQuoted = JSONObject.quote(err.message ?: "FTConnect ターゲット/レーザー設定エラー")
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, null, $errQuoted)")
                }
            }
        }

        @JavascriptInterface
        fun ftConnectSetGuideLight(enabled: Boolean) {
            lifecycleScope.launch {
                runCatching { ftConnectTransport.setGuideLight(enabled) }.onFailure { err ->
                    val ev = JSONObject().apply {
                        put("type", "ft_error")
                        put("message", err.message ?: "FTConnect ガイドライト設定エラー")
                    }.toString()
                    evalJs("window.__onAndroidFtConnectEvent && window.__onAndroidFtConnectEvent($ev)")
                }
            }
        }

        @JavascriptInterface
        fun ftConnectSetGuideLightRpc(requestId: String, enabled: Boolean) {
            lifecycleScope.launch {
                val reqQuoted = JSONObject.quote(requestId)
                runCatching {
                    ftConnectTransport.setGuideLight(enabled)
                }.onSuccess { resultJson ->
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, $resultJson, null)")
                }.onFailure { err ->
                    val errQuoted = JSONObject.quote(err.message ?: "FTConnect ガイドライト設定エラー")
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, null, $errQuoted)")
                }
            }
        }

        @JavascriptInterface
        fun ftConnectSetStatusLight(enabled: Boolean) {
            lifecycleScope.launch {
                runCatching { ftConnectTransport.setStatusLight(enabled) }.onFailure { err ->
                    val ev = JSONObject().apply {
                        put("type", "ft_error")
                        put("message", err.message ?: "FTConnect ステータスライト設定エラー")
                    }.toString()
                    evalJs("window.__onAndroidFtConnectEvent && window.__onAndroidFtConnectEvent($ev)")
                }
            }
        }

        @JavascriptInterface
        fun ftConnectSetStatusLightRpc(requestId: String, enabled: Boolean) {
            lifecycleScope.launch {
                val reqQuoted = JSONObject.quote(requestId)
                runCatching {
                    ftConnectTransport.setStatusLight(enabled)
                }.onSuccess { resultJson ->
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, $resultJson, null)")
                }.onFailure { err ->
                    val errQuoted = JSONObject.quote(err.message ?: "FTConnect ステータスライト設定エラー")
                    evalJs("window.__onAndroidFtConnectResponse && window.__onAndroidFtConnectResponse($reqQuoted, null, $errQuoted)")
                }
            }
        }

        @JavascriptInterface
        fun setRemoteShutterIntercept(enabled: Boolean, captureActive: Boolean) {
            remoteShutterInterceptEnabled = enabled
            remoteKeyCaptureActive = captureActive
        }

        @JavascriptInterface
        fun writeBase64(base64: String) {
            val data = runCatching { Base64.decode(base64, Base64.NO_WRAP) }.getOrNull() ?: return
            val queued = txChannel?.trySend(data)?.isSuccess == true
            if (!queued) {
                lifecycleScope.launch {
                    runCatching {
                        activeTransport?.write(data)
                        lastTxAtMs = System.currentTimeMillis()
                    }.onFailure { err ->
                        val transportDead = activeTransport?.isConnected != true
                        if (transportDead) {
                            val msg = JSONObject.quote("送信エラー: ${err.message}")
                            evalJs("window.__onAndroidS5Error && window.__onAndroidS5Error($msg)")
                        }
                    }
                }
            }
        }

        @JavascriptInterface
        fun disconnect() {
            val prevConnect = connectJob
            val prevDisconnect = disconnectJob
            prevConnect?.cancel()
            connectJob = null
            disconnectJob = lifecycleScope.launch {
                prevConnect?.join()
                prevDisconnect?.join()
                rxCollectorJob?.cancel()
                lostCollectorJob?.cancel()
                txWorkerJob?.cancel()
                nativeKeepaliveJob?.cancel()
                txChannel?.close()
                txChannel = null
                activeTransport = null
                btTransport.stopDiscovery()
                runCatching { ftConnectTransport.close() }
                runCatching { btTransport.close() }
                runCatching { bleTransport.close() }
                releaseTsWakeLock()
                runOnUiThread {
                    if (!immersiveLockEnabled) {
                        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    }
                }
            }
        }

        @JavascriptInterface
        fun saveTextFile(filename: String, content: String) {
            runOnUiThread {
                pendingSaveContent = content
                pendingSaveBytes = content.toByteArray(Charsets.UTF_8)
                pendingSaveMime = "text/plain"
                pendingSaveFilename = filename
                runCatching {
                    createDocumentLauncher.launch(filename)
                }.onFailure {
                    pendingSaveContent = null
                    pendingSaveBytes = null
                    pendingSaveFilename = null
                    shareTextFileInternal(filename, content)
                }
            }
        }

        @JavascriptInterface
        fun saveBinaryFileBase64(filename: String, mime: String, base64Data: String) {
            val bytes = runCatching { Base64.decode(base64Data, Base64.DEFAULT) }.getOrNull() ?: return
            runOnUiThread {
                pendingSaveContent = null
                pendingSaveBytes = bytes
                pendingSaveMime = mime.ifBlank { "application/octet-stream" }
                pendingSaveFilename = filename
                runCatching {
                    createDocumentLauncher.launch(filename)
                }.onFailure {
                    pendingSaveBytes = null
                    pendingSaveFilename = null
                    shareBinaryFileInternal(filename, pendingSaveMime, bytes)
                }
            }
        }

        @JavascriptInterface
        fun pickExportDirectory() {
            runOnUiThread {
                runCatching {
                    openExportTreeLauncher.launch(null)
                }.onFailure { err ->
                    val payload = JSONObject().apply {
                        put("ok", false)
                        put("cancelled", false)
                        put("error", err.message ?: "フォルダ選択を開けませんでした")
                    }
                    evalJs("window.__onAndroidExportDirPicked && window.__onAndroidExportDirPicked(${JSONObject.quote(payload.toString())})")
                }
            }
        }

        @JavascriptInterface
        fun getExportDirectoryInfoJson(): String {
            val prefs = getSharedPreferences("s5_export_prefs", Context.MODE_PRIVATE)
            val uriStr = prefs.getString("export_tree_uri", null)
            val name = prefs.getString("export_tree_name", null) ?: ""
            val hasPerm = !uriStr.isNullOrBlank() && runCatching {
                val target = Uri.parse(uriStr)
                contentResolver.persistedUriPermissions.any { it.uri == target && it.isWritePermission }
            }.getOrDefault(false)
            return JSONObject().apply {
                put("configured", hasPerm)
                put("name", if (hasPerm) name else "")
            }.toString()
        }

        @JavascriptInterface
        fun clearExportDirectory() {
            val prefs = getSharedPreferences("s5_export_prefs", Context.MODE_PRIVATE)
            val uriStr = prefs.getString("export_tree_uri", null)
            if (!uriStr.isNullOrBlank()) {
                runCatching {
                    val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                    contentResolver.releasePersistableUriPermission(Uri.parse(uriStr), flags)
                }
            }
            prefs.edit().remove("export_tree_uri").remove("export_tree_name").apply()
        }

        @JavascriptInterface
        fun saveFileToExportDirectory(
            filename: String,
            mime: String,
            base64Data: String,
            subfolder: String?
        ): String {
            return saveFileToExportDirectoryInternal(filename, mime, base64Data, subfolder)
        }

        @JavascriptInterface
        fun saveTextFileToExportDirectoryAsync(
            requestId: String,
            filename: String,
            mime: String,
            textContent: String,
            subfolder: String?
        ) {
            lifecycleScope.launch(Dispatchers.IO) {
                val resJson = saveBytesToExportDirectoryInternal(
                    filename,
                    mime,
                    textContent.toByteArray(Charsets.UTF_8),
                    subfolder
                )
                val reqQuoted = JSONObject.quote(requestId)
                val resQuoted = JSONObject.quote(resJson)
                evalJs("window.__onAndroidSafWriteResult && window.__onAndroidSafWriteResult($reqQuoted, $resQuoted)")
            }
        }

        @JavascriptInterface
        fun readTextFileFromExportDirectory(filename: String, subfolder: String?): String {
            return readTextFileFromExportDirectoryInternal(filename, subfolder)
        }

        @JavascriptInterface
        fun readTextFileFromExportDirectoryAsync(
            requestId: String,
            filename: String,
            subfolder: String?
        ) {
            lifecycleScope.launch(Dispatchers.IO) {
                val resJson = readTextFileFromExportDirectoryInternal(filename, subfolder)
                val reqQuoted = JSONObject.quote(requestId)
                val resQuoted = JSONObject.quote(resJson)
                evalJs("window.__onAndroidSafReadResult && window.__onAndroidSafReadResult($reqQuoted, $resQuoted)")
            }
        }

        @JavascriptInterface
        fun listExportDirectoryFilesJson(subfolder: String?): String {
            return listExportDirectoryFilesInternal(subfolder)
        }

        @JavascriptInterface
        fun savePhotosToPicturesJson(photosJson: String, albumSubfolder: String): String {
            return savePhotosToPicturesInternal(photosJson, albumSubfolder)
        }

        @JavascriptInterface
        fun shareMultipleFilesJson(filesJson: String, title: String): String {
            return shareMultipleFilesInternal(filesJson, title)
        }

        @JavascriptInterface
        fun setCameraLandscapeMode(enabled: Boolean) {
            cameraLandscapeRequested = enabled
            syncScreenOrientation()
        }

        @JavascriptInterface
        fun getJaVoicesJson(): String {
            val arr = JSONArray()
            if (!ttsReady) return arr.toString()
            runCatching {
                val voices = tts?.voices ?: return@runCatching
                voices.filter { v ->
                    v.locale?.language?.equals("ja", ignoreCase = true) == true
                }.sortedWith(
                    compareBy<Voice> { it.isNetworkConnectionRequired }.thenBy { it.name }
                ).forEach { v ->
                    val netTag = if (v.isNetworkConnectionRequired) "ネット" else "オフライン"
                    val obj = JSONObject().apply {
                        put("name", v.name)
                        put("label", "${v.name} ($netTag)")
                        put("lang", v.locale?.toLanguageTag() ?: "ja-JP")
                    }
                    arr.put(obj)
                }
            }
            return arr.toString()
        }

        @JavascriptInterface
        fun isTtsReady(): Boolean = ttsReady

        @JavascriptInterface
        fun getTtsStatusJson(): String {
            val jaCount = runCatching {
                tts?.voices?.count { it.locale?.language?.equals("ja", ignoreCase = true) == true } ?: 0
            }.getOrDefault(0)
            return JSONObject().apply {
                put("ready", ttsReady)
                put("initStatus", ttsInitStatus)
                put("jaVoiceCount", jaCount)
                put("defaultEngine", tts?.defaultEngine ?: "")
            }.toString()
        }

        @JavascriptInterface
        fun openTtsSettings() {
            runOnUiThread {
                runCatching {
                    startActivity(Intent("com.android.settings.TTS_SETTINGS"))
                }.onFailure {
                    runCatching { startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }
                }
            }
        }

        @JavascriptInterface
        fun moveTaskToBackApp() {
            runOnUiThread {
                if (!isScreenPinnedInternal()) {
                    moveTaskToBack(true)
                }
            }
        }

        @JavascriptInterface
        fun speakJa(text: String, gender: String) {
            speakJaWithOptions(
                text,
                gender,
                1.0f,
                1.05f,
                if (gender == "male") 0.85f else 1.08f,
                "auto"
            )
        }

        @JavascriptInterface
        fun speakJaWithVolume(text: String, gender: String, volume: Float) {
            speakJaWithOptions(
                text,
                gender,
                volume,
                1.05f,
                if (gender == "male") 0.85f else 1.08f,
                "auto"
            )
        }

        @JavascriptInterface
        fun speakJaWithOptions(
            text: String,
            gender: String,
            volume: Float,
            rate: Float,
            pitch: Float,
            voiceName: String
        ) {
            if (volume <= 0.001f) {
                stopSpeech()
                return
            }
            if (text.isBlank()) return
            val clampedVol = volume.coerceIn(0f, 1f)
            val clampedRate = rate.coerceIn(0.5f, 1.8f)
            val clampedPitch = pitch.coerceIn(0.5f, 2.0f)
            val safeVoice = voiceName.ifBlank { "auto" }
            runOnUiThread {
                if (!ttsReady) {
                    pendingTtsText = text
                    pendingTtsGender = gender
                    pendingTtsVolume = clampedVol
                    pendingTtsRate = clampedRate
                    pendingTtsPitch = clampedPitch
                    pendingTtsVoiceName = safeVoice
                    return@runOnUiThread
                }
                speakInternal(text, gender, clampedVol, clampedRate, clampedPitch, safeVoice)
            }
        }

        @JavascriptInterface
        fun isDeviceAudioMuted(): Boolean = this@MainActivity.isDeviceAudioMuted()

        @JavascriptInterface
        fun stopSpeech() {
            runOnUiThread {
                stopTtsPlayback()
            }
        }

        @JavascriptInterface
        fun vibrateMs(durationMs: Int) {
            vibratePattern(durationMs.coerceIn(5, 2000).toString())
        }

        @JavascriptInterface
        fun vibratePattern(csvDurationsMs: String) {
            val parts = csvDurationsMs.split(",")
                .mapNotNull { it.trim().toLongOrNull() }
                .filter { it >= 0L }
            if (parts.isEmpty()) return
            runCatching {
                val vibrator: Vibrator? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    val vm = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                    vm?.defaultVibrator
                } else {
                    @Suppress("DEPRECATION")
                    getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
                }
                if (vibrator == null || !vibrator.hasVibrator()) return@runCatching
                if (parts.size == 1) {
                    val ms = parts[0].coerceIn(5L, 2000L)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        vibrator.vibrate(
                            VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE)
                        )
                    } else {
                        @Suppress("DEPRECATION")
                        vibrator.vibrate(ms)
                    }
                } else {
                    // JS navigator.vibrate uses [vibrate, pause, vibrate, ...]; Android waveform starts with wait=0
                    val timings = LongArray(parts.size + 1)
                    timings[0] = 0L
                    for (i in parts.indices) {
                        timings[i + 1] = parts[i].coerceIn(0L, 2000L)
                    }
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        vibrator.vibrate(VibrationEffect.createWaveform(timings, -1))
                    } else {
                        @Suppress("DEPRECATION")
                        vibrator.vibrate(timings, -1)
                    }
                }
            }
        }

        @JavascriptInterface
        fun shareTextFile(filename: String, content: String) {
            runOnUiThread {
                shareTextFileInternal(filename, content)
            }
        }

        @JavascriptInterface
        fun shareBinaryFileBase64(filename: String, mime: String, base64Data: String) {
            val bytes = runCatching { Base64.decode(base64Data, Base64.DEFAULT) }.getOrNull() ?: return
            runOnUiThread {
                shareBinaryFileInternal(filename, mime.ifBlank { "application/octet-stream" }, bytes)
            }
        }

        @JavascriptInterface
        fun isScreenPinned(): Boolean = isScreenPinnedInternal()

        @JavascriptInterface
        fun isImmersiveModeEnabled(): Boolean = immersiveLockEnabled

        @JavascriptInterface
        fun setObservingActive(active: Boolean) {
            observingActive = active
        }

        @JavascriptInterface
        fun startScreenPinning(enableImmersive: Boolean) {
            runOnUiThread {
                if (isScreenPinnedInternal()) {
                    awaitingPinDialogResult = false
                    pinCheckJob?.cancel()
                    immersiveLockEnabled = enableImmersive
                    applyImmersiveAndKeepScreenOn(enableImmersive)
                    notifyScreenPinState(force = true)
                    evalJs("window.__onAndroidScreenPinAttemptResult && window.__onAndroidScreenPinAttemptResult(true)")
                    return@runOnUiThread
                }
                immersiveLockEnabled = enableImmersive
                awaitingPinDialogResult = true
                val result = runCatching {
                    startLockTask()
                }
                if (result.isFailure) {
                    awaitingPinDialogResult = false
                    immersiveLockEnabled = false
                    applyImmersiveAndKeepScreenOn(false)
                    val msg = JSONObject.quote(
                        result.exceptionOrNull()?.message ?: "画面固定を開始できませんでした"
                    )
                    evalJs("window.__onAndroidS5Error && window.__onAndroidS5Error($msg)")
                    evalJs("window.__onAndroidScreenPinAttemptResult && window.__onAndroidScreenPinAttemptResult(false)")
                    return@runOnUiThread
                }
                if (isScreenPinnedInternal()) {
                    awaitingPinDialogResult = false
                    pinCheckJob?.cancel()
                    notifyScreenPinState(force = true)
                    evalJs("window.__onAndroidScreenPinAttemptResult && window.__onAndroidScreenPinAttemptResult(true)")
                } else {
                    schedulePinVerification(focusGraceMs = 2500L)
                }
            }
        }

        @JavascriptInterface
        fun stopScreenPinning() {
            runOnUiThread {
                awaitingPinDialogResult = false
                pinCheckJob?.cancel()
                immersiveLockEnabled = false
                runCatching { stopLockTask() }
                applyImmersiveAndKeepScreenOn(false)
                notifyScreenPinState(force = true)
            }
        }

        @JavascriptInterface
        fun setImmersiveMode(enabled: Boolean) {
            runOnUiThread {
                immersiveLockEnabled = enabled
                applyImmersiveAndKeepScreenOn(enabled)
            }
        }

        @JavascriptInterface
        fun openScreenPinningSettings() {
            runOnUiThread {
                runCatching {
                    startActivity(Intent(Settings.ACTION_SECURITY_SETTINGS))
                }.onFailure {
                    runCatching { startActivity(Intent(Settings.ACTION_SETTINGS)) }
                }
            }
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (pendingSaveContent != null) {
            outState.putString("pendingSaveContent", pendingSaveContent)
        }
        if (pendingSaveBytes != null && (pendingSaveBytes?.size ?: 0) <= 512 * 1024) {
            outState.putByteArray("pendingSaveBytes", pendingSaveBytes)
        }
        outState.putString("pendingSaveMime", pendingSaveMime)
        if (pendingSaveFilename != null) {
            outState.putString("pendingSaveFilename", pendingSaveFilename)
        }
        if (::webView.isInitialized) {
            val wvBundle = Bundle()
            webView.saveState(wvBundle)
            outState.putBundle("webViewState", wvBundle)
        }
    }

    private fun resolveTreeDisplayName(treeUri: Uri): String {
        val docId = DocumentsContract.getTreeDocumentId(treeUri)
        val docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId)
        val queried = runCatching {
            contentResolver.query(
                docUri,
                arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME),
                null,
                null,
                null
            )?.use { c ->
                if (c.moveToFirst()) c.getString(0) else null
            }
        }.getOrNull()
        if (!queried.isNullOrBlank()) return queried
        return treeUri.lastPathSegment?.substringAfterLast(':')?.ifBlank { null } ?: "選択フォルダ"
    }

    private fun findChildDocumentUri(treeUri: Uri, parentDocId: String, displayName: String, dirOnly: Boolean): Uri? {
        val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId)
        val projection = arrayOf(
            DocumentsContract.Document.COLUMN_DOCUMENT_ID,
            DocumentsContract.Document.COLUMN_DISPLAY_NAME,
            DocumentsContract.Document.COLUMN_MIME_TYPE
        )
        return runCatching {
            contentResolver.query(childrenUri, projection, null, null, null)?.use { c ->
                while (c.moveToNext()) {
                    val docId = c.getString(0) ?: continue
                    val name = c.getString(1) ?: continue
                    val mimeType = c.getString(2) ?: ""
                    val isDir = mimeType == DocumentsContract.Document.MIME_TYPE_DIR
                    if (name == displayName && (!dirOnly || isDir)) {
                        return@use DocumentsContract.buildDocumentUriUsingTree(treeUri, docId)
                    }
                }
                null
            }
        }.getOrNull()
    }

    private fun resolveExportDirUri(
        treeUri: Uri,
        subfolder: String?,
        createSubfolder: Boolean
    ): Pair<Uri, String>? {
        var targetDirDocId = DocumentsContract.getTreeDocumentId(treeUri)
        var targetDirUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, targetDirDocId)
        val safeSub = subfolder?.trim()?.replace(Regex("[\\\\/:*?\"<>|]"), "_")?.takeIf { it.isNotEmpty() }
        if (safeSub != null) {
            val existingSubUri = findChildDocumentUri(treeUri, targetDirDocId, safeSub, dirOnly = true)
            val subUri = existingSubUri ?: if (createSubfolder) {
                DocumentsContract.createDocument(
                    contentResolver,
                    targetDirUri,
                    DocumentsContract.Document.MIME_TYPE_DIR,
                    safeSub
                ) ?: return null
            } else {
                return null
            }
            targetDirUri = subUri
            targetDirDocId = DocumentsContract.getDocumentId(subUri)
        }
        return targetDirUri to targetDirDocId
    }

    private fun readTextFileFromExportDirectoryInternal(filename: String, subfolder: String?): String {
        val res = JSONObject()
        val prefs = getSharedPreferences("s5_export_prefs", Context.MODE_PRIVATE)
        val uriStr = prefs.getString("export_tree_uri", null)
        if (uriStr.isNullOrBlank()) {
            return res.apply {
                put("ok", false)
                put("exists", false)
                put("error", "保存先フォルダが未設定です")
            }.toString()
        }
        return runCatching {
            val treeUri = Uri.parse(uriStr)
            val resolved = resolveExportDirUri(treeUri, subfolder, createSubfolder = false)
            if (resolved == null) {
                return@runCatching res.apply {
                    put("ok", true)
                    put("exists", false)
                }.toString()
            }
            val (_, targetDirDocId) = resolved
            val safeName = filename.replace(Regex("[\\\\/:*?\"<>|]"), "_").ifBlank { "export.dat" }
            val fileUri = findChildDocumentUri(treeUri, targetDirDocId, safeName, dirOnly = false)
            if (fileUri == null) {
                return@runCatching res.apply {
                    put("ok", true)
                    put("exists", false)
                }.toString()
            }
            var lastModified = 0L
            var fileSize = 0L
            runCatching {
                contentResolver.query(
                    fileUri,
                    arrayOf(
                        DocumentsContract.Document.COLUMN_LAST_MODIFIED,
                        DocumentsContract.Document.COLUMN_SIZE
                    ),
                    null,
                    null,
                    null
                )?.use { c ->
                    if (c.moveToFirst()) {
                        if (!c.isNull(0)) lastModified = c.getLong(0)
                        if (!c.isNull(1)) fileSize = c.getLong(1)
                    }
                }
            }
            val text = contentResolver.openInputStream(fileUri)?.bufferedReader(Charsets.UTF_8)?.use {
                it.readText()
            } ?: throw IllegalStateException("ファイルを読み込めませんでした")
            res.apply {
                put("ok", true)
                put("exists", true)
                put("text", text)
                put("lastModified", lastModified)
                put("size", fileSize)
            }.toString()
        }.getOrElse { err ->
            res.apply {
                put("ok", false)
                put("exists", false)
                put("error", err.message ?: "フォルダからの読込に失敗しました")
            }.toString()
        }
    }

    private fun listExportDirectoryFilesInternal(subfolder: String?): String {
        val res = JSONObject()
        val prefs = getSharedPreferences("s5_export_prefs", Context.MODE_PRIVATE)
        val uriStr = prefs.getString("export_tree_uri", null)
        if (uriStr.isNullOrBlank()) {
            return res.apply {
                put("ok", false)
                put("files", JSONArray())
                put("error", "保存先フォルダが未設定です")
            }.toString()
        }
        return runCatching {
            val treeUri = Uri.parse(uriStr)
            val resolved = resolveExportDirUri(treeUri, subfolder, createSubfolder = false)
                ?: return@runCatching res.apply {
                    put("ok", true)
                    put("files", JSONArray())
                }.toString()
            val (_, targetDirDocId) = resolved
            val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, targetDirDocId)
            val projection = arrayOf(
                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE,
                DocumentsContract.Document.COLUMN_SIZE,
                DocumentsContract.Document.COLUMN_LAST_MODIFIED
            )
            val arr = JSONArray()
            contentResolver.query(childrenUri, projection, null, null, null)?.use { c ->
                while (c.moveToNext()) {
                    val name = c.getString(0) ?: continue
                    val mimeType = c.getString(1) ?: ""
                    if (mimeType == DocumentsContract.Document.MIME_TYPE_DIR) continue
                    val size = if (!c.isNull(2)) c.getLong(2) else 0L
                    val lastMod = if (!c.isNull(3)) c.getLong(3) else 0L
                    arr.put(JSONObject().apply {
                        put("name", name)
                        put("mime", mimeType)
                        put("size", size)
                        put("lastModified", lastMod)
                    })
                }
            }
            res.apply {
                put("ok", true)
                put("files", arr)
            }.toString()
        }.getOrElse { err ->
            res.apply {
                put("ok", false)
                put("files", JSONArray())
                put("error", err.message ?: "一覧取得に失敗しました")
            }.toString()
        }
    }

    private fun saveFileToExportDirectoryInternal(
        filename: String,
        mime: String,
        base64Data: String,
        subfolder: String?
    ): String {
        val bytes = runCatching { Base64.decode(base64Data, Base64.DEFAULT) }.getOrNull()
            ?: return JSONObject().apply {
                put("ok", false)
                put("error", "ファイルデータの変換に失敗しました")
            }.toString()
        return saveBytesToExportDirectoryInternal(filename, mime, bytes, subfolder)
    }

    private fun saveBytesToExportDirectoryInternal(
        filename: String,
        mime: String,
        bytes: ByteArray,
        subfolder: String?
    ): String {
        val res = JSONObject()
        val prefs = getSharedPreferences("s5_export_prefs", Context.MODE_PRIVATE)
        val uriStr = prefs.getString("export_tree_uri", null)
        val rootName = prefs.getString("export_tree_name", null) ?: "選択フォルダ"
        if (uriStr.isNullOrBlank()) {
            return res.apply {
                put("ok", false)
                put("error", "保存先フォルダが未設定です")
            }.toString()
        }

        return synchronized(safWriteLock) {
            runCatching {
                val treeUri = Uri.parse(uriStr)
                val (targetDirUri, targetDirDocId) = resolveExportDirUri(
                    treeUri,
                    subfolder,
                    createSubfolder = true
                ) ?: throw IllegalStateException("サブフォルダ作成に失敗しました")

                val safeSub = subfolder?.trim()?.replace(Regex("[\\\\/:*?\"<>|]"), "_")?.takeIf { it.isNotEmpty() }
                val safeName = filename.replace(Regex("[\\\\/:*?\"<>|]"), "_").ifBlank { "export.dat" }
                val resolvedMime = mime.ifBlank { "application/octet-stream" }
                val existingUri = findChildDocumentUri(treeUri, targetDirDocId, safeName, dirOnly = false)
                var writtenUri: Uri? = null

                if (existingUri != null) {
                    val inPlaceOk = runCatching {
                        val pfd = contentResolver.openFileDescriptor(existingUri, "rwt")
                            ?: throw IllegalStateException("Cannot open rwt")
                        pfd.use { fd ->
                            FileOutputStream(fd.fileDescriptor).use { out ->
                                out.channel.truncate(0L)
                                out.write(bytes)
                                out.flush()
                            }
                        }
                        true
                    }.getOrDefault(false)
                    if (inPlaceOk) {
                        writtenUri = existingUri
                    } else {
                        runCatching { DocumentsContract.deleteDocument(contentResolver, existingUri) }
                    }
                }

                if (writtenUri == null) {
                    val outUri = DocumentsContract.createDocument(contentResolver, targetDirUri, resolvedMime, safeName)
                        ?: throw IllegalStateException("ファイル作成に失敗しました")
                    val stream = contentResolver.openOutputStream(outUri, "wt")
                        ?: contentResolver.openOutputStream(outUri)
                        ?: throw IllegalStateException("書き込みストリームを開けません")
                    stream.use { out ->
                        out.write(bytes)
                        out.flush()
                    }
                    writtenUri = outUri
                }

                val label = if (safeSub != null) "$rootName/$safeSub/$safeName" else "$rootName/$safeName"
                res.apply {
                    put("ok", true)
                    put("uri", writtenUri.toString())
                    put("pathLabel", label)
                }.toString()
            }.getOrElse { err ->
                res.apply {
                    put("ok", false)
                    put("error", err.message ?: "フォルダへの保存に失敗しました")
                }.toString()
            }
        }
    }

    private fun shareTextFileInternal(filename: String, content: String) {
        shareBinaryFileInternal(filename, "text/plain", content.toByteArray(Charsets.UTF_8))
    }

    private fun shareBinaryFileInternal(filename: String, mime: String, bytes: ByteArray) {
        runCatching {
            val safeName = filename.replace(Regex("[^a-zA-Z0-9._\\-\\u3000-\\u9FFF]"), "_")
            val outFile = File(cacheDir, safeName)
            outFile.writeBytes(bytes)
            val uri = FileProvider.getUriForFile(
                this@MainActivity,
                "${packageName}.fileprovider",
                outFile
            )
            val shareIntent = Intent(Intent.ACTION_SEND).apply {
                type = mime.ifBlank { "*/*" }
                putExtra(Intent.EXTRA_SUBJECT, filename)
                putExtra(Intent.EXTRA_STREAM, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            startActivity(Intent.createChooser(shareIntent, "測量データを保存・共有 ($filename)"))
        }
    }

    private fun savePhotosToPicturesInternal(photosJson: String, albumSubfolder: String): String {
        val res = JSONObject()
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            return res.apply {
                put("ok", false)
                put("needsDirectory", true)
                put("error", "Android 9以下では「指定フォルダへ保存」または「ZIP保存」をご利用ください")
            }.toString()
        }
        return runCatching {
            val arr = JSONArray(photosJson)
            val safeAlbum = albumSubfolder.trim()
                .replace(Regex("[\\\\/:*?\"<>|]"), "_")
                .takeIf { it.isNotEmpty() } ?: "S5FieldSurvey"
            val relPath = "${Environment.DIRECTORY_PICTURES}/S5FieldSurvey/$safeAlbum"
            var savedCount = 0
            for (i in 0 until arr.length()) {
                val item = arr.getJSONObject(i)
                val rawName = item.optString("name", "photo_${i + 1}.jpg")
                val safeName = rawName.replace(Regex("[\\\\/:*?\"<>|]"), "_").ifBlank { "photo_${i + 1}.jpg" }
                val b64 = item.optString("base64", "")
                if (b64.isBlank()) continue
                val bytes = Base64.decode(b64, Base64.DEFAULT)
                val values = ContentValues().apply {
                    put(MediaStore.Images.Media.DISPLAY_NAME, safeName)
                    put(MediaStore.Images.Media.MIME_TYPE, "image/jpeg")
                    put(MediaStore.Images.Media.RELATIVE_PATH, relPath)
                    put(MediaStore.Images.Media.IS_PENDING, 1)
                }
                val uri = contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values)
                    ?: throw IllegalStateException("アルバムへのファイル作成に失敗しました ($safeName)")
                try {
                    val out = contentResolver.openOutputStream(uri)
                        ?: throw IllegalStateException("アルバム書き込みに失敗しました ($safeName)")
                    out.use { stream ->
                        stream.write(bytes)
                        stream.flush()
                    }
                    val doneValues = ContentValues().apply {
                        put(MediaStore.Images.Media.IS_PENDING, 0)
                    }
                    contentResolver.update(uri, doneValues, null, null)
                    savedCount++
                } catch (e: Exception) {
                    runCatching { contentResolver.delete(uri, null, null) }
                    throw e
                }
            }
            res.apply {
                put("ok", true)
                put("savedCount", savedCount)
                put("pathLabel", relPath)
            }.toString()
        }.getOrElse { err ->
            res.apply {
                put("ok", false)
                put("error", err.message ?: "アルバム保存に失敗しました")
            }.toString()
        }
    }

    private fun shareMultipleFilesInternal(filesJson: String, title: String): String {
        val res = JSONObject()
        return runCatching {
            val arr = JSONArray(filesJson)
            val shareDir = File(cacheDir, "share_batch").apply {
                if (exists()) listFiles()?.forEach { runCatching { it.delete() } }
                mkdirs()
            }
            val uris = ArrayList<Uri>()
            for (i in 0 until arr.length()) {
                val item = arr.getJSONObject(i)
                val rawName = item.optString("name", "photo_${i + 1}.jpg")
                val safeName = rawName.replace(Regex("[^a-zA-Z0-9._\\-\\u3000-\\u9FFF]"), "_")
                    .ifBlank { "photo_${i + 1}.jpg" }
                val b64 = item.optString("base64", "")
                if (b64.isBlank()) continue
                val bytes = Base64.decode(b64, Base64.DEFAULT)
                var outFile = File(shareDir, safeName)
                if (outFile.exists()) {
                    outFile = File(shareDir, "${i + 1}_$safeName")
                }
                outFile.writeBytes(bytes)
                val uri = FileProvider.getUriForFile(
                    this@MainActivity,
                    "${packageName}.fileprovider",
                    outFile
                )
                uris.add(uri)
            }
            if (uris.isEmpty()) {
                throw IllegalStateException("共有する写真データがありません")
            }
            runOnUiThread {
                val intent = if (uris.size == 1) {
                    Intent(Intent.ACTION_SEND).apply {
                        type = "image/jpeg"
                        putExtra(Intent.EXTRA_STREAM, uris[0])
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                } else {
                    Intent(Intent.ACTION_SEND_MULTIPLE).apply {
                        type = "image/jpeg"
                        putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris)
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                }
                intent.putExtra(Intent.EXTRA_SUBJECT, title)
                startActivity(Intent.createChooser(intent, title.ifBlank { "現場写真を共有" }))
            }
            res.apply {
                put("ok", true)
                put("count", uris.size)
            }.toString()
        }.getOrElse { err ->
            res.apply {
                put("ok", false)
                put("error", err.message ?: "共有メニューを開けませんでした")
            }.toString()
        }
    }

    private fun requestSpeechAudioFocus() {
        runCatching {
            val am = getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return@runCatching
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val req = ttsAudioFocusRequest ?: AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                    .setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build()
                    )
                    .setAcceptsDelayedFocusGain(false)
                    .build().also { ttsAudioFocusRequest = it }
                am.requestAudioFocus(req)
            } else {
                @Suppress("DEPRECATION")
                am.requestAudioFocus(null, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
            }
        }
    }

    private fun abandonSpeechAudioFocus() {
        runCatching {
            val am = getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return@runCatching
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ttsAudioFocusRequest?.let { am.abandonAudioFocusRequest(it) }
            } else {
                @Suppress("DEPRECATION")
                am.abandonAudioFocus(null)
            }
        }
    }

    private fun releaseTtsEnhancer() {
        val le = ttsLoudnessEnhancer
        ttsLoudnessEnhancer = null
        runCatching {
            le?.enabled = false
            le?.release()
        }
    }

    private fun boostWavPcmGain(file: File, boostGain: Float) {
        if (boostGain <= 1.05f) return
        runCatching {
            val bytes = file.readBytes()
            if (bytes.size <= 44) return@runCatching
            val headerStr = String(bytes, 0, 4, Charsets.US_ASCII)
            val waveStr = String(bytes, 8, 4, Charsets.US_ASCII)
            if (headerStr != "RIFF" || waveStr != "WAVE") return@runCatching

            var pos = 12
            var bitsPerSample = 16
            var dataOffset = -1
            var dataLength = 0
            while (pos + 8 <= bytes.size) {
                val chunkId = String(bytes, pos, 4, Charsets.US_ASCII)
                val chunkSize = ByteBuffer.wrap(bytes, pos + 4, 4).order(ByteOrder.LITTLE_ENDIAN).int
                val bodyStart = pos + 8
                if (chunkSize < 0 || bodyStart + chunkSize > bytes.size) break
                if (chunkId == "fmt " && chunkSize >= 16) {
                    bitsPerSample = ByteBuffer.wrap(bytes, bodyStart + 14, 2)
                        .order(ByteOrder.LITTLE_ENDIAN).short.toInt()
                } else if (chunkId == "data") {
                    dataOffset = bodyStart
                    dataLength = chunkSize
                    break
                }
                pos = bodyStart + chunkSize + (chunkSize and 1)
            }
            if (bitsPerSample != 16 || dataOffset < 0 || dataLength < 2) return@runCatching

            val end = minOf(bytes.size, dataOffset + dataLength) and 1.inv()
            val sampleCount = (end - dataOffset) / 2
            val bb = ByteBuffer.wrap(bytes, dataOffset, sampleCount * 2).order(ByteOrder.LITTLE_ENDIAN)
            for (i in 0 until sampleCount) {
                val raw = bb.getShort(i * 2).toFloat() / 32768f
                val driven = raw * boostGain
                // Smooth soft-knee limiter so outdoor voices stay punchy without harsh clipping
                val limited = if (kotlin.math.abs(driven) <= 0.72f) {
                    driven
                } else {
                    val sign = if (driven >= 0f) 1f else -1f
                    sign * (0.72f + 0.27f * tanh(((kotlin.math.abs(driven) - 0.72f) / 0.27f).toDouble()).toFloat())
                }
                val outSample = (limited * 32767f).toInt().coerceIn(-32768, 32767).toShort()
                bb.putShort(i * 2, outSample)
            }
            file.writeBytes(bytes)
        }
    }

    private fun stopTtsPlayback(stopTtsEngine: Boolean = true) {
        activeTtsUtteranceId = null
        ttsWatchdogJobs.values.forEach { it.cancel() }
        ttsWatchdogJobs.clear()
        pendingSynthRequests.values.forEach { runCatching { it.file.delete() } }
        pendingSynthRequests.clear()
        if (stopTtsEngine && tts?.isSpeaking == true) {
            runCatching { tts?.stop() }
        }
        releaseTtsEnhancer()
        val mp = ttsMediaPlayer
        ttsMediaPlayer = null
        runCatching {
            if (mp != null) {
                if (mp.isPlaying) mp.stop()
                mp.reset()
                mp.release()
            }
        }
        val tmp = ttsTempFile
        ttsTempFile = null
        runCatching { tmp?.delete() }
        abandonSpeechAudioFocus()
    }

    private fun isDeviceAudioMuted(): Boolean {
        val am = getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return false
        val mediaMuted = am.getStreamVolume(AudioManager.STREAM_MUSIC) <= 0 ||
            (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M &&
                runCatching { am.isStreamMute(AudioManager.STREAM_MUSIC) }.getOrDefault(false))
        val ringerMuted = am.ringerMode == AudioManager.RINGER_MODE_SILENT ||
            am.ringerMode == AudioManager.RINGER_MODE_VIBRATE
        return mediaMuted || ringerMuted
    }

    private fun registerAudioMuteReceiver() {
        if (audioMuteReceiver != null) return
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                if (isDeviceAudioMuted()) {
                    runOnUiThread {
                        stopTtsPlayback(stopTtsEngine = true)
                    }
                }
            }
        }
        val filter = IntentFilter().apply {
            addAction(AudioManager.RINGER_MODE_CHANGED_ACTION)
            addAction("android.media.VOLUME_CHANGED_ACTION")
        }
        runCatching {
            ContextCompat.registerReceiver(this, receiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
            audioMuteReceiver = receiver
        }
    }

    private fun speakViaTtsDirect(
        engine: TextToSpeech,
        text: String,
        gain: Float,
        pitch: Float,
        rate: Float,
        utteranceId: String
    ) {
        if (isDeviceAudioMuted() || gain <= 0.001f) {
            stopTtsPlayback(stopTtsEngine = true)
            return
        }
        requestSpeechAudioFocus()
        engine.setPitch(pitch)
        engine.setSpeechRate(rate)
        val params = Bundle().apply {
            putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, gain.coerceIn(0f, 1f))
            putInt(TextToSpeech.Engine.KEY_PARAM_STREAM, AudioManager.STREAM_MUSIC)
        }
        engine.speak(text, TextToSpeech.QUEUE_FLUSH, params, utteranceId)
    }

    private fun handleSynthError(utteranceId: String?) {
        if (utteranceId == null) return
        ttsWatchdogJobs.remove(utteranceId)?.cancel()
        val req = pendingSynthRequests.remove(utteranceId) ?: return
        runCatching { req.file.delete() }
        runOnUiThread {
            if (activeTtsUtteranceId != utteranceId) return@runOnUiThread
            val engine = tts ?: return@runOnUiThread
            speakViaTtsDirect(engine, req.text, req.gain, req.pitch, req.rate, "${utteranceId}_fb")
        }
    }

    private fun playSynthesizedTtsFile(utteranceId: String, req: TtsSynthRequest) {
        ttsWatchdogJobs.remove(utteranceId)?.cancel()
        if (isDeviceAudioMuted() || req.gain <= 0.001f) {
            runCatching { req.file.delete() }
            stopTtsPlayback(stopTtsEngine = true)
            return
        }
        if (!req.file.exists() || req.file.length() <= 44L) {
            handleSynthError(utteranceId)
            return
        }
        val ok = runCatching {
            // Boost PCM speech headroom so outdoor field guidance matches loud navigation volume
            val pcmBoost = 1.0f + 1.65f * req.gain.coerceIn(0f, 1f)
            boostWavPcmGain(req.file, pcmBoost)
            requestSpeechAudioFocus()
            releaseTtsEnhancer()
            val mp = MediaPlayer()
            ttsMediaPlayer = mp
            ttsTempFile = req.file
            mp.setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build()
            )
            mp.setDataSource(req.file.absolutePath)
            val playerVol = req.gain.coerceIn(0f, 1f)
            mp.setVolume(playerVol, playerVol)
            mp.setOnCompletionListener { player ->
                if (ttsMediaPlayer === player) {
                    ttsMediaPlayer = null
                    releaseTtsEnhancer()
                    abandonSpeechAudioFocus()
                }
                runCatching { player.release() }
                if (ttsTempFile == req.file) {
                    ttsTempFile = null
                }
                runCatching { req.file.delete() }
            }
            mp.setOnErrorListener { player, _, _ ->
                if (ttsMediaPlayer === player) {
                    ttsMediaPlayer = null
                    releaseTtsEnhancer()
                    abandonSpeechAudioFocus()
                }
                runCatching { player.release() }
                if (ttsTempFile == req.file) {
                    ttsTempFile = null
                }
                runCatching { req.file.delete() }
                true
            }
            mp.prepare()
            if (isDeviceAudioMuted()) {
                runCatching { mp.release() }
                if (ttsMediaPlayer === mp) ttsMediaPlayer = null
                runCatching { req.file.delete() }
                abandonSpeechAudioFocus()
                return
            }
            if (playerVol > 0.001f) {
                runCatching {
                    val enhancer = LoudnessEnhancer(mp.audioSessionId)
                    enhancer.setTargetGain((850f * playerVol).toInt().coerceIn(0, 1000))
                    enhancer.enabled = true
                    ttsLoudnessEnhancer = enhancer
                }
            }
            mp.start()
        }.isSuccess
        if (!ok) {
            runCatching { req.file.delete() }
            val engine = tts
            if (engine != null && activeTtsUtteranceId == utteranceId) {
                speakViaTtsDirect(engine, req.text, req.gain, req.pitch, req.rate, "${utteranceId}_fb2")
            }
        }
    }

    private fun speakInternal(
        text: String,
        gender: String,
        volume: Float,
        rate: Float,
        pitch: Float,
        voiceName: String
    ) {
        runCatching {
            val clampedVol = volume.coerceIn(0f, 1f)
            stopTtsPlayback(stopTtsEngine = true)
            if (isDeviceAudioMuted() || clampedVol <= 0.001f || text.isBlank()) return@runCatching
            val engine = tts ?: return@runCatching
            val allVoices = runCatching { engine.voices }.getOrNull()
            if (allVoices != null) {
                if (voiceName.isNotBlank() && voiceName != "auto") {
                    val exact = allVoices.firstOrNull { it.name == voiceName }
                    if (exact != null) {
                        runCatching { engine.voice = exact }
                    }
                } else {
                    // Always prefer offline local Japanese voices first so field use without network never fails
                    val jaVoices = allVoices
                        .filter { it.locale?.language?.equals("ja", ignoreCase = true) == true }
                        .sortedBy { it.isNetworkConnectionRequired }
                    val picked = if (gender == "male") {
                        jaVoices.firstOrNull {
                            Regex("jad|male|man|otoya|ichiro|keita", RegexOption.IGNORE_CASE)
                                .containsMatchIn(it.name)
                        }
                    } else {
                        jaVoices.firstOrNull {
                            Regex("jac|female|woman|kyoko|haruka|nanami", RegexOption.IGNORE_CASE)
                                .containsMatchIn(it.name)
                        }
                    } ?: jaVoices.firstOrNull() ?: defaultJaVoice
                    if (picked != null) {
                        runCatching { engine.voice = picked }
                    }
                }
            }

            // Linear volume (no pow attenuation) + WAV PCM/LoudnessEnhancer boost at all volumes
            val targetGain = clampedVol.coerceIn(0f, 1f)
            val safePitch = pitch.coerceIn(0.5f, 2.0f)
            val safeRate = rate.coerceIn(0.5f, 1.8f)
            engine.setPitch(safePitch)
            engine.setSpeechRate(safeRate)

            val uttId = "s5_tts_${ttsSynthIdCounter.incrementAndGet()}"
            activeTtsUtteranceId = uttId

            val outFile = File(cacheDir, "$uttId.wav")
            pendingSynthRequests[uttId] = TtsSynthRequest(
                file = outFile,
                gain = targetGain,
                text = text,
                pitch = safePitch,
                rate = safeRate
            )
            val synthRes = engine.synthesizeToFile(text, Bundle(), outFile, uttId)
            if (synthRes != TextToSpeech.SUCCESS) {
                pendingSynthRequests.remove(uttId)
                runCatching { outFile.delete() }
                speakViaTtsDirect(engine, text, targetGain, safePitch, safeRate, "${uttId}_fb")
            } else {
                // Generous 3s watchdog for slower cold-start OEM TTS synth before falling back to direct speak
                ttsWatchdogJobs[uttId] = lifecycleScope.launch {
                    delay(3000L)
                    ttsWatchdogJobs.remove(uttId)
                    if (pendingSynthRequests.containsKey(uttId) && activeTtsUtteranceId == uttId) {
                        handleSynthError(uttId)
                    }
                }
            }
        }
    }

    override fun onInit(status: Int) {
        ttsInitStatus = status
        if (status == TextToSpeech.SUCCESS) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                runCatching {
                    tts?.setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build()
                    )
                }
            }
            tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(utteranceId: String?) {}
                override fun onDone(utteranceId: String?) {
                    if (utteranceId == null) return
                    ttsWatchdogJobs.remove(utteranceId)?.cancel()
                    val req = pendingSynthRequests.remove(utteranceId)
                    if (req == null) {
                        runOnUiThread {
                            if (ttsMediaPlayer == null) {
                                abandonSpeechAudioFocus()
                            }
                        }
                        return
                    }
                    runOnUiThread {
                        if (activeTtsUtteranceId != utteranceId) {
                            runCatching { req.file.delete() }
                            return@runOnUiThread
                        }
                        playSynthesizedTtsFile(utteranceId, req)
                    }
                }
                @Deprecated("Deprecated in Java")
                override fun onError(utteranceId: String?) {
                    handleSynthError(utteranceId)
                }
                override fun onError(utteranceId: String?, errorCode: Int) {
                    handleSynthError(utteranceId)
                }
            })
            val resJapan = tts?.setLanguage(Locale.JAPAN) ?: TextToSpeech.LANG_NOT_SUPPORTED
            var ok = resJapan != TextToSpeech.LANG_MISSING_DATA && resJapan != TextToSpeech.LANG_NOT_SUPPORTED
            if (!ok) {
                val resJa = tts?.setLanguage(Locale.JAPANESE) ?: TextToSpeech.LANG_NOT_SUPPORTED
                ok = resJa != TextToSpeech.LANG_MISSING_DATA && resJa != TextToSpeech.LANG_NOT_SUPPORTED
            }
            if (!ok && !triedGoogleTtsFallback && tts?.defaultEngine != "com.google.android.tts") {
                triedGoogleTtsFallback = true
                runCatching { tts?.shutdown() }
                tts = TextToSpeech(this, this, "com.google.android.tts")
                return
            }
            if (!ok) {
                val fallback = tts?.setLanguage(Locale.getDefault()) ?: TextToSpeech.LANG_NOT_SUPPORTED
                ok = fallback != TextToSpeech.LANG_MISSING_DATA && fallback != TextToSpeech.LANG_NOT_SUPPORTED
            }
            if (ok) {
                val localJa = runCatching {
                    tts?.voices?.firstOrNull {
                        it.locale?.language?.equals("ja", ignoreCase = true) == true &&
                            !it.isNetworkConnectionRequired
                    }
                }.getOrNull()
                defaultJaVoice = localJa ?: runCatching { tts?.defaultVoice ?: tts?.voice }.getOrNull()
            }
            ttsReady = ok
            val pending = pendingTtsText
            pendingTtsText = null
            if (ok && !pending.isNullOrBlank()) {
                speakInternal(
                    pending,
                    pendingTtsGender,
                    pendingTtsVolume,
                    pendingTtsRate,
                    pendingTtsPitch,
                    pendingTtsVoiceName
                )
            }
        } else {
            if (!triedGoogleTtsFallback) {
                triedGoogleTtsFallback = true
                runCatching { tts?.shutdown() }
                tts = TextToSpeech(this, this, "com.google.android.tts")
                return
            }
            ttsReady = false
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        audioMuteReceiver?.let { receiver ->
            runCatching { unregisterReceiver(receiver) }
        }
        audioMuteReceiver = null
        stopTtsPlayback()
        runCatching {
            tts?.shutdown()
        }
        tts = null
        ttsReady = false
        btTransport.stopDiscovery()
        ftEventCollectorJob?.cancel()
        releaseTsWakeLock()
        lifecycleScope.launch {
            runCatching { ftConnectTransport.close() }
            runCatching { btTransport.close() }
            runCatching { bleTransport.close() }
        }
    }
}
