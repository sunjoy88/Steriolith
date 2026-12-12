# Keep JNI native bridge methods and Room entities for release builds
-keep class com.steriolith.stereo.StereoNativeBridge { *; }
-keep class com.steriolith.scanner.data.** { *; }
-dontwarn org.opencv.**
