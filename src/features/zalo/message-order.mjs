// Raw provider timestamp as a sort key (seconds and milliseconds are deliberately not normalised, to keep the existing order).
export const timestampOf = (message) => Number(message.timestamp) || 0;
export const byTimestamp = (left, right) => timestampOf(left) - timestampOf(right);
