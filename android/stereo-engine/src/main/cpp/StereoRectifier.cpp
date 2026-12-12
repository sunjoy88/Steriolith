#include "SteriolithEngine.h"
#include <opencv2/calib3d.hpp>
#include <opencv2/imgproc.hpp>
#include <algorithm>
#include <cmath>

cv::Mat StereoRectifier::quatToMat3x3(const float q[4]) {
    double x = q[0], y = q[1], z = q[2], w = q[3];
    double n = std::sqrt(x * x + y * y + z * z + w * w);
    if (n > 1e-8) {
        x /= n;
        y /= n;
        z /= n;
        w /= n;
    } else {
        x = 0.0; y = 0.0; z = 0.0; w = 1.0;
    }
    return (cv::Mat_<double>(3, 3) <<
        1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y - z * w),       2.0 * (x * z + y * w),
        2.0 * (x * y + z * w),       1.0 - 2.0 * (x * x + z * z), 2.0 * (y * z - x * w),
        2.0 * (x * z - y * w),       2.0 * (y * z + x * w),       1.0 - 2.0 * (x * x + y * y)
    );
}

void StereoRectifier::init(
    const cv::Mat& kUltra, const cv::Mat& dUltra,
    const cv::Mat& kMain, const cv::Mat& dMain,
    const float qUltra[4], const float tUltra[3],
    const float qMain[4], const float tMain[3],
    cv::Size imageSize
) {
    configuredSize = imageSize;
    cv::Mat rUltra = quatToMat3x3(qUltra);
    cv::Mat rMain = quatToMat3x3(qMain);
    cv::Mat R = rMain * rUltra.t();

    double tx = static_cast<double>(tMain[0] - tUltra[0]);
    double ty = static_cast<double>(tMain[1] - tUltra[1]);
    double tz = static_cast<double>(tMain[2] - tUltra[2]);
    double rawB = std::sqrt(tx * tx + ty * ty + tz * tz);

    // Guard against OEMs that populate LENS_POSE_TRANSLATION with [0, 0, 0]
    if (rawB < 0.002) {
        tx = -0.0184;
        ty = 0.0;
        tz = 0.0;
        rawB = 0.0184;
    }

    cv::Mat T = (cv::Mat_<double>(3, 1) << tx, ty, tz);

    cv::Mat R1, R2, P1, P2;
    cv::stereoRectify(
        kUltra, dUltra, kMain, dMain, imageSize, R, T,
        R1, R2, P1, P2, Q, cv::CALIB_ZERO_DISPARITY, 0.0
    );

    // FOV Normalization: set f_rect = max(fx_main, fx_ultra) so Ultrawide scales & crops to Main FOV
    fRect = std::max(kMain.at<double>(0, 0), kUltra.at<double>(0, 0));
    if (fRect < 100.0) {
        fRect = static_cast<double>(imageSize.width) * 0.85;
    }
    P1.at<double>(0, 0) = fRect;
    P1.at<double>(1, 1) = fRect;
    P2.at<double>(0, 0) = fRect;
    P2.at<double>(1, 1) = fRect;

    cxRect = P2.at<double>(0, 2);
    cyRect = P2.at<double>(1, 2);
    if (cxRect <= 0.0 || cxRect >= imageSize.width) cxRect = imageSize.width * 0.5;
    if (cyRect <= 0.0 || cyRect >= imageSize.height) cyRect = imageSize.height * 0.5;
    baselineM = rawB;

    cv::initUndistortRectifyMap(kUltra, dUltra, R1, P1, imageSize, CV_32FC1, map1X, map1Y);
    cv::initUndistortRectifyMap(kMain, dMain, R2, P2, imageSize, CV_32FC1, map2X, map2Y);
    initialized = true;
}

void StereoRectifier::remapPair(
    const cv::Mat& rawUltraRgba,
    const cv::Mat& rawMainRgba,
    cv::Mat& outLeftRgba,
    cv::Mat& outRightRgba
) const {
    if (!initialized || rawUltraRgba.size() != configuredSize || rawMainRgba.size() != configuredSize) {
        rawUltraRgba.copyTo(outLeftRgba);
        rawMainRgba.copyTo(outRightRgba);
        return;
    }
    cv::remap(rawUltraRgba, outLeftRgba, map1X, map1Y, cv::INTER_LINEAR, cv::BORDER_CONSTANT, cv::Scalar(11, 13, 16, 255));
    cv::remap(rawMainRgba, outRightRgba, map2X, map2Y, cv::INTER_LINEAR, cv::BORDER_CONSTANT, cv::Scalar(11, 13, 16, 255));
}
