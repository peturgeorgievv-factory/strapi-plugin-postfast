type ApiErrorShape = {
  response?: {
    data?: { error?: { message?: string; details?: { errors?: Record<string, string> } } };
  };
  message?: string;
};

/** The message the plugin's API sent with an error, or a fallback. */
export const errorMessage = (error: unknown, fallback: string): string => {
  const { response, message } = (error ?? {}) as ApiErrorShape;
  return response?.data?.error?.message || message || fallback;
};

/** Field errors the API sent back for a form. */
export const fieldErrors = (error: unknown): Record<string, string> =>
  (error as ApiErrorShape)?.response?.data?.error?.details?.errors ?? {};
