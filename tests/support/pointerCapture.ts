/**
 * jsdom rejects capture for any pointer without a real device behind it, while
 * the browser accepts it for the physical pointer these gestures stand in for.
 * Installs capture that treats every dispatched pointer as active.
 */
export function installPointerCapture(): void {
  const owners = new Map<number, Element>();
  Object.defineProperties(HTMLElement.prototype, {
    hasPointerCapture: {
      configurable: true,
      value(this: HTMLElement, pointerId: number) { return owners.get(pointerId) === this; }
    },
    releasePointerCapture: {
      configurable: true,
      value(this: HTMLElement, pointerId: number) {
        if (owners.get(pointerId) === this) owners.delete(pointerId);
      }
    },
    setPointerCapture: {
      configurable: true,
      value(this: HTMLElement, pointerId: number) { owners.set(pointerId, this); }
    }
  });
}
