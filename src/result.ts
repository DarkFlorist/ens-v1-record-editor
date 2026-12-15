// One failure channel for the whole app: a value, never a throw plus a null plus a flag.
// Each module names the error type it can produce, so a caller can narrow `error` exhaustively.
export type Result<T, E> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E }
