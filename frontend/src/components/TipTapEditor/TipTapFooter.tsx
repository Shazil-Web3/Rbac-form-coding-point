import React from 'react';

const MIN = 50;
const MAX = 200;

interface TipTapFooterProps {
  /** Zoom in percent. */
  zoom: number;
  onZoomChange: (zoom: number) => void;
}

const TipTapFooter = ({ zoom, onZoomChange }: TipTapFooterProps) => {
  const clamp = (v: number) => Math.min(MAX, Math.max(MIN, v));

  return (
    <div className="tt-footer">
      <div className="tt-zoom">
        <button type="button" className="tt-zoom-btn" onClick={() => onZoomChange(clamp(zoom - 10))} aria-label="Zoom out">−</button>
        <span className="tt-zoom-val">{zoom}%</span>
        <button type="button" className="tt-zoom-btn" onClick={() => onZoomChange(clamp(zoom + 10))} aria-label="Zoom in">+</button>
        <button type="button" className="tt-zoom-reset" onClick={() => onZoomChange(100)}>Reset</button>
      </div>
    </div>
  );
};

export default TipTapFooter;
