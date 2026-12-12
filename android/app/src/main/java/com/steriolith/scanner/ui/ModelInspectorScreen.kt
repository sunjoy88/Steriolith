package com.steriolith.scanner.ui

import android.graphics.Bitmap
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.CenterFocusStrong
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.IosShare
import androidx.compose.material.icons.filled.Straighten
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import com.steriolith.scanner.camera.YuvConverter
import com.steriolith.scanner.export.ScanSessionData
import com.steriolith.scanner.renderer.RulerMeasurement
import com.steriolith.scanner.renderer.ShadingMode
import com.steriolith.scanner.renderer.SteriolithGlSurfaceView
import com.steriolith.scanner.ui.theme.SteriolithColors
import com.steriolith.scanner.ui.theme.TelemetryTextStyles
import com.steriolith.stereo.NativeMeshResult
import com.steriolith.stereo.StereoNativeBridge
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import java.util.Locale

@Composable
fun ModelInspectorScreen(
    scan: ScanSessionData,
    initialMesh: NativeMeshResult,
    onBackToCamera: () -> Unit,
    onRenameScan: (String) -> Unit,
    onMeshUpdated: (ScanSessionData, NativeMeshResult) -> Unit,
    onRequestExport: (ScanSessionData, NativeMeshResult) -> Unit
) {
    var titleText by remember(scan.id) { mutableStateOf(scan.title) }
    var showRenameDialog by remember { mutableStateOf(false) }

    var shadingMode by remember { mutableStateOf(ShadingMode.TEXTURED) }
    var rulerActive by remember { mutableStateOf(false) }
    var rulerMeasurement by remember { mutableStateOf(RulerMeasurement()) }
    var showTuningPanel by remember { mutableStateOf(false) }

    var farClipM by remember(scan.id) { mutableFloatStateOf(scan.farClipM) }
    var tauEdgeMm by remember(scan.id) { mutableFloatStateOf(scan.tauEdgeM * 1000f) }
    var wlsWeight by remember(scan.id) { mutableFloatStateOf(scan.wlsWeight) }
    var watertightCap by remember(scan.id) { mutableStateOf(scan.watertightCap) }

    var activeMesh by remember(scan.id) { mutableStateOf(initialMesh) }
    var isRebuilding by remember { mutableStateOf(false) }
    var glViewRef by remember { mutableStateOf<SteriolithGlSurfaceView?>(null) }

    val albedoBitmap: Bitmap = remember(scan.id) {
        YuvConverter.rgbaToBitmap(scan.rightRectRgba, scan.width, scan.height, rotationDegrees = 0)
    }

    DisposableEffect(scan.id) {
        onDispose {
            if (!albedoBitmap.isRecycled) albedoBitmap.recycle()
        }
    }

    // Debounced non-destructive live mesh rebuild when tuning parameters change
    LaunchedEffect(farClipM, tauEdgeMm, wlsWeight, watertightCap) {
        val unchanged =
            farClipM == scan.farClipM &&
                tauEdgeMm == scan.tauEdgeM * 1000f &&
                wlsWeight == scan.wlsWeight &&
                watertightCap == scan.watertightCap
        if (unchanged) return@LaunchedEffect

        delay(120L)
        isRebuilding = true
        val rebuilt = withContext(Dispatchers.Default) {
            StereoNativeBridge.nativeBuildMesh(
                depthMm16 = scan.depthMm16,
                albedoRgba = scan.rightRectRgba,
                width = scan.width,
                height = scan.height,
                fRect = scan.fRect,
                cxRect = scan.cxRect,
                cyRect = scan.cyRect,
                farClipM = farClipM,
                tauEdgeM = tauEdgeMm / 1000f,
                wlsWeight = wlsWeight,
                watertightCap = watertightCap
            )
        }
        activeMesh = rebuilt
        isRebuilding = false
        glViewRef?.setSceneData(rebuilt, albedoBitmap, scan.sensorOrientation)
        onMeshUpdated(
            scan.copy(
                title = titleText,
                farClipM = farClipM,
                tauEdgeM = tauEdgeMm / 1000f,
                wlsWeight = wlsWeight,
                watertightCap = watertightCap
            ),
            rebuilt
        )
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(SteriolithColors.ObsidianCanvas)
            .systemBarsPadding()
    ) {
        // Top Action Bar
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(SteriolithColors.AnodizedSlate)
                .border(0.5.dp, SteriolithColors.SurfaceBorderHairline)
                .padding(horizontal = 8.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.weight(1f)
            ) {
                IconButton(onClick = onBackToCamera) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                        contentDescription = "Back to Camera",
                        tint = SteriolithColors.TechnicalWhite
                    )
                }
                Column(
                    modifier = Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .clickable { showRenameDialog = true }
                        .padding(horizontal = 6.dp, vertical = 2.dp)
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        Text(
                            text = titleText,
                            style = MaterialTheme.typography.titleMedium,
                            color = SteriolithColors.TechnicalWhite,
                            maxLines = 1
                        )
                        Icon(
                            imageVector = Icons.Default.Edit,
                            contentDescription = "Rename",
                            tint = SteriolithColors.MutedSlate,
                            modifier = Modifier.size(14.dp)
                        )
                    }
                    Text(
                        text = "${activeMesh.vertexCount / 1000}k verts · ${activeMesh.triangleCount / 1000}k tris · B ${String.format(Locale.US, "%.1f", scan.baselineMeters * 1000f)}mm",
                        style = TelemetryTextStyles.MeshCounter,
                        color = SteriolithColors.MutedSlate
                    )
                }
            }

            Button(
                onClick = {
                    val currentScan = scan.copy(
                        title = titleText,
                        farClipM = farClipM,
                        tauEdgeM = tauEdgeMm / 1000f,
                        wlsWeight = wlsWeight,
                        watertightCap = watertightCap
                    )
                    onRequestExport(currentScan, activeMesh)
                },
                colors = ButtonDefaults.buttonColors(
                    containerColor = SteriolithColors.StereoCyan,
                    contentColor = SteriolithColors.ObsidianCanvas
                ),
                shape = RoundedCornerShape(10.dp),
                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp)
            ) {
                Icon(
                    imageVector = Icons.Default.IosShare,
                    contentDescription = null,
                    modifier = Modifier.size(16.dp)
                )
                Spacer(Modifier.width(6.dp))
                Text("Export", fontWeight = FontWeight.SemiBold)
            }
        }

        // 60fps OpenGL ES 3.0 3D Viewport
        Box(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
        ) {
            AndroidView(
                modifier = Modifier.fillMaxSize(),
                factory = { ctx ->
                    SteriolithGlSurfaceView(ctx).apply {
                        glViewRef = this
                        setSceneData(activeMesh, albedoBitmap, scan.sensorOrientation)
                        setShadingMode(shadingMode)
                        setRulerMode(rulerActive) { m -> rulerMeasurement = m }
                    }
                },
                update = { view ->
                    view.setShadingMode(shadingMode)
                    view.setRulerMode(rulerActive) { m -> rulerMeasurement = m }
                }
            )

            // Metric Ruler Floating Readout
            if (rulerActive) {
                Row(
                    modifier = Modifier
                        .align(Alignment.TopCenter)
                        .padding(top = 12.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(SteriolithColors.AnodizedSlate.copy(alpha = 0.92f))
                        .border(1.dp, SteriolithColors.StereoCyan, RoundedCornerShape(10.dp))
                        .padding(horizontal = 14.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Icon(
                        imageVector = Icons.Default.Straighten,
                        contentDescription = null,
                        tint = SteriolithColors.StereoCyan,
                        modifier = Modifier.size(18.dp)
                    )
                    val distM = rulerMeasurement.distanceMeters
                    Text(
                        text = when {
                            distM != null -> String.format(
                                Locale.US,
                                "%.1f mm  (%.2f cm)",
                                distM * 1000f,
                                distM * 100f
                            )
                            rulerMeasurement.pointA != null -> "Tap second surface point..."
                            else -> "Tap two points on 3D mesh to measure"
                        },
                        style = TelemetryTextStyles.BaselineReadout,
                        color = SteriolithColors.TechnicalWhite
                    )
                    if (rulerMeasurement.pointA != null) {
                        Icon(
                            imageVector = Icons.Default.Close,
                            contentDescription = "Clear measurement",
                            tint = SteriolithColors.MutedSlate,
                            modifier = Modifier
                                .size(18.dp)
                                .clickable { glViewRef?.clearRuler() }
                        )
                    }
                }
            }

            // Rebuilding pill
            if (isRebuilding) {
                Row(
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .padding(bottom = 12.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .background(SteriolithColors.AnodizedSlate.copy(alpha = 0.9f))
                        .border(0.5.dp, SteriolithColors.StereoCyan, RoundedCornerShape(8.dp))
                        .padding(horizontal = 12.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(14.dp),
                        strokeWidth = 2.dp,
                        color = SteriolithColors.StereoCyan
                    )
                    Text(
                        text = "Retriangulating...",
                        style = TelemetryTextStyles.MeshCounter,
                        color = SteriolithColors.TechnicalWhite
                    )
                }
            }

            // Camera Reset & Ruler FAB Controls (bottom-right of 3D viewport)
            Column(
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                IconButton(
                    onClick = {
                        rulerActive = !rulerActive
                        if (!rulerActive) glViewRef?.clearRuler()
                    },
                    modifier = Modifier
                        .size(44.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(
                            if (rulerActive) SteriolithColors.StereoCyan else SteriolithColors.AnodizedSlate.copy(alpha = 0.9f)
                        )
                        .border(1.dp, SteriolithColors.SurfaceBorderHairline, RoundedCornerShape(12.dp))
                ) {
                    Icon(
                        imageVector = Icons.Default.Straighten,
                        contentDescription = "Metric Ruler",
                        tint = if (rulerActive) SteriolithColors.ObsidianCanvas else SteriolithColors.TechnicalWhite
                    )
                }

                IconButton(
                    onClick = { glViewRef?.resetCameraView() },
                    modifier = Modifier
                        .size(44.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(SteriolithColors.AnodizedSlate.copy(alpha = 0.9f))
                        .border(1.dp, SteriolithColors.SurfaceBorderHairline, RoundedCornerShape(12.dp))
                ) {
                    Icon(
                        imageVector = Icons.Default.CenterFocusStrong,
                        contentDescription = "Reset Orbit",
                        tint = SteriolithColors.TechnicalWhite
                    )
                }
            }
        }

        // Bottom Shading + Non-Destructive Mesh Tuning Deck
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(SteriolithColors.AnodizedSlate)
                .border(0.5.dp, SteriolithColors.SurfaceBorderHairline)
                .padding(horizontal = 14.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            // 5-Mode Shading Switcher + Tuning Toggle
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                Row(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(10.dp))
                        .background(SteriolithColors.ObsidianCanvas)
                        .border(0.5.dp, SteriolithColors.SurfaceBorderHairline, RoundedCornerShape(10.dp))
                        .padding(3.dp),
                    horizontalArrangement = Arrangement.spacedBy(2.dp)
                ) {
                    ShadingMode.entries.forEach { mode ->
                        val selected = mode == shadingMode
                        Box(
                            modifier = Modifier
                                .weight(1f)
                                .clip(RoundedCornerShape(7.dp))
                                .background(if (selected) SteriolithColors.StereoCyan else Color.Transparent)
                                .clickable { shadingMode = mode }
                                .padding(vertical = 7.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            Text(
                                text = mode.label,
                                fontSize = 11.sp,
                                maxLines = 1,
                                fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                                color = if (selected) SteriolithColors.ObsidianCanvas else SteriolithColors.MutedSlate
                            )
                        }
                    }
                }

                IconButton(
                    onClick = { showTuningPanel = !showTuningPanel },
                    modifier = Modifier
                        .size(38.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(
                            if (showTuningPanel) SteriolithColors.StereoCyan else SteriolithColors.ObsidianCanvas
                        )
                        .border(0.5.dp, SteriolithColors.SurfaceBorderHairline, RoundedCornerShape(10.dp))
                ) {
                    Icon(
                        imageVector = Icons.Default.Tune,
                        contentDescription = "Mesh Tuning",
                        tint = if (showTuningPanel) SteriolithColors.ObsidianCanvas else SteriolithColors.TechnicalWhite,
                        modifier = Modifier.size(18.dp)
                    )
                }
            }

            // Expandable Non-Destructive Mesh Sliders
            AnimatedVisibility(visible = showTuningPanel) {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    TuningSliderRow(
                        label = "Far Clip",
                        valueText = String.format(Locale.US, "%.2f m", farClipM),
                        value = farClipM,
                        range = 0.5f..3.0f,
                        onValueChange = { farClipM = it }
                    )
                    TuningSliderRow(
                        label = "Edge Cut (τ)",
                        valueText = String.format(Locale.US, "%.0f mm", tauEdgeMm),
                        value = tauEdgeMm,
                        range = 20f..150f,
                        onValueChange = { tauEdgeMm = it }
                    )
                    TuningSliderRow(
                        label = "WLS Smoothing",
                        valueText = "${(wlsWeight * 100).toInt()}%",
                        value = wlsWeight,
                        range = 0f..1f,
                        onValueChange = { wlsWeight = it }
                    )
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Text(
                            text = "Watertight Back-Plate (3D Print)",
                            style = MaterialTheme.typography.bodyMedium,
                            color = SteriolithColors.TechnicalWhite
                        )
                        Switch(
                            checked = watertightCap,
                            onCheckedChange = { watertightCap = it },
                            colors = SwitchDefaults.colors(
                                checkedThumbColor = SteriolithColors.ObsidianCanvas,
                                checkedTrackColor = SteriolithColors.StereoCyan
                            )
                        )
                    }
                }
            }
        }
    }

    if (showRenameDialog) {
        var draft by remember { mutableStateOf(titleText) }
        AlertDialog(
            onDismissRequest = { showRenameDialog = false },
            containerColor = SteriolithColors.AnodizedSlate,
            title = { Text("Rename Scan", color = SteriolithColors.TechnicalWhite) },
            text = {
                OutlinedTextField(
                    value = draft,
                    onValueChange = { draft = it },
                    singleLine = true,
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = SteriolithColors.StereoCyan,
                        focusedTextColor = SteriolithColors.TechnicalWhite,
                        unfocusedTextColor = SteriolithColors.TechnicalWhite
                    )
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    val cleaned = draft.trim().ifBlank { titleText }
                    titleText = cleaned
                    onRenameScan(cleaned)
                    showRenameDialog = false
                }) {
                    Text("Save", color = SteriolithColors.StereoCyan)
                }
            },
            dismissButton = {
                TextButton(onClick = { showRenameDialog = false }) {
                    Text("Cancel", color = SteriolithColors.MutedSlate)
                }
            }
        )
    }
}

@Composable
private fun TuningSliderRow(
    label: String,
    valueText: String,
    value: Float,
    range: ClosedFloatingPointRange<Float>,
    onValueChange: (Float) -> Unit
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp)
    ) {
        Text(
            text = label,
            fontSize = 12.sp,
            color = SteriolithColors.MutedSlate,
            modifier = Modifier.width(92.dp)
        )
        Slider(
            value = value,
            onValueChange = onValueChange,
            valueRange = range,
            colors = SliderDefaults.colors(
                thumbColor = SteriolithColors.StereoCyan,
                activeTrackColor = SteriolithColors.StereoCyan
            ),
            modifier = Modifier.weight(1f)
        )
        Text(
            text = valueText,
            style = TelemetryTextStyles.MeshCounter,
            color = SteriolithColors.TechnicalWhite,
            modifier = Modifier.width(54.dp)
        )
    }
}
