package com.steriolith.scanner.ui

import android.graphics.Bitmap
import android.graphics.Matrix
import android.graphics.SurfaceTexture
import android.hardware.camera2.CameraManager
import android.view.Surface
import android.view.TextureView
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Collections
import androidx.compose.material.icons.filled.FlashOff
import androidx.compose.material.icons.filled.FlashOn
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.LockOpen
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import com.steriolith.scanner.camera.CameraStreamMode
import com.steriolith.scanner.camera.DualCameraProfile
import com.steriolith.scanner.camera.DualCameraSessionController
import com.steriolith.scanner.camera.StereoRawPair
import com.steriolith.scanner.camera.YuvConverter
import com.steriolith.scanner.export.ScanSessionData
import com.steriolith.scanner.ui.theme.SteriolithColors
import com.steriolith.scanner.ui.theme.TelemetryTextStyles
import com.steriolith.stereo.NativeMeshResult
import com.steriolith.stereo.StereoNativeBridge
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

@Composable
fun CaptureStudioScreen(
    profile: DualCameraProfile,
    lastThumbBitmap: Bitmap?,
    savedScanCount: Int,
    onOpenCalibration: () -> Unit,
    onOpenGallery: () -> Unit,
    onScanCaptured: (ScanSessionData, NativeMeshResult) -> Unit
) {
    val context = LocalContext.current
    val haptic = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()

    var viewfinderMode by remember { mutableStateOf(ViewfinderMode.RGB) }
    var convergencePx by remember { mutableFloatStateOf(0f) }
    var torchOn by remember { mutableStateOf(false) }
    var afAeLocked by remember { mutableStateOf(false) }
    var focusTapNorm by remember { mutableStateOf<Offset?>(null) }

    var workingDistanceM by remember { mutableFloatStateOf(0f) }
    var syncDeltaMs by remember { mutableFloatStateOf(0f) }
    var streamStatusText by remember {
        mutableStateOf("Initializing sensors ${profile.mainSensor.physicalId}+${profile.ultraSensor.physicalId}...")
    }
    var activeStreamMode by remember { mutableStateOf(CameraStreamMode.DUAL_PHYSICAL_WITH_PREVIEW) }
    var cameraError by remember { mutableStateOf<String?>(null) }

    var processedPreviewBitmap by remember { mutableStateOf<Bitmap?>(null) }
    var isCapturing by remember { mutableStateOf(false) }
    var flashTrigger by remember { mutableStateOf(false) }

    val flashAlpha by animateFloatAsState(
        targetValue = if (flashTrigger) 0.55f else 0f,
        animationSpec = tween(durationMillis = 150),
        label = "chromaticFlash"
    )

    val modeRef = rememberUpdatedState(viewfinderMode)
    val convergenceRef = rememberUpdatedState(convergencePx.toInt())
    val streamModeRef = rememberUpdatedState(activeStreamMode)

    // Initialize native C++ stereo rectifier handle for this camera profile
    val nativeHandle = remember(profile) {
        StereoNativeBridge.nativeInitRectifier(
            kUltra = profile.ultraSensor.scaledIntrinsics,
            dUltra = profile.ultraSensor.distortion,
            kMain = profile.mainSensor.scaledIntrinsics,
            dMain = profile.mainSensor.distortion,
            qUltra = profile.ultraSensor.poseRotationQuat,
            tUltra = profile.ultraSensor.poseTranslationM,
            qMain = profile.mainSensor.poseRotationQuat,
            tMain = profile.mainSensor.poseTranslationM,
            width = profile.captureWidth,
            height = profile.captureHeight
        )
    }

    val isProcessingLive = remember { AtomicBoolean(false) }
    var controllerRef by remember { mutableStateOf<DualCameraSessionController?>(null) }

    // Reusable working buffers for live stereo preview
    val pixelCount = profile.captureWidth * profile.captureHeight
    val liveLeftRect = remember(profile) { ByteArray(pixelCount * 4) }
    val liveRightRect = remember(profile) { ByteArray(pixelCount * 4) }
    val liveDepthMm16 = remember(profile) { ShortArray(pixelCount) }
    val liveConfidence = remember(profile) { ByteArray(pixelCount) }

    fun handleLivePair(pair: StereoRawPair) {
        if (nativeHandle == 0L || isCapturing) return
        if (!isProcessingLive.compareAndSet(false, true)) return

        scope.launch(Dispatchers.Default) {
            try {
                val mode = modeRef.value
                val conv = convergenceRef.value
                val dist = StereoNativeBridge.nativeProcessStereoFrame(
                    handle = nativeHandle,
                    rawUltraRgba = pair.ultraRgba,
                    rawMainRgba = pair.mainRgba,
                    outLeftRectRgba = liveLeftRect,
                    outRightRectRgba = liveRightRect,
                    outDepthMm16 = liveDepthMm16,
                    outConfidence = liveConfidence,
                    width = pair.width,
                    height = pair.height,
                    wlsWeight = 0.45f
                )

                val bmp: Bitmap? = when {
                    mode == ViewfinderMode.DEPTH -> StereoShaderCompositor.composeDepthHeatmapBitmap(
                        depthMm16 = liveDepthMm16,
                        confidence = liveConfidence,
                        width = pair.width,
                        height = pair.height,
                        farClipM = 2.0f,
                        rotationDegrees = profile.sensorOrientation
                    )

                    mode == ViewfinderMode.ANAGLYPH -> StereoShaderCompositor.composeAnaglyphBitmap(
                        leftRgba = liveLeftRect,
                        rightRgba = liveRightRect,
                        width = pair.width,
                        height = pair.height,
                        convergencePx = conv,
                        rotationDegrees = profile.sensorOrientation
                    )

                    mode == ViewfinderMode.SBS -> StereoShaderCompositor.composeSbsBitmap(
                        leftRgba = liveLeftRect,
                        rightRgba = liveRightRect,
                        width = pair.width,
                        height = pair.height,
                        convergencePx = conv,
                        rotationDegrees = profile.sensorOrientation
                    )

                    streamModeRef.value == CameraStreamMode.DUAL_PHYSICAL_HEADLESS -> {
                        YuvConverter.rgbaToBitmap(
                            rgba = pair.mainRgba,
                            width = pair.width,
                            height = pair.height,
                            rotationDegrees = profile.sensorOrientation
                        )
                    }

                    else -> null
                }

                withContext(Dispatchers.Main) {
                    workingDistanceM = dist
                    syncDeltaMs = pair.syncDeltaMs
                    val old = processedPreviewBitmap
                    processedPreviewBitmap = bmp
                    if (old != null && old !== bmp && !old.isRecycled) {
                        old.recycle()
                    }
                }
            } finally {
                isProcessingLive.set(false)
            }
        }
    }

    fun handleShutterCapture(pair: StereoRawPair) {
        if (nativeHandle == 0L) return
        scope.launch(Dispatchers.Default) {
            try {
                val capLeft = ByteArray(pixelCount * 4)
                val capRight = ByteArray(pixelCount * 4)
                val capDepth = ShortArray(pixelCount)
                val capConf = ByteArray(pixelCount)

                StereoNativeBridge.nativeProcessStereoFrame(
                    handle = nativeHandle,
                    rawUltraRgba = pair.ultraRgba,
                    rawMainRgba = pair.mainRgba,
                    outLeftRectRgba = capLeft,
                    outRightRectRgba = capRight,
                    outDepthMm16 = capDepth,
                    outConfidence = capConf,
                    width = pair.width,
                    height = pair.height,
                    wlsWeight = 0.55f
                )

                val calib = StereoNativeBridge.nativeGetRectifiedCalibration(nativeHandle)
                val fRect = calib.getOrElse(0) { 620f }
                val cxRect = calib.getOrElse(1) { pair.width * 0.5f }
                val cyRect = calib.getOrElse(2) { pair.height * 0.5f }
                val baselineM = calib.getOrElse(3) { profile.baselineMeters }

                val mesh = StereoNativeBridge.nativeBuildMesh(
                    depthMm16 = capDepth,
                    albedoRgba = capRight,
                    width = pair.width,
                    height = pair.height,
                    fRect = fRect,
                    cxRect = cxRect,
                    cyRect = cyRect,
                    farClipM = 2.0f,
                    tauEdgeM = 0.05f,
                    wlsWeight = 0.55f,
                    watertightCap = false
                )

                val nowMs = System.currentTimeMillis()
                val stamp = SimpleDateFormat("HH:mm:ss", Locale.US).format(Date(nowMs))
                val sessionData = ScanSessionData(
                    id = UUID.randomUUID().toString(),
                    title = "Scan $stamp",
                    timestamp = nowMs,
                    width = pair.width,
                    height = pair.height,
                    sensorOrientation = profile.sensorOrientation,
                    fRect = fRect,
                    cxRect = cxRect,
                    cyRect = cyRect,
                    baselineMeters = baselineM,
                    leftRectRgba = capLeft,
                    rightRectRgba = capRight,
                    depthMm16 = capDepth,
                    confidence = capConf
                )

                withContext(Dispatchers.Main) {
                    isCapturing = false
                    onScanCaptured(sessionData, mesh)
                }
            } catch (e: Exception) {
                withContext(Dispatchers.Main) {
                    isCapturing = false
                    cameraError = "Stereo capture failed: ${e.message}"
                }
            }
        }
    }

    val controller = remember(profile) {
        val cm = context.getSystemService(CameraManager::class.java)
        DualCameraSessionController(
            cameraManager = cm,
            profile = profile,
            onLiveStereoPair = { pair -> handleLivePair(pair) },
            onCapturedPair = { pair -> handleShutterCapture(pair) },
            onSessionStatus = { mode, msg ->
                scope.launch(Dispatchers.Main) {
                    activeStreamMode = mode
                    streamStatusText = msg
                    cameraError = null
                }
            },
            onError = { err ->
                scope.launch(Dispatchers.Main) {
                    cameraError = err
                }
            }
        ).also { controllerRef = it }
    }

    DisposableEffect(profile) {
        onDispose {
            controller.release()
            if (nativeHandle != 0L) {
                StereoNativeBridge.nativeReleaseRectifier(nativeHandle)
            }
            processedPreviewBitmap?.let { if (!it.isRecycled) it.recycle() }
        }
    }

    val distanceInRange = workingDistanceM in 0.30f..2.00f
    val distanceColor = when {
        workingDistanceM <= 0.05f -> SteriolithColors.MutedSlate
        distanceInRange -> SteriolithColors.LaserEmerald
        else -> SteriolithColors.ParallaxCoral
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(SteriolithColors.ObsidianCanvas)
            .systemBarsPadding()
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            // Top Telemetry Strip
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(SteriolithColors.AnodizedSlate.copy(alpha = 0.92f))
                    .border(width = 0.5.dp, color = SteriolithColors.SurfaceBorderHairline)
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .clickable { onOpenCalibration() }
                        .padding(horizontal = 4.dp, vertical = 2.dp)
                ) {
                    Box(
                        modifier = Modifier
                            .size(8.dp)
                            .clip(CircleShape)
                            .background(
                                if (profile.isHardwareCalibratedSync || syncDeltaMs <= 6f)
                                    SteriolithColors.LaserEmerald
                                else
                                    Color(0xFFF59E0B)
                            )
                    )
                    Column {
                        Text(
                            text = String.format(Locale.US, "B: %.1fmm", profile.baselineMeters * 1000f),
                            style = TelemetryTextStyles.BaselineReadout,
                            color = SteriolithColors.TechnicalWhite
                        )
                        Text(
                            text = "ID ${profile.mainSensor.physicalId}+${profile.ultraSensor.physicalId} · Δ${String.format(Locale.US, "%.1f", syncDeltaMs)}ms",
                            style = TelemetryTextStyles.MeshCounter,
                            color = SteriolithColors.MutedSlate
                        )
                    }
                }

                // Live Center Working Distance Readout
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(
                        text = if (workingDistanceM > 0.05f) {
                            String.format(Locale.US, "%.2f m", workingDistanceM)
                        } else {
                            "--.-- m"
                        },
                        style = TelemetryTextStyles.WorkingDistance,
                        color = distanceColor
                    )
                    Text(
                        text = if (distanceInRange) "OPTIMAL 0.3–2.0m" else "RANGE 0.3–2.0m",
                        fontSize = 10.sp,
                        letterSpacing = 0.6.sp,
                        color = SteriolithColors.MutedSlate
                    )
                }

                IconButton(
                    onClick = onOpenCalibration,
                    modifier = Modifier.size(36.dp)
                ) {
                    Icon(
                        imageVector = Icons.Default.Tune,
                        contentDescription = "Calibration",
                        tint = SteriolithColors.StereoCyan
                    )
                }
            }

            // Live Dual-Sensor Viewfinder Canvas
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .background(Color.Black)
                    .pointerInput(Unit) {
                        detectTapGestures { offset ->
                            val nx = (offset.x / size.width.coerceAtLeast(1)).coerceIn(0f, 1f)
                            val ny = (offset.y / size.height.coerceAtLeast(1)).coerceIn(0f, 1f)
                            focusTapNorm = Offset(nx, ny)
                            afAeLocked = true
                            haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                            controller.tapToLockFocusAndExposure(nx, ny)
                        }
                    }
            ) {
                // Hardware Camera2 Preview TextureView
                AndroidView(
                    modifier = Modifier.fillMaxSize(),
                    factory = { ctx ->
                        TextureView(ctx).apply {
                            surfaceTextureListener = object : TextureView.SurfaceTextureListener {
                                override fun onSurfaceTextureAvailable(st: SurfaceTexture, w: Int, h: Int) {
                                    st.setDefaultBufferSize(profile.captureWidth, profile.captureHeight)
                                    configureTextureTransform(this@apply, w, h, profile.captureWidth, profile.captureHeight)
                                    controller.openSession(Surface(st))
                                }

                                override fun onSurfaceTextureSizeChanged(st: SurfaceTexture, w: Int, h: Int) {
                                    configureTextureTransform(this@apply, w, h, profile.captureWidth, profile.captureHeight)
                                }

                                override fun onSurfaceTextureDestroyed(st: SurfaceTexture): Boolean {
                                    return true
                                }

                                override fun onSurfaceTextureUpdated(st: SurfaceTexture) {}
                            }
                        }
                    }
                )

                // Live Native Stereo Overlay (Depth Heatmap, Anaglyph, SBS, or Headless Direct RGB)
                val bmp = processedPreviewBitmap
                if (bmp != null && !bmp.isRecycled &&
                    (viewfinderMode != ViewfinderMode.RGB || activeStreamMode == CameraStreamMode.DUAL_PHYSICAL_HEADLESS)
                ) {
                    Image(
                        bitmap = bmp.asImageBitmap(),
                        contentDescription = "Stereo Live View",
                        contentScale = if (viewfinderMode == ViewfinderMode.SBS) ContentScale.Fit else ContentScale.Crop,
                        modifier = Modifier
                            .fillMaxSize()
                            .background(Color.Black)
                    )
                }

                // Precision Center Distance Reticle + Tap Focus Box
                Canvas(modifier = Modifier.fillMaxSize()) {
                    val cx = size.width * 0.5f
                    val cy = size.height * 0.5f
                    val arm = 18.dp.toPx()
                    val gap = 6.dp.toPx()
                    drawLine(distanceColor.copy(alpha = 0.85f), Offset(cx - arm, cy), Offset(cx - gap, cy), strokeWidth = 1.6.dp.toPx())
                    drawLine(distanceColor.copy(alpha = 0.85f), Offset(cx + gap, cy), Offset(cx + arm, cy), strokeWidth = 1.6.dp.toPx())
                    drawLine(distanceColor.copy(alpha = 0.85f), Offset(cx, cy - arm), Offset(cx, cy - gap), strokeWidth = 1.6.dp.toPx())
                    drawLine(distanceColor.copy(alpha = 0.85f), Offset(cx, cy + gap), Offset(cx, cy + arm), strokeWidth = 1.6.dp.toPx())

                    focusTapNorm?.let { norm ->
                        val fx = norm.x * size.width
                        val fy = norm.y * size.height
                        val r = 28.dp.toPx()
                        drawCircle(
                            color = SteriolithColors.StereoCyan,
                            radius = r,
                            center = Offset(fx, fy),
                            style = Stroke(width = 1.8.dp.toPx())
                        )
                    }
                }

                // Stream Mode & AF/AE Status Chip (top-left inside viewfinder)
                Row(
                    modifier = Modifier
                        .align(Alignment.TopStart)
                        .padding(10.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Text(
                        text = streamStatusText,
                        style = TelemetryTextStyles.MeshCounter,
                        color = SteriolithColors.TechnicalWhite,
                        modifier = Modifier
                            .clip(RoundedCornerShape(6.dp))
                            .background(SteriolithColors.ObsidianCanvas.copy(alpha = 0.72f))
                            .border(0.5.dp, SteriolithColors.SurfaceBorderHairline, RoundedCornerShape(6.dp))
                            .padding(horizontal = 8.dp, vertical = 4.dp)
                    )
                    if (afAeLocked) {
                        Text(
                            text = "AF/AE LOCKED",
                            style = TelemetryTextStyles.MeshCounter,
                            color = SteriolithColors.StereoCyan,
                            modifier = Modifier
                                .clip(RoundedCornerShape(6.dp))
                                .background(SteriolithColors.ObsidianCanvas.copy(alpha = 0.82f))
                                .border(0.5.dp, SteriolithColors.StereoCyan, RoundedCornerShape(6.dp))
                                .clickable {
                                    afAeLocked = false
                                    focusTapNorm = null
                                    controller.unlockAfAe()
                                }
                                .padding(horizontal = 8.dp, vertical = 4.dp)
                        )
                    }
                }

                // Error banner if hardware error occurs
                cameraError?.let { err ->
                    Text(
                        text = err,
                        color = SteriolithColors.TechnicalWhite,
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier
                            .align(Alignment.Center)
                            .padding(20.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .background(SteriolithColors.ParallaxCoral.copy(alpha = 0.9f))
                            .padding(14.dp)
                    )
                }

                // 150ms Chromatic Cyan-Coral Shutter Flash
                if (flashAlpha > 0.01f) {
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .background(
                                Brush.horizontalGradient(
                                    colors = listOf(
                                        SteriolithColors.StereoCyan.copy(alpha = flashAlpha),
                                        Color.Transparent,
                                        SteriolithColors.ParallaxCoral.copy(alpha = flashAlpha)
                                    )
                                )
                            )
                    )
                }

                // Processing indicator during synchronized 3D reconstruction
                if (isCapturing) {
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .background(SteriolithColors.ObsidianCanvas.copy(alpha = 0.65f)),
                        contentAlignment = Alignment.Center
                    ) {
                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            CircularProgressIndicator(color = SteriolithColors.StereoCyan)
                            Text(
                                text = "Reconstructing Metric 3D Mesh...",
                                style = MaterialTheme.typography.titleMedium,
                                color = SteriolithColors.TechnicalWhite
                            )
                        }
                    }
                }
            }

            // Bottom Control Dock: Shader Bar + Optional Convergence Slider + Thumb Arc
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(SteriolithColors.AnodizedSlate)
                    .border(width = 0.5.dp, color = SteriolithColors.SurfaceBorderHairline)
                    .padding(horizontal = 16.dp, vertical = 12.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                // Zero-Parallax Convergence Slider for Anaglyph / SBS modes
                AnimatedVisibility(visible = viewfinderMode == ViewfinderMode.ANAGLYPH || viewfinderMode == ViewfinderMode.SBS) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Text(
                            text = "cx ${convergencePx.toInt()}px",
                            style = TelemetryTextStyles.MeshCounter,
                            color = SteriolithColors.StereoCyan,
                            modifier = Modifier.width(64.dp)
                        )
                        Slider(
                            value = convergencePx,
                            onValueChange = { convergencePx = it },
                            valueRange = -24f..24f,
                            colors = SliderDefaults.colors(
                                thumbColor = SteriolithColors.StereoCyan,
                                activeTrackColor = SteriolithColors.StereoCyan
                            ),
                            modifier = Modifier.weight(1f)
                        )
                    }
                }

                // 4-Mode Viewfinder Shader Switcher
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .background(SteriolithColors.ObsidianCanvas)
                        .border(0.5.dp, SteriolithColors.SurfaceBorderHairline, RoundedCornerShape(12.dp))
                        .padding(3.dp),
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    ViewfinderMode.entries.forEach { mode ->
                        val selected = mode == viewfinderMode
                        Box(
                            modifier = Modifier
                                .weight(1f)
                                .clip(RoundedCornerShape(9.dp))
                                .background(
                                    if (selected) SteriolithColors.StereoCyan else Color.Transparent
                                )
                                .clickable {
                                    viewfinderMode = mode
                                    haptic.performHapticFeedback(HapticFeedbackType.TextHandleMove)
                                }
                                .padding(vertical = 8.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            Text(
                                text = mode.label,
                                fontSize = 13.sp,
                                fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                                color = if (selected) SteriolithColors.ObsidianCanvas else SteriolithColors.MutedSlate
                            )
                        }
                    }
                }

                // Ergonomic Bottom Thumb Arc
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(84.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    // Left: Scan Gallery Thumbnail
                    Box(
                        modifier = Modifier
                            .size(54.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .background(SteriolithColors.ObsidianCanvas)
                            .border(1.dp, SteriolithColors.SurfaceBorderHairline, RoundedCornerShape(12.dp))
                            .clickable { onOpenGallery() },
                        contentAlignment = Alignment.Center
                    ) {
                        if (lastThumbBitmap != null && !lastThumbBitmap.isRecycled) {
                            Image(
                                bitmap = lastThumbBitmap.asImageBitmap(),
                                contentDescription = "Scan Gallery",
                                contentScale = ContentScale.Crop,
                                modifier = Modifier.fillMaxSize()
                            )
                        } else {
                            Icon(
                                imageVector = Icons.Default.Collections,
                                contentDescription = "Scan Gallery",
                                tint = SteriolithColors.MutedSlate
                            )
                        }
                        if (savedScanCount > 0) {
                            Text(
                                text = "$savedScanCount",
                                style = TelemetryTextStyles.MeshCounter,
                                color = SteriolithColors.TechnicalWhite,
                                modifier = Modifier
                                    .align(Alignment.BottomEnd)
                                    .background(SteriolithColors.ObsidianCanvas.copy(alpha = 0.8f))
                                    .padding(horizontal = 4.dp, vertical = 1.dp)
                            )
                        }
                    }

                    // Center: Dual-Stage Precision Shutter Button
                    Box(
                        modifier = Modifier
                            .size(76.dp)
                            .clip(CircleShape)
                            .border(3.dp, SteriolithColors.StereoCyan, CircleShape)
                            .padding(6.dp)
                            .clip(CircleShape)
                            .background(
                                if (isCapturing) SteriolithColors.StereoCyan else SteriolithColors.TechnicalWhite
                            )
                            .clickable(enabled = !isCapturing) {
                                haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                                isCapturing = true
                                flashTrigger = true
                                scope.launch {
                                    delay(160L)
                                    flashTrigger = false
                                }
                                controllerRef?.triggerSynchronizedCapture()
                            },
                        contentAlignment = Alignment.Center
                    ) {
                        Box(
                            modifier = Modifier
                                .size(22.dp)
                                .clip(CircleShape)
                                .border(1.5.dp, SteriolithColors.ObsidianCanvas.copy(alpha = 0.35f), CircleShape)
                        )
                    }

                    // Right: Torch + AF/AE Lock Controls
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        IconButton(
                            onClick = {
                                if (afAeLocked) {
                                    afAeLocked = false
                                    focusTapNorm = null
                                    controller.unlockAfAe()
                                } else {
                                    afAeLocked = true
                                    controller.tapToLockFocusAndExposure(0.5f, 0.5f)
                                }
                            },
                            modifier = Modifier
                                .size(46.dp)
                                .clip(RoundedCornerShape(12.dp))
                                .background(SteriolithColors.ObsidianCanvas)
                                .border(
                                    1.dp,
                                    if (afAeLocked) SteriolithColors.StereoCyan else SteriolithColors.SurfaceBorderHairline,
                                    RoundedCornerShape(12.dp)
                                )
                        ) {
                            Icon(
                                imageVector = if (afAeLocked) Icons.Default.Lock else Icons.Default.LockOpen,
                                contentDescription = "AF/AE Lock",
                                tint = if (afAeLocked) SteriolithColors.StereoCyan else SteriolithColors.TechnicalWhite
                            )
                        }

                        if (profile.hasFlashUnit) {
                            IconButton(
                                onClick = {
                                    torchOn = !torchOn
                                    controller.setTorch(torchOn)
                                },
                                modifier = Modifier
                                    .size(46.dp)
                                    .clip(RoundedCornerShape(12.dp))
                                    .background(SteriolithColors.ObsidianCanvas)
                                    .border(
                                        1.dp,
                                        if (torchOn) SteriolithColors.StereoCyan else SteriolithColors.SurfaceBorderHairline,
                                        RoundedCornerShape(12.dp)
                                    )
                            ) {
                                Icon(
                                    imageVector = if (torchOn) Icons.Default.FlashOn else Icons.Default.FlashOff,
                                    contentDescription = "Torch",
                                    tint = if (torchOn) SteriolithColors.StereoCyan else SteriolithColors.TechnicalWhite
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

private fun configureTextureTransform(
    textureView: TextureView,
    viewWidth: Int,
    viewHeight: Int,
    bufferWidth: Int,
    bufferHeight: Int
) {
    if (viewWidth <= 0 || viewHeight <= 0 || bufferWidth <= 0 || bufferHeight <= 0) return
    // Camera2 Sensor is landscape (bufferWidth x bufferHeight) displayed inside portrait TextureView
    val previewAspect = bufferHeight.toFloat() / bufferWidth.toFloat() // 3:4 upright
    val viewAspect = viewWidth.toFloat() / viewHeight.toFloat()
    var scaleX = 1f
    var scaleY = 1f
    if (viewAspect > previewAspect) {
        scaleY = viewAspect / previewAspect
    } else {
        scaleX = previewAspect / viewAspect
    }
    val matrix = Matrix()
    matrix.setScale(scaleX, scaleY, viewWidth * 0.5f, viewHeight * 0.5f)
    textureView.setTransform(matrix)
}
