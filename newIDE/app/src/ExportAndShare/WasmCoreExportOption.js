// @flow
/**
 * The runtime ships a small Rust/WebAssembly core that speeds up the heaviest
 * geometry loops (polygon collision tests and raycasts). The HTML5 export can
 * be done without it, so that the exported game only uses the plain JavaScript
 * implementations - to compare the two paths, or to work around a device that
 * misbehaves with WebAssembly.
 *
 * The option is written in the exported index.html, before the runtime scripts,
 * so that `gdjs.WasmCore` never even instantiates the module. A marked block is
 * used so that a subsequent export can remove the flag again.
 */
const MARKER_START = '<!-- gdjs-wasm-core-option -->';
const MARKER_END = '<!-- /gdjs-wasm-core-option -->';
const EXISTING_BLOCK_REGEX = /\n?<!-- gdjs-wasm-core-option -->[\s\S]*?<!-- \/gdjs-wasm-core-option -->/gi;

/**
 * Add the "disable the WASM core" flag to an exported index.html, or remove it
 * when the option is not checked. Safe to call on any HTML: it is only modified
 * when the flag is needed, or when a flag from a previous export is present.
 */
export const applyWasmCoreOption = (
  html: string,
  disableWasmCore: boolean
): string => {
  const withoutExistingBlock = html.replace(EXISTING_BLOCK_REGEX, '');
  if (!disableWasmCore) return withoutExistingBlock;

  const block = `${MARKER_START}<script>window.GDJS_WASM_CORE_DISABLED = true;</script>${MARKER_END}`;
  if (/<\/head>/i.test(withoutExistingBlock)) {
    return withoutExistingBlock.replace(/<\/head>/i, `${block}\n</head>`);
  }
  return `${block}\n${withoutExistingBlock}`;
};

/** True when an exported HTML file asks the runtime to use the JavaScript path. */
export const isWasmCoreDisabledInExportedHtml = (html: string): boolean =>
  html.indexOf('window.GDJS_WASM_CORE_DISABLED = true') !== -1;
