# Keep JNI native bridge methods, result DTOs, and Room entities for release builds
-keep class com.steriolith.stereo.StereoNativeBridge { *; }
-keep class com.steriolith.stereo.NativeMeshResult { *; }
-keep class com.steriolith.scanner.data.** { *; }
-dontwarn org.opencv.**
