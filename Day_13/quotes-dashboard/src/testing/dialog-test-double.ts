/**
 * ==========================  TEST DOUBLE - NOT A BROWSER  ==========================
 *
 * jsdom (the unit-test DOM) has no HTMLDialogElement.showModal() / close().
 * This installs a minimal stand-in so components that open a native modal can be
 * rendered in tests. It only toggles the `open` attribute and fires `close`;
 * the real top layer, backdrop, focus trap and inert page are browser features
 * that these tests do not (and cannot) prove.
 *
 * Not imported by the app (main.ts), so it is never bundled.
 */
export function installDialogTestDouble(): void {
  const proto = HTMLDialogElement.prototype;
  if (typeof proto.showModal === 'function') {
    return; // a real implementation exists: keep it
  }
  proto.showModal = function (this: HTMLDialogElement): void {
    this.setAttribute('open', '');
  };
  proto.show = proto.showModal;
  proto.close = function (this: HTMLDialogElement): void {
    if (!this.hasAttribute('open')) return;
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
}
