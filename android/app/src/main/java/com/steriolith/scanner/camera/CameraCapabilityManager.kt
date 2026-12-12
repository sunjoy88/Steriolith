package com.steriolith.scanner.camera

import android.graphics.Rect
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CameraMetadata
import kotlin.math.sqrt

data class PhysicalSensorCalibration(
    val physicalId: String,
    val focalLengthMm: Float,
    val scaledIntrinsics: FloatArray,
    val distortion: FloatArray,
    val poseRotationQuat: FloatArray,
    val poseTranslationM: FloatArray
)

data class DualCameraProfile(
    val logicalCameraId: String,
    val mainSensor: PhysicalSensorCalibration,
    val ultraSensor: PhysicalSensorCalibration,
    val baselineMeters: Float,
    val isHardwareCalibratedSync: Boolean
)

class CameraCapabilityManager(private val cameraManager: CameraManager) {

    fun probeDualBackCamera(captureWidth: Int = 1920, captureHeight: Int = 1440): DualCameraProfile? {
        for (logicalId in cameraManager.cameraIdList) {
            val chars = cameraManager.getCameraCharacteristics(logicalId)
            val facing = chars.get(CameraCharacteristics.LENS_FACING)
            if (facing != CameraCharacteristics.LENS_FACING_BACK) continue

            val caps = chars.get(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES) ?: continue
            val isLogicalMulti = caps.contains(CameraMetadata.REQUEST_AVAILABLE_CAPABILITIES_LOGICAL_MULTI_CAMERA)
            if (!isLogicalMulti) continue

            val physicalIds = chars.physicalCameraIds.toList()
            if (physicalIds.size < 2) continue

            val parsed = physicalIds.mapNotNull { pid ->
                val pChars = cameraManager.getCameraCharacteristics(pid)
                val focal = pChars.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS)?.firstOrNull() ?: return@mapNotNull null
                val activeRect: Rect = pChars.get(CameraCharacteristics.SENSOR_INFO_ACTIVE_ARRAY_SIZE) ?: return@mapNotNull null
                val intrinsics = pChars.get(CameraCharacteristics.LENS_INTRINSIC_CALIBRATION)
                    ?: floatArrayOf(3100f, 3100f, activeRect.width() / 2f, activeRect.height() / 2f, 0f)
                val sx = captureWidth.toFloat() / activeRect.width().toFloat()
                val sy = captureHeight.toFloat() / activeRect.height().toFloat()
                val scaled = floatArrayOf(
                    intrinsics[0] * sx,
                    intrinsics[1] * sy,
                    intrinsics[2] * sx,
                    intrinsics[3] * sy,
                    if (intrinsics.size > 4) intrinsics[4] else 0f
                )
                PhysicalSensorCalibration(
                    physicalId = pid,
                    focalLengthMm = focal,
                    scaledIntrinsics = scaled,
                    distortion = pChars.get(CameraCharacteristics.LENS_DISTORTION) ?: FloatArray(5),
                    poseRotationQuat = pChars.get(CameraCharacteristics.LENS_POSE_ROTATION) ?: floatArrayOf(0f, 0f, 0f, 1f),
                    poseTranslationM = pChars.get(CameraCharacteristics.LENS_POSE_TRANSLATION) ?: FloatArray(3)
                )
            }.sortedBy { it.focalLengthMm }

            if (parsed.size < 2) continue
            val ultra = parsed.first()
            val main = parsed.last()
            val dx = main.poseTranslationM[0] - ultra.poseTranslationM[0]
            val dy = main.poseTranslationM[1] - ultra.poseTranslationM[1]
            val dz = main.poseTranslationM[2] - ultra.poseTranslationM[2]
            val baseline = sqrt(dx * dx + dy * dy + dz * dz)
            val syncType = chars.get(CameraCharacteristics.LOGICAL_MULTI_CAMERA_SENSOR_SYNC_TYPE)
                ?: CameraMetadata.LOGICAL_MULTI_CAMERA_SENSOR_SYNC_TYPE_APPROXIMATE

            return DualCameraProfile(
                logicalCameraId = logicalId,
                mainSensor = main,
                ultraSensor = ultra,
                baselineMeters = baseline,
                isHardwareCalibratedSync = syncType == CameraMetadata.LOGICAL_MULTI_CAMERA_SENSOR_SYNC_TYPE_CALIBRATED
            )
        }
        return null
    }
}
