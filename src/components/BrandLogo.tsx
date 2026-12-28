import React from "react";

interface BrandLogoProps {
  size?: number;
}

/**
 * Zentra logo mark (#12 Split Wedge — flat geometric unslop design):
 * Graphite rounded tile with emerald and white opposing triangles forming a sharp Z cut.
 */
export const BrandLogo: React.FC<BrandLogoProps> = ({ size = 28 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 48 48"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className="shrink-0"
  >
    <rect width="48" height="48" rx="12" fill="#111613" />
    <polygon points="12,12 36,12 12,26" fill="#059669" />
    <polygon points="36,36 12,36 36,22" fill="#FFFFFF" />
  </svg>
);
