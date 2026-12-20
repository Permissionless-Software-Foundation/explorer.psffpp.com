/*
  Rebuilds public/minimal-slp-wallet.min.js from the (patched) dependency in
  node_modules/minimal-slp-wallet.

  The explorer serves minimal-slp-wallet as a static <script> file from
  public/, so patching node_modules is not enough: the browser bundle has to be
  regenerated for the P2SH32 payment fix to reach explorer.psffpp.com.

  This mirrors minimal-slp-wallet's own npm build script:
    browserify index.js -p tinyify --s SlpWallet -o dist/minimal-slp-wallet.min.js

  Run with: node patches/build-wallet-bundle.js
*/

const fs = require('fs')
const path = require('path')
const browserify = require('browserify')
const tinyify = require('tinyify')

const REPO_ROOT = path.resolve(__dirname, '..')
const WALLET_DIR = path.join(REPO_ROOT, 'node_modules', 'minimal-slp-wallet')
const ENTRY = path.join(WALLET_DIR, 'index.js')
const OUTPUT = path.join(REPO_ROOT, 'public', 'minimal-slp-wallet.min.js')

function main () {
  if (!fs.existsSync(ENTRY)) {
    console.error(`[p2sh32-bundle] Missing ${ENTRY}. Run npm install first.`)
    process.exit(1)
  }

  const bundler = browserify(ENTRY, { standalone: 'SlpWallet' })
  bundler.plugin(tinyify)

  bundler.bundle((err, buffer) => {
    if (err) {
      console.error('[p2sh32-bundle] Browserify failed:', err)
      process.exit(1)
    }

    fs.mkdirSync(path.dirname(OUTPUT), { recursive: true })
    fs.writeFileSync(OUTPUT, buffer)
    console.log(
      `[p2sh32-bundle] wrote ${path.relative(REPO_ROOT, OUTPUT)} ` +
      `(${buffer.length} bytes)`
    )
  })
}

main()
