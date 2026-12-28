/**
 * Which way a dropdown opens: down when it fits below its button, otherwise up when it fits above;
 * when it fits nowhere, toward the larger free space. Coordinates are viewport pixels.
 */
export function menuSide(
  anchor: { readonly top: number; readonly bottom: number },
  menuHeight: number,
  viewportHeight: number,
): 'down' | 'up' {
  const below = viewportHeight - anchor.bottom;
  const above = anchor.top;
  if (menuHeight <= below) return 'down';
  if (menuHeight <= above) return 'up';
  return above > below ? 'up' : 'down';
}
