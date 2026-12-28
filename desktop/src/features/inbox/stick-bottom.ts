/** Distance from the end (px) within which a chat counts as following the newest message. */
export const STICK_DISTANCE = 80;
/** How long (ms) after a wheel, touch, key or pointer input a scroll counts as the user's own. */
export const USER_INPUT_WINDOW = 800;

/**
 * Whether a chat keeps following its end. Only the user moving away turns it off; scrolls caused by
 * content growing (late images) or by our own corrections never do.
 */
export function nextNearBottom(previous: boolean, distance: number, userInput: boolean): boolean {
  if (distance < STICK_DISTANCE) return true;
  return userInput ? false : previous;
}

/** How long (ms) a freshly opened conversation keeps following its end while late images arrive. */
export const OPEN_FOLLOW_WINDOW = 1500;

/** Whether a content resize should pull the chat back to its end: never after the user scrolled away. */
export function shouldStick({
  nearBottom,
  userScrolled,
  justOpened,
}: {
  nearBottom: boolean;
  userScrolled: boolean;
  justOpened: boolean;
}): boolean {
  if (userScrolled) return nearBottom;
  return nearBottom || justOpened;
}
