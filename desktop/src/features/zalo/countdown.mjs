export function remainingSeconds(deadline, now) {
  return deadline === null ? 240 : Math.max(0, Math.min(240, Math.ceil((deadline - now) / 1000)));
}
export function formatCountdown(seconds) {
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}
