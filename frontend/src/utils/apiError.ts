// A caught error is `unknown`. Most of the errors this app catches come from axios: they carry the server's answer
// in `response.data`. asApiError() gives that shape (everything optional) so the catch blocks can read it safely.

export interface ApiErrorLike {
  message?: string;
  code?: string;
  /** Set by antd's form.validateFields() when a field is invalid. */
  errorFields?: Array<{ errors?: string[] }>;
  response?: {
    status?: number;
    data?: {
      message?: string;
      error?: string;
      success?: boolean;
      [field: string]: unknown;
    };
  };
}

export const asApiError = (error: unknown): ApiErrorLike => {
  if (typeof error === 'object' && error !== null) return error as ApiErrorLike;
  return { message: String(error) };
};
