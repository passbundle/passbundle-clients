// Keykeeper: noble's packages (@noble/post-quantum and @noble/curves: the
// hybrid wrap's ML-KEM-1024 and P-384, and the extension's composite
// signatures) need @noble/hashes 2, which npm nests beside them; the top-level
// copy is 1.x, pkijs's. The web vault's, the extension's, and the desktop
// app's webpack look only in the top-level node_modules (resolve.modules), so
// noble would get 1.x there. The build still passes, but 1.x's checks return
// nothing where 2.x's return what they checked, so the KEM fails when it runs:
// making a key pair, wrapping, and opening all fail in the browser while
// jest, which resolves as Node does, passes. With this, a request one of
// noble's own files makes is resolved as Node resolves it, from that file's
// folder, so noble gets the copy it depends on.

/** The requests this resolves: noble's packages, from noble's own files. */
const NOBLE_REQUEST = /^@noble\/(hashes|curves)\//;
/** A file in one of noble's packages. */
const NOBLE_FILE = /[\\/]node_modules[\\/]@noble[\\/]/;

/**
 * Resolves a request for `@noble/hashes/...` or `@noble/curves/...` made from
 * one of noble's own files from that file's folder, in place; any other is left
 * as it is.
 */
function resolveNobleRequest(resource) {
  if (NOBLE_REQUEST.test(resource.request ?? "") && NOBLE_FILE.test(resource.context ?? "")) {
    resource.request = require.resolve(resource.request, { paths: [resource.context] });
  }
}

/** The webpack plugin that does it, for each build's plugins. */
function nobleResolvePlugin(webpack) {
  return new webpack.NormalModuleReplacementPlugin(NOBLE_REQUEST, resolveNobleRequest);
}

module.exports = { nobleResolvePlugin, resolveNobleRequest };
