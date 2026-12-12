package com.steriolith.scanner.camera

import android.annotation.SuppressLint
import android.graphics.ImageFormat
import android.hardware.camera2.*
import android.hardware.camera2.params.OutputConfiguration
import android.hardware.camera2.params.SessionConfiguration
import android.media.Image
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import android.view.Surface
import kotlin.math.abs

class DualCameraSessionController(
    private val cameraManager: CameraManager,
    private val profile: DualCameraProfile,
    private val captureWidth: Int = 1920,
    private val captureHeight: Int = 1440,
    private val onSynchronizedPair: (mainImage: Image, ultraImage: Image) -> Unit
) {
    private val cameraThread = HandlerThread("SteriolithCamera2Thread").apply { start() }
    private val cameraHandler = Handler(cameraThread.looper)

    private var cameraDevice: CameraDevice? = null
    private var captureSession: CameraCaptureSession? = null
    private var mainReader: ImageReader? = null
    private var ultraReader: ImageReader? = null

    private var pendingMain: Image? = null
    private var pendingUltra: Image? = null
    private val syncToleranceNs = 5_000_000L

    @SuppressLint("MissingPermission")
    fun openSession(previewSurface: Surface) {
        mainReader = ImageReader.newInstance(captureWidth, captureHeight, ImageFormat.YUV_420_888, 3).apply {
            setOnImageAvailableListener({ reader ->
                val img = reader.acquireLatestImage() ?: return@setOnImageAvailableListener
                matchPair(img, isMain = true)
            }, cameraHandler)
        }
        ultraReader = ImageReader.newInstance(captureWidth, captureHeight, ImageFormat.YUV_420_888, 3).apply {
            setOnImageAvailableListener({ reader ->
                val img = reader.acquireLatestImage() ?: return@setOnImageAvailableListener
                matchPair(img, isMain = false)
            }, cameraHandler)
        }

        cameraManager.openCamera(profile.logicalCameraId, object : CameraDevice.StateCallback() {
            override fun onOpened(device: CameraDevice) {
                cameraDevice = device
                createDualPhysicalSession(device, previewSurface)
            }
            override fun onDisconnected(device: CameraDevice) { device.close() }
            override fun onError(device: CameraDevice, error: Int) { device.close() }
        }, cameraHandler)
    }

    private fun createDualPhysicalSession(device: CameraDevice, previewSurface: Surface) {
        val configMain = OutputConfiguration(mainReader!!.surface).apply {
            setPhysicalCameraId(profile.mainSensor.physicalId)
        }
        val configUltra = OutputConfiguration(ultraReader!!.surface).apply {
            setPhysicalCameraId(profile.ultraSensor.physicalId)
        }
        val configPreview = OutputConfiguration(previewSurface)

        val sessionConfig = SessionConfiguration(
            SessionConfiguration.SESSION_REGULAR,
            listOf(configPreview, configMain, configUltra),
            { command -> cameraHandler.post(command) },
            object : CameraCaptureSession.StateCallback() {
                override fun onConfigured(session: CameraCaptureSession) {
                    captureSession = session
                    startLockedPreview(device, session, previewSurface)
                }
                override fun onConfigureFailed(session: CameraCaptureSession) {}
            }
        )
        device.createCaptureSession(sessionConfig)
    }

    private fun startLockedPreview(device: CameraDevice, session: CameraCaptureSession, previewSurface: Surface) {
        val req = device.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
            addTarget(previewSurface)
            set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE)
            set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON)
        }
        session.setRepeatingRequest(req.build(), null, cameraHandler)
    }

    fun lockAndCaptureDualFrame(settledFocusDistance: Float) {
        val device = cameraDevice ?: return
        val session = captureSession ?: return
        val captureReq = device.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE).apply {
            addTarget(mainReader!!.surface)
            addTarget(ultraReader!!.surface)
            set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_OFF)
            set(CaptureRequest.LENS_FOCUS_DISTANCE, settledFocusDistance)
            set(CaptureRequest.CONTROL_AE_LOCK, true)
            set(CaptureRequest.CONTROL_AWB_LOCK, true)
            set(CaptureRequest.SENSOR_EXPOSURE_TIME, 8_000_000L)
        }
        session.capture(captureReq.build(), null, cameraHandler)
    }

    @Synchronized
    private fun matchPair(image: Image, isMain: Boolean) {
        if (isMain) {
            pendingMain?.close()
            pendingMain = image
        } else {
            pendingUltra?.close()
            pendingUltra = image
        }
        val m = pendingMain
        val u = pendingUltra
        if (m != null && u != null && abs(m.timestamp - u.timestamp) <= syncToleranceNs) {
            pendingMain = null
            pendingUltra = null
            onSynchronizedPair(m, u)
        }
    }

    fun release() {
        captureSession?.close()
        cameraDevice?.close()
        mainReader?.close()
        ultraReader?.close()
        cameraThread.quitSafely()
    }
}
