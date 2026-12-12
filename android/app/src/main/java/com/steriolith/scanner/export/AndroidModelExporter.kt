package com.steriolith.scanner.export

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import com.steriolith.scanner.camera.YuvConverter
import com.steriolith.scanner.data.ScanProjectEntity
import com.steriolith.scanner.data.SteriolithDatabase
import com.steriolith.scanner.ui.StereoShaderCompositor
import com.steriolith.stereo.NativeMeshResult
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.BufferedOutputStream
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.OutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Locale
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

enum class ExportFormat(
    val title: String,
    val subtitle: String,
    val extension: String,
    val mimeType: String
) {
    GLB(
        title = "3D Model (.glb)",
        subtitle = "Binary glTF 2.0 with embedded PBR albedo texture",
        extension = "glb",
        mimeType = "model/gltf-binary"
    ),
    OBJ_ZIP(
        title = "Wavefront Mesh (.obj + .mtl + .png)",
        subtitle = "ZIP package with UV-mapped geometry and albedo",
        extension = "zip",
        mimeType = "application/zip"
    ),
    PLY(
        title = "Point Cloud (.ply)",
        subtitle = "Binary little-endian metric vertices, normals, and RGB",
        extension = "ply",
        mimeType = "application/octet-stream"
    ),
    STL(
        title = "3D Print STL (.stl)",
        subtitle = "Binary metric STL scaled to millimeters",
        extension = "stl",
        mimeType = "application/octet-stream"
    ),
    STEREO_ZIP(
        title = "Stereo Media + 16-bit Depth (.zip)",
        subtitle = "SBS pair, Anaglyph, Turbo depth map, raw 16-bit mm & JSON",
        extension = "zip",
        mimeType = "application/zip"
    )
}

data class ScanSessionData(
    val id: String,
    val title: String,
    val timestamp: Long,
    val width: Int,
    val height: Int,
    val sensorOrientation: Int,
    val fRect: Float,
    val cxRect: Float,
    val cyRect: Float,
    val baselineMeters: Float,
    val leftRectRgba: ByteArray,
    val rightRectRgba: ByteArray,
    val depthMm16: ShortArray,
    val confidence: ByteArray,
    val farClipM: Float = 2.0f,
    val tauEdgeM: Float = 0.05f,
    val wlsWeight: Float = 0.55f,
    val watertightCap: Boolean = false
)

object AndroidModelExporter {

    fun exportToStream(
        format: ExportFormat,
        scan: ScanSessionData,
        mesh: NativeMeshResult,
        output: OutputStream
    ) {
        when (format) {
            ExportFormat.GLB -> writeGlb(scan, mesh, output)
            ExportFormat.OBJ_ZIP -> writeObjZip(scan, mesh, output)
            ExportFormat.PLY -> writeBinaryPly(mesh, output)
            ExportFormat.STL -> writeBinaryStl(mesh, output)
            ExportFormat.STEREO_ZIP -> writeStereoMediaZip(scan, output)
        }
    }

    fun exportToShareFile(
        context: Context,
        format: ExportFormat,
        scan: ScanSessionData,
        mesh: NativeMeshResult
    ): File {
        val dir = File(context.cacheDir, "exports").apply { mkdirs() }
        val safeName = scan.title.lowercase(Locale.US)
            .replace(Regex("[^a-z0-9]+"), "_")
            .trim('_')
            .ifBlank { "steriolith_scan" }
        val suffix = when (format) {
            ExportFormat.OBJ_ZIP -> "${safeName}_obj.zip"
            ExportFormat.STEREO_ZIP -> "${safeName}_stereo.zip"
            else -> "$safeName.${format.extension}"
        }
        val outFile = File(dir, suffix)
        BufferedOutputStream(FileOutputStream(outFile)).use { bos ->
            exportToStream(format, scan, mesh, bos)
        }
        return outFile
    }

    private fun encodeBitmapPng(rgba: ByteArray, width: Int, height: Int, rotationDeg: Int = 0): ByteArray {
        val bmp = YuvConverter.rgbaToBitmap(rgba, width, height, rotationDeg)
        val baos = ByteArrayOutputStream()
        bmp.compress(Bitmap.CompressFormat.PNG, 100, baos)
        bmp.recycle()
        return baos.toByteArray()
    }

    private fun writeGlb(scan: ScanSessionData, mesh: NativeMeshResult, output: OutputStream) {
        val vCount = mesh.vertexCount
        val iCount = mesh.indices.size
        val pngBytes = encodeBitmapPng(scan.rightRectRgba, scan.width, scan.height, rotationDeg = 0)

        var minX = Float.POSITIVE_INFINITY; var maxX = Float.NEGATIVE_INFINITY
        var minY = Float.POSITIVE_INFINITY; var maxY = Float.NEGATIVE_INFINITY
        var minZ = Float.POSITIVE_INFINITY; var maxZ = Float.NEGATIVE_INFINITY
        for (i in 0 until vCount) {
            val x = mesh.positions[i * 3]
            val y = mesh.positions[i * 3 + 1]
            val z = mesh.positions[i * 3 + 2]
            if (x < minX) minX = x; if (x > maxX) maxX = x
            if (y < minY) minY = y; if (y > maxY) maxY = y
            if (z < minZ) minZ = z; if (z > maxZ) maxZ = z
        }
        if (!minX.isFinite()) {
            minX = 0f; maxX = 0f; minY = 0f; maxY = 0f; minZ = 0f; maxZ = 0f
        }

        val posBytesLen = mesh.positions.size * 4
        val normBytesLen = mesh.normals.size * 4
        val uvBytesLen = mesh.uvs.size * 4
        val idxBytesLen = iCount * 4
        val pngOffset = posBytesLen + normBytesLen + uvBytesLen + idxBytesLen
        val rawBinLen = pngOffset + pngBytes.size
        val paddedBinLen = (rawBinLen + 3) and 3.inv()

        val binBuf = ByteBuffer.allocate(paddedBinLen).order(ByteOrder.LITTLE_ENDIAN)
        for (f in mesh.positions) binBuf.putFloat(f)
        for (f in mesh.normals) binBuf.putFloat(f)
        for (f in mesh.uvs) binBuf.putFloat(f)
        for (idx in mesh.indices) binBuf.putInt(idx)
        binBuf.put(pngBytes)
        while (binBuf.position() < paddedBinLen) binBuf.put(0)

        val jsonText = buildString {
            append("""{"asset":{"version":"2.0","generator":"Steriolith Android NDK 1.0"},""")
            append(""""scene":0,"scenes":[{"nodes":[0]}],""")
            append(""""nodes":[{"mesh":0,"name":"SteriolithScan"}],""")
            append(""""materials":[{"name":"SteriolithAlbedo","doubleSided":true,"pbrMetallicRoughness":{"baseColorTexture":{"index":0},"metallicFactor":0.05,"roughnessFactor":0.74}}],""")
            append(""""textures":[{"source":0,"sampler":0}],""")
            append(""""samplers":[{"magFilter":9729,"minFilter":9729,"wrapS":33071,"wrapT":33071}],""")
            append(""""images":[{"bufferView":4,"mimeType":"image/png"}],""")
            append(""""meshes":[{"primitives":[{"attributes":{"POSITION":0,"NORMAL":1,"TEXCOORD_0":2},"indices":3,"material":0}]}],""")
            append(""""accessors":[""")
            append("""{"bufferView":0,"componentType":5126,"count":$vCount,"type":"VEC3","min":[$minX,$minY,$minZ],"max":[$maxX,$maxY,$maxZ]},""")
            append("""{"bufferView":1,"componentType":5126,"count":$vCount,"type":"VEC3"},""")
            append("""{"bufferView":2,"componentType":5126,"count":$vCount,"type":"VEC2"},""")
            append("""{"bufferView":3,"componentType":5125,"count":$iCount,"type":"SCALAR"}""")
            append("""],""")
            append(""""bufferViews":[""")
            append("""{"buffer":0,"byteOffset":0,"byteLength":$posBytesLen,"target":34962},""")
            append("""{"buffer":0,"byteOffset":$posBytesLen,"byteLength":$normBytesLen,"target":34962},""")
            append("""{"buffer":0,"byteOffset":${posBytesLen + normBytesLen},"byteLength":$uvBytesLen,"target":34962},""")
            append("""{"buffer":0,"byteOffset":${posBytesLen + normBytesLen + uvBytesLen},"byteLength":$idxBytesLen,"target":34963},""")
            append("""{"buffer":0,"byteOffset":$pngOffset,"byteLength":${pngBytes.size}}""")
            append("""],""")
            append(""""buffers":[{"byteLength":$paddedBinLen}]}""")
        }

        val jsonRaw = jsonText.toByteArray(Charsets.UTF_8)
        val paddedJsonLen = (jsonRaw.size + 3) and 3.inv()
        val totalLen = 12 + 8 + paddedJsonLen + 8 + paddedBinLen

        val header = ByteBuffer.allocate(12).order(ByteOrder.LITTLE_ENDIAN).apply {
            putInt(0x46546C67) // glTF
            putInt(2)
            putInt(totalLen)
        }
        output.write(header.array())

        val jsonChunkHeader = ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN).apply {
            putInt(paddedJsonLen)
            putInt(0x4E4F534A) // JSON
        }
        output.write(jsonChunkHeader.array())
        output.write(jsonRaw)
        for (p in jsonRaw.size until paddedJsonLen) output.write(0x20)

        val binChunkHeader = ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN).apply {
            putInt(paddedBinLen)
            putInt(0x004E4942) // BIN
        }
        output.write(binChunkHeader.array())
        output.write(binBuf.array())
        output.flush()
    }

    private fun writeObjZip(scan: ScanSessionData, mesh: NativeMeshResult, output: OutputStream) {
        val mtl = """
            newmtl steriolith_albedo
            Ka 1.000 1.000 1.000
            Kd 1.000 1.000 1.000
            Ks 0.080 0.080 0.080
            Ns 24.0
            d 1.0
            illum 2
            map_Kd albedo.png
        """.trimIndent().toByteArray(Charsets.UTF_8)

        val objSb = StringBuilder(mesh.vertexCount * 40)
        objSb.append("# Steriolith Metric 3D Mesh (units: meters)\n")
        objSb.append("mtllib scan.mtl\nusemtl steriolith_albedo\n")
        for (i in 0 until mesh.vertexCount) {
            objSb.append(
                String.format(
                    Locale.US,
                    "v %.5f %.5f %.5f\n",
                    mesh.positions[i * 3],
                    mesh.positions[i * 3 + 1],
                    mesh.positions[i * 3 + 2]
                )
            )
        }
        for (i in 0 until mesh.vertexCount) {
            objSb.append(
                String.format(
                    Locale.US,
                    "vt %.5f %.5f\n",
                    mesh.uvs[i * 2],
                    1.0f - mesh.uvs[i * 2 + 1]
                )
            )
        }
        for (i in 0 until mesh.vertexCount) {
            objSb.append(
                String.format(
                    Locale.US,
                    "vn %.4f %.4f %.4f\n",
                    mesh.normals[i * 3],
                    mesh.normals[i * 3 + 1],
                    mesh.normals[i * 3 + 2]
                )
            )
        }
        val triCount = mesh.indices.size / 3
        for (t in 0 until triCount) {
            val a = mesh.indices[t * 3] + 1
            val b = mesh.indices[t * 3 + 1] + 1
            val c = mesh.indices[t * 3 + 2] + 1
            objSb.append("f $a/$a/$a $b/$b/$b $c/$c/$c\n")
        }

        val albedoPng = encodeBitmapPng(scan.rightRectRgba, scan.width, scan.height, rotationDeg = 0)
        ZipOutputStream(output).use { zos ->
            zos.putNextEntry(ZipEntry("scan.obj"))
            zos.write(objSb.toString().toByteArray(Charsets.UTF_8))
            zos.closeEntry()

            zos.putNextEntry(ZipEntry("scan.mtl"))
            zos.write(mtl)
            zos.closeEntry()

            zos.putNextEntry(ZipEntry("albedo.png"))
            zos.write(albedoPng)
            zos.closeEntry()
        }
    }

    private fun writeBinaryPly(mesh: NativeMeshResult, output: OutputStream) {
        val vCount = mesh.vertexCount
        val fCount = mesh.indices.size / 3
        val header = buildString {
            append("ply\n")
            append("format binary_little_endian 1.0\n")
            append("comment Generated by Steriolith Metric 3D Scanner (meters)\n")
            append("element vertex $vCount\n")
            append("property float x\n")
            append("property float y\n")
            append("property float z\n")
            append("property float nx\n")
            append("property float ny\n")
            append("property float nz\n")
            append("property uchar red\n")
            append("property uchar green\n")
            append("property uchar blue\n")
            append("element face $fCount\n")
            append("property list uchar int vertex_indices\n")
            append("end_header\n")
        }
        output.write(header.toByteArray(Charsets.US_ASCII))

        val vBuf = ByteBuffer.allocate(vCount * 27).order(ByteOrder.LITTLE_ENDIAN)
        for (i in 0 until vCount) {
            vBuf.putFloat(mesh.positions[i * 3])
            vBuf.putFloat(mesh.positions[i * 3 + 1])
            vBuf.putFloat(mesh.positions[i * 3 + 2])
            vBuf.putFloat(mesh.normals[i * 3])
            vBuf.putFloat(mesh.normals[i * 3 + 1])
            vBuf.putFloat(mesh.normals[i * 3 + 2])
            vBuf.put((mesh.colors[i * 3] * 255f).toInt().coerceIn(0, 255).toByte())
            vBuf.put((mesh.colors[i * 3 + 1] * 255f).toInt().coerceIn(0, 255).toByte())
            vBuf.put((mesh.colors[i * 3 + 2] * 255f).toInt().coerceIn(0, 255).toByte())
        }
        output.write(vBuf.array())

        val fBuf = ByteBuffer.allocate(fCount * 13).order(ByteOrder.LITTLE_ENDIAN)
        for (t in 0 until fCount) {
            fBuf.put(3.toByte())
            fBuf.putInt(mesh.indices[t * 3])
            fBuf.putInt(mesh.indices[t * 3 + 1])
            fBuf.putInt(mesh.indices[t * 3 + 2])
        }
        output.write(fBuf.array())
        output.flush()
    }

    private fun writeBinaryStl(mesh: NativeMeshResult, output: OutputStream) {
        val fCount = mesh.indices.size / 3
        val header = ByteArray(80)
        val tag = "Steriolith Binary STL (units: millimeters)".toByteArray(Charsets.US_ASCII)
        System.arraycopy(tag, 0, header, 0, min(tag.size, 80))
        output.write(header)

        val countBuf = ByteBuffer.allocate(4).order(ByteOrder.LITTLE_ENDIAN).putInt(fCount)
        output.write(countBuf.array())

        val triBuf = ByteBuffer.allocate(50).order(ByteOrder.LITTLE_ENDIAN)
        val pos = mesh.positions
        for (t in 0 until fCount) {
            val i0 = mesh.indices[t * 3] * 3
            val i1 = mesh.indices[t * 3 + 1] * 3
            val i2 = mesh.indices[t * 3 + 2] * 3

            val ax = pos[i0] * 1000f; val ay = pos[i0 + 1] * 1000f; val az = pos[i0 + 2] * 1000f
            val bx = pos[i1] * 1000f; val by = pos[i1 + 1] * 1000f; val bz = pos[i1 + 2] * 1000f
            val cx = pos[i2] * 1000f; val cy = pos[i2 + 1] * 1000f; val cz = pos[i2 + 2] * 1000f

            val ux = bx - ax; val uy = by - ay; val uz = bz - az
            val vx = cx - ax; val vy = cy - ay; val vz = cz - az
            var nx = uy * vz - uz * vy
            var ny = uz * vx - ux * vz
            var nz = ux * vy - uy * vx
            val len = sqrt(nx * nx + ny * ny + nz * nz)
            if (len > 1e-6f) {
                nx /= len; ny /= len; nz /= len
            }

            triBuf.clear()
            triBuf.putFloat(nx); triBuf.putFloat(ny); triBuf.putFloat(nz)
            triBuf.putFloat(ax); triBuf.putFloat(ay); triBuf.putFloat(az)
            triBuf.putFloat(bx); triBuf.putFloat(by); triBuf.putFloat(bz)
            triBuf.putFloat(cx); triBuf.putFloat(cy); triBuf.putFloat(cz)
            triBuf.putShort(0)
            output.write(triBuf.array())
        }
        output.flush()
    }

    private fun writeStereoMediaZip(scan: ScanSessionData, output: OutputStream) {
        val sbsBmp = StereoShaderCompositor.composeSbsBitmap(
            leftRgba = scan.leftRectRgba,
            rightRgba = scan.rightRectRgba,
            width = scan.width,
            height = scan.height,
            convergencePx = 0,
            rotationDegrees = scan.sensorOrientation
        )
        val anaglyphBmp = StereoShaderCompositor.composeAnaglyphBitmap(
            leftRgba = scan.leftRectRgba,
            rightRgba = scan.rightRectRgba,
            width = scan.width,
            height = scan.height,
            convergencePx = 0,
            rotationDegrees = scan.sensorOrientation
        )
        val depthBmp = StereoShaderCompositor.composeDepthHeatmapBitmap(
            depthMm16 = scan.depthMm16,
            confidence = scan.confidence,
            width = scan.width,
            height = scan.height,
            farClipM = scan.farClipM,
            rotationDegrees = scan.sensorOrientation
        )

        val calibJson = JSONObject().apply {
            put("title", scan.title)
            put("width", scan.width)
            put("height", scan.height)
            put("sensorOrientationDeg", scan.sensorOrientation)
            put("fRectPx", scan.fRect.toDouble())
            put("cxRectPx", scan.cxRect.toDouble())
            put("cyRectPx", scan.cyRect.toDouble())
            put("baselineMeters", scan.baselineMeters.toDouble())
            put("farClipMeters", scan.farClipM.toDouble())
            put("depthEncoding", "little-endian uint16 millimeters (depth_16bit_mm.bin)")
        }.toString(2)

        val depthRaw = ByteBuffer.allocate(scan.depthMm16.size * 2).order(ByteOrder.LITTLE_ENDIAN)
        for (d in scan.depthMm16) depthRaw.putShort(d)

        ZipOutputStream(output).use { zos ->
            zos.putNextEntry(ZipEntry("stereo_sbs.png"))
            sbsBmp.compress(Bitmap.CompressFormat.PNG, 100, zos)
            zos.closeEntry()

            zos.putNextEntry(ZipEntry("stereo_anaglyph.png"))
            anaglyphBmp.compress(Bitmap.CompressFormat.PNG, 100, zos)
            zos.closeEntry()

            zos.putNextEntry(ZipEntry("depth_turbo_heatmap.png"))
            depthBmp.compress(Bitmap.CompressFormat.PNG, 100, zos)
            zos.closeEntry()

            zos.putNextEntry(ZipEntry("depth_16bit_mm.bin"))
            zos.write(depthRaw.array())
            zos.closeEntry()

            zos.putNextEntry(ZipEntry("calibration.json"))
            zos.write(calibJson.toByteArray(Charsets.UTF_8))
            zos.closeEntry()
        }
        sbsBmp.recycle()
        anaglyphBmp.recycle()
        depthBmp.recycle()
    }
}

class ScanRepository(
    private val context: Context,
    private val db: SteriolithDatabase
) {
    private val scansRoot: File
        get() = File(context.filesDir, "scans").apply { mkdirs() }

    suspend fun saveScan(scan: ScanSessionData, vertexCount: Int): ScanProjectEntity = withContext(Dispatchers.IO) {
        val folder = File(scansRoot, scan.id).apply { mkdirs() }

        // Save upright preview thumbnail
        val thumbBmp = YuvConverter.rgbaToBitmap(scan.rightRectRgba, scan.width, scan.height, scan.sensorOrientation)
        FileOutputStream(File(folder, "preview_thumb.jpg")).use { out ->
            thumbBmp.compress(Bitmap.CompressFormat.JPEG, 88, out)
        }
        thumbBmp.recycle()

        // Save native binary stereo buffers for instant non-destructive re-opening
        FileOutputStream(File(folder, "left_rect.rgba")).use { it.write(scan.leftRectRgba) }
        FileOutputStream(File(folder, "right_rect.rgba")).use { it.write(scan.rightRectRgba) }
        FileOutputStream(File(folder, "confidence.bin")).use { it.write(scan.confidence) }

        DataOutputStream(BufferedOutputStream(FileOutputStream(File(folder, "depth_16bit.bin")))).use { dos ->
            for (d in scan.depthMm16) dos.writeShort(d.toInt())
        }

        val meta = JSONObject().apply {
            put("id", scan.id)
            put("title", scan.title)
            put("timestamp", scan.timestamp)
            put("width", scan.width)
            put("height", scan.height)
            put("sensorOrientation", scan.sensorOrientation)
            put("fRect", scan.fRect.toDouble())
            put("cxRect", scan.cxRect.toDouble())
            put("cyRect", scan.cyRect.toDouble())
            put("baselineMeters", scan.baselineMeters.toDouble())
            put("farClipM", scan.farClipM.toDouble())
            put("tauEdgeM", scan.tauEdgeM.toDouble())
            put("wlsWeight", scan.wlsWeight.toDouble())
            put("watertightCap", scan.watertightCap)
        }
        File(folder, "calibration.json").writeText(meta.toString(2))

        val entity = ScanProjectEntity(
            id = scan.id,
            title = scan.title,
            timestamp = scan.timestamp,
            baselineMm = scan.baselineMeters * 1000f,
            vertexCount = vertexCount,
            folderPath = folder.absolutePath
        )
        db.scanProjectDao().upsert(entity)
        entity
    }

    suspend fun loadScan(entity: ScanProjectEntity): ScanSessionData? = withContext(Dispatchers.IO) {
        val folder = File(entity.folderPath)
        val metaFile = File(folder, "calibration.json")
        if (!metaFile.exists()) return@withContext null

        try {
            val meta = JSONObject(metaFile.readText())
            val w = meta.getInt("width")
            val h = meta.getInt("height")
            val left = File(folder, "left_rect.rgba").readBytes()
            val right = File(folder, "right_rect.rgba").readBytes()
            val conf = File(folder, "confidence.bin").readBytes()
            val depth = ShortArray(w * h)
            DataInputStream(FileInputStream(File(folder, "depth_16bit.bin"))).use { dis ->
                for (i in depth.indices) depth[i] = dis.readShort()
            }

            ScanSessionData(
                id = entity.id,
                title = entity.title,
                timestamp = entity.timestamp,
                width = w,
                height = h,
                sensorOrientation = meta.optInt("sensorOrientation", 90),
                fRect = meta.getDouble("fRect").toFloat(),
                cxRect = meta.getDouble("cxRect").toFloat(),
                cyRect = meta.getDouble("cyRect").toFloat(),
                baselineMeters = meta.getDouble("baselineMeters").toFloat(),
                leftRectRgba = left,
                rightRectRgba = right,
                depthMm16 = depth,
                confidence = conf,
                farClipM = meta.optDouble("farClipM", 2.0).toFloat(),
                tauEdgeM = meta.optDouble("tauEdgeM", 0.05).toFloat(),
                wlsWeight = meta.optDouble("wlsWeight", 0.55).toFloat(),
                watertightCap = meta.optBoolean("watertightCap", false)
            )
        } catch (_: Exception) {
            null
        }
    }

    suspend fun renameScan(entity: ScanProjectEntity, newTitle: String) = withContext(Dispatchers.IO) {
        db.scanProjectDao().upsert(entity.copy(title = newTitle))
    }

    suspend fun deleteScan(entity: ScanProjectEntity) = withContext(Dispatchers.IO) {
        db.scanProjectDao().delete(entity)
        val folder = File(entity.folderPath)
        if (folder.exists()) {
            folder.deleteRecursively()
        }
    }

    fun loadThumbnail(entity: ScanProjectEntity): Bitmap? {
        val f = File(entity.folderPath, "preview_thumb.jpg")
        return if (f.exists()) BitmapFactory.decodeFile(f.absolutePath) else null
    }
}
