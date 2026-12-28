// Provider timestamps can use seconds or milliseconds; compare both in milliseconds.
export const timestampOf = (message) => {
  const value = Number(message.timestamp);
  if (!Number.isFinite(value) || value <= 0 || value > 8_640_000_000_000_000) return 0;
  return value < 1e12 ? value * 1000 : value;
};
export const byTimestamp = (left, right) => timestampOf(left) - timestampOf(right);
