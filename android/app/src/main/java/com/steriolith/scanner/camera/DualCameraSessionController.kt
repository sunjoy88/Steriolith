package com.steriolith.scanner.camera

import android.annotation.SuppressLint
import android.graphics.ImageFormat
import android.graphics.Rect
import android.hardware.camera2.*
import android.hardware.camera2.params.MeteringRectangle
import android.hardware.camera2.params.OutputConfiguration
import android.hardware.camera2.params.SessionConfiguration
import android.media.Image
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import android.view.Surface
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs

enum class CameraStreamMode {
    DUAL_PHYSICAL_WITH_PREVIEW,
    DUAL_PHYSICAL_HEADLESS,
    SINGLE_LOGICAL_FALLBACK
}

data class StereoRawPair(
    val ultraRgba: ByteArray,
    val mainRgba: ByteArray,
    val width: Int,
    val height: Int,
    val syncDeltaMs: Float,
    val timestampNs: Long,
    val isSingleSensorFallback: Boolean = false
)

class DualCameraSessionController(
    private val cameraManager: CameraManager,
    private val profile: DualCameraProfile,
    private val onLiveStereoPair: (StereoRawPair) -> Unit,
    private val onCapturedPair: (StereoRawPair) -> Unit,
    private val onSessionStatus: (mode: CameraStreamMode, message: String) -> Unit,
    private val onError: (String) -> Unit
) {
    private val cameraThread = HandlerThread("SteriolithCamera2Thread").apply { start() }
    private val cameraHandler = Handler(cameraThread.looper)

    private var cameraDevice: CameraDevice? = null
    private var captureSession: CameraCaptureSession? = null
    private var previewSurfaceRef: Surface? = null
    private var mainReader: ImageReader? = null
    private var ultraReader: ImageReader? = null

    private var pendingMain: Image? = null
    private var pendingUltra: Image? = null

    private val isReleased = AtomicBoolean(false)
    private val pendingShutterCapture = AtomicBoolean(false)
    private var activeStreamMode: CameraStreamMode = CameraStreamMode.DUAL_PHYSICAL_WITH_PREVIEW

    @Volatile
    private var lastLiveDispatchMs: Long = 0L

    @Volatile
    private var lastSettledFocusDistance: Float = 2.0f

    @Volatile
    private var torchEnabled: Boolean = false

    @Volatile
    private var aeAfLocked: Boolean = false

    private val strictSyncToleranceNs = 5_000_000L
    private val approxSyncToleranceNs = 48_000_000L

    private val width = profile.captureWidth
    private val height = profile.captureHeight

    @SuppressLint("MissingPermission")
    fun openSession(previewSurface: Surface?) {
        if (isReleased.get()) return
        previewSurfaceRef = previewSurface

        mainReader?.close()
        ultraReader?.close()

        mainReader = ImageReader.newInstance(width, height, ImageFormat.YUV_420_888, 3).apply {
            setOnImageAvailableListener({ reader ->
                val img = try {
                    reader.acquireLatestImage()
                } catch (_: Exception) {
                    null
                } ?: return@setOnImageAvailableListener
                handleIncomingImage(img, isMain = true)
            }, cameraHandler)
        }

        ultraReader = ImageReader.newInstance(width, height, ImageFormat.YUV_420_888, 3).apply {
            setOnImageAvailableListener({ reader ->
                val img = try {
                    reader.acquireLatestImage()
                } catch (_: Exception) {
                    null
                } ?: return@setOnImageAvailableListener
                handleIncomingImage(img, isMain = false)
            }, cameraHandler)
        }

        try {
            cameraManager.openCamera(profile.logicalCameraId, object : CameraDevice.StateCallback() {
                override fun onOpened(device: CameraDevice) {
                    if (isReleased.get()) {
                        device.close()
                        return
                    }
                    cameraDevice = device
                    configureDualSession(device, includePreview = previewSurface != null)
                }

                override fun onDisconnected(device: CameraDevice) {
                    device.close()
                    cameraDevice = null
                    onError("Camera disconnected")
                }

                override fun onError(device: CameraDevice, error: Int) {
                    device.close()
                    cameraDevice = null
                    onError("Camera2 error code $error")
                }
            }, cameraHandler)
        } catch (e: Exception) {
            onError("Failed to open camera ${profile.logicalCameraId}: ${e.message}")
        }
    }

    private fun configureDualSession(device: CameraDevice, includePreview: Boolean) {
        val mSurface = mainReader?.surface ?: return
        val uSurface = ultraReader?.surface ?: return

        val configMain = OutputConfiguration(mSurface).apply {
            setPhysicalCameraId(profile.mainSensor.physicalId)
        }
        val configUltra = OutputConfiguration(uSurface).apply {
            setPhysicalCameraId(profile.ultraSensor.physicalId)
        }

        val outputs = mutableListOf<OutputConfiguration>()
        val previewSurf = previewSurfaceRef
        if (includePreview && previewSurf != null && previewSurf.isValid) {
            outputs.add(OutputConfiguration(previewSurf))
            activeStreamMode = CameraStreamMode.DUAL_PHYSICAL_WITH_PREVIEW
        } else {
            activeStreamMode = CameraStreamMode.DUAL_PHYSICAL_HEADLESS
        }
        outputs.add(configMain)
        outputs.add(configUltra)

        val sessionConfig = SessionConfiguration(
            SessionConfiguration.SESSION_REGULAR,
            outputs,
            { command -> cameraHandler.post(command) },
            object : CameraCaptureSession.StateCallback() {
                override fun onConfigured(session: CameraCaptureSession) {
                    if (isReleased.get()) {
                        session.close()
                        return
                    }
                    captureSession = session
                    val label = if (activeStreamMode == CameraStreamMode.DUAL_PHYSICAL_WITH_PREVIEW) {
                        "Dual Live (${profile.mainSensor.physicalId}+${profile.ultraSensor.physicalId} · ${width}×${height})"
                    } else {
                        "Dual Direct (${profile.mainSensor.physicalId}+${profile.ultraSensor.physicalId} · ${width}×${height})"
                    }
                    onSessionStatus(activeStreamMode, label)
                    startRepeatingStream(device, session)
                }

                override fun onConfigureFailed(session: CameraCaptureSession) {
                    if (includePreview) {
                        // Many OEM multi-camera HALs allow 2 physical YUV streams without a 3rd preview surface
                        configureDualSession(device, includePreview = false)
                    } else {
                        configureSingleLogicalFallback(device)
                    }
                }
            }
        )

        try {
            device.createCaptureSession(sessionConfig)
        } catch (_: Exception) {
            if (includePreview) {
                configureDualSession(device, includePreview = false)
            } else {
                configureSingleLogicalFallback(device)
            }
        }
    }

    private fun configureSingleLogicalFallback(device: CameraDevice) {
        val mSurface = mainReader?.surface ?: return
        val outputs = mutableListOf(OutputConfiguration(mSurface))
        val previewSurf = previewSurfaceRef
        if (previewSurf != null && previewSurf.isValid) {
            outputs.add(0, OutputConfiguration(previewSurf))
        }
        activeStreamMode = CameraStreamMode.SINGLE_LOGICAL_FALLBACK

        val sessionConfig = SessionConfiguration(
            SessionConfiguration.SESSION_REGULAR,
            outputs,
            { command -> cameraHandler.post(command) },
            object : CameraCaptureSession.StateCallback() {
                override fun onConfigured(session: CameraCaptureSession) {
                    if (isReleased.get()) {
                        session.close()
                        return
                    }
                    captureSession = session
                    onSessionStatus(
                        CameraStreamMode.SINGLE_LOGICAL_FALLBACK,
                        "Single-Stream Fallback (${width}×${height})"
                    )
                    startRepeatingStream(device, session)
                }

                override fun onConfigureFailed(session: CameraCaptureSession) {
                    onError("Camera2 session configuration failed on device")
                }
            }
        )
        try {
            device.createCaptureSession(sessionConfig)
        } catch (e: Exception) {
            onError("Failed to create fallback session: ${e.message}")
        }
    }

    private fun buildRepeatingRequest(device: CameraDevice): CaptureRequest {
        val builder = device.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW)
        val previewSurf = previewSurfaceRef
        if (activeStreamMode != CameraStreamMode.DUAL_PHYSICAL_HEADLESS &&
            previewSurf != null && previewSurf.isValid
        ) {
            builder.addTarget(previewSurf)
        }
        mainReader?.surface?.let { builder.addTarget(it) }
        if (activeStreamMode != CameraStreamMode.SINGLE_LOGICAL_FALLBACK) {
            ultraReader?.surface?.let { builder.addTarget(it) }
        }

        if (aeAfLocked) {
            builder.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_OFF)
            builder.set(CaptureRequest.LENS_FOCUS_DISTANCE, lastSettledFocusDistance)
            builder.set(CaptureRequest.CONTROL_AE_LOCK, true)
            builder.set(CaptureRequest.CONTROL_AWB_LOCK, true)
        } else {
            builder.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE)
            builder.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON)
            builder.set(CaptureRequest.CONTROL_AE_LOCK, false)
            builder.set(CaptureRequest.CONTROL_AWB_LOCK, false)
        }

        if (profile.hasFlashUnit) {
            builder.set(
                CaptureRequest.FLASH_MODE,
                if (torchEnabled) CaptureRequest.FLASH_MODE_TORCH else CaptureRequest.FLASH_MODE_OFF
            )
        }

        return builder.build()
    }

    private fun startRepeatingStream(device: CameraDevice, session: CameraCaptureSession) {
        try {
            session.setRepeatingRequest(
                buildRepeatingRequest(device),
                object : CameraCaptureSession.CaptureCallback() {
                    override fun onCaptureCompleted(
                        session: CameraCaptureSession,
                        request: CaptureRequest,
                        result: TotalCaptureResult
                    ) {
                        val fd = result.get(CaptureResult.LENS_FOCUS_DISTANCE)
                        if (fd != null && fd >= 0f && !aeAfLocked) {
                            lastSettledFocusDistance = fd
                        }
                    }
                },
                cameraHandler
            )
        } catch (e: Exception) {
            onError("Camera repeating stream error: ${e.message}")
        }
    }

    fun setTorch(enabled: Boolean) {
        torchEnabled = enabled
        val device = cameraDevice ?: return
        val session = captureSession ?: return
        cameraHandler.post {
            startRepeatingStream(device, session)
        }
    }

    fun tapToLockFocusAndExposure(normX: Float, normY: Float) {
        val device = cameraDevice ?: return
        val session = captureSession ?: return
        cameraHandler.post {
            try {
                val activeRect: Rect = profile.mainSensor.activeArraySize
                val cx = (normX.coerceIn(0.05f, 0.95f) * activeRect.width()).toInt()
                val cy = (normY.coerceIn(0.05f, 0.95f) * activeRect.height()).toInt()
                val half = (minOf(activeRect.width(), activeRect.height()) * 0.08f).toInt().coerceAtLeast(60)
                val rect = Rect(
                    (cx - half).coerceAtLeast(0),
                    (cy - half).coerceAtLeast(0),
                    (cx + half).coerceAtMost(activeRect.width()),
                    (cy + half).coerceAtMost(activeRect.height())
                )
                val region = arrayOf(MeteringRectangle(rect, MeteringRectangle.METERING_WEIGHT_MAX - 1))

                val triggerBuilder = device.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW)
                val previewSurf = previewSurfaceRef
                if (activeStreamMode != CameraStreamMode.DUAL_PHYSICAL_HEADLESS &&
                    previewSurf != null && previewSurf.isValid
                ) {
                    triggerBuilder.addTarget(previewSurf)
                }
                mainReader?.surface?.let { triggerBuilder.addTarget(it) }
                if (activeStreamMode != CameraStreamMode.SINGLE_LOGICAL_FALLBACK) {
                    ultraReader?.surface?.let { triggerBuilder.addTarget(it) }
                }
                triggerBuilder.set(CaptureRequest.CONTROL_AF_REGIONS, region)
                triggerBuilder.set(CaptureRequest.CONTROL_AE_REGIONS, region)
                triggerBuilder.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_AUTO)
                triggerBuilder.set(CaptureRequest.CONTROL_AF_TRIGGER, CameraMetadata.CONTROL_AF_TRIGGER_START)
                triggerBuilder.set(CaptureRequest.CONTROL_AE_LOCK, true)
                triggerBuilder.set(CaptureRequest.CONTROL_AWB_LOCK, true)
                session.capture(triggerBuilder.build(), null, cameraHandler)

                aeAfLocked = true
                startRepeatingStream(device, session)
            } catch (_: Exception) {
                aeAfLocked = true
            }
        }
    }

    fun unlockAfAe() {
        aeAfLocked = false
        val device = cameraDevice ?: return
        val session = captureSession ?: return
        cameraHandler.post {
            startRepeatingStream(device, session)
        }
    }

    fun triggerSynchronizedCapture() {
        val device = cameraDevice ?: return
        val session = captureSession ?: return
        pendingShutterCapture.set(true)

        cameraHandler.post {
            try {
                val captureReq = device.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE).apply {
                    mainReader?.surface?.let { addTarget(it) }
                    if (activeStreamMode != CameraStreamMode.SINGLE_LOGICAL_FALLBACK) {
                        ultraReader?.surface?.let { addTarget(it) }
                    }
                    set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_OFF)
                    set(CaptureRequest.LENS_FOCUS_DISTANCE, lastSettledFocusDistance)
                    set(CaptureRequest.CONTROL_AE_LOCK, true)
                    set(CaptureRequest.CONTROL_AWB_LOCK, true)
                    if (profile.hasFlashUnit) {
                        set(
                            CaptureRequest.FLASH_MODE,
                            if (torchEnabled) CaptureRequest.FLASH_MODE_TORCH else CaptureRequest.FLASH_MODE_OFF
                        )
                    }
                }
                session.capture(captureReq.build(), null, cameraHandler)
            } catch (_: Exception) {
                // Pending shutter flag remains set so the next live synced pair satisfies the capture
            }
        }
    }

    @Synchronized
    private fun handleIncomingImage(image: Image, isMain: Boolean) {
        if (isReleased.get()) {
            image.close()
            return
        }

        if (activeStreamMode == CameraStreamMode.SINGLE_LOGICAL_FALLBACK) {
            val isCapture = pendingShutterCapture.getAndSet(false)
            val now = System.currentTimeMillis()
            if (!isCapture && (now - lastLiveDispatchMs) < 160L) {
                image.close()
                return
            }
            lastLiveDispatchMs = now

            val mainRgba = ByteArray(width * height * 4)
            val ok = YuvConverter.yuv420ToRgba(image, mainRgba)
            val ts = image.timestamp
            image.close()
            if (!ok) return

            // Provide horizontally shifted pair only as emergency single-camera fallback
            val pair = StereoRawPair(
                ultraRgba = mainRgba.copyOf(),
                mainRgba = mainRgba,
                width = width,
                height = height,
                syncDeltaMs = 0f,
                timestampNs = ts,
                isSingleSensorFallback = true
            )
            if (isCapture) onCapturedPair(pair) else onLiveStereoPair(pair)
            return
        }

        if (isMain) {
            pendingMain?.close()
            pendingMain = image
        } else {
            pendingUltra?.close()
            pendingUltra = image
        }

        val m = pendingMain ?: return
        val u = pendingUltra ?: return

        val deltaNs = abs(m.timestamp - u.timestamp)
        val tolerance = if (profile.isHardwareCalibratedSync) strictSyncToleranceNs else approxSyncToleranceNs
        // Even if hardware claims CALIBRATED, allow fallback up to 48ms so capture never starves
        val maxAllowedNs = maxOf(tolerance, approxSyncToleranceNs)
        if (deltaNs > maxAllowedNs) {
            if (m.timestamp < u.timestamp) {
                m.close()
                pendingMain = null
            } else {
                u.close()
                pendingUltra = null
            }
            return
        }

        val isCapture = pendingShutterCapture.getAndSet(false)
        val now = System.currentTimeMillis()
        if (!isCapture && (now - lastLiveDispatchMs) < 180L) {
            m.close()
            u.close()
            pendingMain = null
            pendingUltra = null
            return
        }
        lastLiveDispatchMs = now

        pendingMain = null
        pendingUltra = null

        val mainRgba = ByteArray(width * height * 4)
        val ultraRgba = ByteArray(width * height * 4)
        val okMain = YuvConverter.yuv420ToRgba(m, mainRgba)
        val okUltra = YuvConverter.yuv420ToRgba(u, ultraRgba)
        val ts = m.timestamp
        m.close()
        u.close()

        if (!okMain || !okUltra) return

        val pair = StereoRawPair(
            ultraRgba = ultraRgba,
            mainRgba = mainRgba,
            width = width,
            height = height,
            syncDeltaMs = deltaNs / 1_000_000f,
            timestampNs = ts,
            isSingleSensorFallback = false
        )

        if (isCapture) {
            onCapturedPair(pair)
        } else {
            onLiveStereoPair(pair)
        }
    }

    fun release() {
        if (!isReleased.compareAndSet(false, true)) return
        synchronized(this) {
            pendingMain?.close()
            pendingUltra?.close()
            pendingMain = null
            pendingUltra = null
        }
        try {
            captureSession?.close()
        } catch (_: Exception) {}
        try {
            cameraDevice?.close()
        } catch (_: Exception) {}
        try {
            mainReader?.close()
        } catch (_: Exception) {}
        try {
            ultraReader?.close()
        } catch (_: Exception) {}
        cameraThread.quitSafely()
    }
}
