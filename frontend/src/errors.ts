import { ApiError } from "./api";
import { he } from "./strings";

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 0) return he.networkError;
    return he.errors[e.code] ?? he.genericError;
  }
  return he.genericError;
}
