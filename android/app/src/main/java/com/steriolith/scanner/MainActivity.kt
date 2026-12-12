package com.steriolith.scanner

import android.Manifest
import android.content.Context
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.steriolith.scanner.camera.CameraCapabilityManager
import com.steriolith.scanner.camera.DualCameraProfile
import com.steriolith.scanner.ui.theme.SteriolithColors
import com.steriolith.scanner.ui.theme.SteriolithTheme
import com.steriolith.scanner.ui.theme.TelemetryTextStyles

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            SteriolithTheme {
                SteriolithRootApp()
            }
        }
    }
}

@Composable
fun SteriolithRootApp() {
    val context = LocalContext.current
    var hasCameraPermission by remember {
        mutableStateOf(
            ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) ==
                PackageManager.PERMISSION_GRANTED
        )
    }

    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted -> hasCameraPermission = granted }

    LaunchedEffect(Unit) {
        if (!hasCameraPermission) {
            permissionLauncher.launch(Manifest.permission.CAMERA)
        }
    }

    val cameraManager = remember {
        context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
    }
    val profile: DualCameraProfile? = remember(hasCameraPermission) {
        if (hasCameraPermission) CameraCapabilityManager(cameraManager).probeDualBackCamera() else null
    }

    var currentScreen by remember { mutableStateOf("gate") }

    Surface(
        modifier = Modifier.fillMaxSize(),
        color = SteriolithColors.ObsidianCanvas
    ) {
        when (currentScreen) {
            "gate" -> CalibrationGateComposable(
                hasPermission = hasCameraPermission,
                profile = profile,
                onRequestPermission = { permissionLauncher.launch(Manifest.permission.CAMERA) },
                onEnterStudio = { currentScreen = "capture" }
            )
            else -> CaptureStudioComposable(
                profile = profile,
                onBackToGate = { currentScreen = "gate" }
            )
        }
    }
}

@Composable
fun CalibrationGateComposable(
    hasPermission: Boolean,
    profile: DualCameraProfile?,
    onRequestPermission: () -> Unit,
    onEnterStudio: () -> Unit
) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .padding(16.dp),
        contentAlignment = Alignment.Center
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(SteriolithColors.AnodizedSlate, RoundedCornerShape(6.dp))
                .border(1.dp, SteriolithColors.SurfaceBorderHairline, RoundedCornerShape(6.dp))
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Text(
                text = "Steriolith Dual-Sensor Gate",
                style = MaterialTheme.typography.headlineMedium,
                color = SteriolithColors.TechnicalWhite
            )
            Text(
                text = if (profile != null) {
                    "Logical ID: ${profile.logicalCameraId} • ${profile.ultraSensor.focalLengthMm}mm + ${profile.mainSensor.focalLengthMm}mm"
                } else {
                    "Awaiting rear logical multi-camera enumeration"
                },
                style = TelemetryTextStyles.BaselineReadout,
                color = SteriolithColors.MutedSlate
            )
            HorizontalDivider(color = SteriolithColors.SurfaceBorderHairline)

            StatusRow("Camera Permission", if (hasPermission) "GRANTED" else "REQUIRED", hasPermission)
            StatusRow("Logical Multi-Camera", if (profile != null) "PASS" else "NOT DETECTED", profile != null)
            StatusRow(
                "Sensor Sync Type",
                if (profile?.isHardwareCalibratedSync == true) "CALIBRATED" else "APPROXIMATE",
                profile?.isHardwareCalibratedSync == true
            )
            StatusRow(
                "Stereo Baseline",
                if (profile != null) String.format("B: %.2f mm", profile.baselineMeters * 1000f) else "0.00 mm",
                (profile?.baselineMeters ?: 0f) > 0.001f
            )

            Spacer(modifier = Modifier.height(8.dp))
            if (!hasPermission) {
                Button(
                    onClick = onRequestPermission,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(6.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = SteriolithColors.StereoCyan)
                ) {
                    Text("Grant Camera Permission", color = SteriolithColors.ObsidianCanvas)
                }
            } else {
                Button(
                    onClick = onEnterStudio,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(6.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = SteriolithColors.StereoCyan)
                ) {
                    Text("Enter Capture Studio", color = SteriolithColors.ObsidianCanvas)
                }
            }
        }
    }
}

@Composable
private fun StatusRow(label: String, value: String, isOk: Boolean) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(label, color = SteriolithColors.MutedSlate, style = MaterialTheme.typography.bodyMedium)
        Text(
            value,
            color = if (isOk) SteriolithColors.LaserEmerald else SteriolithColors.ParallaxCoral,
            style = TelemetryTextStyles.BaselineReadout
        )
    }
}

@Composable
fun CaptureStudioComposable(
    profile: DualCameraProfile?,
    onBackToGate: () -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(16.dp),
        verticalArrangement = Arrangement.SpaceBetween
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(SteriolithColors.AnodizedSlate, RoundedCornerShape(4.dp))
                .border(1.dp, SteriolithColors.SurfaceBorderHairline, RoundedCornerShape(4.dp))
                .padding(horizontal = 12.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = String.format(
                    "B: %.1fmm | %s",
                    (profile?.baselineMeters ?: 0.0184f) * 1000f,
                    if (profile?.isHardwareCalibratedSync == true) "CALIBRATED" else "APPROXIMATE"
                ),
                style = TelemetryTextStyles.BaselineReadout,
                color = SteriolithColors.LaserEmerald
            )
            OutlinedButton(
                onClick = onBackToGate,
                shape = RoundedCornerShape(6.dp)
            ) {
                Text("Gate", color = SteriolithColors.TechnicalWhite)
            }
        }

        Box(
            modifier = Modifier
                .fillMaxWidth()
                .weight(1f)
                .padding(vertical = 16.dp)
                .background(SteriolithColors.AnodizedSlate, RoundedCornerShape(6.dp))
                .border(1.dp, SteriolithColors.SurfaceBorderHairline, RoundedCornerShape(6.dp)),
            contentAlignment = Alignment.Center
        ) {
            Text(
                text = if (profile != null) {
                    "DualCameraSessionController ready for Physical IDs ${profile.ultraSensor.physicalId} + ${profile.mainSensor.physicalId}"
                } else {
                    "Single-camera device detected — test on a multi-camera Android device to open dual physical streams"
                },
                style = MaterialTheme.typography.bodyMedium,
                color = SteriolithColors.MutedSlate,
                modifier = Modifier.padding(24.dp)
            )
        }
    }
}
