package com.steriolith.scanner.camera

import android.graphics.ImageFormat
import android.graphics.Rect
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CameraMetadata
import android.util.Size
import kotlin.math.abs
import kotlin.math.sqrt

data class PhysicalSensorCalibration(
    val physicalId: String,
    val focalLengthMm: Float,
    val scaledIntrinsics: FloatArray,
    val distortion: FloatArray,
    val poseRotationQuat: FloatArray,
    val poseTranslationM: FloatArray,
    val activeArraySize: Rect,
    val hasFactoryIntrinsics: Boolean
)

data class DualCameraProfile(
    val logicalCameraId: String,
    val mainSensor: PhysicalSensorCalibration,
    val ultraSensor: PhysicalSensorCalibration,
    val captureWidth: Int,
    val captureHeight: Int,
    val sensorOrientation: Int,
    val baselineMeters: Float,
    val reportedBaselineMeters: Float,
    val hasFactoryExtrinsics: Boolean,
    val isHardwareCalibratedSync: Boolean,
    val hasFlashUnit: Boolean
) {
    fun withBaselineOverrideMm(baselineMm: Float): DualCameraProfile {
        val m = (baselineMm / 1000f).coerceIn(0.004f, 0.080f)
        val updatedMainT = floatArrayOf(m, 0f, 0f)
        val updatedUltraT = floatArrayOf(0f, 0f, 0f)
        return copy(
            mainSensor = mainSensor.copy(poseTranslationM = updatedMainT),
            ultraSensor = ultraSensor.copy(poseTranslationM = updatedUltraT),
            baselineMeters = m
        )
    }
}

class CameraCapabilityManager(private val cameraManager: CameraManager) {

    fun probeDualBackCamera(preferredWidth: Int = 640, preferredHeight: Int = 480): DualCameraProfile? {
        val cameraIds = try {
            cameraManager.cameraIdList
        } catch (_: Exception) {
            return null
        }

        for (logicalId in cameraIds) {
            val chars = try {
                cameraManager.getCameraCharacteristics(logicalId)
            } catch (_: Exception) {
                continue
            }

            val facing = chars.get(CameraCharacteristics.LENS_FACING)
            if (facing != CameraCharacteristics.LENS_FACING_BACK) continue

            val caps = chars.get(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES) ?: continue
            val isLogicalMulti = caps.contains(CameraMetadata.REQUEST_AVAILABLE_CAPABILITIES_LOGICAL_MULTI_CAMERA)
            if (!isLogicalMulti) continue

            val physicalIds = chars.physicalCameraIds.toList()
            if (physicalIds.size < 2) continue

            val rawSensors = physicalIds.mapNotNull { pid ->
                val pChars = try {
                    cameraManager.getCameraCharacteristics(pid)
                } catch (_: Exception) {
                    return@mapNotNull null
                }
                val focal = pChars.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS)?.firstOrNull()
                    ?: return@mapNotNull null
                val activeRect: Rect = pChars.get(CameraCharacteristics.SENSOR_INFO_ACTIVE_ARRAY_SIZE)
                    ?: return@mapNotNull null
                val streamMap = pChars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
                val yuvSizes = streamMap?.getOutputSizes(ImageFormat.YUV_420_888)?.toList().orEmpty()
                Triple(pid, pChars, Triple(focal, activeRect, yuvSizes))
            }.sortedBy { it.third.first }

            if (rawSensors.size < 2) continue

            // Select Ultrawide (shortest focal length) and Main Wide (next wider focal length, avoiding telephoto if 3+ lenses)
            val ultraEntry = rawSensors.first()
            val mainEntry = if (rawSensors.size >= 3) rawSensors[1] else rawSensors.last()

            val chosenSize = negotiateCommon43Size(
                ultraSizes = ultraEntry.third.third,
                mainSizes = mainEntry.third.third,
                preferredWidth = preferredWidth,
                preferredHeight = preferredHeight
            )

            val ultraSensor = buildSensorCalibration(
                pid = ultraEntry.first,
                pChars = ultraEntry.second,
                focalMm = ultraEntry.third.first,
                activeRect = ultraEntry.third.second,
                captureWidth = chosenSize.width,
                captureHeight = chosenSize.height
            )
            val mainSensor = buildSensorCalibration(
                pid = mainEntry.first,
                pChars = mainEntry.second,
                focalMm = mainEntry.third.first,
                activeRect = mainEntry.third.second,
                captureWidth = chosenSize.width,
                captureHeight = chosenSize.height
            )

            val dx = mainSensor.poseTranslationM[0] - ultraSensor.poseTranslationM[0]
            val dy = mainSensor.poseTranslationM[1] - ultraSensor.poseTranslationM[1]
            val dz = mainSensor.poseTranslationM[2] - ultraSensor.poseTranslationM[2]
            val reportedBaseline = sqrt(dx * dx + dy * dy + dz * dz)
            val hasExtrinsics = reportedBaseline >= 0.002f
            val effectiveBaseline = if (hasExtrinsics) reportedBaseline else 0.0184f

            val syncType = chars.get(CameraCharacteristics.LOGICAL_MULTI_CAMERA_SENSOR_SYNC_TYPE)
                ?: CameraMetadata.LOGICAL_MULTI_CAMERA_SENSOR_SYNC_TYPE_APPROXIMATE
            val sensorOrientation = chars.get(CameraCharacteristics.SENSOR_ORIENTATION) ?: 90
            val hasFlash = chars.get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true

            return DualCameraProfile(
                logicalCameraId = logicalId,
                mainSensor = mainSensor,
                ultraSensor = ultraSensor,
                captureWidth = chosenSize.width,
                captureHeight = chosenSize.height,
                sensorOrientation = sensorOrientation,
                baselineMeters = effectiveBaseline,
                reportedBaselineMeters = reportedBaseline,
                hasFactoryExtrinsics = hasExtrinsics,
                isHardwareCalibratedSync = syncType == CameraMetadata.LOGICAL_MULTI_CAMERA_SENSOR_SYNC_TYPE_CALIBRATED,
                hasFlashUnit = hasFlash
            )
        }
        return null
    }

    private fun negotiateCommon43Size(
        ultraSizes: List<Size>,
        mainSizes: List<Size>,
        preferredWidth: Int,
        preferredHeight: Int
    ): Size {
        val common = ultraSizes.filter { u -> mainSizes.any { m -> m.width == u.width && m.height == u.height } }
        val candidates = if (common.isNotEmpty()) common else mainSizes.ifEmpty { ultraSizes }
        if (candidates.isEmpty()) return Size(preferredWidth, preferredHeight)

        // Prefer 4:3 resolutions between 480x360 and 960x720 for real-time StereoSGBM + reliable multi-cam HAL streams
        val fourThree = candidates.filter { s ->
            val ratio = s.width.toFloat() / s.height.toFloat()
            abs(ratio - (4f / 3f)) < 0.08f && s.width in 320..1280
        }
        val pool = fourThree.ifEmpty { candidates.filter { it.width in 320..1280 }.ifEmpty { candidates } }
        return pool.minByOrNull { s ->
            abs(s.width - preferredWidth) + abs(s.height - preferredHeight)
        } ?: Size(preferredWidth, preferredHeight)
    }

    private fun buildSensorCalibration(
        pid: String,
        pChars: CameraCharacteristics,
        focalMm: Float,
        activeRect: Rect,
        captureWidth: Int,
        captureHeight: Int
    ): PhysicalSensorCalibration {
        val factoryIntrinsics = pChars.get(CameraCharacteristics.LENS_INTRINSIC_CALIBRATION)
        val hasFactory = factoryIntrinsics != null && factoryIntrinsics.size >= 4 && factoryIntrinsics[0] > 10f

        val sensorSize = pChars.get(CameraCharacteristics.SENSOR_INFO_PHYSICAL_SIZE)
        val estimatedFxPx = if (sensorSize != null && sensorSize.width > 0.1f) {
            (focalMm / sensorSize.width) * activeRect.width().toFloat()
        } else {
            activeRect.width().toFloat() * 0.85f
        }

        val intrinsics = if (hasFactory) {
            factoryIntrinsics!!
        } else {
            floatArrayOf(
                estimatedFxPx,
                estimatedFxPx,
                activeRect.width() / 2f,
                activeRect.height() / 2f,
                0f
            )
        }

        val sx = captureWidth.toFloat() / activeRect.width().coerceAtLeast(1).toFloat()
        val sy = captureHeight.toFloat() / activeRect.height().coerceAtLeast(1).toFloat()
        val scaled = floatArrayOf(
            intrinsics[0] * sx,
            intrinsics[1] * sy,
            intrinsics[2] * sx,
            intrinsics[3] * sy,
            if (intrinsics.size > 4) intrinsics[4] else 0f
        )

        val distortion = pChars.get(CameraCharacteristics.LENS_DISTORTION)
            ?.takeIf { it.size >= 5 }
            ?.copyOf(5)
            ?: FloatArray(5)

        val poseRot = pChars.get(CameraCharacteristics.LENS_POSE_ROTATION)
            ?.takeIf { it.size >= 4 }
            ?.copyOf(4)
            ?: floatArrayOf(0f, 0f, 0f, 1f)

        val poseTrans = pChars.get(CameraCharacteristics.LENS_POSE_TRANSLATION)
            ?.takeIf { it.size >= 3 }
            ?.copyOf(3)
            ?: FloatArray(3)

        return PhysicalSensorCalibration(
            physicalId = pid,
            focalLengthMm = focalMm,
            scaledIntrinsics = scaled,
            distortion = distortion,
            poseRotationQuat = poseRot,
            poseTranslationM = poseTrans,
            activeArraySize = activeRect,
            hasFactoryIntrinsics = hasFactory
        )
    }
}
