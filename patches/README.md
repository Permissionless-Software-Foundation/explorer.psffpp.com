# Vendored dependency patches: P2SH32 payment support

## Why

The pin-service now serves P2SH32 payment addresses (PS010/PSP1 registry,
M12Pool32 covenant). Example (the Gen-5 P2SH32 pool address):

```
bitcoincash:pwkte358gcgm9rm62pj6m40wvvt06hky5ljzr68rnjxmsjm6u3yw6gy82cs8e
```

A P2SH32 address has a 32-byte hash (cashaddr version byte 11: type P2SH bits
`0b001` = 8, hash size bits `0b011` = 3) and its locking bytecode is:

```
OP_HASH256 <32-byte hash256> OP_EQUAL    ->  aa20<hash256>87
```

Paying such an address from the in-browser wallet used to throw:

```
Expected property "0" of type Buffer(Length: 20), got Buffer(Length: 32)
```

After the crash is fixed, paying the address with the node's dust-bound quote of
546 sats fails at broadcast with `dust (code 64)`: a 546-sat output on a
35-byte P2SH32 locking script is below the standard dust floor
`((scriptBytes + 148) * 3)` = 549 sats.

## Root cause

1. `minimal-slp-wallet@5.13.1` `lib/send-bch.js` `createTransaction()` converts
   every output address with `bchjs.Address.toLegacyAddress(receiver.address)`.
2. `@psf/bch-js@6.8.0` `src/address.js` `toLegacyAddress()` decodes the cashaddr
   and passes the decoded hash straight into
   `Bitcoin.address.toBase58Check(hashBuf, version)`
   (`@psf/bitcoincashjs-lib/src/address.js`), whose `typeforce` `types.Hash160bit`
   rejects a 32-byte hash. That is the exact thrown error.
3. Even without the legacy conversion, `@psf/bch-js` `TransactionBuilder.addOutput()`
   only supports base58 legacy addresses (via `bitcoincashjs-lib`'s
   `toOutputScript`), which can not represent P2SH32 either.

Legacy base58 has no P2SH32 address format, so the payment path must keep the
cashaddr and build the P2SH32 locking script directly.

The explorer serves `minimal-slp-wallet` as a static prebuilt browser bundle at
`public/minimal-slp-wallet.min.js` (loaded as `window.SlpWallet`). Patching
`node_modules` alone is not enough: `patches/build-wallet-bundle.js` regenerates
that static bundle from the patched source.

## Published versions checked

As of this patch there is **no** published version of the installed dependencies
with P2SH32 support:

- `minimal-slp-wallet`: pinned at `5.13.1` in this repo.
- `@psf/bch-js`: `6.8.0` (installed transitively by `minimal-slp-wallet@5.13.1`).

So the fix is vendored here as a set of small textual patches applied to the
local `node_modules` copies (`patches/apply-patches.js`, wired to npm
`postinstall` and runnable with `npm run patch:deps`). Nothing was published to
npm.

This is a port of the `file-stage-cli` patch set (which targeted
`minimal-slp-wallet@7.1.7` / `@psf/bch-js@7.1.15`), adapted to the 5.13.1 /
6.8.0 code in this repo. The target code in `send-bch.js`,
`src/address.js` and `src/transaction-builder.js` differs slightly in layout but
uses the same `_decodeCashAddress()` / `toLegacyAddress()` / `addOutput()` APIs.

## Patches applied

| Package | File | Change |
| --- | --- | --- |
| `@psf/bch-js@6.8.0` | `src/address.js` | Add `Address.isP2SH32Address(address)`: decode cashaddr, return true only for BCH prefixes with type `P2SH` and a 32-byte hash (version byte 11). |
| `@psf/bch-js@6.8.0` | `src/transaction-builder.js` | Add `TransactionBuilder.p2sh32OutputScript(address)` building `aa20<hash256>87`; `addOutput()` uses it before the legacy path. |
| `minimal-slp-wallet@5.13.1` | `lib/send-bch.js` | `createTransaction()` passes P2SH32 addresses through unchanged instead of calling `Address.toLegacyAddress()`, and pads a P2SH32 output below its dust floor up to that floor (rounded up to the next 100 sats, 549 -> 600) before the UTXO/change calculation so the change output absorbs the top-up and the miner fee is unchanged. |

P2PKH and P2SH20 code paths are untouched and stay byte-identical (covered by
golden-transaction regression tests in `test/p2sh32-payment.test.js`).

## Dust padding

The pin-service quotes the PS010 §3.3 dust bound of 546 sats (P2PKH-derived),
which is below the dust floor of a 35-byte P2SH32 script:

```
dust floor = ((outputScriptByteLength) + 148) * 3 = (35 + 148) * 3 = 549 sats
```

Only P2SH32 destinations are padded, and the floor is rounded up to the next
100 sats (600) as a small safety margin for nodes that also count the 9-byte
output header in the dust calculation. The padding is applied in
`createTransaction()` before `getNecessaryUtxosAndChange()`, so it is funded
from the change output and the miner fee is unaffected. Overpaying above the
quote is accepted by the pin-service (`validatePayment()` in
`ipfs-file-pin-service/src/use-cases/bch-payment.js` only rejects
`satsPaid < minimumAccepted`).

## Build and deploy wiring

- `npm install` runs `postinstall` -> `node patches/apply-patches.js`.
- `npm run build` runs `prebuild`
  (`node patches/apply-patches.js && node patches/build-wallet-bundle.js`),
  which patches `node_modules` and rebuilds `public/minimal-slp-wallet.min.js`
  (Browserify + tinyify, standalone `SlpWallet`), then runs
  `react-app-rewired build`. CRA copies `public/` into `build/`, so
  `build/minimal-slp-wallet.min.js` is the patched bundle.
- The production deploy flow is manual:
  - GitHub Pages: run `npm run pub:ghp` (it runs `npm run build`, copies
    `build/` to `docs/`, commits and pushes `docs/`).
  - Filecoin/IPFS/BCH pointer: run `npm run build` first, then `npm run pub`
    (`node deploy/publish-main.js` uploads the existing `build/` directory and
    updates the on-chain CID pointer). `publish-main.js` does not run the build
    itself, so the build step is required.
- `build/` and `docs/` are gitignored build outputs; `public/minimal-slp-wallet.min.js`
  is committed so a clean checkout already carries the patched bundle.

## Tests

Offline tests live in `test/p2sh32-payment.test.js` and run with `npm test`:

- cashaddr version byte 11 decode/encode of the P2SH32 test address,
- `isP2SH32Address()` discrimination against P2PKH/P2SH20/legacy/invalid,
- `p2sh32OutputScript()` locking script build (`aa20<hash>87`),
- offline `createTransaction()` payment to the P2SH32 address using a public
  BIP39 test vector mnemonic and fake UTXOs,
- dust padding for a 546-sat quote (600 sats, absorbed from change, fee unchanged),
- golden P2PKH and P2SH20 transactions proving byte-identical output,
- the shipped `public/minimal-slp-wallet.min.js` bundle carrying the fix.

No network calls, no real keys, nothing broadcast.

## Maintenance

- `node patches/apply-patches.js` applies any missing patch (idempotent).
- `node patches/apply-patches.js --check` fails if a patch is not applied.
- `npm run build:wallet` rebuilds `public/minimal-slp-wallet.min.js` only.
- If a patch fails to find its target snippet, the dependency was upgraded.
  Check whether the new version supports P2SH32 natively; if so, drop the patch
  and bump the dependency. Otherwise re-vendor the fix.
- When upstream ships P2SH32 support, remove these patches and bump the
  versions in `package.json`.
