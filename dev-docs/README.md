# Developer Docs

This file contains notes taken during software development. These notes may eventually be edited into informaiton that goes into the top-level README, or other documentation.

## Main Features of this App

- [react-bootstrap](https://react-bootstrap.github.io/) is used for general style and layout control.
- An easily customizable waiting modal component can be invoked while waiting for network calls to complete.
- [minimal-slp-wallet](https://www.npmjs.com/package/minimal-slp-wallet) is used to access tokens and BCH on the Bitcoin Cash blockchain.
- A 'server selection' dropdown allows the user to select from an array of redundent back end servers.
- This site is statically compiled, uploaded to Filecoin, and served over IPFS for censorship resistance and version control.

## File Layout

The top-level file layout of this app looks like this:

- App.js - the main application orchestates these child components:
  - GetRestUrl - retrieves the REST URL for the selected back-end web3 server from query paramenters in the URL.
  - LoadScripts - Loads the modal with a waiting spinner animation until the external script files are loaded.
  - NavMenu - the collapsible navigation menu
  - InitializedView & UnitializedView - the default Views that are displayed depending on the state of the app.
  - ServerSelect - allows the user to select a different web3 back end server.
  - Footer - Footer links

After initialization, the InitailizedView is displayed. This loads the AppBody, which is a wrapper for each View. Views are selected using the navigation menu. When one View is selected, the others are hidden.

## Loading of Wallet
The wallet library [minimal-slp-wallet](https://www.npmjs.com/package/minimal-slp-wallet) is loaded at startup, and initialized with a web3 back end server. By default, the back-end server is free-bch.fullstack.cash. However, a list of back end servers provided by the [PSF](https://psfoundation.cash) are loaded into a drop-down from a GitHub

## Pinning a file (BCH payment, PS010 v2.0.0)

The `pin-claim` view and the `pin-claim-async` service implement the client side
of PS010 v2.0.0 Phase 1. The [file stager](https://github.com/Permissionless-Software-Foundation/ipfs-file-stager)
is the gateway:

1. The file is uploaded to the stager (`POST {stager}/ipfs/upload`), which returns
   a CID. The stager holds the file for 24 hours while the claim is made.
2. The view quotes the price with `POST {stager}/ipfs/getBchCost`, which returns
   `{ address, satsRequired }`. The address is the pin-service payout address and
   `satsRequired` already includes the locked 100 KB minimum charge.
3. On 'Pay and Pin File', the wallet sends exactly `satsRequired` satoshis to
   `address`. That payment txid is returned to the app.
4. The view calls `POST {stager}/ipfs/createPinClaim` with
   `{ cid, filename, paymentTxid }`. The stager verifies the payment pays the
   payout address and publishes the Pin Claim, returning `{ claimTxid }`.
5. The UI shows the payment txid and then the claim txid. The pin-service
   validates the payment and pins the file.

There is no PSF-token path: pins are paid in BCH (satoshis) only. The wallet does
not need any tokens to pin content; it only needs enough BCH to cover the price
plus the network fee.

## Verifying a pin payment: `/tx/<txid>`

The `tx-view` component renders the pin receipt that is backed by a BCH payment
txid. It is a **presentation layer only** — it adds no data path. The
authoritative document is JSON served by the back end:

```
GET {serverUrl}/ipfs/pin-by-payment/{txid}
```

`{serverUrl}` is the selected web3 back end (`https://free-bch.fullstack.cash`
by default), not this site. The route is owned by
[ipfs-file-pin-service](https://github.com/Permissionless-Software-Foundation/ipfs-file-pin-service)
and relayed by the [consumer](https://github.com/Permissionless-Software-Foundation/ipfs-bch-wallet-consumer).
The whole point is that it can be fetched without a browser:

```bash
T=52dd6c80fbdc93c79b2421fe3cb5e610f9ab41da629acc5fdf2943776445f6a9
curl -s https://free-bch.fullstack.cash/ipfs/pin-by-payment/$T | jq .
```

The page exists so a human who receives a `/tx/<txid>` link sees the receipt,
and so the site stops implying that the JSON lives on `explorer.psffpp.com`.

What the view does:

- Validates the URL parameter as a 64-character hex txid **before** any request.
  A malformed parameter shows a message and never reaches the back end (pin
  reads share a 30/minute/IP budget).
- Renders a status badge from the computed `pinStatus` field: `pinned` (green
  tick), `awaiting-pin` (clock), `pending` (hourglass), `rejected` (x-mark).
  `pinStatus` is the field to branch on — `validClaim` alone cannot express
  "paid but not yet pinned".
- Renders the receipt fields, then the raw JSON document in a `<pre>` block, then
  the equivalent `curl` command.
- Builds the "View file" / "Download file" links from `appData.serverUrl`. The
  document's own `viewLink`/`downloadLink` fields come from the *pin service's*
  `DOMAIN_NAME`, which is not necessarily reachable (it is
  `http://localhost:5031` for some records), so they are informational only.
- Needs no wallet: `App.js` has a wallet-less fast path for `/tx/<64 hex>`, so
  the page renders even when the wallet library or the back end is degraded.

Every pin row in the `/explorer` table links its `proofOfBurnTxid` to this view.

### Deep links on GitHub Pages

This site is static and has real routes, so `public/404.html` implements the
standard [spa-github-pages](https://github.com/rafgraph/spa-github-pages)
redirect: an unknown path is rewritten to `/?/<path>` and `public/index.html`
restores it with `history.replaceState()` before React Router mounts. Without
it, a direct hit on `/tx/<txid>` (or a refresh on any route) would get GitHub
Pages' own 404 page and the SPA would never boot. The `segmentCount` constant in
`404.html` is the only knob if the app is ever served from a sub-path.
