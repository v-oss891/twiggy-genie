/** An expected failure with a stable code. Anything else is a bug and becomes a 500. */
export class AppError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
    public details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}
