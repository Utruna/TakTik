'use strict';

// The recap window: drag and drop in the farm list. Loaded after the files before it in index.html; they share one scope.

// ── Drag and drop in the farm list ───────────────────────────────────────────

/**
 * A goal or an item farmed as such, grabbed: a copy of its row follows the
 * pointer while a gap shows where it will land — in a build or out of any —
 * the rows around sliding out of its way. Dropped, the app moves it.
 */
const dragState = { active: false, pending: null, justDropped: false };
const DRAG_START_PX = 6;
const FLIP_MS = 180;

/** Moves rows (or the gap), each sliding from where it was. */
function flip(mutate) {
  const main = document.getElementById('main');
  const rows = [...main.querySelectorAll('[data-drag-kind]')];
  const before = new Map(rows.map((row) => [row, row.getBoundingClientRect()]));
  mutate();
  for (const row of rows) {
    const from = before.get(row);
    const to = row.getBoundingClientRect();
    const dx = from.left - to.left;
    const dy = from.top - to.top;
    if (!dx && !dy) continue;
    row.style.transition = 'none';
    row.style.transform = `translate(${dx}px, ${dy}px)`;
    requestAnimationFrame(() => {
      row.style.transition = `transform ${FLIP_MS}ms cubic-bezier(.2, .7, .3, 1)`;
      row.style.transform = '';
    });
  }
}

function onDragDown(e) {
  if (e.button !== 0) return;
  const row = e.target.closest('[data-drag-kind]');
  // Fields and buttons of the row keep their own use.
  if (!row || e.target.closest('input, .btn, .rc-link, .rc-eye, .rc-farm-del, .rc-goal-res')) return;
  dragState.pending = { row, x: e.clientX, y: e.clientY };
  window.addEventListener('pointermove', onDragMove);
  window.addEventListener('pointerup', onDragUp, { once: true });
}

function startDrag() {
  const { row, x, y } = dragState.pending;
  const rect = row.getBoundingClientRect();
  const ghost = row.cloneNode(true);
  ghost.classList.add('rc-drag-ghost');
  Object.assign(ghost.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px` });
  document.body.append(ghost);
  row.classList.add('rc-drag-gap');
  document.getElementById('main').classList.add('rc-dragging');
  Object.assign(dragState, {
    active: true, row, ghost, rect, kind: row.dataset.dragKind, key: row.dataset.key,
    offset: { x: x - rect.left, y: y - rect.top },
    from: { zone: row.closest('[data-drop-build]'), next: row.nextElementSibling },
  });
}

function onDragMove(e) {
  if (!dragState.active) {
    const p = dragState.pending;
    if (!p || Math.hypot(e.clientX - p.x, e.clientY - p.y) < DRAG_START_PX) return;
    startDrag();
  }
  e.preventDefault();
  const { ghost, rect, offset, row, kind } = dragState;
  // The row follows the pointer, a little tilted.
  const dx = e.clientX - offset.x - rect.left;
  const dy = e.clientY - offset.y - rect.top;
  const tilt = Math.max(-2, Math.min(2, (e.movementX || 0) * 0.15));
  ghost.style.transform = `translate(${dx}px, ${dy}px) rotate(${tilt}deg) scale(1.02)`;

  // Near the top or bottom of the page: it scrolls.
  const main = document.getElementById('main');
  const box = main.getBoundingClientRect();
  if (e.clientY < box.top + 60) main.scrollBy(0, -14);
  else if (e.clientY > box.bottom - 60) main.scrollBy(0, 14);

  // The zone under the pointer, and where in its list the gap goes.
  const zone = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-drop-build]');
  main.querySelectorAll('.rc-drop-zone.over').forEach((z) => { if (z !== zone) z.classList.remove('over'); });
  const list = zone?.querySelector(`[data-list="${kind}"]`);
  if (!list) return;
  zone.classList.add('over');
  const others = [...list.children].filter((child) => child !== row && child.dataset.dragKind);
  const next = others.find((child) => {
    const r = child.getBoundingClientRect();
    return e.clientY < r.top + r.height / 2;
  }) || null;
  if (row.parentElement === list && row.nextElementSibling === next) return;
  flip(() => list.insertBefore(row, next));
}

function onDragUp() {
  window.removeEventListener('pointermove', onDragMove);
  dragState.pending = null;
  if (!dragState.active) return;
  const { row, ghost, kind, key, from } = dragState;
  const main = document.getElementById('main');
  main.classList.remove('rc-dragging');
  main.querySelectorAll('.rc-drop-zone.over').forEach((z) => z.classList.remove('over'));
  // The copy settles into the gap, then the row is back.
  const to = row.getBoundingClientRect();
  const r = dragState.rect;
  ghost.style.transition = `transform ${FLIP_MS}ms cubic-bezier(.2, .7, .3, 1), box-shadow ${FLIP_MS}ms`;
  ghost.style.transform = `translate(${to.left - r.left}px, ${to.top - r.top}px)`;
  ghost.classList.add('settling');
  const zone = row.closest('[data-drop-build]');
  const next = row.nextElementSibling?.dataset.dragKind ? row.nextElementSibling : null;
  const moved = zone !== from.zone || row.nextElementSibling !== from.next;
  setTimeout(() => {
    ghost.remove();
    row.classList.remove('rc-drag-gap');
    dragState.active = false;
    // The click that ends a drag doesn't fold or open anything.
    dragState.justDropped = true;
    setTimeout(() => { dragState.justDropped = false; }, 0);
    if (moved) {
      farmAction('farm_move', { kind, key, build: zone?.dataset.dropBuild || null, before: next?.dataset.key || null });
    } else if (state.pendingRender) {
      render();
    }
  }, FLIP_MS);
}

document.getElementById('main').addEventListener('pointerdown', onDragDown);
document.getElementById('main').addEventListener('click', (e) => {
  if (dragState.justDropped) { e.stopPropagation(); e.preventDefault(); }
}, true);
