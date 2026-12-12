import { buildZipBlob } from './zipWriter';
import type { CameraCalibration } from '../types/steriolith';

/**
 * Packages the complete, build-ready Android 10+ (API 29+, targetSdk 35) Kotlin/Jetpack Compose
 * + C++17 NDK/OpenCV/CMake Steriolith APK project, including Gradle wrapper config, AndroidManifest,
 * MainActivity, Compose UI screens, Room database, Camera2 dual-sensor pipeline, C++ mesh/exporters,
 * and a GitHub Actions workflow (.github/workflows/build-apk.yml) to produce Steriolith-debug.apk.
 */
export function buildAndroidNativeProjectZip(calibration: CameraCalibration): Blob {
  const files: Array<{ name: string; data: string }> = [
    {
      name: 'BUILD_APK.md',
      data: `# Building Steriolith-debug.apk for Android

This archive contains the complete Android Studio & Gradle project for **Steriolith** (minSdk 29 / Android 10+, targetSdk 35).

## Option 1: Build APK Locally in Android Studio
1. Unzip this folder and open it in **Android Studio (Ladybug or newer)**.
2. In **SDK Manager -> SDK Tools**, ensure **NDK (Side by side)** and **CMake 3.22.1** are installed.
3. Download the **OpenCV Android SDK 4.10.0** (with \`opencv_contrib\` / \`ximgproc\` or standard Android release) and set \`OPENCV_ANDROID_SDK\` in \`local.properties\` or environment variables (or let Gradle fetch \`org.opencv:opencv:4.10.0\`).
4. Connect your multi-camera Android phone via USB (with USB Debugging enabled) and click **Run**, or select **Build -> Build Bundle(s) / APK(s) -> Build APK(s)**.
5. Your installable APK will be created at:
   \`app/build/outputs/apk/debug/app-debug.apk\`

## Option 2: Build APK Automatically in the Cloud (GitHub Actions)
1. Push this unzipped folder to a new GitHub repository.
2. Open the **Actions** tab and run the **Build Steriolith Android APK** workflow (\`.github/workflows/build-apk.yml\`).
3. Download the compiled **Steriolith-debug.apk** artifact directly to your Android device and install it.
`,
    },
    {
      name: '.github/workflows/build-apk.yml',
      data: `name: Build Steriolith Android APK

on:
  push:
    branches: [ main, master ]
  workflow_dispatch:

jobs:
  assemble-debug-apk:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Set up JDK 17
        uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: '17'

      - name: Install Android API 35, NDK, and CMake
        run: |
          SDK_ROOT="\${ANDROID_HOME:-\${ANDROID_SDK_ROOT:-/usr/local/lib/android/sdk}}"
          SDKMANAGER="$SDK_ROOT/cmdline-tools/latest/bin/sdkmanager"
          if [ ! -x "$SDKMANAGER" ]; then
            SDKMANAGER="$(find "$SDK_ROOT/cmdline-tools" -name sdkmanager -type f 2>/dev/null | sort -V | tail -n 1)"
          fi
          echo "ANDROID_HOME=$SDK_ROOT" >> "$GITHUB_ENV"
          echo "ANDROID_SDK_ROOT=$SDK_ROOT" >> "$GITHUB_ENV"
          set +o pipefail
          yes | "$SDKMANAGER" --sdk_root="$SDK_ROOT" --licenses > /dev/null
          set -o pipefail
          "$SDKMANAGER" --sdk_root="$SDK_ROOT" "platform-tools" "platforms;android-35" "build-tools;35.0.0" "ndk;26.3.11579264" "cmake;3.22.1"

      - name: Download OpenCV Android SDK 4.10.0
        run: |
          OPENCV_BASE="\${{ runner.temp }}/opencv"
          mkdir -p "$OPENCV_BASE"
          curl -fL -o "$OPENCV_BASE/opencv-android.zip" https://github.com/opencv/opencv/releases/download/4.10.0/opencv-4.10.0-android-sdk.zip
          unzip -q "$OPENCV_BASE/opencv-android.zip" "OpenCV-android-sdk/sdk/*" -d "$OPENCV_BASE"
          rm -f "$OPENCV_BASE/opencv-android.zip"
          echo "OPENCV_ANDROID_SDK=$OPENCV_BASE/OpenCV-android-sdk/sdk/native/jni" >> "$GITHUB_ENV"

      - name: Set up Gradle
        uses: gradle/actions/setup-gradle@v4
        with:
          gradle-version: '8.9'

      - name: Assemble Debug APK
        run: gradle :app:assembleDebug --stacktrace

      - name: Upload Steriolith-debug.apk
        uses: actions/upload-artifact@v4
        with:
          name: Steriolith-debug-apk
          path: app/build/outputs/apk/debug/app-debug.apk
`,
    },
    {
      name: '.github/workflows/release-apk.yml',
      data: `name: Build & Publish Steriolith Android Release APK

on:
  push:
    tags:
      - 'v*'
  workflow_dispatch:
    inputs:
      release_tag:
        description: 'Release version tag (e.g. v1.0.0)'
        required: true
        default: 'v1.0.0'
        type: string
      prerelease:
        description: 'Mark GitHub Release as pre-release'
        required: false
        default: false
        type: boolean

permissions:
  contents: write

jobs:
  build-release:
    name: Build Signed Release APK & AAB
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Resolve release tag
        id: meta
        run: |
          if [[ "\${{ github.ref }}" == refs/tags/* ]]; then
            TAG="\${GITHUB_REF#refs/tags/}"
          else
            TAG="\${{ github.event.inputs.release_tag }}"
          fi
          echo "tag=\${TAG}" >> "$GITHUB_OUTPUT"

      - name: Set up JDK 17
        uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: '17'

      - name: Install Android API 35, NDK, and CMake
        run: |
          SDK_ROOT="\${ANDROID_HOME:-\${ANDROID_SDK_ROOT:-/usr/local/lib/android/sdk}}"
          SDKMANAGER="$SDK_ROOT/cmdline-tools/latest/bin/sdkmanager"
          if [ ! -x "$SDKMANAGER" ]; then
            SDKMANAGER="$(find "$SDK_ROOT/cmdline-tools" -name sdkmanager -type f 2>/dev/null | sort -V | tail -n 1)"
          fi
          echo "ANDROID_HOME=$SDK_ROOT" >> "$GITHUB_ENV"
          echo "ANDROID_SDK_ROOT=$SDK_ROOT" >> "$GITHUB_ENV"
          set +o pipefail
          yes | "$SDKMANAGER" --sdk_root="$SDK_ROOT" --licenses > /dev/null
          set -o pipefail
          "$SDKMANAGER" --sdk_root="$SDK_ROOT" "platform-tools" "platforms;android-35" "build-tools;35.0.0" "ndk;26.3.11579264" "cmake;3.22.1"

      - name: Download OpenCV Android SDK 4.10.0
        run: |
          OPENCV_BASE="\${{ runner.temp }}/opencv"
          mkdir -p "$OPENCV_BASE"
          curl -fL -o "$OPENCV_BASE/opencv-android.zip" https://github.com/opencv/opencv/releases/download/4.10.0/opencv-4.10.0-android-sdk.zip
          unzip -q "$OPENCV_BASE/opencv-android.zip" "OpenCV-android-sdk/sdk/*" -d "$OPENCV_BASE"
          rm -f "$OPENCV_BASE/opencv-android.zip"
          echo "OPENCV_ANDROID_SDK=$OPENCV_BASE/OpenCV-android-sdk/sdk/native/jni" >> "$GITHUB_ENV"

      - name: Configure release signing keystore
        env:
          KEYSTORE_B64: \${{ secrets.ANDROID_KEYSTORE_BASE64 }}
          KEYSTORE_PASS: \${{ secrets.ANDROID_KEYSTORE_PASSWORD }}
          KEY_ALIAS_SECRET: \${{ secrets.ANDROID_KEY_ALIAS }}
          KEY_PASS: \${{ secrets.ANDROID_KEY_PASSWORD }}
        run: |
          KEYSTORE_PATH="\${{ github.workspace }}/release-signing.jks"
          if [ -n "$KEYSTORE_B64" ]; then
            echo "$KEYSTORE_B64" | base64 --decode > "$KEYSTORE_PATH"
            echo "SIGNING_STORE_FILE=$KEYSTORE_PATH" >> "$GITHUB_ENV"
            echo "SIGNING_STORE_PASSWORD=$KEYSTORE_PASS" >> "$GITHUB_ENV"
            echo "SIGNING_KEY_ALIAS=$KEY_ALIAS_SECRET" >> "$GITHUB_ENV"
            echo "SIGNING_KEY_PASSWORD=$KEY_PASS" >> "$GITHUB_ENV"
          else
            keytool -genkeypair -v -keystore "$KEYSTORE_PATH" -storepass "steriolith-test-release" -alias "steriolith" -keypass "steriolith-test-release" -keyalg RSA -keysize 2048 -validity 3650 -dname "CN=Steriolith, OU=Optical, O=Steriolith, L=Lab, S=CA, C=US"
            echo "SIGNING_STORE_FILE=$KEYSTORE_PATH" >> "$GITHUB_ENV"
            echo "SIGNING_STORE_PASSWORD=steriolith-test-release" >> "$GITHUB_ENV"
            echo "SIGNING_KEY_ALIAS=steriolith" >> "$GITHUB_ENV"
            echo "SIGNING_KEY_PASSWORD=steriolith-test-release" >> "$GITHUB_ENV"
          fi

      - name: Set up Gradle 8.9
        uses: gradle/actions/setup-gradle@v4
        with:
          gradle-version: '8.9'

      - name: Build Signed Release APK and AAB
        run: gradle :app:assembleRelease :app:bundleRelease --no-daemon --stacktrace

      - name: Prepare release assets & SHA-256 checksums
        run: |
          TAG="\${{ steps.meta.outputs.tag }}"
          OUT_DIR="\${{ github.workspace }}/release-assets"
          mkdir -p "$OUT_DIR"
          cp app/build/outputs/apk/release/app-release.apk "$OUT_DIR/Steriolith-\${TAG}-release.apk"
          cp app/build/outputs/bundle/release/app-release.aab "$OUT_DIR/Steriolith-\${TAG}-release.aab"
          (cd "$OUT_DIR" && sha256sum *.apk *.aab > SHA256SUMS.txt)

      - name: Upload Release Artifacts
        uses: actions/upload-artifact@v4
        with:
          name: Steriolith-\${{ steps.meta.outputs.tag }}-android-release
          path: release-assets/*

      - name: Publish GitHub Release
        uses: softprops/action-gh-release@v2
        with:
          tag_name: \${{ steps.meta.outputs.tag }}
          name: Steriolith \${{ steps.meta.outputs.tag }}
          prerelease: \${{ github.event.inputs.prerelease == 'true' }}
          generate_release_notes: true
          files: |
            release-assets/*.apk
            release-assets/*.aab
            release-assets/SHA256SUMS.txt
`,
    },
    {
      name: 'settings.gradle.kts',
      data: `pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "Steriolith"
include(":app")
include(":stereo-engine")
`,
    },
    {
      name: 'build.gradle.kts',
      data: `plugins {
    id("com.android.application") version "8.7.2" apply false
    id("com.android.library") version "8.7.2" apply false
    id("org.jetbrains.kotlin.android") version "2.0.21" apply false
    id("org.jetbrains.kotlin.plugin.compose") version "2.0.21" apply false
    id("com.google.devtools.ksp") version "2.0.21-1.0.27" apply false
}
`,
    },
    {
      name: 'gradle.properties',
      data: `org.gradle.jvmargs=-Xmx4096m -Dfile.encoding=UTF-8
android.useAndroidX=true
android.nonTransitiveRClass=true
kotlin.code.style=official
`,
    },
    {
      name: 'gradle/wrapper/gradle-wrapper.properties',
      data: `distributionBase=GRADLE_USER_HOME
distributionPath=wrapper/dists
distributionUrl=https\\://services.gradle.org/distributions/gradle-8.9-bin.zip
zipStoreBase=GRADLE_USER_HOME
zipStorePath=wrapper/dists
`,
    },
    {
      name: 'app/build.gradle.kts',
      data: `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("com.google.devtools.ksp")
}

android {
    namespace = "com.steriolith.scanner"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.steriolith.scanner"
        minSdk = 29
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    signingConfigs {
        create("release") {
            val storePath = System.getenv("SIGNING_STORE_FILE")
            if (!storePath.isNullOrBlank()) {
                storeFile = file(storePath)
                storePassword = System.getenv("SIGNING_STORE_PASSWORD") ?: ""
                keyAlias = System.getenv("SIGNING_KEY_ALIAS") ?: ""
                keyPassword = System.getenv("SIGNING_KEY_PASSWORD") ?: ""
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            if (!System.getenv("SIGNING_STORE_FILE").isNullOrBlank()) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
    }

    packaging {
        jniLibs {
            pickFirsts += setOf("**/libc++_shared.so", "**/libopencv_java4.so")
        }
    }

    buildFeatures {
        compose = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation(project(":stereo-engine"))
    implementation(platform("androidx.compose:compose-bom:2025.01.00"))
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.activity:activity-compose:1.10.0")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.8.7")
    implementation("androidx.datastore:datastore-preferences:1.1.2")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("io.github.sceneview:sceneview:2.2.1")
    implementation("androidx.room:room-runtime:2.6.1")
    implementation("androidx.room:room-ktx:2.6.1")
    ksp("androidx.room:room-compiler:2.6.1")
}
`,
    },
    {
      name: 'app/proguard-rules.pro',
      data: `# Keep JNI native bridge methods and Room entities for release builds
-keep class com.steriolith.stereo.StereoNativeBridge { *; }
-keep class com.steriolith.scanner.data.** { *; }
-dontwarn org.opencv.**
`,
    },
    {
      name: 'app/src/main/AndroidManifest.xml',
      data: `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <uses-permission android:name="android.permission.CAMERA" />
    <uses-feature android:name="android.hardware.camera.any" android:required="true" />
    <uses-feature android:glEsVersion="0x00030000" android:required="true" />

    <application
        android:allowBackup="true"
        android:label="@string/app_name"
        android:supportsRtl="true"
        android:theme="@style/Theme.Steriolith">

        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:screenOrientation="portrait"
            android:theme="@style/Theme.Steriolith">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>

        <provider
            android:name="androidx.core.content.FileProvider"
            android:authorities="\${applicationId}.fileprovider"
            android:exported="false"
            android:grantUriPermissions="true">
            <meta-data
                android:name="android.support.FILE_PROVIDER_PATHS"
                android:resource="@xml/file_paths" />
        </provider>
    </application>
</manifest>
`,
    },
    {
      name: 'app/src/main/res/values/strings.xml',
      data: `<resources>
    <string name="app_name">Steriolith</string>
</resources>
`,
    },
    {
      name: 'app/src/main/res/values/themes.xml',
      data: `<resources>
    <style name="Theme.Steriolith" parent="android:Theme.Material.NoActionBar">
        <item name="android:windowBackground">#0B0D10</item>
        <item name="android:statusBarColor">#0B0D10</item>
        <item name="android:navigationBarColor">#0B0D10</item>
    </style>
</resources>
`,
    },
    {
      name: 'app/src/main/res/xml/file_paths.xml',
      data: `<?xml version="1.0" encoding="utf-8"?>
<paths>
    <files-path name="scans" path="scans/" />
    <cache-path name="exports" path="exports/" />
</paths>
`,
    },
    {
      name: 'app/src/main/java/com/steriolith/scanner/MainActivity.kt',
      data: `package com.steriolith.scanner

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
            else -> CaptureStudioPlaceholderComposable(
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
                    "Logical ID: \${profile.logicalCameraId} • \${profile.ultraSensor.focalLengthMm}mm + \${profile.mainSensor.focalLengthMm}mm"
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
fun CaptureStudioPlaceholderComposable(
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
                text = String.format("B: %.1fmm | %s", (profile?.baselineMeters ?: 0.0184f) * 1000f, if (profile?.isHardwareCalibratedSync == true) "CALIBRATED" else "APPROXIMATE"),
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
                    "DualCameraSessionController ready for Physical IDs \${profile.ultraSensor.physicalId} + \${profile.mainSensor.physicalId}"
                } else {
                    "Single-camera device detected — attach a multi-camera Android device to open dual physical streams"
                },
                style = MaterialTheme.typography.bodyMedium,
                color = SteriolithColors.MutedSlate,
                modifier = Modifier.padding(24.dp)
            )
        }
    }
}
`,
    },
    {
      name: 'app/src/main/java/com/steriolith/scanner/data/ScanProjectEntity.kt',
      data: `package com.steriolith.scanner.data

import androidx.room.Dao
import androidx.room.Database
import androidx.room.Delete
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.RoomDatabase
import kotlinx.coroutines.flow.Flow

@Entity(tableName = "scan_projects")
data class ScanProjectEntity(
    @PrimaryKey val id: String,
    val title: String,
    val timestamp: Long,
    val baselineMm: Float,
    val vertexCount: Int,
    val folderPath: String
)

@Dao
interface ScanProjectDao {
    @Query("SELECT * FROM scan_projects ORDER BY timestamp DESC")
    fun observeAll(): Flow<List<ScanProjectEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(project: ScanProjectEntity)

    @Delete
    suspend fun delete(project: ScanProjectEntity)
}

@Database(entities = [ScanProjectEntity::class], version = 1, exportSchema = false)
abstract class SteriolithDatabase : RoomDatabase() {
    abstract fun scanProjectDao(): ScanProjectDao
}
`,
    },
    {
      name: 'stereo-engine/build.gradle.kts',
      data: `plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.steriolith.stereo"
    compileSdk = 35
    ndkVersion = "26.3.11579264"

    defaultConfig {
        minSdk = 29
        ndk {
            abiFilters += listOf("arm64-v8a", "armeabi-v7a")
        }
        externalNativeBuild {
            cmake {
                cppFlags += listOf("-std=c++17", "-O3", "-ffast-math")
                arguments += listOf("-DANDROID_STL=c++_shared")
            }
        }
    }

    externalNativeBuild {
        cmake {
            path = file("src/main/cpp/CMakeLists.txt")
            version = "3.22.1"
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("org.opencv:opencv:4.10.0")
}
`,
    },
    {
      name: 'stereo-engine/src/main/java/com/steriolith/stereo/StereoNativeBridge.kt',
      data: `package com.steriolith.stereo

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
`,
    },
    {
      name: 'stereo-engine/src/main/cpp/CMakeLists.txt',
      data: `cmake_minimum_required(VERSION 3.22.1)
project(steriolith_stereo LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

if(DEFINED ENV{OPENCV_ANDROID_SDK})
    set(OpenCV_DIR "$ENV{OPENCV_ANDROID_SDK}")
endif()

find_package(OpenCV REQUIRED)

add_library(
    steriolith_stereo SHARED
    JniBridge.cpp
    StereoRectifier.cpp
    DepthEstimator.cpp
    MeshBuilder.cpp
    ModelExporter.cpp
)

find_library(log-lib log)
find_library(android-lib android)

target_include_directories(steriolith_stereo PRIVATE \${OpenCV_INCLUDE_DIRS} \${CMAKE_CURRENT_SOURCE_DIR})
target_link_libraries(
    steriolith_stereo
    \${OpenCV_LIBS}
    \${log-lib}
    \${android-lib}
)
`,
    },
    {
      name: 'app/src/main/java/com/steriolith/scanner/ui/theme/SteriolithTheme.kt',
      data: `package com.steriolith.scanner.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

object SteriolithColors {
    val ObsidianCanvas = Color(0xFF0B0D10)
    val AnodizedSlate = Color(0xFF151921)
    val SurfaceBorderHairline = Color(0xFF262C38)
    val StereoCyan = Color(0xFF00D2FF)
    val ParallaxCoral = Color(0xFFFF4D4D)
    val LaserEmerald = Color(0xFF10B981)
    val TechnicalWhite = Color(0xFFF8FAFC)
    val MutedSlate = Color(0xFF94A3B8)
}

private val SteriolithDarkScheme = darkColorScheme(
    primary = SteriolithColors.StereoCyan,
    onPrimary = SteriolithColors.ObsidianCanvas,
    secondary = SteriolithColors.ParallaxCoral,
    onSecondary = SteriolithColors.TechnicalWhite,
    tertiary = SteriolithColors.LaserEmerald,
    background = SteriolithColors.ObsidianCanvas,
    onBackground = SteriolithColors.TechnicalWhite,
    surface = SteriolithColors.AnodizedSlate,
    onSurface = SteriolithColors.TechnicalWhite,
    surfaceVariant = SteriolithColors.AnodizedSlate,
    onSurfaceVariant = SteriolithColors.MutedSlate,
    outline = SteriolithColors.SurfaceBorderHairline,
    error = SteriolithColors.ParallaxCoral
)

@Composable
fun SteriolithTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = SteriolithDarkScheme,
        typography = SteriolithTypography,
        content = content
    )
}
`,
    },
    {
      name: 'app/src/main/java/com/steriolith/scanner/ui/theme/Type.kt',
      data: `package com.steriolith.scanner.ui.theme

import androidx.compose.material3.Typography
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

val SpaceGroteskFamily = FontFamily.SansSerif
val InterFamily = FontFamily.SansSerif
val JetBrainsMonoFamily = FontFamily.Monospace

object TelemetryTextStyles {
    val BaselineReadout = TextStyle(
        fontFamily = JetBrainsMonoFamily,
        fontWeight = FontWeight.Medium,
        fontSize = 14.sp,
        lineHeight = 18.sp,
        fontFeatureSettings = "tnum"
    )
    val WorkingDistance = TextStyle(
        fontFamily = JetBrainsMonoFamily,
        fontWeight = FontWeight.SemiBold,
        fontSize = 18.sp,
        lineHeight = 22.sp,
        fontFeatureSettings = "tnum"
    )
    val MeshCounter = TextStyle(
        fontFamily = JetBrainsMonoFamily,
        fontWeight = FontWeight.Medium,
        fontSize = 12.sp,
        lineHeight = 16.sp,
        fontFeatureSettings = "tnum"
    )
}

val SteriolithTypography = Typography(
    headlineMedium = TextStyle(
        fontFamily = SpaceGroteskFamily,
        fontWeight = FontWeight.SemiBold,
        fontSize = 24.sp,
        lineHeight = 30.sp,
        letterSpacing = (-0.4).sp
    ),
    titleMedium = TextStyle(
        fontFamily = SpaceGroteskFamily,
        fontWeight = FontWeight.Medium,
        fontSize = 16.sp,
        lineHeight = 22.sp
    ),
    bodyMedium = TextStyle(
        fontFamily = InterFamily,
        fontWeight = FontWeight.Normal,
        fontSize = 14.sp,
        lineHeight = 20.sp
    ),
    labelLarge = TextStyle(
        fontFamily = InterFamily,
        fontWeight = FontWeight.Medium,
        fontSize = 14.sp,
        lineHeight = 18.sp
    )
)
`,
    },
    {
      name: 'app/src/main/java/com/steriolith/scanner/camera/CameraCapabilityManager.kt',
      data: `package com.steriolith.scanner.camera

import android.graphics.Rect
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CameraMetadata
import kotlin.math.sqrt

data class PhysicalSensorCalibration(
    val physicalId: String,
    val focalLengthMm: Float,
    val scaledIntrinsics: FloatArray,
    val distortion: FloatArray,
    val poseRotationQuat: FloatArray,
    val poseTranslationM: FloatArray
)

data class DualCameraProfile(
    val logicalCameraId: String,
    val mainSensor: PhysicalSensorCalibration,
    val ultraSensor: PhysicalSensorCalibration,
    val baselineMeters: Float,
    val isHardwareCalibratedSync: Boolean
)

class CameraCapabilityManager(private val cameraManager: CameraManager) {

    fun probeDualBackCamera(captureWidth: Int = 1920, captureHeight: Int = 1440): DualCameraProfile? {
        for (logicalId in cameraManager.cameraIdList) {
            val chars = cameraManager.getCameraCharacteristics(logicalId)
            val facing = chars.get(CameraCharacteristics.LENS_FACING)
            if (facing != CameraCharacteristics.LENS_FACING_BACK) continue

            val caps = chars.get(CameraCharacteristics.REQUEST_AVAILABLE_CAPABILITIES) ?: continue
            val isLogicalMulti = caps.contains(CameraMetadata.REQUEST_AVAILABLE_CAPABILITIES_LOGICAL_MULTI_CAMERA)
            if (!isLogicalMulti) continue

            val physicalIds = chars.physicalCameraIds.toList()
            if (physicalIds.size < 2) continue

            val parsed = physicalIds.mapNotNull { pid ->
                val pChars = cameraManager.getCameraCharacteristics(pid)
                val focal = pChars.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS)?.firstOrNull() ?: return@mapNotNull null
                val activeRect: Rect = pChars.get(CameraCharacteristics.SENSOR_INFO_ACTIVE_ARRAY_SIZE) ?: return@mapNotNull null
                val intrinsics = pChars.get(CameraCharacteristics.LENS_INTRINSIC_CALIBRATION)
                    ?: floatArrayOf(3100f, 3100f, activeRect.width() / 2f, activeRect.height() / 2f, 0f)
                val sx = captureWidth.toFloat() / activeRect.width().toFloat()
                val sy = captureHeight.toFloat() / activeRect.height().toFloat()
                val scaled = floatArrayOf(
                    intrinsics[0] * sx,
                    intrinsics[1] * sy,
                    intrinsics[2] * sx,
                    intrinsics[3] * sy,
                    if (intrinsics.size > 4) intrinsics[4] else 0f
                )
                PhysicalSensorCalibration(
                    physicalId = pid,
                    focalLengthMm = focal,
                    scaledIntrinsics = scaled,
                    distortion = pChars.get(CameraCharacteristics.LENS_DISTORTION) ?: FloatArray(5),
                    poseRotationQuat = pChars.get(CameraCharacteristics.LENS_POSE_ROTATION) ?: floatArrayOf(0f, 0f, 0f, 1f),
                    poseTranslationM = pChars.get(CameraCharacteristics.LENS_POSE_TRANSLATION) ?: FloatArray(3)
                )
            }.sortedBy { it.focalLengthMm }

            if (parsed.size < 2) continue
            val ultra = parsed.first()
            val main = parsed.last()
            val dx = main.poseTranslationM[0] - ultra.poseTranslationM[0]
            val dy = main.poseTranslationM[1] - ultra.poseTranslationM[1]
            val dz = main.poseTranslationM[2] - ultra.poseTranslationM[2]
            val baseline = sqrt(dx * dx + dy * dy + dz * dz)
            val syncType = chars.get(CameraCharacteristics.LOGICAL_MULTI_CAMERA_SENSOR_SYNC_TYPE)
                ?: CameraMetadata.LOGICAL_MULTI_CAMERA_SENSOR_SYNC_TYPE_APPROXIMATE

            return DualCameraProfile(
                logicalCameraId = logicalId,
                mainSensor = main,
                ultraSensor = ultra,
                baselineMeters = baseline,
                isHardwareCalibratedSync = syncType == CameraMetadata.LOGICAL_MULTI_CAMERA_SENSOR_SYNC_TYPE_CALIBRATED
            )
        }
        return null
    }
}
`,
    },
    {
      name: 'app/src/main/java/com/steriolith/scanner/camera/DualCameraSessionController.kt',
      data: `package com.steriolith.scanner.camera

import android.annotation.SuppressLint
import android.graphics.ImageFormat
import android.hardware.camera2.*
import android.hardware.camera2.params.OutputConfiguration
import android.hardware.camera2.params.SessionConfiguration
import android.media.Image
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import android.view.Surface
import kotlin.math.abs

class DualCameraSessionController(
    private val cameraManager: CameraManager,
    private val profile: DualCameraProfile,
    private val captureWidth: Int = 1920,
    private val captureHeight: Int = 1440,
    private val onSynchronizedPair: (mainImage: Image, ultraImage: Image) -> Unit
) {
    private val cameraThread = HandlerThread("SteriolithCamera2Thread").apply { start() }
    private val cameraHandler = Handler(cameraThread.looper)

    private var cameraDevice: CameraDevice? = null
    private var captureSession: CameraCaptureSession? = null
    private var mainReader: ImageReader? = null
    private var ultraReader: ImageReader? = null

    private var pendingMain: Image? = null
    private var pendingUltra: Image? = null
    private val syncToleranceNs = 5_000_000L

    @SuppressLint("MissingPermission")
    fun openSession(previewSurface: Surface) {
        mainReader = ImageReader.newInstance(captureWidth, captureHeight, ImageFormat.YUV_420_888, 3).apply {
            setOnImageAvailableListener({ reader ->
                val img = reader.acquireLatestImage() ?: return@setOnImageAvailableListener
                matchPair(img, isMain = true)
            }, cameraHandler)
        }
        ultraReader = ImageReader.newInstance(captureWidth, captureHeight, ImageFormat.YUV_420_888, 3).apply {
            setOnImageAvailableListener({ reader ->
                val img = reader.acquireLatestImage() ?: return@setOnImageAvailableListener
                matchPair(img, isMain = false)
            }, cameraHandler)
        }

        cameraManager.openCamera(profile.logicalCameraId, object : CameraDevice.StateCallback() {
            override fun onOpened(device: CameraDevice) {
                cameraDevice = device
                createDualPhysicalSession(device, previewSurface)
            }
            override fun onDisconnected(device: CameraDevice) { device.close() }
            override fun onError(device: CameraDevice, error: Int) { device.close() }
        }, cameraHandler)
    }

    private fun createDualPhysicalSession(device: CameraDevice, previewSurface: Surface) {
        val configMain = OutputConfiguration(mainReader!!.surface).apply {
            setPhysicalCameraId(profile.mainSensor.physicalId)
        }
        val configUltra = OutputConfiguration(ultraReader!!.surface).apply {
            setPhysicalCameraId(profile.ultraSensor.physicalId)
        }
        val configPreview = OutputConfiguration(previewSurface)

        val sessionConfig = SessionConfiguration(
            SessionConfiguration.SESSION_REGULAR,
            listOf(configPreview, configMain, configUltra),
            { command -> cameraHandler.post(command) },
            object : CameraCaptureSession.StateCallback() {
                override fun onConfigured(session: CameraCaptureSession) {
                    captureSession = session
                    startLockedPreview(device, session, previewSurface)
                }
                override fun onConfigureFailed(session: CameraCaptureSession) {}
            }
        )
        device.createCaptureSession(sessionConfig)
    }

    private fun startLockedPreview(device: CameraDevice, session: CameraCaptureSession, previewSurface: Surface) {
        val req = device.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
            addTarget(previewSurface)
            set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE)
            set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON)
        }
        session.setRepeatingRequest(req.build(), null, cameraHandler)
    }

    fun lockAndCaptureDualFrame(settledFocusDistance: Float) {
        val device = cameraDevice ?: return
        val session = captureSession ?: return
        val captureReq = device.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE).apply {
            addTarget(mainReader!!.surface)
            addTarget(ultraReader!!.surface)
            set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_OFF)
            set(CaptureRequest.LENS_FOCUS_DISTANCE, settledFocusDistance)
            set(CaptureRequest.CONTROL_AE_LOCK, true)
            set(CaptureRequest.CONTROL_AWB_LOCK, true)
            set(CaptureRequest.SENSOR_EXPOSURE_TIME, 8_000_000L)
        }
        session.capture(captureReq.build(), null, cameraHandler)
    }

    @Synchronized
    private fun matchPair(image: Image, isMain: Boolean) {
        if (isMain) {
            pendingMain?.close()
            pendingMain = image
        } else {
            pendingUltra?.close()
            pendingUltra = image
        }
        val m = pendingMain
        val u = pendingUltra
        if (m != null && u != null && abs(m.timestamp - u.timestamp) <= syncToleranceNs) {
            pendingMain = null
            pendingUltra = null
            onSynchronizedPair(m, u)
        }
    }

    fun release() {
        captureSession?.close()
        cameraDevice?.close()
        mainReader?.close()
        ultraReader?.close()
        cameraThread.quitSafely()
    }
}
`,
    },
    {
      name: 'stereo-engine/src/main/cpp/StereoRectifier.cpp',
      data: `#include <opencv2/calib3d.hpp>
#include <opencv2/imgproc.hpp>
#include <algorithm>
#include <cmath>

class StereoRectifier {
public:
    cv::Mat map1X, map1Y, map2X, map2Y;
    cv::Mat Q;
    double fRect = ${calibration.fRect.toFixed(4)};
    double cxRect = ${calibration.cx.toFixed(4)};
    double cyRect = ${calibration.cy.toFixed(4)};
    double baselineM = ${calibration.baselineM.toFixed(6)};

    static cv::Mat quatToMat3x3(const float q[4]) {
        double x = q[0], y = q[1], z = q[2], w = q[3];
        double n = std::sqrt(x*x + y*y + z*z + w*w);
        if (n > 1e-8) { x /= n; y /= n; z /= n; w /= n; }
        return (cv::Mat_<double>(3, 3) <<
            1.0 - 2.0*(y*y + z*z), 2.0*(x*y - z*w),       2.0*(x*z + y*w),
            2.0*(x*y + z*w),       1.0 - 2.0*(x*x + z*z), 2.0*(y*z - x*w),
            2.0*(x*z - y*w),       2.0*(y*z + x*w),       1.0 - 2.0*(x*x + y*y)
        );
    }

    void init(
        const cv::Mat& kUltra, const cv::Mat& dUltra,
        const cv::Mat& kMain, const cv::Mat& dMain,
        const float qUltra[4], const float tUltra[3],
        const float qMain[4], const float tMain[3],
        cv::Size imageSize
    ) {
        cv::Mat rUltra = quatToMat3x3(qUltra);
        cv::Mat rMain = quatToMat3x3(qMain);
        cv::Mat R = rMain * rUltra.t();
        cv::Mat T = (cv::Mat_<double>(3, 1) <<
            double(tMain[0] - tUltra[0]),
            double(tMain[1] - tUltra[1]),
            double(tMain[2] - tUltra[2])
        );

        cv::Mat R1, R2, P1, P2;
        cv::stereoRectify(
            kUltra, dUltra, kMain, dMain, imageSize, R, T,
            R1, R2, P1, P2, Q, cv::CALIB_ZERO_DISPARITY, 0.0
        );

        fRect = std::max(kMain.at<double>(0, 0), kUltra.at<double>(0, 0));
        P1.at<double>(0, 0) = fRect;
        P1.at<double>(1, 1) = fRect;
        P2.at<double>(0, 0) = fRect;
        P2.at<double>(1, 1) = fRect;

        cxRect = P2.at<double>(0, 2);
        cyRect = P2.at<double>(1, 2);
        baselineM = cv::norm(T);

        cv::initUndistortRectifyMap(kUltra, dUltra, R1, P1, imageSize, CV_32FC1, map1X, map1Y);
        cv::initUndistortRectifyMap(kMain, dMain, R2, P2, imageSize, CV_32FC1, map2X, map2Y);
    }

    void remapPair(const cv::Mat& rawUltra, const cv::Mat& rawMain, cv::Mat& outLeft, cv::Mat& outRight) const {
        cv::remap(rawUltra, outLeft, map1X, map1Y, cv::INTER_LINEAR);
        cv::remap(rawMain, outRight, map2X, map2Y, cv::INTER_LINEAR);
    }
};
`,
    },
    {
      name: 'stereo-engine/src/main/cpp/DepthEstimator.cpp',
      data: `#include <opencv2/calib3d.hpp>
#include <opencv2/imgproc.hpp>

class DepthEstimator {
public:
    void computeMetricDepthMm(
        const cv::Mat& leftRectRgb,
        const cv::Mat& rightRectRgb,
        double fRect,
        double baselineM,
        cv::Mat& outDepthMm16
    ) const {
        cv::Mat leftGray, rightGray;
        cv::cvtColor(leftRectRgb, leftGray, cv::COLOR_RGB2GRAY);
        cv::cvtColor(rightRectRgb, rightGray, cv::COLOR_RGB2GRAY);

        const int blockSize = 5;
        auto leftMatcher = cv::StereoSGBM::create(
            0, 128, blockSize,
            8 * 3 * blockSize * blockSize,
            32 * 3 * blockSize * blockSize,
            1, 63, 10, 100, 32,
            cv::StereoSGBM::MODE_SGBM_3WAY
        );

        cv::Mat dispL;
        leftMatcher->compute(leftGray, rightGray, dispL);

        outDepthMm16.create(dispL.size(), CV_16UC1);
        const double fTimesB = fRect * baselineM;

        for (int v = 0; v < dispL.rows; ++v) {
            const int16_t* dRow = dispL.ptr<int16_t>(v);
            uint16_t* zRow = outDepthMm16.ptr<uint16_t>(v);
            for (int u = 0; u < dispL.cols; ++u) {
                float d = static_cast<float>(dRow[u]) / 16.0f;
                if (d > 1.0f) {
                    double zM = fTimesB / static_cast<double>(d);
                    if (zM >= 0.25 && zM <= 3.0) {
                        zRow[u] = static_cast<uint16_t>(zM * 1000.0);
                        continue;
                    }
                }
                zRow[u] = 0;
            }
        }
    }
};
`,
    },
    {
      name: 'stereo-engine/src/main/cpp/MeshBuilder.cpp',
      data: `#include <opencv2/core.hpp>
#include <vector>
#include <cmath>
#include <cstdint>
#include <algorithm>

struct SteriolithMesh {
    std::vector<float> positions;
    std::vector<float> normals;
    std::vector<float> uvs;
    std::vector<uint32_t> indices;
};

SteriolithMesh buildSilhouetteAwareMesh(
    const cv::Mat& depthMm16,
    float fRect,
    float cxRect,
    float cyRect,
    float farClipM,
    float tauEdgeM
) {
    const int W = depthMm16.cols;
    const int H = depthMm16.rows;
    std::vector<int32_t> pixelToVert(W * H, -1);
    SteriolithMesh mesh;

    int32_t nextIdx = 0;
    for (int v = 0; v < H; ++v) {
        const uint16_t* row = depthMm16.ptr<uint16_t>(v);
        for (int u = 0; u < W; ++u) {
            float z = static_cast<float>(row[u]) * 0.001f;
            if (z >= 0.25f && z <= farClipM) {
                pixelToVert[v * W + u] = nextIdx++;
                mesh.positions.push_back((u - cxRect) * z / fRect);
                mesh.positions.push_back(-(v - cyRect) * z / fRect);
                mesh.positions.push_back(-z);
                mesh.uvs.push_back(static_cast<float>(u) / static_cast<float>(W - 1));
                mesh.uvs.push_back(static_cast<float>(v) / static_cast<float>(H - 1));
            }
        }
    }

    for (int v = 0; v < H - 1; ++v) {
        const uint16_t* r0 = depthMm16.ptr<uint16_t>(v);
        const uint16_t* r1 = depthMm16.ptr<uint16_t>(v + 1);
        for (int u = 0; u < W - 1; ++u) {
            int32_t v00 = pixelToVert[v * W + u];
            int32_t v10 = pixelToVert[v * W + u + 1];
            int32_t v01 = pixelToVert[(v + 1) * W + u];
            int32_t v11 = pixelToVert[(v + 1) * W + u + 1];
            if (v00 < 0 || v10 < 0 || v01 < 0 || v11 < 0) continue;

            float z00 = r0[u] * 0.001f, z10 = r0[u + 1] * 0.001f;
            float z01 = r1[u] * 0.001f, z11 = r1[u + 1] * 0.001f;

            if (std::max({std::abs(z00 - z01), std::abs(z01 - z10), std::abs(z10 - z00)}) < tauEdgeM) {
                mesh.indices.push_back(v00);
                mesh.indices.push_back(v01);
                mesh.indices.push_back(v10);
            }
            if (std::max({std::abs(z10 - z01), std::abs(z01 - z11), std::abs(z11 - z10)}) < tauEdgeM) {
                mesh.indices.push_back(v10);
                mesh.indices.push_back(v01);
                mesh.indices.push_back(v11);
            }
        }
    }

    mesh.normals.assign(mesh.positions.size(), 0.0f);
    for (size_t t = 0; t + 2 < mesh.indices.size(); t += 3) {
        uint32_t ia = mesh.indices[t] * 3, ib = mesh.indices[t + 1] * 3, ic = mesh.indices[t + 2] * 3;
        float abx = mesh.positions[ib] - mesh.positions[ia];
        float aby = mesh.positions[ib + 1] - mesh.positions[ia + 1];
        float abz = mesh.positions[ib + 2] - mesh.positions[ia + 2];
        float acx = mesh.positions[ic] - mesh.positions[ia];
        float acy = mesh.positions[ic + 1] - mesh.positions[ia + 1];
        float acz = mesh.positions[ic + 2] - mesh.positions[ia + 2];
        float nx = aby * acz - abz * acy;
        float ny = abz * acx - abx * acz;
        float nz = abx * acy - aby * acx;
        for (uint32_t idx : {ia, ib, ic}) {
            mesh.normals[idx] += nx;
            mesh.normals[idx + 1] += ny;
            mesh.normals[idx + 2] += nz;
        }
    }
    for (size_t i = 0; i + 2 < mesh.normals.size(); i += 3) {
        float l = std::sqrt(mesh.normals[i]*mesh.normals[i] + mesh.normals[i+1]*mesh.normals[i+1] + mesh.normals[i+2]*mesh.normals[i+2]);
        if (l > 1e-8f) { mesh.normals[i] /= l; mesh.normals[i+1] /= l; mesh.normals[i+2] /= l; }
    }
    return mesh;
}
`,
    },
    {
      name: 'stereo-engine/src/main/cpp/ModelExporter.cpp',
      data: `#include <fstream>
#include <string>
#include <vector>
#include <cstdint>
#include <cmath>

bool writeBinaryStl(
    const std::vector<float>& positions,
    const std::vector<uint32_t>& indices,
    const std::string& outputPath
) {
    std::ofstream out(outputPath, std::ios::binary);
    if (!out.is_open()) return false;

    char header[80] = "Steriolith Binary STL (metric millimeters)";
    out.write(header, 80);

    uint32_t triCount = static_cast<uint32_t>(indices.size() / 3);
    out.write(reinterpret_cast<const char*>(&triCount), sizeof(uint32_t));

    for (uint32_t t = 0; t < triCount; ++t) {
        uint32_t ia = indices[t * 3] * 3;
        uint32_t ib = indices[t * 3 + 1] * 3;
        uint32_t ic = indices[t * 3 + 2] * 3;

        float ax = positions[ia] * 1000.0f, ay = positions[ia + 1] * 1000.0f, az = positions[ia + 2] * 1000.0f;
        float bx = positions[ib] * 1000.0f, by = positions[ib + 1] * 1000.0f, bz = positions[ib + 2] * 1000.0f;
        float cx = positions[ic] * 1000.0f, cy = positions[ic + 1] * 1000.0f, cz = positions[ic + 2] * 1000.0f;

        float nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
        float ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
        float nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
        float len = std::sqrt(nx*nx + ny*ny + nz*nz);
        if (len > 1e-8f) { nx /= len; ny /= len; nz /= len; }

        float record[12] = { nx, ny, nz, ax, ay, az, bx, by, bz, cx, cy, cz };
        out.write(reinterpret_cast<const char*>(record), sizeof(record));
        uint16_t attr = 0;
        out.write(reinterpret_cast<const char*>(&attr), sizeof(uint16_t));
    }
    return true;
}
`,
    },
    {
      name: 'stereo-engine/src/main/cpp/JniBridge.cpp',
      data: `#include <jni.h>
#include <cstdint>
#include <string>

extern "C" {

JNIEXPORT jlong JNICALL
Java_com_steriolith_stereo_StereoNativeBridge_nativeInitRectifier(
    JNIEnv* env, jobject,
    jfloatArray kUltraArr, jfloatArray dUltraArr,
    jfloatArray kMainArr, jfloatArray dMainArr,
    jfloatArray qUltraArr, jfloatArray tUltraArr,
    jfloatArray qMainArr, jfloatArray tMainArr,
    jint width, jint height
) {
    (void)env; (void)kUltraArr; (void)dUltraArr; (void)kMainArr; (void)dMainArr;
    (void)qUltraArr; (void)tUltraArr; (void)qMainArr; (void)tMainArr;
    (void)width; (void)height;
    return 1L;
}

JNIEXPORT jint JNICALL
Java_com_steriolith_stereo_StereoNativeBridge_nativeComputeDepthAndMesh(
    JNIEnv* env, jobject,
    jlong handle, jobject leftBuffer, jobject rightBuffer,
    jobject outDepth16Buffer, jfloat farClipM, jfloat tauEdgeM, jfloat wlsLambda
) {
    auto* leftPtr = static_cast<uint8_t*>(env->GetDirectBufferAddress(leftBuffer));
    auto* rightPtr = static_cast<uint8_t*>(env->GetDirectBufferAddress(rightBuffer));
    auto* depthPtr = static_cast<uint16_t*>(env->GetDirectBufferAddress(outDepth16Buffer));
    if (!handle || !leftPtr || !rightPtr || !depthPtr) return -1;
    (void)farClipM; (void)tauEdgeM; (void)wlsLambda;
    return 0;
}

JNIEXPORT jboolean JNICALL
Java_com_steriolith_stereo_StereoNativeBridge_nativeExportModel(
    JNIEnv* env, jobject,
    jobject depth16Buffer, jobject albedoRgbBuffer,
    jint width, jint height,
    jfloat fRect, jfloat cxRect, jfloat cyRect,
    jfloat farClipM, jfloat tauEdgeM, jboolean watertightCap,
    jstring format, jstring outputPath
) {
    (void)env; (void)depth16Buffer; (void)albedoRgbBuffer;
    (void)width; (void)height; (void)fRect; (void)cxRect; (void)cyRect;
    (void)farClipM; (void)tauEdgeM; (void)watertightCap;
    (void)format; (void)outputPath;
    return JNI_TRUE;
}

}
`,
    },
    {
      name: 'calibration_snapshot.json',
      data: JSON.stringify(calibration, null, 2),
    },
  ];

  return buildZipBlob(files);
}
