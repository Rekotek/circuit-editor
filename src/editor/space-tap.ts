/**
 * A short press of Space (ADR-027): Space pressed and released with no mouse button pressed
 * meanwhile. Held Space with a drag still pans the sheet; the release then does nothing.
 */
export class SpaceTap {
  private armed = false;
  private buttons = 0;

  /** Space went down (not an auto-repeat). A mouse button already held — a drag — disarms. */
  spaceDown(): void {
    this.armed = this.buttons === 0;
  }

  pointerDown(): void {
    this.buttons += 1;
    this.armed = false;
  }

  pointerUp(): void {
    this.buttons = Math.max(0, this.buttons - 1);
  }

  /** The window lost focus: whatever was held is gone. */
  reset(): void {
    this.armed = false;
    this.buttons = 0;
  }

  /** Space went up: true when it was a short press. */
  spaceUp(): boolean {
    const tap = this.armed;
    this.armed = false;
    return tap;
  }
}
