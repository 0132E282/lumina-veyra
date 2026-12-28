export function createSessionQueue(): {
  next(): number;
  current(value: number): boolean;
  enqueue(action: () => Promise<void>): Promise<void>;
};
