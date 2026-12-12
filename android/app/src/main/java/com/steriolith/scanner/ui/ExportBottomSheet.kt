package com.steriolith.scanner.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Share
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.steriolith.scanner.export.ExportFormat
import com.steriolith.scanner.ui.theme.SteriolithColors
import com.steriolith.scanner.ui.theme.TelemetryTextStyles

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ExportBottomSheet(
    scanTitle: String,
    isExporting: Boolean,
    statusMessage: String?,
    onDismiss: () -> Unit,
    onSaveWithSaf: (ExportFormat) -> Unit,
    onShareFile: (ExportFormat) -> Unit
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = SteriolithColors.AnodizedSlate,
        contentColor = SteriolithColors.TechnicalWhite
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 18.dp)
                .padding(bottom = 28.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text(
                text = "Export \"$scanTitle\"",
                style = MaterialTheme.typography.titleMedium,
                color = SteriolithColors.TechnicalWhite
            )
            Text(
                text = "Metric-scaled right-handed geometry & stereoscopic media",
                style = TelemetryTextStyles.MeshCounter,
                color = SteriolithColors.MutedSlate
            )

            if (isExporting) {
                LinearProgressIndicator(
                    modifier = Modifier.fillMaxWidth(),
                    color = SteriolithColors.StereoCyan,
                    trackColor = SteriolithColors.ObsidianCanvas
                )
            }

            statusMessage?.let { msg ->
                Text(
                    text = msg,
                    style = TelemetryTextStyles.MeshCounter,
                    color = SteriolithColors.LaserEmerald,
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(8.dp))
                        .background(SteriolithColors.ObsidianCanvas)
                        .border(0.5.dp, SteriolithColors.LaserEmerald.copy(alpha = 0.5f), RoundedCornerShape(8.dp))
                        .padding(horizontal = 10.dp, vertical = 8.dp)
                )
            }

            ExportFormat.entries.forEach { format ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .background(SteriolithColors.ObsidianCanvas)
                        .border(0.75.dp, SteriolithColors.SurfaceBorderHairline, RoundedCornerShape(12.dp))
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Column(
                        modifier = Modifier
                            .weight(1f)
                            .padding(end = 8.dp),
                        verticalArrangement = Arrangement.spacedBy(2.dp)
                    ) {
                        Text(
                            text = format.title,
                            fontWeight = FontWeight.Medium,
                            color = SteriolithColors.TechnicalWhite
                        )
                        Text(
                            text = format.subtitle,
                            style = TelemetryTextStyles.MeshCounter,
                            color = SteriolithColors.MutedSlate
                        )
                    }

                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        IconButton(
                            enabled = !isExporting,
                            onClick = { onSaveWithSaf(format) },
                            modifier = Modifier
                                .size(38.dp)
                                .clip(RoundedCornerShape(9.dp))
                                .background(SteriolithColors.StereoCyan)
                        ) {
                            Icon(
                                imageVector = Icons.Default.Download,
                                contentDescription = "Save to device",
                                tint = SteriolithColors.ObsidianCanvas,
                                modifier = Modifier.size(18.dp)
                            )
                        }

                        IconButton(
                            enabled = !isExporting,
                            onClick = { onShareFile(format) },
                            modifier = Modifier
                                .size(38.dp)
                                .clip(RoundedCornerShape(9.dp))
                                .background(SteriolithColors.AnodizedSlate)
                                .border(0.75.dp, SteriolithColors.SurfaceBorderHairline, RoundedCornerShape(9.dp))
                        ) {
                            Icon(
                                imageVector = Icons.Default.Share,
                                contentDescription = "Share",
                                tint = SteriolithColors.TechnicalWhite,
                                modifier = Modifier.size(18.dp)
                            )
                        }
                    }
                }
            }
        }
    }
}
