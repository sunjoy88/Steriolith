package com.steriolith.stereo

class NativeMeshResult(
    val positions: FloatArray,
    val normals: FloatArray,
    val uvs: FloatArray,
    val colors: FloatArray,
    val depthNorm: FloatArray,
    val indices: IntArray
) {
    val vertexCount: Int get() = positions.size / 3
    val triangleCount: Int get() = indices.size / 3
}

object StereoNativeBridge {
    init {
        System.loadLibrary("steriolith_stereo")
    }

    external fun nativeInitRectifier(
        kUltra: FloatArray,
        dUltra: FloatArray,
        kMain: FloatArray,
        dMain: FloatArray,
        qUltra: FloatArray,
        tUltra: FloatArray,
        qMain: FloatArray,
        tMain: FloatArray,
        width: Int,
        height: Int
    ): Long

    external fun nativeReleaseRectifier(handle: Long)

    /** Returns [fRect, cxRect, cyRect, baselineM] */
    external fun nativeGetRectifiedCalibration(handle: Long): FloatArray

    /**
     * Rectifies dual sensor RGBA frames and computes metric depth (uint16 mm packed in ShortArray)
     * plus stereo confidence (0..255 packed in ByteArray). Returns median center working distance (m).
     */
    external fun nativeProcessStereoFrame(
        handle: Long,
        rawUltraRgba: ByteArray,
        rawMainRgba: ByteArray,
        outLeftRectRgba: ByteArray,
        outRightRectRgba: ByteArray,
        outDepthMm16: ShortArray,
        outConfidence: ByteArray,
        width: Int,
        height: Int,
        wlsWeight: Float
    ): Float

    external fun nativeBuildMesh(
        depthMm16: ShortArray,
        albedoRgba: ByteArray,
        width: Int,
        height: Int,
        fRect: Float,
        cxRect: Float,
        cyRect: Float,
        farClipM: Float,
        tauEdgeM: Float,
        wlsWeight: Float,
        watertightCap: Boolean
    ): NativeMeshResult
}
