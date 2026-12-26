import React from 'react';

interface LogoProps {
  className?: string;
  /** Mark only, without the wordmark. */
  iconOnly?: boolean;
}

/**
 * The DroneHub mark plus a text wordmark (F3).
 *
 * The old logo was a 144×40 white box around a raster made for a light
 * ground, with a hover glow. The mark is the square `icon.svg`, which already
 * carries its own navy ground, so it sits on the dark UI without a plate. The
 * wordmark is live text: it stays sharp at any zoom and costs no request.
 */
const Logo: React.FC<LogoProps> = ({ className = '', iconOnly = false }) => {
  if (iconOnly) {
    return (
      <img
        src="/brand/icon.svg"
        alt="DroneHub Georgia"
        width={32}
        height={32}
        decoding="async"
        className={`w-8 h-8 rounded-lg shrink-0 ${className}`}
      />
    );
  }

  return (
    <span className={`inline-flex items-center shrink-0 ${className}`}>
      {/*
        Sized copies of the 1153×283 lockup, one per device pixel ratio. The header
        shows it at 146×36, and shipping the full master cost ~86 KB on every first
        visit for a 3.5 KB picture (Lighthouse "Improve image delivery").
      */}
      <picture className="inline-flex items-center">
        <source
          srcSet="/brand/dronehub-lockup-146.webp 1x, /brand/dronehub-lockup-292.webp 2x, /brand/dronehub-lockup-438.webp 3x"
          type="image/webp"
        />
        <img
          src="/brand/dronehub-lockup-146.png"
          srcSet="/brand/dronehub-lockup-146.png 1x, /brand/dronehub-lockup-292.png 2x, /brand/dronehub-lockup-438.png 3x"
          alt="DroneHub Georgia"
          width={146}
          height={36}
          decoding="async"
          className="h-9 w-auto max-w-[170px] object-contain shrink-0"
        />
      </picture>
    </span>
  );
};

export default Logo;
