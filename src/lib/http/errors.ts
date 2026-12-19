export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;
  readonly headers?: Record<string, string>;

  constructor(
    status: number,
    code: string,
    message: string,
    retryable = false,
    headers?: Record<string, string>,
  ) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.retryable = retryable;
    this.headers = headers;
  }
}

export function jsonErrorResponse(err: unknown): Response {
  if (err instanceof AppError) {
    if (err.status >= 500) {
      console.error(
        JSON.stringify({
          status: err.status,
          code: err.code,
          retryable: err.retryable,
        }),
      );
    }

    return Response.json(
      {
        error: {
          code: err.code,
          message: err.message,
          retryable: err.retryable,
        },
      },
      {
        status: err.status,
        headers: {
          "Cache-Control": "no-store",
          ...err.headers,
        },
      },
    );
  }

  console.error(
    JSON.stringify({
      status: 500,
      code: "INTERNAL_ERROR",
      retryable: true,
    }),
  );

  return Response.json(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected error occurred.",
        retryable: true,
      },
    },
    {
      status: 500,
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}
