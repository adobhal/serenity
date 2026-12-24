import React from 'react';

const logoUrl = new URL('./assets/wr-logo.svg', import.meta.url).href;

export function WhrepLogo({
  height = 40,
  className,
  variant = 'color',
}: {
  height?: number;
  className?: string;
  /** `onDark` places logo on white chip for ink backgrounds */
  variant?: 'color' | 'onDark';
}) {
  const img = (
    <img
      src={logoUrl}
      alt="Warehouse Republic"
      height={height}
      className={['whrep-logo-img', className].filter(Boolean).join(' ')}
      style={{ height }}
    />
  );
  if (variant === 'onDark') {
    return <div className="whrep-logo-chip">{img}</div>;
  }
  return img;
}