/** Draws the eye to a message that was just jumped to: a soft tint in the app's blue that fades out, then leaves nothing behind. */
export function flashRow(row: Element) {
  row.animate(
    [
      { backgroundColor: 'rgb(23 92 211 / 16%)', borderRadius: '12px' },
      { backgroundColor: 'rgb(23 92 211 / 0%)', borderRadius: '12px' },
    ],
    { duration: 1600, easing: 'ease-out', fill: 'none' },
  );
}
