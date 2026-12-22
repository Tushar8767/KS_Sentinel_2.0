/**
 * KS Sentinel 2.0 — Window Viewport Bounds & Clamping Helpers
 * Phase 3 / P3-2: Responsive viewport resizing, drag & resize boundary clamping
 */

export const TOPBAR_HEIGHT = 40;
export const DOCK_HEIGHT = 58;

export function getViewportDimensions(win = typeof window !== 'undefined' ? window : null) {
  if (!win) {
    return { width: 1280, height: 800 };
  }
  return {
    width: Math.max(320, Number(win.innerWidth) || 1280),
    height: Math.max(320, Number(win.innerHeight) || 800)
  };
}

export function clampWindowPosition(x, y, width, viewport, height = 36) {
  const vw = Math.max(320, Number(viewport?.width) || 1280);
  const vh = Math.max(320, Number(viewport?.height) || 800);
  const desktopH = Math.max(200, vh - TOPBAR_HEIGHT - DOCK_HEIGHT);
  const effectiveWidth = Math.min(Number(width) || 320, vw);
  const effectiveHeight = Math.min(Math.max(36, Number(height) || 36), desktopH);

  const maxY = TOPBAR_HEIGHT + Math.max(0, desktopH - effectiveHeight);
  const clampedY = Math.min(Math.max(TOPBAR_HEIGHT, y), maxY);
  const maxX = Math.max(0, vw - effectiveWidth);
  const clampedX = Math.min(Math.max(0, x), maxX);

  return { x: clampedX, y: clampedY };
}

export function computeWindowFrame(windowData, viewport) {
  const vw = Math.max(320, Number(viewport?.width) || 1280);
  const vh = Math.max(320, Number(viewport?.height) || 800);
  const desktopH = Math.max(200, vh - TOPBAR_HEIGHT - DOCK_HEIGHT);

  if (windowData.maximized) {
    return {
      desktopH,
      left: 0,
      top: 0,
      width: vw,
      height: desktopH,
      maximized: true
    };
  }

  const width = Math.min(windowData.width, Math.max(240, vw - 8));
  const height = Math.min(windowData.height, desktopH);

  const maxLeft = Math.max(0, vw - width);
  const left = Math.min(Math.max(0, windowData.x), maxLeft);

  const rawTop = windowData.y - TOPBAR_HEIGHT;
  const maxTop = Math.max(0, desktopH - height);
  const top = Math.min(Math.max(0, rawTop), maxTop);

  return {
    desktopH,
    left,
    top,
    width,
    height,
    maximized: false
  };
}

export function clampWindowResize({
  direction,
  startWinX,
  startWinY,
  startWidth,
  startHeight,
  dx,
  dy,
  minWidth = 300,
  minHeight = 200,
  viewport
}) {
  const vw = Math.max(320, Number(viewport?.width) || 1280);
  const vh = Math.max(320, Number(viewport?.height) || 800);
  const desktopH = Math.max(200, vh - TOPBAR_HEIGHT - DOCK_HEIGHT);
  const maxBottomY = TOPBAR_HEIGHT + desktopH;

  const effMinW = Math.min(Number(minWidth) || 300, vw);
  const effMinH = Math.min(Number(minHeight) || 200, desktopH);

  let newX = startWinX;
  let newY = startWinY;
  let newW = startWidth;
  let newH = startHeight;

  if (direction.includes('e')) {
    const maxW = Math.max(effMinW, vw - startWinX);
    newW = Math.min(maxW, Math.max(effMinW, startWidth + dx));
  }
  if (direction.includes('w')) {
    const rightEdge = Math.min(vw, startWinX + startWidth);
    const minX = 0;
    const maxX = Math.max(minX, rightEdge - effMinW);
    newX = Math.min(Math.max(minX, startWinX + dx), maxX);
    newW = rightEdge - newX;
  }
  if (direction.includes('s')) {
    const maxH = Math.max(effMinH, maxBottomY - startWinY);
    newH = Math.min(maxH, Math.max(effMinH, startHeight + dy));
  }
  if (direction.includes('n')) {
    const bottomEdge = Math.min(maxBottomY, startWinY + startHeight);
    const minY = TOPBAR_HEIGHT;
    const maxY = Math.max(minY, bottomEdge - effMinH);
    newY = Math.min(Math.max(minY, startWinY + dy), maxY);
    newH = bottomEdge - newY;
  }

  return { width: newW, height: newH, x: newX, y: newY };
}

export function computeSnapBounds(side, viewport) {
  const vw = Math.max(320, Number(viewport?.width) || 1280);
  const vh = Math.max(320, Number(viewport?.height) || 800);
  const desktopH = Math.max(200, vh - TOPBAR_HEIGHT - DOCK_HEIGHT);

  if (side === 'left') {
    return {
      x: 0,
      y: TOPBAR_HEIGHT,
      width: Math.max(280, Math.floor(vw / 2)),
      height: desktopH
    };
  }
  if (side === 'right') {
    const leftW = Math.floor(vw / 2);
    return {
      x: leftW,
      y: TOPBAR_HEIGHT,
      width: Math.max(280, vw - leftW),
      height: desktopH
    };
  }
  return {
    x: Math.max(0, Math.floor(vw * 0.08)),
    y: TOPBAR_HEIGHT + Math.max(0, Math.floor(desktopH * 0.06)),
    width: Math.max(300, Math.floor(vw * 0.84)),
    height: Math.max(220, Math.floor(desktopH * 0.88))
  };
}
