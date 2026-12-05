import { redirect } from 'next/navigation';
import { toast } from 'sonner';
import { fallbackText } from '@/lib/fallback-text';
import type { ApiResult } from '@/lib/types';

interface HandleResponseProps<R> {
  response: R;
  showErrorToast?: boolean;
  showSuccessToast?: boolean;
  /** Translated text for the success toast, in place of the API's generic envelope message. */
  successMessage?: string;
  /** Translated text for the error toast, in place of the API's message (when the screen knows better). */
  errorMessage?: string;
  /** A success with no data gets the error toast too (a read the screen can't use empty). */
  requireData?: boolean;
  /** False: no toast before the sign-in redirect. Default: `showErrorToast`. */
  unauthorizedToast?: boolean;
}

function errorMessageOf(response: { message?: unknown; error?: unknown }): string {
  if (typeof response.message === 'string' && response.message) return response.message;
  if (typeof response.error === 'string' && response.error) return response.error;
  return fallbackText('INTERNAL_ERROR');
}

/**
 * Toasts + the logout redirect. Runs twice per client call: inside the endpoint on the server
 * (inert — no window) and again in the browser via callApi, where toasts can appear.
 * Components never call toast.* themselves.
 */
export async function handleResponse<R extends ApiResult>({
  response,
  showErrorToast = true,
  showSuccessToast = false,
  successMessage,
  errorMessage,
  requireData = false,
  unauthorizedToast = showErrorToast,
}: HandleResponseProps<R>): Promise<R> {
  // 401 — apiFetch has already cleared the auth cookies; send the user to sign in.
  if (response.unauthorized) {
    if (typeof window !== 'undefined') {
      const { userStore } = await import('@/store/userStore');
      userStore.getState().clearUser();
      if (unauthorizedToast) toast.error(errorMessageOf(response));
      window.location.href = response.redirect;
      return response;
    }
    redirect(response.redirect);
  }

  // Toasts are client-only.
  if (typeof window !== 'undefined') {
    if (response.success && showSuccessToast) {
      const text = successMessage ?? (typeof response.message === 'string' ? response.message : '');
      if (text) toast.success(text);
    }
    const missingData = requireData && response.success && (response.data === null || response.data === undefined);
    if ((response.success === false || missingData) && showErrorToast) {
      toast.error(errorMessage ?? errorMessageOf(response));
    }
  }

  return response;
}
