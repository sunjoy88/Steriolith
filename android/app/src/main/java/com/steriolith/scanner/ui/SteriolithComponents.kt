package com.steriolith.scanner.ui

import android.graphics.Bitmap
import android.graphics.Matrix
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.steriolith.scanner.ui.theme.SteriolithColors

enum class ViewfinderMode(val label: String) {
    RGB("RGB"),
    DEPTH("Depth"),
    ANAGLYPH("Anaglyph"),
    SBS("SBS")
}

@Composable
fun SteriolithBrandMark(size: Dp = 44.dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val w = this.size.width
        val h = this.size.height
        val strokeW = (w * 0.055f).coerceAtLeast(1.8f)
        val radius = w * 0.31f
        val cy = h * 0.50f
        val leftCx = w * 0.36f
        val rightCx = w * 0.64f

        // Left Stereo Cyan aperture
        drawCircle(
            color = SteriolithColors.StereoCyan,
            radius = radius,
            center = Offset(leftCx, cy),
            style = Stroke(width = strokeW)
        )
        // Right Parallax Coral aperture
        drawCircle(
            color = SteriolithColors.ParallaxCoral,
            radius = radius,
            center = Offset(rightCx, cy),
            style = Stroke(width = strokeW)
        )

        // Isometric wireframe cube centered in the overlapping binocular intersection
        val cx = w * 0.50f
        val r = w * 0.145f
        val dx = r * 0.866f
        val dy = r * 0.5f

        val top = Offset(cx, cy - r)
        val topRight = Offset(cx + dx, cy - dy)
        val botRight = Offset(cx + dx, cy + dy)
        val bot = Offset(cx, cy + r)
        val botLeft = Offset(cx - dx, cy + dy)
        val topLeft = Offset(cx - dx, cy - dy)
        val center = Offset(cx, cy)

        val hex = Path().apply {
            moveTo(top.x, top.y)
            lineTo(topRight.x, topRight.y)
            lineTo(botRight.x, botRight.y)
            lineTo(bot.x, bot.y)
            lineTo(botLeft.x, botLeft.y)
            lineTo(topLeft.x, topLeft.y)
            close()
        }
        val cubeStroke = Stroke(width = strokeW * 0.8f, cap = StrokeCap.Round, join = StrokeJoin.Round)
        drawPath(hex, color = SteriolithColors.TechnicalWhite, style = cubeStroke)
        drawLine(SteriolithColors.TechnicalWhite, topLeft, center, strokeWidth = strokeW * 0.72f, cap = StrokeCap.Round)
        drawLine(SteriolithColors.TechnicalWhite, topRight, center, strokeWidth = strokeW * 0.72f, cap = StrokeCap.Round)
        drawLine(SteriolithColors.TechnicalWhite, bot, center, strokeWidth = strokeW * 0.72f, cap = StrokeCap.Round)
    }
}

object StereoShaderCompositor {

    private fun turboRgb(tInput: Float): Int {
        val t = tInput.coerceIn(0f, 1f)
        val r = (0.13572138f + t * (4.61539260f + t * (-42.66032258f + t * (132.13108234f + t * (-152.94239396f + t * 59.28637943f))))).coerceIn(0f, 1f)
        val g = (0.09140261f + t * (2.19418839f + t * (4.84296658f + t * (-14.18503333f + t * (4.27729857f + t * 2.82956604f))))).coerceIn(0f, 1f)
        val b = (0.10667330f + t * (12.64194608f + t * (-60.58204836f + t * (110.36276771f + t * (-89.90310912f + t * 27.34824973f))))).coerceIn(0f, 1f)
        return (0xFF shl 24) or ((r * 255f).toInt() shl 16) or ((g * 255f).toInt() shl 8) or (b * 255f).toInt()
    }

    private fun rotateIfNeeded(bmp: Bitmap, rotationDegrees: Int): Bitmap {
        if (rotationDegrees % 360 == 0) return bmp
        val m = Matrix().apply { postRotate(rotationDegrees.toFloat()) }
        val out = Bitmap.createBitmap(bmp, 0, 0, bmp.width, bmp.height, m, true)
        if (out !== bmp) bmp.recycle()
        return out
    }

    /**
     * Renders metric depth using Google Turbo LUT with #FF4D4D 45-degree diagonal hatching
     * on low-confidence or invalid occlusion regions.
     */
    fun composeDepthHeatmapBitmap(
        depthMm16: ShortArray,
        confidence: ByteArray,
        width: Int,
        height: Int,
        farClipM: Float = 2.0f,
        rotationDegrees: Int = 90
    ): Bitmap {
        val pixels = IntArray(width * height)
        val nearMm = 280f
        val farMm = (farClipM * 1000f).coerceAtLeast(600f)
        val invSpan = 1f / (farMm - nearMm)

        var idx = 0
        for (y in 0 until height) {
            for (x in 0 until width) {
                val dMm = depthMm16[idx].toInt() and 0xFFFF
                val conf = confidence[idx].toInt() and 0xFF
                if (dMm == 0 || conf < 42 || dMm > farMm.toInt()) {
                    // #FF4D4D 45-degree diagonal hatch on Obsidian background
                    val hatch = ((x + y) % 10) < 3
                    pixels[idx] = if (hatch) 0xFFFF4D4D.toInt() else 0xFF0E1117.toInt()
                } else {
                    val norm = ((dMm - nearMm) * invSpan).coerceIn(0f, 1f)
                    pixels[idx] = turboRgb(1f - norm)
                }
                idx++
            }
        }
        val base = Bitmap.createBitmap(pixels, width, height, Bitmap.Config.ARGB_8888)
        return rotateIfNeeded(base, rotationDegrees)
    }

    /**
     * Renders real-time Red-Cyan stereoscopic Anaglyph with horizontal zero-parallax shift.
     */
    fun composeAnaglyphBitmap(
        leftRgba: ByteArray,
        rightRgba: ByteArray,
        width: Int,
        height: Int,
        convergencePx: Int = 0,
        rotationDegrees: Int = 90
    ): Bitmap {
        val pixels = IntArray(width * height)
        var p = 0
        for (y in 0 until height) {
            val rowOff = y * width
            for (x in 0 until width) {
                val lx = (x + convergencePx).coerceIn(0, width - 1)
                val rx = (x - convergencePx).coerceIn(0, width - 1)
                val lIdx = (rowOff + lx) * 4
                val rIdx = (rowOff + rx) * 4

                // Red channel from Left (Ultrawide rectified), Green+Blue from Right (Main rectified)
                val r = leftRgba[lIdx].toInt() and 0xFF
                val g = rightRgba[rIdx + 1].toInt() and 0xFF
                val b = rightRgba[rIdx + 2].toInt() and 0xFF
                pixels[p++] = (0xFF shl 24) or (r shl 16) or (g shl 8) or b
            }
        }
        val base = Bitmap.createBitmap(pixels, width, height, Bitmap.Config.ARGB_8888)
        return rotateIfNeeded(base, rotationDegrees)
    }

    /**
     * Renders Side-by-Side (SBS) stereoscopic frame with center Stereo Cyan/Coral split guide.
     */
    fun composeSbsBitmap(
        leftRgba: ByteArray,
        rightRgba: ByteArray,
        width: Int,
        height: Int,
        convergencePx: Int = 0,
        rotationDegrees: Int = 90
    ): Bitmap {
        val leftBmp = rotateIfNeeded(
            rgbaToShiftedBitmap(leftRgba, width, height, convergencePx),
            rotationDegrees
        )
        val rightBmp = rotateIfNeeded(
            rgbaToShiftedBitmap(rightRgba, width, height, -convergencePx),
            rotationDegrees
        )
        val w = leftBmp.width
        val h = leftBmp.height
        val out = Bitmap.createBitmap(w * 2, h, Bitmap.Config.ARGB_8888)
        val canvas = android.graphics.Canvas(out)
        canvas.drawBitmap(leftBmp, 0f, 0f, null)
        canvas.drawBitmap(rightBmp, w.toFloat(), 0f, null)

        val splitPaint = android.graphics.Paint().apply {
            color = 0xFF00D2FF.toInt()
            strokeWidth = 2f
        }
        canvas.drawLine(w.toFloat(), 0f, w.toFloat(), h.toFloat(), splitPaint)
        leftBmp.recycle()
        rightBmp.recycle()
        return out
    }

    private fun rgbaToShiftedBitmap(rgba: ByteArray, width: Int, height: Int, shiftPx: Int): Bitmap {
        val pixels = IntArray(width * height)
        var p = 0
        for (y in 0 until height) {
            val rowOff = y * width
            for (x in 0 until width) {
                val sx = (x + shiftPx).coerceIn(0, width - 1)
                val idx = (rowOff + sx) * 4
                val r = rgba[idx].toInt() and 0xFF
                val g = rgba[idx + 1].toInt() and 0xFF
                val b = rgba[idx + 2].toInt() and 0xFF
                pixels[p++] = (0xFF shl 24) or (r shl 16) or (g shl 8) or b
            }
        }
        return Bitmap.createBitmap(pixels, width, height, Bitmap.Config.ARGB_8888)
    }
}
