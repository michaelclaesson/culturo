const MAX_PAUSE = 60_000;

// Spaces out the requests to one service, whoever makes them: the background, Refetch data or the search under Add.
export class Pace {
  constructor(delay) {
    this.delay = delay;
    this.next = 0;
    this.queue = Promise.resolve();
  }

  // Resolves when it is this caller's turn.
  turn() {
    return this.queue = this.queue.then(async () => {
      // A pause may be added or made longer during the wait.
      for (let left; (left = this.next - Date.now()) > 0;) await new Promise(r => setTimeout(r, left));
      this.next = Date.now() + this.delay;
    });
  }

  // The service has answered 429, too many requests. Everyone waits as long as it asks for, but at most a minute.
  // The request itself fails like any temporary error, so that it is tried again later.
  check(res) {
    if (res.status !== 429) return;
    const seconds = Number(res.headers.get('retry-after') ?? NaN);
    this.next = Math.max(this.next, Date.now() + Math.min(MAX_PAUSE, seconds >= 0 ? seconds * 1000 : 10_000));
  }
}
