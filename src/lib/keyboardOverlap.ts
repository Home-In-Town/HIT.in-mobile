/**
 * How many pixels of a container's bottom the keyboard covers.
 *
 * Both values are window Y coordinates. Returns 0 when the keyboard is below
 * the container's bottom (or the OS already shrank the window so the container
 * ends above the keyboard), and for any non-finite input so a failed
 * measurement never produces NaN padding.
 */
export function keyboardOverlap(containerBottomY: number, keyboardTopY: number): number {
  if (!Number.isFinite(containerBottomY) || !Number.isFinite(keyboardTopY)) return 0;
  return Math.max(0, containerBottomY - keyboardTopY);
}
