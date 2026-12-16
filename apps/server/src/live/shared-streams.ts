import { finalize, ReplaySubject, share, type Observable } from "rxjs";

/**
 * One source per key, shared by everyone watching it, so the work does not grow with the number
 * of viewers. A newcomer gets the latest value at once; the source stops when the last one leaves.
 */
export class SharedStreams<T> {
  private readonly open = new Map<string, Observable<T>>();

  get(key: string, create: () => Observable<T>): Observable<T> {
    const existing = this.open.get(key);
    if (existing) return existing;

    const shared: Observable<T> = create().pipe(
      finalize(() => {
        if (this.open.get(key) === shared) this.open.delete(key);
      }),
      share({ connector: () => new ReplaySubject<T>(1), resetOnRefCountZero: true }),
    );
    this.open.set(key, shared);
    return shared;
  }
}
