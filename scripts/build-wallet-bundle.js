/*
  Rebuilds public/minimal-slp-wallet.min.js from minimal-slp-wallet (see package.json for the pinned version).

  The explorer serves the wallet as a static <script> from public/, so the
  bundle has to expose the wallet class as window.SlpWallet (and as the CommonJS
  export, which the offline tests require()).

  minimal-slp-wallet (see package.json for the pinned version).ships P2SH32 support natively, so there are no
  dependency patches. Its prebuilt dist bundles are not usable here though:
  both dist/minimal-slp-wallet.cjs and dist/minimal-slp-wallet.min.js rename
  bigi's BigInteger constructor (to BigInteger2 / a minified name), which breaks
  typeforce's quacksLike('BigInteger') check inside ECDSA signing, so
  sendBch.createTransaction() throws:

    Expected property "1" of type BigInteger, got BigInteger2

  Bundling the package's ESM entry (index.js, the package "main" and
  exports.import) with esbuild and keepNames preserves the constructor names
  and builds the browser graph (using each dependency's browser build).

  Run with: npm run build:wallet
*/

const fs = require('fs')
const path = require('path')
const esbuild = require('esbuild')
const { polyfillNode } = require('esbuild-plugin-polyfill-node')

const REPO_ROOT = path.resolve(__dirname, '..')
const ENTRY = path.join(REPO_ROOT, 'node_modules', 'minimal-slp-wallet', 'index.js')
const OUTPUT = path.join(REPO_ROOT, 'public', 'minimal-slp-wallet.min.js')

// The explorer passes window.SlpWallet straight to `new`, and the tests
// require() the bundle as the wallet constructor. Unwrap the ESM namespace
// object that esbuild's IIFE wrapper produces.
const FOOTER = [
  'if (typeof module !== "undefined" && module.exports) { module.exports = SlpWallet.default || SlpWallet }',
  'if (typeof window !== "undefined") { window.SlpWallet = SlpWallet.default || SlpWallet }'
].join('\n')

async function main () {
  if (!fs.existsSync(ENTRY)) {
    console.error(`[wallet-bundle] Missing ${ENTRY}. Run npm install first.`)
    process.exit(1)
  }

  await esbuild.build({
    entryPoints: [ENTRY],
    bundle: true,
    minify: true,
    keepNames: true,
    format: 'iife',
    globalName: 'SlpWallet',
    outfile: OUTPUT,
    plugins: [
      polyfillNode({
        globals: { buffer: true, process: true }
      })
    ],
    // Browsers have no `global` binding (Node-only). Without this define the
    // bundle throws `ReferenceError: global is not defined` at script load and
    // window.SlpWallet is never assigned. Mirrors minimal-slp-wallet's own
    // esbuild.config.js.
    define: {
      global: 'globalThis',
      'process.env.NODE_ENV': '"production"'
    },
    footer: { js: FOOTER }
  })

  const size = fs.statSync(OUTPUT).size
  console.log(
    `[wallet-bundle] wrote ${path.relative(REPO_ROOT, OUTPUT)} (${size} bytes)`
  )
}

main().catch(err => {
  console.error('[wallet-bundle] esbuild failed:', err)
  process.exit(1)
})
