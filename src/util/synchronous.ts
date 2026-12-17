/** Callbacks that borrow command-local state must finish before returning (§9.3, §17.1). */
export type NotAPromise<T> = T extends PromiseLike<unknown> ? never : T;
