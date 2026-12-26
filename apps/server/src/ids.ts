import { randomUUID } from "node:crypto";

/**
 * Time-sortable ids: a millisecond timestamp prefix plus randomness.
 * Sorting ids as strings sorts by creation time, which keeps
 * "messages before X" pagination simple in every store.
 */
let last = 0;
let seq = 0;
export function newId(prefix: string): string {
  const now = Date.now();
  seq = now === last ? seq + 1 : 0;
  last = now;
  const time = now.toString(36).padStart(9, "0");
  const counter = seq.toString(36).padStart(3, "0");
  const rand = randomUUID().replace(/-/g, "").slice(0, 10);
  return `${prefix}_${time}${counter}${rand}`;
}
