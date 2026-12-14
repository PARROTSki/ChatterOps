/*
  Calling the website for changes (POST, PATCH, PUT, DELETE). Reading pages use useApi (hooks.ts).
  The bridge never throws: every call gives an ApiResult, { ok: true, data } or { ok: false, error, code }.
*/
import type { ApiResult, HttpMethod } from '../../shared/bridge';
import { bridge } from './bridge';
import { toast } from '../components/Toast';

export function call<T = unknown>(method: HttpMethod, path: string, body?: unknown): Promise<ApiResult<T>> {
  return bridge().api<T>(method, path, body);
}

/** "?a=1&b=two" from the values that are set (null, undefined and '' are left out). */
export function query(params: Record<string, string | number | boolean | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === '') continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

/** The words to show for a failed call. */
export function failText(result: { ok: false; error: string; status: number }): string {
  return result.error?.trim() || `Something went wrong (error ${result.status}). Try again.`;
}

/**
 * A change with feedback: shows `success` as a toast when it worked, the website's words when it didn't.
 * Gives the data, or null when it failed.
 */
export async function act<T = unknown>(
  method: HttpMethod,
  path: string,
  body?: unknown,
  messages: { success?: string; failTitle?: string } = {},
): Promise<T | null> {
  const result = await call<T>(method, path, body);
  if (result.ok) {
    if (messages.success) toast.success(messages.success);
    return result.data;
  }
  toast.error(messages.failTitle ?? 'That didn’t work', failText(result));
  return null;
}
