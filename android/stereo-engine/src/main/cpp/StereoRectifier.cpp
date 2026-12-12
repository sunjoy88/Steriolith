#include <opencv2/calib3d.hpp>
#include <opencv2/imgproc.hpp>
#include <algorithm>
#include <cmath>

class StereoRectifier {
public:
    cv::Mat map1X, map1Y, map2X, map2Y;
    cv::Mat Q;
    double fRect = 1500.0;
    double cxRect = 960.0;
    double cyRect = 720.0;
    double baselineM = 0.0184;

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
