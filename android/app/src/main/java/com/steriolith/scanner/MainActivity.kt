package com.steriolith.scanner

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.hardware.camera2.CameraManager
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.room.Room
import com.steriolith.scanner.camera.CameraCapabilityManager
import com.steriolith.scanner.camera.DualCameraProfile
import com.steriolith.scanner.data.ScanProjectEntity
import com.steriolith.scanner.data.SteriolithDatabase
import com.steriolith.scanner.export.AndroidModelExporter
import com.steriolith.scanner.export.ExportFormat
import com.steriolith.scanner.export.ScanRepository
import com.steriolith.scanner.export.ScanSessionData
import com.steriolith.scanner.ui.*
import com.steriolith.scanner.ui.theme.SteriolithColors
import com.steriolith.scanner.ui.theme.SteriolithTheme
import com.steriolith.scanner.ui.theme.TelemetryTextStyles
import com.steriolith.stereo.NativeMeshResult
import com.steriolith.stereo.StereoNativeBridge
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.Locale

private enum class AppRoute {
    CALIBRATION_GATE,
    CAPTURE_STUDIO,
    MODEL_INSPECTOR,
    SCAN_GALLERY
}

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val db = Room.databaseBuilder(
            applicationContext,
            SteriolithDatabase::class.java,
            "steriolith_scans.db"
        ).fallbackToDestructiveMigration().build()

        val repository = ScanRepository(applicationContext, db)

        setContent {
            SteriolithTheme {
                SteriolithRootApp(
                    db = db,
                    repository = repository
                )
            }
        }
    }
}

@Composable
private fun SteriolithRootApp(
    db: SteriolithDatabase,
    repository: ScanRepository
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    var route by remember { mutableStateOf(AppRoute.CALIBRATION_GATE) }
    var hasCameraPerm by remember {
        mutableStateOf(
            ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) ==
                PackageManager.PERMISSION_GRANTED
        )
    }

    var cameraProfile by remember { mutableStateOf<DualCameraProfile?>(null) }
    var probeCompleted by remember { mutableStateOf(false) }

    val savedScans by db.scanProjectDao().observeAll().collectAsState(initial = emptyList())
    val lastThumbBitmap = remember(savedScans.firstOrNull()?.id) {
        savedScans.firstOrNull()?.let { repository.loadThumbnail(it) }
    }

    var activeScan by remember { mutableStateOf<ScanSessionData?>(null) }
    var activeMesh by remember { mutableStateOf<NativeMeshResult?>(null) }
    var loadingSavedScan by remember { mutableStateOf(false) }

    // Export bottom sheet + SAF launcher state
    var showExportSheet by remember { mutableStateOf(false) }
    var exportScan by remember { mutableStateOf<ScanSessionData?>(null) }
    var exportMesh by remember { mutableStateOf<NativeMeshResult?>(null) }
    var pendingSafFormat by remember { mutableStateOf<ExportFormat?>(null) }
    var isExporting by remember { mutableStateOf(false) }
    var exportStatus by remember { mutableStateOf<String?>(null) }

    val safLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val uri = if (result.resultCode == Activity.RESULT_OK) result.data?.data else null
        val format = pendingSafFormat
        val scan = exportScan
        val mesh = exportMesh
        if (uri != null && format != null && scan != null && mesh != null) {
            isExporting = true
            exportStatus = null
            scope.launch(Dispatchers.IO) {
                try {
                    context.contentResolver.openOutputStream(uri)?.use { os ->
                        AndroidModelExporter.exportToStream(format, scan, mesh, os)
                    }
                    withContext(Dispatchers.Main) {
                        isExporting = false
                        exportStatus = "Saved ${format.title} to device storage"
                    }
                } catch (e: Exception) {
                    withContext(Dispatchers.Main) {
                        isExporting = false
                        exportStatus = "Export failed: ${e.message}"
                    }
                }
            }
        }
    }

    val permissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { granted ->
        hasCameraPerm = granted
    }

    // Probe real hardware cameras whenever camera permission is granted
    LaunchedEffect(hasCameraPerm) {
        if (hasCameraPerm) {
            val cm = context.getSystemService(CameraManager::class.java)
            cameraProfile = withContext(Dispatchers.Default) {
                CameraCapabilityManager(cm).probeDualBackCamera(preferredWidth = 640, preferredHeight = 480)
            }
            probeCompleted = true
        }
    }

    Surface(
        modifier = Modifier.fillMaxSize(),
        color = SteriolithColors.ObsidianCanvas
    ) {
        when (route) {
            AppRoute.CALIBRATION_GATE -> {
                CalibrationGateScreen(
                    hasCameraPermission = hasCameraPerm,
                    probeCompleted = probeCompleted,
                    profile = cameraProfile,
                    onRequestPermission = { permissionLauncher.launch(Manifest.permission.CAMERA) },
                    onUpdateBaselineMm = { mm ->
                        cameraProfile = cameraProfile?.withBaselineOverrideMm(mm)
                    },
                    onEnterStudio = { route = AppRoute.CAPTURE_STUDIO },
                    onOpenGallery = { route = AppRoute.SCAN_GALLERY },
                    savedScanCount = savedScans.size
                )
            }

            AppRoute.CAPTURE_STUDIO -> {
                val prof = cameraProfile
                if (prof == null) {
                    route = AppRoute.CALIBRATION_GATE
                } else {
                    CaptureStudioScreen(
                        profile = prof,
                        lastThumbBitmap = lastThumbBitmap,
                        savedScanCount = savedScans.size,
                        onOpenCalibration = { route = AppRoute.CALIBRATION_GATE },
                        onOpenGallery = { route = AppRoute.SCAN_GALLERY },
                        onScanCaptured = { scanData, meshResult ->
                            activeScan = scanData
                            activeMesh = meshResult
                            route = AppRoute.MODEL_INSPECTOR
                            scope.launch {
                                repository.saveScan(scanData, meshResult.vertexCount)
                            }
                        }
                    )
                }
            }

            AppRoute.MODEL_INSPECTOR -> {
                val scan = activeScan
                val mesh = activeMesh
                if (scan == null || mesh == null) {
                    route = AppRoute.CAPTURE_STUDIO
                } else {
                    ModelInspectorScreen(
                        scan = scan,
                        initialMesh = mesh,
                        onBackToCamera = {
                            route = if (cameraProfile != null) AppRoute.CAPTURE_STUDIO else AppRoute.CALIBRATION_GATE
                        },
                        onRenameScan = { newTitle ->
                            val updated = scan.copy(title = newTitle)
                            activeScan = updated
                            scope.launch {
                                val entity = savedScans.firstOrNull { it.id == scan.id }
                                if (entity != null) {
                                    repository.renameScan(entity, newTitle)
                                }
                            }
                        },
                        onMeshUpdated = { updatedScan, updatedMesh ->
                            activeScan = updatedScan
                            activeMesh = updatedMesh
                            scope.launch {
                                repository.saveScan(updatedScan, updatedMesh.vertexCount)
                            }
                        },
                        onRequestExport = { s, m ->
                            exportScan = s
                            exportMesh = m
                            exportStatus = null
                            showExportSheet = true
                        }
                    )
                }
            }

            AppRoute.SCAN_GALLERY -> {
                Box(modifier = Modifier.fillMaxSize()) {
                    ScanGalleryScreen(
                        scans = savedScans,
                        loadThumbnail = { entity -> repository.loadThumbnail(entity) },
                        onBack = {
                            route = if (cameraProfile != null) AppRoute.CAPTURE_STUDIO else AppRoute.CALIBRATION_GATE
                        },
                        onSelectScan = { entity: ScanProjectEntity ->
                            loadingSavedScan = true
                            scope.launch {
                                val loaded = repository.loadScan(entity)
                                if (loaded != null) {
                                    val rebuilt = withContext(Dispatchers.Default) {
                                        StereoNativeBridge.nativeBuildMesh(
                                            depthMm16 = loaded.depthMm16,
                                            albedoRgba = loaded.rightRectRgba,
                                            width = loaded.width,
                                            height = loaded.height,
                                            fRect = loaded.fRect,
                                            cxRect = loaded.cxRect,
                                            cyRect = loaded.cyRect,
                                            farClipM = loaded.farClipM,
                                            tauEdgeM = loaded.tauEdgeM,
                                            wlsWeight = loaded.wlsWeight,
                                            watertightCap = loaded.watertightCap
                                        )
                                    }
                                    activeScan = loaded
                                    activeMesh = rebuilt
                                    loadingSavedScan = false
                                    route = AppRoute.MODEL_INSPECTOR
                                } else {
                                    loadingSavedScan = false
                                }
                            }
                        },
                        onDeleteScan = { entity ->
                            scope.launch { repository.deleteScan(entity) }
                        }
                    )

                    if (loadingSavedScan) {
                        Box(
                            modifier = Modifier
                                .fillMaxSize()
                                .background(SteriolithColors.ObsidianCanvas.copy(alpha = 0.7f)),
                            contentAlignment = Alignment.Center
                        ) {
                            CircularProgressIndicator(color = SteriolithColors.StereoCyan)
                        }
                    }
                }
            }
        }

        if (showExportSheet && exportScan != null && exportMesh != null) {
            ExportBottomSheet(
                scanTitle = exportScan!!.title,
                isExporting = isExporting,
                statusMessage = exportStatus,
                onDismiss = { if (!isExporting) showExportSheet = false },
                onSaveWithSaf = { format ->
                    pendingSafFormat = format
                    val safeSlug = exportScan!!.title.lowercase(Locale.US)
                        .replace(Regex("[^a-z0-9]+"), "_")
                        .trim('_')
                        .ifBlank { "steriolith_scan" }
                    val fileName = when (format) {
                        ExportFormat.OBJ_ZIP -> "${safeSlug}_obj.zip"
                        ExportFormat.STEREO_ZIP -> "${safeSlug}_stereo.zip"
                        else -> "$safeSlug.${format.extension}"
                    }
                    val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = format.mimeType
                        putExtra(Intent.EXTRA_TITLE, fileName)
                    }
                    safLauncher.launch(intent)
                },
                onShareFile = { format ->
                    val scan = exportScan ?: return@ExportBottomSheet
                    val mesh = exportMesh ?: return@ExportBottomSheet
                    isExporting = true
                    exportStatus = null
                    scope.launch(Dispatchers.IO) {
                        try {
                            val file = AndroidModelExporter.exportToShareFile(context, format, scan, mesh)
                            val uri = FileProvider.getUriForFile(
                                context,
                                "${context.packageName}.fileprovider",
                                file
                            )
                            val shareIntent = Intent(Intent.ACTION_SEND).apply {
                                type = format.mimeType
                                putExtra(Intent.EXTRA_STREAM, uri)
                                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                            }
                            withContext(Dispatchers.Main) {
                                isExporting = false
                                context.startActivity(Intent.createChooser(shareIntent, "Share ${format.title}"))
                            }
                        } catch (e: Exception) {
                            withContext(Dispatchers.Main) {
                                isExporting = false
                                exportStatus = "Share failed: ${e.message}"
                            }
                        }
                    }
                }
            )
        }
    }
}

@Composable
private fun CalibrationGateScreen(
    hasCameraPermission: Boolean,
    probeCompleted: Boolean,
    profile: DualCameraProfile?,
    savedScanCount: Int,
    onRequestPermission: () -> Unit,
    onUpdateBaselineMm: (Float) -> Unit,
    onEnterStudio: () -> Unit,
    onOpenGallery: () -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(SteriolithColors.ObsidianCanvas)
            .systemBarsPadding()
            .verticalScroll(rememberScrollState())
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp)
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(14.dp),
            modifier = Modifier.padding(top = 8.dp)
        ) {
            SteriolithBrandMark(size = 52.dp)
            Column {
                Text(
                    text = "STERIOLITH",
                    style = MaterialTheme.typography.headlineMedium,
                    color = SteriolithColors.TechnicalWhite
                )
                Text(
                    text = "DUAL-SENSOR METRIC 3D SCANNER",
                    style = TelemetryTextStyles.MeshCounter,
                    color = SteriolithColors.StereoCyan
                )
            }
        }

        if (!hasCameraPermission) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(16.dp))
                    .background(SteriolithColors.AnodizedSlate)
                    .border(1.dp, SteriolithColors.SurfaceBorderHairline, RoundedCornerShape(16.dp))
                    .padding(18.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Text(
                    text = "Camera2 Multi-Sensor Access Required",
                    style = MaterialTheme.typography.titleMedium,
                    color = SteriolithColors.TechnicalWhite
                )
                Text(
                    text = "Steriolith opens your rear Main Wide and Ultrawide physical lenses simultaneously to compute rectified stereoscopic depth and metric 3D meshes.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = SteriolithColors.MutedSlate
                )
                Button(
                    onClick = onRequestPermission,
                    colors = ButtonDefaults.buttonColors(
                        containerColor = SteriolithColors.StereoCyan,
                        contentColor = SteriolithColors.ObsidianCanvas
                    ),
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text("Grant Camera Permission", fontWeight = FontWeight.SemiBold)
                }
            }
        } else if (!probeCompleted) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(SteriolithColors.AnodizedSlate)
                    .padding(18.dp)
            ) {
                CircularProgressIndicator(
                    modifier = Modifier.size(20.dp),
                    strokeWidth = 2.dp,
                    color = SteriolithColors.StereoCyan
                )
                Text("Probing logical multi-camera hardware...", color = SteriolithColors.TechnicalWhite)
            }
        } else if (profile != null) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(16.dp))
                    .background(SteriolithColors.AnodizedSlate)
                    .border(1.dp, SteriolithColors.SurfaceBorderHairline, RoundedCornerShape(16.dp))
                    .padding(18.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Text(
                    text = "Optical Hardware Verified",
                    style = MaterialTheme.typography.titleMedium,
                    color = SteriolithColors.LaserEmerald
                )

                TelemetryRow("Logical Multi-Camera ID", profile.logicalCameraId)
                TelemetryRow(
                    "Main Wide Sensor",
                    "Physical ID ${profile.mainSensor.physicalId} · ${String.format(Locale.US, "%.2f", profile.mainSensor.focalLengthMm)} mm"
                )
                TelemetryRow(
                    "Ultrawide Sensor",
                    "Physical ID ${profile.ultraSensor.physicalId} · ${String.format(Locale.US, "%.2f", profile.ultraSensor.focalLengthMm)} mm"
                )
                TelemetryRow(
                    "Stereo Capture Stream",
                    "${profile.captureWidth} × ${profile.captureHeight} YUV_420_888"
                )
                TelemetryRow(
                    "Frame Sync Mode",
                    if (profile.isHardwareCalibratedSync) "CALIBRATED (Hardware Sync)" else "APPROXIMATE (Timestamp Sync)"
                )
                TelemetryRow(
                    "Effective Baseline (B)",
                    String.format(Locale.US, "%.1f mm", profile.baselineMeters * 1000f)
                )

                HorizontalDivider(color = SteriolithColors.SurfaceBorderHairline)

                if (!profile.hasFactoryExtrinsics) {
                    Text(
                        text = "Factory lens pose translation was reported as 0.0 mm by this device HAL. Using 18.4 mm baseline — adjust below to match the physical lens center spacing for exact metric scale.",
                        style = TelemetryTextStyles.MeshCounter,
                        color = SteriolithColors.ParallaxCoral
                    )
                } else {
                    Text(
                        text = "Fine-tune physical lens baseline (mm) if needed for metric calibration:",
                        style = TelemetryTextStyles.MeshCounter,
                        color = SteriolithColors.MutedSlate
                    )
                }

                var sliderMm by remember(profile.baselineMeters) {
                    mutableFloatStateOf((profile.baselineMeters * 1000f).coerceIn(8f, 45f))
                }
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Slider(
                        value = sliderMm,
                        onValueChange = {
                            sliderMm = it
                            onUpdateBaselineMm(it)
                        },
                        valueRange = 8f..45f,
                        colors = SliderDefaults.colors(
                            thumbColor = SteriolithColors.StereoCyan,
                            activeTrackColor = SteriolithColors.StereoCyan
                        ),
                        modifier = Modifier.weight(1f)
                    )
                    Text(
                        text = String.format(Locale.US, "%.1f mm", sliderMm),
                        style = TelemetryTextStyles.BaselineReadout,
                        color = SteriolithColors.StereoCyan,
                        modifier = Modifier.width(66.dp)
                    )
                }
            }

            Button(
                onClick = onEnterStudio,
                colors = ButtonDefaults.buttonColors(
                    containerColor = SteriolithColors.StereoCyan,
                    contentColor = SteriolithColors.ObsidianCanvas
                ),
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(54.dp)
            ) {
                Text(
                    text = "Launch Live Capture Studio",
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.SemiBold
                )
            }
        } else {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(16.dp))
                    .background(SteriolithColors.AnodizedSlate)
                    .border(1.dp, SteriolithColors.ParallaxCoral.copy(alpha = 0.6f), RoundedCornerShape(16.dp))
                    .padding(18.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Text(
                    text = "Logical Multi-Camera Not Exposed",
                    style = MaterialTheme.typography.titleMedium,
                    color = SteriolithColors.ParallaxCoral
                )
                Text(
                    text = "This device's Camera2 HAL did not report REQUEST_AVAILABLE_CAPABILITIES_LOGICAL_MULTI_CAMERA with two physical rear lenses.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = SteriolithColors.MutedSlate
                )
            }
        }

        if (savedScanCount > 0) {
            OutlinedButton(
                onClick = onOpenGallery,
                shape = RoundedCornerShape(12.dp),
                border = androidx.compose.foundation.BorderStroke(1.dp, SteriolithColors.SurfaceBorderHairline),
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(
                    text = "Open Scan Library ($savedScanCount saved)",
                    color = SteriolithColors.TechnicalWhite
                )
            }
        }
    }
}

@Composable
private fun TelemetryRow(label: String, value: String) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.bodyMedium,
            color = SteriolithColors.MutedSlate
        )
        Text(
            text = value,
            style = TelemetryTextStyles.BaselineReadout,
            color = SteriolithColors.TechnicalWhite
        )
    }
}
