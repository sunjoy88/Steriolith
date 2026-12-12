package com.steriolith.scanner.camera

import android.graphics.Bitmap
import android.graphics.Matrix
import android.media.Image

object YuvConverter {

    /**
     * Converts an Android Camera2 ImageFormat.YUV_420_888 Image into tightly packed RGBA bytes
     * (4 bytes per pixel, R-G-B-A order) matching the native sensor width x height.
     */
    fun yuv420ToRgba(image: Image, outRgba: ByteArray): Boolean {
        val width = image.width
        val height = image.height
        if (outRgba.size < width * height * 4) return false

        val planes = image.planes
        if (planes.size < 3) return false

        val yPlane = planes[0]
        val uPlane = planes[1]
        val vPlane = planes[2]

        val yBuffer = yPlane.buffer
        val uBuffer = uPlane.buffer
        val vBuffer = vPlane.buffer

        val yRowStride = yPlane.rowStride
        val yPixelStride = yPlane.pixelStride
        val uRowStride = uPlane.rowStride
        val uPixelStride = uPlane.pixelStride
        val vRowStride = vPlane.rowStride
        val vPixelStride = vPlane.pixelStride

        val yBytes = ByteArray(yBuffer.remaining())
        yBuffer.get(yBytes)
        val uBytes = ByteArray(uBuffer.remaining())
        uBuffer.get(uBytes)
        val vBytes = ByteArray(vBuffer.remaining())
        vBuffer.get(vBytes)

        var outIdx = 0
        for (row in 0 until height) {
            val yRowOffset = row * yRowStride
            val uvRow = row shr 1
            val uRowOffset = uvRow * uRowStride
            val vRowOffset = uvRow * vRowStride

            for (col in 0 until width) {
                val yIdx = yRowOffset + col * yPixelStride
                val uvCol = col shr 1
                val uIdx = uRowOffset + uvCol * uPixelStride
                val vIdx = vRowOffset + uvCol * vPixelStride

                val yVal = (if (yIdx in yBytes.indices) yBytes[yIdx].toInt() and 0xFF else 0)
                val uVal = (if (uIdx in uBytes.indices) uBytes[uIdx].toInt() and 0xFF else 128) - 128
                val vVal = (if (vIdx in vBytes.indices) vBytes[vIdx].toInt() and 0xFF else 128) - 128

                // BT.601 integer approximation
                val c = (yVal - 16).coerceAtLeast(0)
                var r = (298 * c + 409 * vVal + 128) shr 8
                var g = (298 * c - 100 * uVal - 208 * vVal + 128) shr 8
                var b = (298 * c + 516 * uVal + 128) shr 8

                if (r < 0) r = 0 else if (r > 255) r = 255
                if (g < 0) g = 0 else if (g > 255) g = 255
                if (b < 0) b = 0 else if (b > 255) b = 255

                outRgba[outIdx++] = r.toByte()
                outRgba[outIdx++] = g.toByte()
                outRgba[outIdx++] = b.toByte()
                outRgba[outIdx++] = 0xFF.toByte()
            }
        }
        return true
    }

    /**
     * Converts tightly packed RGBA bytes into an ARGB_8888 Bitmap and optionally rotates
     * it to match upright portrait orientation.
     */
    fun rgbaToBitmap(rgba: ByteArray, width: Int, height: Int, rotationDegrees: Int = 0): Bitmap {
        val pixels = IntArray(width * height)
        var p = 0
        var i = 0
        val count = width * height
        while (p < count) {
            val r = rgba[i++].toInt() and 0xFF
            val g = rgba[i++].toInt() and 0xFF
            val b = rgba[i++].toInt() and 0xFF
            val a = rgba[i++].toInt() and 0xFF
            pixels[p++] = (a shl 24) or (r shl 16) or (g shl 8) or b
        }
        val base = Bitmap.createBitmap(pixels, width, height, Bitmap.Config.ARGB_8888)
        if (rotationDegrees % 360 == 0) return base
        val matrix = Matrix().apply { postRotate(rotationDegrees.toFloat()) }
        val rotated = Bitmap.createBitmap(base, 0, 0, base.width, base.height, matrix, true)
        if (rotated !== base) {
            base.recycle()
        }
        return rotated
    }
}
