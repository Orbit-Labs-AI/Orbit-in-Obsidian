// Camera coordinates are normalized to the complete source, never a cropped thumbnail.
export function cameraGeometry(naturalWidth, naturalHeight, widthPx, heightPx, zoom = 1, centerX = 0.5, centerY = 0.5) {
  if (![naturalWidth, naturalHeight, widthPx, heightPx, zoom, centerX, centerY].every(Number.isFinite) ||
      naturalWidth <= 0 || naturalHeight <= 0 || naturalWidth > 10_000_000 || naturalHeight > 10_000_000 ||
      !Number.isInteger(widthPx) || !Number.isInteger(heightPx) || widthPx < 1 || heightPx < 1 ||
      widthPx > 4096 || heightPx > 4096 || widthPx * heightPx > 4_000_000) throw new Error('Invalid visual viewport.');
  zoom = Math.max(0.25, Math.min(4096, zoom));
  const fit = Math.min(widthPx / naturalWidth, heightPx / naturalHeight), scale = fit * zoom;
  const w = naturalWidth * scale, h = naturalHeight * scale;
  const x = w <= widthPx ? (widthPx - w) / 2 : Math.max(widthPx - w, Math.min(0, widthPx / 2 - centerX * w));
  const y = h <= heightPx ? (heightPx - h) / 2 : Math.max(heightPx - h, Math.min(0, heightPx / 2 - centerY * h));
  return { naturalWidth, naturalHeight, widthPx, heightPx, fit, scale, zoom, x, y,
    centerX: w <= widthPx ? 0.5 : (widthPx / 2 - x) / w,
    centerY: h <= heightPx ? 0.5 : (heightPx / 2 - y) / h };
}

/** Fit both axes and a fixed pixel budget; terminal cell aspect is preserved. */
export function visualViewport(columns, rows, cellWidth, cellHeight) {
  if (![columns, rows, cellWidth, cellHeight].every(Number.isFinite) ||
      columns < 1 || rows < 1 || cellWidth < 1 || cellHeight < 1) throw new Error('Invalid visual cells.');
  columns = Math.max(1, Math.min(240, Math.floor(columns)));
  rows = Math.max(1, Math.min(100, Math.floor(rows)));
  const width = columns * Math.min(256, cellWidth), height = rows * Math.min(256, cellHeight);
  const density = Math.min(1, 4096 / width, 4096 / height, Math.sqrt(4_000_000 / (width * height)));
  return { columns, rows, widthPx: Math.max(1, Math.floor(width * density)), heightPx: Math.max(1, Math.floor(height * density)) };
}
