/**
 * @module snapEngine.js
 * Pure geometry helpers for smart alignment & snap guides.
 * Snaps moving layers to artboard edges/center, other layers' edges/centers,
 * and optional grid lines, returning visible guide line descriptors.
 */

/**
 * Compute snap deltas and visible alignment guides for a moving bounding box.
 *
 * @param {object} params
 * @param {{ left: number, top: number, width: number, height: number }} params.movingBounds
 * @param {number} params.docWidth
 * @param {number} params.docHeight
 * @param {Array<{ left: number, top: number, width: number, height: number }>} [params.otherBounds=[]]
 * @param {number} [params.threshold=8] - Snap distance threshold in scene pixels
 * @param {boolean} [params.enabled=true]
 * @param {boolean} [params.altKey=false] - Temporarily disable snapping while Alt is held
 * @param {{ enabled?: boolean, size?: number }} [params.gridSettings]
 * @returns {{ dx: number, dy: number, guides: Array<{ axis: 'x'|'y', pos: number, kind: string }> }}
 */
export function computeSnapAdjustment({
  movingBounds,
  docWidth,
  docHeight,
  otherBounds = [],
  threshold = 8,
  enabled = true,
  altKey = false,
  gridSettings = null,
}) {
  if (!enabled || altKey || !movingBounds) {
    return { dx: 0, dy: 0, guides: [] };
  }

  const mLeft = movingBounds.left;
  const mRight = movingBounds.left + movingBounds.width;
  const mCenterX = movingBounds.left + movingBounds.width / 2;

  const mTop = movingBounds.top;
  const mBottom = movingBounds.top + movingBounds.height;
  const mCenterY = movingBounds.top + movingBounds.height / 2;

  // Collect X targets (artboard edges/center + other layers' edges/centers)
  const xTargets = [
    { pos: 0, kind: 'artboard' },
    { pos: docWidth / 2, kind: 'artboard' },
    { pos: docWidth, kind: 'artboard' },
  ];
  const yTargets = [
    { pos: 0, kind: 'artboard' },
    { pos: docHeight / 2, kind: 'artboard' },
    { pos: docHeight, kind: 'artboard' },
  ];

  for (const b of otherBounds) {
    if (!b) continue;
    xTargets.push(
      { pos: b.left, kind: 'layer' },
      { pos: b.left + b.width / 2, kind: 'layer' },
      { pos: b.left + b.width, kind: 'layer' },
    );
    yTargets.push(
      { pos: b.top, kind: 'layer' },
      { pos: b.top + b.height / 2, kind: 'layer' },
      { pos: b.top + b.height, kind: 'layer' },
    );
  }

  // Optional grid line snapping when grid is visible
  if (gridSettings?.enabled && gridSettings.size > 0) {
    const gSize = gridSettings.size;
    for (const val of [mLeft, mRight]) {
      const nearest = Math.round(val / gSize) * gSize;
      if (nearest >= 0 && nearest <= docWidth) {
        xTargets.push({ pos: nearest, kind: 'grid' });
      }
    }
    for (const val of [mTop, mBottom]) {
      const nearest = Math.round(val / gSize) * gSize;
      if (nearest >= 0 && nearest <= docHeight) {
        yTargets.push({ pos: nearest, kind: 'grid' });
      }
    }
  }

  const bestX = findClosestSnap([mLeft, mCenterX, mRight], xTargets, threshold);
  const bestY = findClosestSnap([mTop, mCenterY, mBottom], yTargets, threshold);

  const guides = [];
  if (bestX) {
    // Check if any edges align to emit all matching X guides
    for (const edgeVal of [mLeft + bestX.delta, mCenterX + bestX.delta, mRight + bestX.delta]) {
      const match = xTargets.find(
        (t) => t.kind !== 'grid' && Math.abs(t.pos - edgeVal) < 0.5,
      );
      if (match && !guides.some((g) => g.axis === 'x' && Math.abs(g.pos - match.pos) < 0.5)) {
        guides.push({ axis: 'x', pos: match.pos, kind: match.kind });
      }
    }
  }
  if (bestY) {
    for (const edgeVal of [mTop + bestY.delta, mCenterY + bestY.delta, mBottom + bestY.delta]) {
      const match = yTargets.find(
        (t) => t.kind !== 'grid' && Math.abs(t.pos - edgeVal) < 0.5,
      );
      if (match && !guides.some((g) => g.axis === 'y' && Math.abs(g.pos - match.pos) < 0.5)) {
        guides.push({ axis: 'y', pos: match.pos, kind: match.kind });
      }
    }
  }

  return {
    dx: bestX ? bestX.delta : 0,
    dy: bestY ? bestY.delta : 0,
    guides,
  };
}

function findClosestSnap(edges, targets, threshold) {
  let best = null;
  for (const edge of edges) {
    for (const t of targets) {
      const delta = t.pos - edge;
      const dist = Math.abs(delta);
      if (dist <= threshold) {
        if (
          !best ||
          dist < best.dist - 0.01 ||
          (Math.abs(dist - best.dist) <= 0.01 && best.kind === 'grid' && t.kind !== 'grid')
        ) {
          best = { delta, dist, target: t.pos, kind: t.kind };
        }
      }
    }
  }
  return best;
}
