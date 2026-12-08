// Runtime helpers used by the dashboard that are missing from some older
// Chromium versions still found on desktop computers. No remote polyfill CDN.
if (!Array.prototype.at) {
  Object.defineProperty(Array.prototype, "at", {
    configurable: true,
    writable: true,
    value: function <T>(this: T[], index: number): T | undefined {
      const integer = Math.trunc(index) || 0;
      return this[integer < 0 ? this.length + integer : integer];
    },
  });
}

if (typeof AbortSignal !== "undefined" && !AbortSignal.timeout) {
  Object.defineProperty(AbortSignal, "timeout", {
    configurable: true,
    value: (milliseconds: number) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), milliseconds);
      return controller.signal;
    },
  });
}
