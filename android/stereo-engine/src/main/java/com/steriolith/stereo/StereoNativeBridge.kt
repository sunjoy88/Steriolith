package com.steriolith.stereo

import java.nio.ByteBuffer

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

    external fun nativeComputeDepthAndMesh(
        handle: Long,
        leftBuffer: ByteBuffer,
        rightBuffer: ByteBuffer,
        outDepth16Buffer: ByteBuffer,
        farClipM: Float,
        tauEdgeM: Float,
        wlsLambda: Float
    ): Int

    external fun nativeExportModel(
        depth16Buffer: ByteBuffer,
        albedoRgbBuffer: ByteBuffer,
        width: Int,
        height: Int,
        fRect: Float,
        cxRect: Float,
        cyRect: Float,
        farClipM: Float,
        tauEdgeM: Float,
        watertightCap: Boolean,
        format: String,
        outputPath: String
    ): Boolean
}
