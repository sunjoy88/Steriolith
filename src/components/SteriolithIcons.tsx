import React from 'react';

interface IconProps {
  className?: string;
  size?: number;
}

/**
 * Steriolith Brand Mark:
 * Dual overlapping circular camera apertures offset horizontally by ~15% on an obsidian field —
 * left stroked in Stereo Cyan (#00D2FF), right stroked in Parallax Coral (#FF4D4D),
 * intersecting around a crisp isometric wireframe cube in Technical White (#F8FAFC).
 */
export const SteriolithBrandMark: React.FC<IconProps> = ({ className = '', size = 36 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 48 48"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    {/* Left Camera Aperture — Stereo Cyan */}
    <circle
      cx="19.5"
      cy="24"
      r="13.5"
      stroke="#00D2FF"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ mixBlendMode: 'screen' }}
    />
    {/* Right Camera Aperture — Parallax Coral (~15% horizontal offset) */}
    <circle
      cx="28.5"
      cy="24"
      r="13.5"
      stroke="#FF4D4D"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ mixBlendMode: 'screen' }}
    />
    {/* Intersecting Isometric Wireframe Cube — Technical White */}
    <g
      stroke="#F8FAFC"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {/* Outer hexagon of isometric cube */}
      <path d="M24 14.5L31.5 18.8V27.4L24 31.7L16.5 27.4V18.8L24 14.5Z" />
      {/* Inner Y edges */}
      <path d="M24 23.1V31.7" />
      <path d="M24 23.1L31.5 18.8" />
      <path d="M24 23.1L16.5 18.8" />
    </g>
  </svg>
);

/**
 * Dual-Channel Stereo Lens Sync Icon:
 * Left lens path in Stereo Cyan (#00D2FF), right lens path in Parallax Coral (#FF4D4D).
 */
export const DualLensIcon: React.FC<IconProps> = ({ className = '', size = 20 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <circle
      cx="9.5"
      cy="12"
      r="6"
      stroke="#00D2FF"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ mixBlendMode: 'screen' }}
    />
    <circle
      cx="14.5"
      cy="12"
      r="6"
      stroke="#FF4D4D"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ mixBlendMode: 'screen' }}
    />
    <circle cx="9.5" cy="12" r="1.5" fill="#00D2FF" />
    <circle cx="14.5" cy="12" r="1.5" fill="#FF4D4D" />
  </svg>
);

/**
 * Dual-Channel ChArUco Calibration Icon:
 * Split optical registration reticle in Stereo Cyan & Parallax Coral.
 */
export const CalibrationReticleIcon: React.FC<IconProps> = ({ className = '', size = 20 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <path
      d="M4 9V5.5C4 4.67 4.67 4 5.5 4H9M4 15V18.5C4 19.33 4.67 20 5.5 20H9"
      stroke="#00D2FF"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M20 9V5.5C20 4.67 19.33 4 18.5 4H15M20 15V18.5C20 19.33 19.33 20 18.5 20H15"
      stroke="#FF4D4D"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <rect
      x="9"
      y="9"
      width="6"
      height="6"
      rx="1"
      stroke="#F8FAFC"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

/**
 * Dual-Channel Stereo Anaglyph / SBS Icon
 */
export const StereoChannelIcon: React.FC<IconProps> = ({ className = '', size = 18 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <rect
      x="3"
      y="6"
      width="11"
      height="12"
      rx="2"
      stroke="#00D2FF"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ mixBlendMode: 'screen' }}
    />
    <rect
      x="10"
      y="6"
      width="11"
      height="12"
      rx="2"
      stroke="#FF4D4D"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ mixBlendMode: 'screen' }}
    />
  </svg>
);
