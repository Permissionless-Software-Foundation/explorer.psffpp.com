/*
  Load <script> libraries
*/

import useScript from '../hooks/use-script'

// Cache-bust the wallet bundle. Bump alongside the minimal-slp-wallet
// dependency in package.json whenever it changes.
const WALLET_BUNDLE_VERSION = '7.2.1'

function LoadScripts () {
  // useScript('https://unpkg.com/minimal-slp-wallet?module')

  // Load the libraries from the local directory.
  useScript(`${process.env.PUBLIC_URL}/minimal-slp-wallet.min.js?v=${WALLET_BUNDLE_VERSION}`)

  return true
}

export default LoadScripts
