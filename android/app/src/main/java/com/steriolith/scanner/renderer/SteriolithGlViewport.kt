package com.steriolith.scanner.renderer

import android.content.Context
import android.graphics.Bitmap
import android.opengl.GLES30
import android.opengl.GLSurfaceView
import android.opengl.GLUtils
import android.opengl.Matrix
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import com.steriolith.stereo.NativeMeshResult
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import java.nio.IntBuffer
import javax.microedition.khronos.egl.EGLConfig
import javax.microedition.khronos.opengles.GL10
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt

enum class ShadingMode(val label: String) {
    TEXTURED("Textured"),
    CLAY("Clay"),
    WIREFRAME("Wireframe"),
    POINTS("Points"),
    DEPTH("Depth")
}

data class RulerMeasurement(
    val pointA: FloatArray? = null,
    val pointB: FloatArray? = null,
    val distanceMeters: Float? = null
)

class SteriolithGlSurfaceView(context: Context) : GLSurfaceView(context) {

    private val renderer = SteriolithMeshRenderer()
    private var rulerEnabled: Boolean = false
    private var onRulerChanged: ((RulerMeasurement) -> Unit)? = null

    private var lastX = 0f
    private var lastY = 0f
    private var lastPointerCount = 0

    private val scaleDetector = ScaleGestureDetector(
        context,
        object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
            override fun onScale(detector: ScaleGestureDetector): Boolean {
                renderer.zoomBy(detector.scaleFactor)
                requestRender()
                return true
            }
        }
    )

    private val gestureDetector = GestureDetector(
        context,
        object : GestureDetector.SimpleOnGestureListener() {
            override fun onDoubleTap(e: MotionEvent): Boolean {
                renderer.resetCamera()
                requestRender()
                return true
            }

            override fun onSingleTapConfirmed(e: MotionEvent): Boolean {
                if (rulerEnabled) {
                    val hit = renderer.pickRulerPoint(e.x, e.y)
                    if (hit != null) {
                        onRulerChanged?.invoke(hit)
                        requestRender()
                    }
                    return true
                }
                return false
            }
        }
    )

    init {
        setEGLContextClientVersion(3)
        setEGLConfigChooser(8, 8, 8, 8, 24, 0)
        setRenderer(renderer)
        renderMode = RENDERMODE_WHEN_DIRTY
    }

    fun setSceneData(mesh: NativeMeshResult?, albedoBitmap: Bitmap?, sensorOrientation: Int) {
        queueEvent {
            renderer.updateMesh(mesh, albedoBitmap, sensorOrientation)
        }
        requestRender()
    }

    fun setShadingMode(mode: ShadingMode) {
        queueEvent {
            renderer.setShadingMode(mode)
        }
        requestRender()
    }

    fun setRulerMode(enabled: Boolean, callback: (RulerMeasurement) -> Unit) {
        rulerEnabled = enabled
        onRulerChanged = callback
    }

    fun clearRuler() {
        queueEvent {
            renderer.clearRuler()
        }
        onRulerChanged?.invoke(RulerMeasurement())
        requestRender()
    }

    fun resetCameraView() {
        queueEvent {
            renderer.resetCamera()
        }
        requestRender()
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        scaleDetector.onTouchEvent(event)
        gestureDetector.onTouchEvent(event)

        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                lastX = event.x
                lastY = event.y
                lastPointerCount = 1
            }

            MotionEvent.ACTION_POINTER_DOWN -> {
                lastPointerCount = event.pointerCount
                if (event.pointerCount >= 2) {
                    lastX = (event.getX(0) + event.getX(1)) * 0.5f
                    lastY = (event.getY(0) + event.getY(1)) * 0.5f
                }
            }

            MotionEvent.ACTION_MOVE -> {
                if (!scaleDetector.isInProgress) {
                    if (event.pointerCount == 1 && lastPointerCount == 1) {
                        val dx = event.x - lastX
                        val dy = event.y - lastY
                        renderer.orbitBy(dx * 0.42f, dy * 0.42f)
                        requestRender()
                        lastX = event.x
                        lastY = event.y
                    } else if (event.pointerCount >= 2) {
                        val cx = (event.getX(0) + event.getX(1)) * 0.5f
                        val cy = (event.getY(0) + event.getY(1)) * 0.5f
                        val dx = cx - lastX
                        val dy = cy - lastY
                        renderer.panBy(dx, dy)
                        requestRender()
                        lastX = cx
                        lastY = cy
                        lastPointerCount = event.pointerCount
                    }
                }
            }

            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                lastPointerCount = 0
            }
        }
        return true
    }
}

private class SteriolithMeshRenderer : GLSurfaceView.Renderer {

    private var meshProgram = 0
    private var lineProgram = 0

    private var vboPos = 0
    private var vboNorm = 0
    private var vboUv = 0
    private var vboColor = 0
    private var vboDepth = 0
    private var iboTri = 0
    private var iboWire = 0
    private var albedoTexId = 0

    private var gridVbo = 0
    private var gridVertexCount = 0

    private var vertexCount = 0
    private var triIndexCount = 0
    private var wireIndexCount = 0

    @Volatile
    private var currentMesh: NativeMeshResult? = null
    private var pendingMesh: NativeMeshResult? = null
    private var pendingAlbedo: Bitmap? = null
    private var pendingUpload = false

    private var shadingMode: ShadingMode = ShadingMode.TEXTURED
    private var modelRollDegrees: Float = -90f

    // Camera orbit parameters around bounding center
    private var centerX = 0f
    private var centerY = 0f
    private var centerZ = -0.8f
    private var baseDistance = 1.0f

    private var yawDeg = 18f
    private var pitchDeg = -10f
    private var distance = 1.0f
    private var panX = 0f
    private var panY = 0f

    private var viewportW = 1
    private var viewportH = 1

    private val modelMatrix = FloatArray(16)
    private val viewMatrix = FloatArray(16)
    private val projMatrix = FloatArray(16)
    private val mvpMatrix = FloatArray(16)
    private val mvMatrix = FloatArray(16)

    // Ruler state in mesh local space
    private var rulerPointA: FloatArray? = null
    private var rulerPointB: FloatArray? = null

    fun updateMesh(mesh: NativeMeshResult?, albedo: Bitmap?, sensorOrientation: Int) {
        pendingMesh = mesh
        pendingAlbedo = albedo
        modelRollDegrees = -sensorOrientation.toFloat()
        pendingUpload = true
        if (mesh != null && mesh.vertexCount > 0) {
            computeBounds(mesh)
        }
    }

    fun setShadingMode(mode: ShadingMode) {
        shadingMode = mode
    }

    fun clearRuler() {
        rulerPointA = null
        rulerPointB = null
    }

    fun orbitBy(dYaw: Float, dPitch: Float) {
        yawDeg = (yawDeg - dYaw) % 360f
        pitchDeg = (pitchDeg + dPitch).coerceIn(-82f, 82f)
    }

    fun panBy(dxPx: Float, dyPx: Float) {
        val scale = distance * 0.0018f
        panX -= dxPx * scale
        panY += dyPx * scale
    }

    fun zoomBy(scaleFactor: Float) {
        if (scaleFactor > 0.01f) {
            distance = (distance / scaleFactor).coerceIn(0.14f, 4.5f)
        }
    }

    fun resetCamera() {
        yawDeg = 16f
        pitchDeg = -8f
        distance = baseDistance
        panX = 0f
        panY = 0f
    }

    private fun computeBounds(mesh: NativeMeshResult) {
        val pos = mesh.positions
        var minX = Float.POSITIVE_INFINITY
        var maxX = Float.NEGATIVE_INFINITY
        var minY = Float.POSITIVE_INFINITY
        var maxY = Float.NEGATIVE_INFINITY
        var minZ = Float.POSITIVE_INFINITY
        var maxZ = Float.NEGATIVE_INFINITY

        val step = max(1, (mesh.vertexCount / 4000))
        var i = 0
        while (i < mesh.vertexCount) {
            val x = pos[i * 3]
            val y = pos[i * 3 + 1]
            val z = pos[i * 3 + 2]
            if (x < minX) minX = x
            if (x > maxX) maxX = x
            if (y < minY) minY = y
            if (y > maxY) maxY = y
            if (z < minZ) minZ = z
            if (z > maxZ) maxZ = z
            i += step
        }

        if (minX.isFinite() && maxX.isFinite()) {
            centerX = (minX + maxX) * 0.5f
            centerY = (minY + maxY) * 0.5f
            centerZ = (minZ + maxZ) * 0.5f
            val span = max(max(maxX - minX, maxY - minY), maxZ - minZ).coerceAtLeast(0.18f)
            baseDistance = (span * 1.65f).coerceIn(0.35f, 2.8f)
            distance = baseDistance
            panX = 0f
            panY = 0f
        }
    }

    override fun onSurfaceCreated(gl: GL10?, config: EGLConfig?) {
        GLES30.glClearColor(0.043f, 0.051f, 0.063f, 1.0f) // #0B0D10 Obsidian Canvas
        GLES30.glEnable(GLES30.GL_DEPTH_TEST)
        GLES30.glDepthFunc(GLES30.GL_LEQUAL)

        meshProgram = buildProgram(MESH_VERTEX_SHADER, MESH_FRAGMENT_SHADER)
        lineProgram = buildProgram(LINE_VERTEX_SHADER, LINE_FRAGMENT_SHADER)

        val buffers = IntArray(8)
        GLES30.glGenBuffers(8, buffers, 0)
        vboPos = buffers[0]
        vboNorm = buffers[1]
        vboUv = buffers[2]
        vboColor = buffers[3]
        vboDepth = buffers[4]
        iboTri = buffers[5]
        iboWire = buffers[6]
        gridVbo = buffers[7]

        val textures = IntArray(1)
        GLES30.glGenTextures(1, textures, 0)
        albedoTexId = textures[0]

        uploadReferenceGrid()
        if (pendingMesh != null) {
            pendingUpload = true
        }
    }

    override fun onSurfaceChanged(gl: GL10?, width: Int, height: Int) {
        viewportW = max(1, width)
        viewportH = max(1, height)
        GLES30.glViewport(0, 0, viewportW, viewportH)
        val aspect = viewportW.toFloat() / viewportH.toFloat()
        Matrix.perspectiveM(projMatrix, 0, 44f, aspect, 0.03f, 25f)
    }

    override fun onDrawFrame(gl: GL10?) {
        GLES30.glClear(GLES30.GL_COLOR_BUFFER_BIT or GLES30.GL_DEPTH_BUFFER_BIT)

        if (pendingUpload) {
            uploadPendingMesh()
            pendingUpload = false
        }

        updateMatrices()

        // Draw subtle studio reference grid
        drawReferenceGrid()

        if (vertexCount > 0 && meshProgram != 0) {
            drawMesh()
        }

        // Draw 3D metric ruler markers and line on top
        drawRulerOverlay()
    }

    private fun updateMatrices() {
        // Model matrix: translate mesh centroid to origin, then roll upright by sensor orientation
        val toOrigin = FloatArray(16)
        val rollMat = FloatArray(16)
        Matrix.setIdentityM(toOrigin, 0)
        Matrix.translateM(toOrigin, 0, -centerX, -centerY, -centerZ)
        Matrix.setRotateM(rollMat, 0, modelRollDegrees, 0f, 0f, 1f)
        Matrix.multiplyMM(modelMatrix, 0, rollMat, 0, toOrigin, 0)

        // Orbit camera looking at (panX, panY, 0)
        val yawRad = Math.toRadians(yawDeg.toDouble())
        val pitchRad = Math.toRadians(pitchDeg.toDouble())
        val eyeX = panX + (distance * cos(pitchRad) * sin(yawRad)).toFloat()
        val eyeY = panY + (distance * sin(pitchRad)).toFloat()
        val eyeZ = (distance * cos(pitchRad) * cos(yawRad)).toFloat()

        Matrix.setLookAtM(viewMatrix, 0, eyeX, eyeY, eyeZ, panX, panY, 0f, 0f, 1f, 0f)
        Matrix.multiplyMM(mvMatrix, 0, viewMatrix, 0, modelMatrix, 0)
        Matrix.multiplyMM(mvpMatrix, 0, projMatrix, 0, mvMatrix, 0)
    }

    private fun uploadPendingMesh() {
        val mesh = pendingMesh
        currentMesh = mesh
        if (mesh == null || mesh.vertexCount == 0) {
            vertexCount = 0
            triIndexCount = 0
            wireIndexCount = 0
            return
        }

        vertexCount = mesh.vertexCount
        triIndexCount = mesh.indices.size

        uploadFloatVbo(vboPos, mesh.positions)
        uploadFloatVbo(vboNorm, mesh.normals)
        uploadFloatVbo(vboUv, mesh.uvs)
        uploadFloatVbo(vboColor, mesh.colors)
        uploadFloatVbo(vboDepth, mesh.depthNorm)
        uploadIntIbo(iboTri, mesh.indices)

        // Build wireframe edge indices (2 indices per triangle edge, cap to avoid memory spikes)
        val triCount = mesh.indices.size / 3
        val wireStep = if (triCount > 45_000) 2 else 1
        val sampledTris = (triCount + wireStep - 1) / wireStep
        val wireIndices = IntArray(sampledTris * 6)
        var wOut = 0
        var t = 0
        while (t < triCount) {
            val base = t * 3
            val i0 = mesh.indices[base]
            val i1 = mesh.indices[base + 1]
            val i2 = mesh.indices[base + 2]
            wireIndices[wOut++] = i0
            wireIndices[wOut++] = i1
            wireIndices[wOut++] = i1
            wireIndices[wOut++] = i2
            wireIndices[wOut++] = i2
            wireIndices[wOut++] = i0
            t += wireStep
        }
        wireIndexCount = wOut
        uploadIntIbo(iboWire, wireIndices)

        val bmp = pendingAlbedo
        if (bmp != null && !bmp.isRecycled) {
            GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, albedoTexId)
            GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MIN_FILTER, GLES30.GL_LINEAR)
            GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MAG_FILTER, GLES30.GL_LINEAR)
            GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_S, GLES30.GL_CLAMP_TO_EDGE)
            GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_T, GLES30.GL_CLAMP_TO_EDGE)
            GLUtils.texImage2D(GLES30.GL_TEXTURE_2D, 0, bmp, 0)
            GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, 0)
        }
    }

    private fun drawMesh() {
        GLES30.glUseProgram(meshProgram)

        val uMvp = GLES30.glGetUniformLocation(meshProgram, "uMvp")
        val uMv = GLES30.glGetUniformLocation(meshProgram, "uMv")
        val uMode = GLES30.glGetUniformLocation(meshProgram, "uMode")
        val uTex = GLES30.glGetUniformLocation(meshProgram, "uAlbedoTex")

        GLES30.glUniformMatrix4fv(uMvp, 1, false, mvpMatrix, 0)
        GLES30.glUniformMatrix4fv(uMv, 1, false, mvMatrix, 0)

        GLES30.glActiveTexture(GLES30.GL_TEXTURE0)
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, albedoTexId)
        GLES30.glUniform1i(uTex, 0)

        bindMeshAttributes()

        when (shadingMode) {
            ShadingMode.TEXTURED -> {
                GLES30.glUniform1i(uMode, 0)
                GLES30.glBindBuffer(GLES30.GL_ELEMENT_ARRAY_BUFFER, iboTri)
                GLES30.glDrawElements(GLES30.GL_TRIANGLES, triIndexCount, GLES30.GL_UNSIGNED_INT, 0)
            }

            ShadingMode.CLAY -> {
                GLES30.glUniform1i(uMode, 1)
                GLES30.glBindBuffer(GLES30.GL_ELEMENT_ARRAY_BUFFER, iboTri)
                GLES30.glDrawElements(GLES30.GL_TRIANGLES, triIndexCount, GLES30.GL_UNSIGNED_INT, 0)
            }

            ShadingMode.WIREFRAME -> {
                // Subtle dark clay base + crisp Stereo Cyan triangle edges
                GLES30.glEnable(GLES30.GL_POLYGON_OFFSET_FILL)
                GLES30.glPolygonOffset(1.2f, 1.2f)
                GLES30.glUniform1i(uMode, 4)
                GLES30.glBindBuffer(GLES30.GL_ELEMENT_ARRAY_BUFFER, iboTri)
                GLES30.glDrawElements(GLES30.GL_TRIANGLES, triIndexCount, GLES30.GL_UNSIGNED_INT, 0)
                GLES30.glDisable(GLES30.GL_POLYGON_OFFSET_FILL)

                GLES30.glUniform1i(uMode, 2)
                GLES30.glBindBuffer(GLES30.GL_ELEMENT_ARRAY_BUFFER, iboWire)
                GLES30.glDrawElements(GLES30.GL_LINES, wireIndexCount, GLES30.GL_UNSIGNED_INT, 0)
            }

            ShadingMode.POINTS -> {
                GLES30.glUniform1i(uMode, 5)
                GLES30.glDrawArrays(GLES30.GL_POINTS, 0, vertexCount)
            }

            ShadingMode.DEPTH -> {
                GLES30.glUniform1i(uMode, 3)
                GLES30.glBindBuffer(GLES30.GL_ELEMENT_ARRAY_BUFFER, iboTri)
                GLES30.glDrawElements(GLES30.GL_TRIANGLES, triIndexCount, GLES30.GL_UNSIGNED_INT, 0)
            }
        }

        GLES30.glBindBuffer(GLES30.GL_ELEMENT_ARRAY_BUFFER, 0)
        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, 0)
        for (loc in 0..4) GLES30.glDisableVertexAttribArray(loc)
    }

    private fun bindMeshAttributes() {
        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, vboPos)
        GLES30.glEnableVertexAttribArray(0)
        GLES30.glVertexAttribPointer(0, 3, GLES30.GL_FLOAT, false, 0, 0)

        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, vboNorm)
        GLES30.glEnableVertexAttribArray(1)
        GLES30.glVertexAttribPointer(1, 3, GLES30.GL_FLOAT, false, 0, 0)

        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, vboUv)
        GLES30.glEnableVertexAttribArray(2)
        GLES30.glVertexAttribPointer(2, 2, GLES30.GL_FLOAT, false, 0, 0)

        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, vboColor)
        GLES30.glEnableVertexAttribArray(3)
        GLES30.glVertexAttribPointer(3, 3, GLES30.GL_FLOAT, false, 0, 0)

        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, vboDepth)
        GLES30.glEnableVertexAttribArray(4)
        GLES30.glVertexAttribPointer(4, 1, GLES30.GL_FLOAT, false, 0, 0)
    }

    private fun uploadReferenceGrid() {
        val lines = ArrayList<Float>()
        val half = 0.8f
        val step = 0.1f
        val yFloor = -0.45f
        var v = -half
        while (v <= half + 0.001f) {
            lines.add(-half); lines.add(yFloor); lines.add(v)
            lines.add(half); lines.add(yFloor); lines.add(v)
            lines.add(v); lines.add(yFloor); lines.add(-half)
            lines.add(v); lines.add(yFloor); lines.add(half)
            v += step
        }
        gridVertexCount = lines.size / 3
        uploadFloatVbo(gridVbo, lines.toFloatArray())
    }

    private fun drawReferenceGrid() {
        if (lineProgram == 0 || gridVertexCount == 0) return
        val vp = FloatArray(16)
        Matrix.multiplyMM(vp, 0, projMatrix, 0, viewMatrix, 0)

        GLES30.glUseProgram(lineProgram)
        GLES30.glUniformMatrix4fv(GLES30.glGetUniformLocation(lineProgram, "uMvp"), 1, false, vp, 0)
        GLES30.glUniform4f(GLES30.glGetUniformLocation(lineProgram, "uColor"), 0.15f, 0.17f, 0.22f, 1.0f)
        GLES30.glUniform1f(GLES30.glGetUniformLocation(lineProgram, "uPointSize"), 1.0f)

        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, gridVbo)
        GLES30.glEnableVertexAttribArray(0)
        GLES30.glVertexAttribPointer(0, 3, GLES30.GL_FLOAT, false, 0, 0)
        GLES30.glDrawArrays(GLES30.GL_LINES, 0, gridVertexCount)
        GLES30.glDisableVertexAttribArray(0)
        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, 0)
    }

    private fun drawRulerOverlay() {
        val a = rulerPointA ?: return
        val b = rulerPointB
        if (lineProgram == 0) return

        GLES30.glDisable(GLES30.GL_DEPTH_TEST)
        GLES30.glUseProgram(lineProgram)
        GLES30.glUniformMatrix4fv(GLES30.glGetUniformLocation(lineProgram, "uMvp"), 1, false, mvpMatrix, 0)
        GLES30.glUniform4f(GLES30.glGetUniformLocation(lineProgram, "uColor"), 0.0f, 0.824f, 1.0f, 1.0f) // #00D2FF
        GLES30.glUniform1f(GLES30.glGetUniformLocation(lineProgram, "uPointSize"), 24.0f)

        val pts = if (b != null) {
            floatArrayOf(a[0], a[1], a[2], b[0], b[1], b[2])
        } else {
            floatArrayOf(a[0], a[1], a[2])
        }
        val fb = toDirectFloatBuffer(pts)
        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, 0)
        GLES30.glEnableVertexAttribArray(0)
        GLES30.glVertexAttribPointer(0, 3, GLES30.GL_FLOAT, false, 0, fb)

        if (b != null) {
            GLES30.glLineWidth(4.5f)
            GLES30.glDrawArrays(GLES30.GL_LINES, 0, 2)
        }
        GLES30.glDrawArrays(GLES30.GL_POINTS, 0, pts.size / 3)
        GLES30.glDisableVertexAttribArray(0)
        GLES30.glEnable(GLES30.GL_DEPTH_TEST)
    }

    /**
     * Unprojects screen touch (touchX, touchY) into mesh local space and runs
     * exact Möller–Trumbore ray-triangle intersection against the reconstructed metric mesh.
     */
    fun pickRulerPoint(touchX: Float, touchY: Float): RulerMeasurement? {
        val mesh = currentMesh ?: return null
        if (mesh.indices.isEmpty() || viewportW <= 0 || viewportH <= 0) return null

        val invMvp = FloatArray(16)
        if (!Matrix.invertM(invMvp, 0, mvpMatrix, 0)) return null

        val ndcX = (2f * touchX / viewportW.toFloat()) - 1f
        val ndcY = 1f - (2f * touchY / viewportH.toFloat())

        val nearNdc = floatArrayOf(ndcX, ndcY, -1f, 1f)
        val farNdc = floatArrayOf(ndcX, ndcY, 1f, 1f)
        val nearLocal = FloatArray(4)
        val farLocal = FloatArray(4)

        Matrix.multiplyMV(nearLocal, 0, invMvp, 0, nearNdc, 0)
        Matrix.multiplyMV(farLocal, 0, invMvp, 0, farNdc, 0)

        if (abs(nearLocal[3]) < 1e-6f || abs(farLocal[3]) < 1e-6f) return null

        val ox = nearLocal[0] / nearLocal[3]
        val oy = nearLocal[1] / nearLocal[3]
        val oz = nearLocal[2] / nearLocal[3]

        val fx = farLocal[0] / farLocal[3]
        val fy = farLocal[1] / farLocal[3]
        val fz = farLocal[2] / farLocal[3]

        var dx = fx - ox
        var dy = fy - oy
        var dz = fz - oz
        val dLen = sqrt(dx * dx + dy * dy + dz * dz)
        if (dLen < 1e-6f) return null
        dx /= dLen; dy /= dLen; dz /= dLen

        val pos = mesh.positions
        val idx = mesh.indices
        val triCount = idx.size / 3

        var bestT = Float.POSITIVE_INFINITY
        var hitX = 0f
        var hitY = 0f
        var hitZ = 0f

        for (t in 0 until triCount) {
            val i0 = idx[t * 3] * 3
            val i1 = idx[t * 3 + 1] * 3
            val i2 = idx[t * 3 + 2] * 3

            val v0x = pos[i0]; val v0y = pos[i0 + 1]; val v0z = pos[i0 + 2]
            val e1x = pos[i1] - v0x; val e1y = pos[i1 + 1] - v0y; val e1z = pos[i1 + 2] - v0z
            val e2x = pos[i2] - v0x; val e2y = pos[i2 + 1] - v0y; val e2z = pos[i2 + 2] - v0z

            // h = cross(d, e2)
            val hx = dy * e2z - dz * e2y
            val hy = dz * e2x - dx * e2z
            val hz = dx * e2y - dy * e2x

            val a = e1x * hx + e1y * hy + e1z * hz
            if (a > -1e-6f && a < 1e-6f) continue

            val f = 1f / a
            val sx = ox - v0x; val sy = oy - v0y; val sz = oz - v0z
            val u = f * (sx * hx + sy * hy + sz * hz)
            if (u < 0f || u > 1f) continue

            // q = cross(s, e1)
            val qx = sy * e1z - sz * e1y
            val qy = sz * e1x - sx * e1z
            val qz = sx * e1y - sy * e1x

            val v = f * (dx * qx + dy * qy + dz * qz)
            if (v < 0f || u + v > 1f) continue

            val rayT = f * (e2x * qx + e2y * qy + e2z * qz)
            if (rayT > 0.01f && rayT < bestT) {
                bestT = rayT
                hitX = ox + dx * rayT
                hitY = oy + dy * rayT
                hitZ = oz + dz * rayT
            }
        }

        if (!bestT.isFinite()) return null
        val picked = floatArrayOf(hitX, hitY, hitZ)

        if (rulerPointA == null || (rulerPointA != null && rulerPointB != null)) {
            rulerPointA = picked
            rulerPointB = null
            return RulerMeasurement(pointA = picked, pointB = null, distanceMeters = null)
        } else {
            rulerPointB = picked
            val a = rulerPointA!!
            val dist = sqrt(
                (picked[0] - a[0]) * (picked[0] - a[0]) +
                    (picked[1] - a[1]) * (picked[1] - a[1]) +
                    (picked[2] - a[2]) * (picked[2] - a[2])
            )
            return RulerMeasurement(pointA = a, pointB = picked, distanceMeters = dist)
        }
    }

    private fun uploadFloatVbo(vboId: Int, data: FloatArray) {
        val buffer = toDirectFloatBuffer(data)
        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, vboId)
        GLES30.glBufferData(GLES30.GL_ARRAY_BUFFER, data.size * 4, buffer, GLES30.GL_DYNAMIC_DRAW)
        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, 0)
    }

    private fun uploadIntIbo(iboId: Int, data: IntArray) {
        val bb = ByteBuffer.allocateDirect(data.size * 4).order(ByteOrder.nativeOrder())
        val ib: IntBuffer = bb.asIntBuffer()
        ib.put(data).position(0)
        GLES30.glBindBuffer(GLES30.GL_ELEMENT_ARRAY_BUFFER, iboId)
        GLES30.glBufferData(GLES30.GL_ELEMENT_ARRAY_BUFFER, data.size * 4, ib, GLES30.GL_DYNAMIC_DRAW)
        GLES30.glBindBuffer(GLES30.GL_ELEMENT_ARRAY_BUFFER, 0)
    }

    private fun toDirectFloatBuffer(data: FloatArray): FloatBuffer {
        val bb = ByteBuffer.allocateDirect(data.size * 4).order(ByteOrder.nativeOrder())
        return bb.asFloatBuffer().apply {
            put(data)
            position(0)
        }
    }

    private fun buildProgram(vsSource: String, fsSource: String): Int {
        val vs = compileShader(GLES30.GL_VERTEX_SHADER, vsSource)
        val fs = compileShader(GLES30.GL_FRAGMENT_SHADER, fsSource)
        val prog = GLES30.glCreateProgram()
        GLES30.glAttachShader(prog, vs)
        GLES30.glAttachShader(prog, fs)
        GLES30.glLinkProgram(prog)
        GLES30.glDeleteShader(vs)
        GLES30.glDeleteShader(fs)
        return prog
    }

    private fun compileShader(type: Int, src: String): Int {
        val shader = GLES30.glCreateShader(type)
        GLES30.glShaderSource(shader, src)
        GLES30.glCompileShader(shader)
        return shader
    }

    companion object {
        private const val MESH_VERTEX_SHADER = """#version 300 es
            layout(location = 0) in vec3 aPos;
            layout(location = 1) in vec3 aNormal;
            layout(location = 2) in vec2 aUv;
            layout(location = 3) in vec3 aColor;
            layout(location = 4) in float aDepthNorm;

            uniform mat4 uMvp;
            uniform mat4 uMv;

            out vec3 vNormalView;
            out vec2 vUv;
            out vec3 vColor;
            out float vDepthNorm;

            void main() {
                gl_Position = uMvp * vec4(aPos, 1.0);
                gl_PointSize = 3.5;
                vNormalView = normalize(mat3(uMv) * aNormal);
                vUv = aUv;
                vColor = aColor;
                vDepthNorm = aDepthNorm;
            }
        """

        private const val MESH_FRAGMENT_SHADER = """#version 300 es
            precision highp float;

            in vec3 vNormalView;
            in vec2 vUv;
            in vec3 vColor;
            in float vDepthNorm;

            uniform int uMode;
            uniform sampler2D uAlbedoTex;

            out vec4 fragColor;

            vec3 turboColormap(float x) {
                float t = clamp(x, 0.0, 1.0);
                vec4 r = vec4(0.11408901, 0.06288341, 0.22483372, 0.0);
                float rVal = clamp(0.13572138 + t * (4.61539260 + t * (-42.66032258 + t * (132.13108234 + t * (-152.94239396 + t * 59.28637943)))), 0.0, 1.0);
                float gVal = clamp(0.09140261 + t * (2.19418839 + t * (4.84296658 + t * (-14.18503333 + t * (4.27729857 + t * 2.82956604)))), 0.0, 1.0);
                float bVal = clamp(0.10667330 + t * (12.64194608 + t * (-60.58204836 + t * (110.36276771 + t * (-89.90310912 + t * 27.34824973)))), 0.0, 1.0);
                return vec3(rVal, gVal, bVal) + r.www;
            }

            void main() {
                vec3 n = normalize(vNormalView);
                if (!gl_FrontFacing) n = -n;
                vec3 keyDir = normalize(vec3(0.45, 0.65, 0.62));
                vec3 fillDir = normalize(vec3(-0.55, -0.25, 0.50));
                float key = max(dot(n, keyDir), 0.0);
                float fill = max(dot(n, fillDir), 0.0);
                float rim = pow(1.0 - max(dot(n, vec3(0.0, 0.0, 1.0)), 0.0), 2.2);

                if (uMode == 0) {
                    vec3 tex = texture(uAlbedoTex, vUv).rgb;
                    float light = 0.58 + 0.42 * key + 0.14 * fill;
                    fragColor = vec4(tex * light, 1.0);
                } else if (uMode == 1) {
                    vec3 clayBase = vec3(0.82, 0.85, 0.89);
                    vec3 shaded = clayBase * (0.26 + 0.70 * key + 0.18 * fill) + vec3(0.0, 0.25, 0.32) * rim * 0.35;
                    fragColor = vec4(shaded, 1.0);
                } else if (uMode == 2) {
                    fragColor = vec4(0.0, 0.824, 1.0, 1.0);
                } else if (uMode == 3) {
                    vec3 turbo = turboColormap(1.0 - vDepthNorm);
                    fragColor = vec4(turbo * (0.72 + 0.28 * key), 1.0);
                } else if (uMode == 4) {
                    fragColor = vec4(0.075, 0.090, 0.120, 1.0);
                } else {
                    fragColor = vec4(vColor, 1.0);
                }
            }
        """

        private const val LINE_VERTEX_SHADER = """#version 300 es
            layout(location = 0) in vec3 aPos;
            uniform mat4 uMvp;
            uniform float uPointSize;
            void main() {
                gl_Position = uMvp * vec4(aPos, 1.0);
                gl_PointSize = uPointSize;
            }
        """

        private const val LINE_FRAGMENT_SHADER = """#version 300 es
            precision mediump float;
            uniform vec4 uColor;
            out vec4 fragColor;
            void main() {
                fragColor = uColor;
            }
        """
    }
}
