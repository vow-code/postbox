import type { z } from "zod";
import { HttpError } from "./errors.js";

/** Parses input with a shared schema, or throws a 400 with readable messages. */
export function parse<S extends z.ZodType>(schema: S, input: unknown): z.infer<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    const first = result.error.issues[0];
    throw new HttpError(400, first?.message ?? "Invalid request", result.error.issues);
  }
  return result.data;
}
