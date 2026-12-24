// A locked/unavailable vault must never prevent an attempt to stop the worker.
export async function forgetThenStop(forget, stop) {
  let vaultError = null;
  let stopError = null;
  try {
    await forget();
  } catch (error) {
    vaultError = error;
  }
  try {
    await stop();
  } catch (error) {
    stopError = error;
  }
  return { vaultError, stopError };
}
