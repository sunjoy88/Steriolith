package com.steriolith.scanner.ui

import android.graphics.Bitmap
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.DeleteOutline
import androidx.compose.material.icons.filled.ViewInAr
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.steriolith.scanner.data.ScanProjectEntity
import com.steriolith.scanner.ui.theme.SteriolithColors
import com.steriolith.scanner.ui.theme.TelemetryTextStyles
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun ScanGalleryScreen(
    scans: List<ScanProjectEntity>,
    loadThumbnail: (ScanProjectEntity) -> Bitmap?,
    onBack: () -> Unit,
    onSelectScan: (ScanProjectEntity) -> Unit,
    onDeleteScan: (ScanProjectEntity) -> Unit
) {
    var pendingDelete by remember { mutableStateOf<ScanProjectEntity?>(null) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(SteriolithColors.ObsidianCanvas)
            .systemBarsPadding()
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(SteriolithColors.AnodizedSlate)
                .border(0.5.dp, SteriolithColors.SurfaceBorderHairline)
                .padding(horizontal = 8.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            IconButton(onClick = onBack) {
                Icon(
                    imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                    contentDescription = "Back",
                    tint = SteriolithColors.TechnicalWhite
                )
            }
            Column {
                Text(
                    text = "Scan Library",
                    style = MaterialTheme.typography.titleMedium,
                    color = SteriolithColors.TechnicalWhite
                )
                Text(
                    text = "${scans.size} metric 3D scans saved locally",
                    style = TelemetryTextStyles.MeshCounter,
                    color = SteriolithColors.MutedSlate
                )
            }
        }

        if (scans.isEmpty()) {
            Box(
                modifier = Modifier.fillMaxSize(),
                contentAlignment = Alignment.Center
            ) {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                    modifier = Modifier.padding(32.dp)
                ) {
                    Icon(
                        imageVector = Icons.Default.ViewInAr,
                        contentDescription = null,
                        tint = SteriolithColors.MutedSlate,
                        modifier = Modifier.size(44.dp)
                    )
                    Text(
                        text = "No 3D scans captured yet",
                        style = MaterialTheme.typography.titleMedium,
                        color = SteriolithColors.TechnicalWhite
                    )
                    Text(
                        text = "Press the shutter button in Capture Studio to capture a metric dual-sensor 3D scan.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = SteriolithColors.MutedSlate
                    )
                }
            }
        } else {
            LazyVerticalGrid(
                columns = GridCells.Fixed(2),
                contentPadding = PaddingValues(14.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                modifier = Modifier.fillMaxSize()
            ) {
                items(scans, key = { it.id }) { project ->
                    val thumb = remember(project.id) { loadThumbnail(project) }
                    val formattedDate = remember(project.timestamp) {
                        SimpleDateFormat("MMM d · HH:mm", Locale.US).format(Date(project.timestamp))
                    }

                    Column(
                        modifier = Modifier
                            .clip(RoundedCornerShape(14.dp))
                            .background(SteriolithColors.AnodizedSlate)
                            .border(0.75.dp, SteriolithColors.SurfaceBorderHairline, RoundedCornerShape(14.dp))
                            .clickable { onSelectScan(project) }
                    ) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .aspectRatio(4f / 3f)
                                .background(SteriolithColors.ObsidianCanvas),
                            contentAlignment = Alignment.Center
                        ) {
                            if (thumb != null && !thumb.isRecycled) {
                                Image(
                                    bitmap = thumb.asImageBitmap(),
                                    contentDescription = project.title,
                                    contentScale = ContentScale.Crop,
                                    modifier = Modifier.fillMaxSize()
                                )
                            } else {
                                Icon(
                                    imageVector = Icons.Default.ViewInAr,
                                    contentDescription = null,
                                    tint = SteriolithColors.MutedSlate
                                )
                            }

                            IconButton(
                                onClick = { pendingDelete = project },
                                modifier = Modifier
                                    .align(Alignment.TopEnd)
                                    .padding(6.dp)
                                    .size(30.dp)
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(SteriolithColors.ObsidianCanvas.copy(alpha = 0.78f))
                            ) {
                                Icon(
                                    imageVector = Icons.Default.DeleteOutline,
                                    contentDescription = "Delete Scan",
                                    tint = SteriolithColors.ParallaxCoral,
                                    modifier = Modifier.size(16.dp)
                                )
                            }
                        }

                        Column(
                            modifier = Modifier.padding(10.dp),
                            verticalArrangement = Arrangement.spacedBy(3.dp)
                        ) {
                            Text(
                                text = project.title,
                                style = MaterialTheme.typography.titleMedium,
                                color = SteriolithColors.TechnicalWhite,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            Text(
                                text = "${project.vertexCount / 1000}k verts · B ${String.format(Locale.US, "%.1f", project.baselineMm)}mm",
                                style = TelemetryTextStyles.MeshCounter,
                                color = SteriolithColors.StereoCyan
                            )
                            Text(
                                text = formattedDate,
                                style = TelemetryTextStyles.MeshCounter,
                                color = SteriolithColors.MutedSlate
                            )
                        }
                    }
                }
            }
        }
    }

    pendingDelete?.let { target ->
        AlertDialog(
            onDismissRequest = { pendingDelete = null },
            containerColor = SteriolithColors.AnodizedSlate,
            title = { Text("Delete Scan?", color = SteriolithColors.TechnicalWhite) },
            text = {
                Text(
                    "Remove \"${target.title}\" and its saved depth and albedo files from device storage?",
                    color = SteriolithColors.MutedSlate
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    onDeleteScan(target)
                    pendingDelete = null
                }) {
                    Text("Delete", color = SteriolithColors.ParallaxCoral)
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingDelete = null }) {
                    Text("Cancel", color = SteriolithColors.MutedSlate)
                }
            }
        )
    }
}
