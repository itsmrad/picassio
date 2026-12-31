/**
 * What the rules of a page cannot stop: a frame inside it, whose own scripts can call another computer
 * directly, and hints that make the browser connect early. So a sealed page cannot make the elements for
 * either. A browser gives up on a page without Trusted Types, because there a text could still become one.
 */
const REFUSED = "iframe|frame|frameset|fencedframe|portal|object|embed|link|meta|base";

/** The first script of a page, before anything that a model wrote. */
export const GUARD = `(() => {
  const name = /^(?:.*:)?(?:${REFUSED})$/i, tag = /<(?:[\\w.-]+:)?(?:${REFUSED})\\b|<!entity/i;
  const refuse = () => { throw new Error("A shot cannot have this."); };
  const guarded = (owner, method, at) => {
    const real = owner[method];
    owner[method] = function (...args) {
      args[at] = String(args[at]);
      return name.test(args[at]) ? refuse() : real.apply(this, args);
    };
  };
  guarded(Document.prototype, "createElement", 0);
  guarded(Document.prototype, "createElementNS", 1);
  const define = CustomElementRegistry.prototype.define;
  CustomElementRegistry.prototype.define = function (name, made) { return define.call(this, name, made); };
  for (const gone of ["RTCPeerConnection", "webkitRTCPeerConnection", "XSLTProcessor"]) delete window[gone];
  for (const owner of [Element, ShadowRoot]) delete owner.prototype.setHTML;
  delete Document.parseHTML;
  const isRules = (text) => { try { return typeof JSON.parse(text) === "object"; } catch { return false; } };
  trustedTypes.createPolicy("default", {
    createHTML: (text) => tag.test(text) ? refuse() : text,
    createScript: (text) => isRules(text) ? refuse() : text,
    createScriptURL: (text) => text,
  });
})();`;

/** For the header of the page: only the texts that the guard let through can become elements or scripts. */
export const GUARD_POLICY = ["require-trusted-types-for 'script'", "trusted-types default"];

const PLAIN_SCRIPT = /^<script(?:\s+[\w-]+(?:=(?:"[\w/.+-]*"|'[\w/.+-]*'|[\w/.+-]+))?)*\s*>$/i;

/** The same for what is in the page from the start. */
export const tamed = (page: string) =>
  page
    .replace(new RegExp(`<(?=(?:${REFUSED})\\b)`, "gi"), "<x-")
    .replace(/<script\b[^>]*>/gi, (tag) =>
      PLAIN_SCRIPT.test(tag) && !/speculationrules/i.test(tag) ? tag : "<script>",
    );
