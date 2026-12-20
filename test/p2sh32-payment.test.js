/*
  Offline tests for P2SH32 payment support in explorer.psffpp.com.

  The block explorer pays pin claims through the in-browser minimal-slp-wallet
  bundle. P2SH32 payout addresses (cashaddr version byte 11, locking bytecode
  OP_HASH256 <32-byte hash256> OP_EQUAL = aa20<hash>87) used to throw:

    Expected property "0" of type Buffer(Length: 20), got Buffer(Length: 32)

  All tests here are offline: a public BIP39 test vector mnemonic and fixed,
  fake UTXOs are used. No network calls, no real keys, nothing is broadcast.
*/

const assert = require('assert')
const ecashaddr = require('ecashaddrjs')
const BundledWallet = require('../public/minimal-slp-wallet.min.js')

// Public BIP39 test vector mnemonic. Never funded, never use for real funds.
const TEST_MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const TEST_HD_PATH = "m/44'/145'/0'/0/0"

// P2SH32 cashaddr from the pin-service (version byte 11).
const P2SH32_ADDRESS = 'bitcoincash:pwkte358gcgm9rm62pj6m40wvvt06hky5ljzr68rnjxmsjm6u3yw6gy82cs8e'
const P2SH32_HASH = 'acbcc6874611b28f7a5065add5ee6316fd5ec4a7e421e8e39c8db84b7ae448ed'
const P2SH32_LOCKING_SCRIPT = `aa20${P2SH32_HASH}87`

// P2PKH (hash160 76a04053bda0a88bda5177b86a15c3b29f559873).
const P2PKH_ADDRESS = 'bitcoincash:qpm2qsznhks23z7629mms6s4cwef74vcwvy22gdx6a'
const P2PKH_LEGACY_ADDRESS = '1HiaTupadqQN66Tvgt7QSE5Wg13BUy25eN'
const P2PKH_LOCKING_SCRIPT = '76a91476a04053bda0a88bda5177b86a15c3b29f55987388ac'

// P2SH20 (cashaddr version byte 8, same 20-byte hash).
const P2SH20_ADDRESS = 'bitcoincash:ppm2qsznhks23z7629mms6s4cwef74vcwvn0h829pq'
const P2SH20_LOCKING_SCRIPT = 'a91476a04053bda0a88bda5177b86a15c3b29f55987387'

// Fixed, fake UTXOs. The tx builder spends the smallest UTXO first.
const FAKE_UTXOS = [
  { tx_hash: 'a'.repeat(64), tx_pos: 0, value: 1000000 },
  { tx_hash: 'b'.repeat(64), tx_pos: 1, value: 500000 }
]

const PAYMENT_SAT = 3329

// Serialized P2SH32 output: value (8 bytes LE) + script length 0x23 + script.
const P2SH32_OUTPUT_HEX = `010d00000000000023${P2SH32_LOCKING_SCRIPT}`

// The pin-service quotes the legacy P2PKH dust bound (546 sats) for small
// files. A 546-sat output on a 35-byte P2SH32 locking script is below the
// dust floor the node enforces for that script size.
const CANARY_QUOTE_SAT = 546
const P2SH32_DUST_FLOOR = (35 + 148) * 3 // 549

// Golden transactions captured from the unpatched dependencies. The P2PKH and
// P2SH20 paths must stay byte-identical after the P2SH32 fix.
const GOLDEN_P2PKH_TXID = '1acc5ee4c970e08077c48a863977ab06ace290b7675dcef3ed3ba098d9591fb0'
const GOLDEN_P2PKH_HEX = '0200000001bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb010000006b483045022100a7afcaf4404946d476ac93e02fb5c35dfb794d2f7d5b1fe90df7d414a75c2d48022014627795d5417c927365455ca3607db1a97d7af61e37331b44f8c82afdc9ebd4412102bbe7dbcdf8b2261530a867df7180b17a90b482f74f2736b8a30d3f756e42e217ffffffff03010d0000000000001976a91476a04053bda0a88bda5177b86a15c3b29f55987388acd0070000000000001976a914203b64bfbaa9e58333295b621159ddebc591ecb188ac4b8b0700000000001976a914086a977c7dad32a56996af2ce90a727238d4899888ac00000000'
const GOLDEN_P2SH20_TXID = '0facac6fea1be12cef33556dcf21336610969e6ec66f0ac2bf626b595daf3af0'
const GOLDEN_P2SH20_HEX = '0200000001bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb010000006a47304402204e09657afd19fec3a0117de748c9b525b2ac7437b86c2e8f8acaf3c6c6b64526022039da70366efc51147e8de27dda35357bf88ff50d4f7687cb2601d7280c738348412102bbe7dbcdf8b2261530a867df7180b17a90b482f74f2736b8a30d3f756e42e217ffffffff03010d00000000000017a91476a04053bda0a88bda5177b86a15c3b29f55987387d0070000000000001976a914203b64bfbaa9e58333295b621159ddebc591ecb188ac4b8b0700000000001976a914086a977c7dad32a56996af2ce90a727238d4899888ac00000000'

// P2SH32 transaction built by the patched 5.13.1 payment path.
const P2SH32_TXID = '42668c21ba90511ce9a7baddf496d423df8d16884d3a58eb1972d712b4d9539b'

function parseOutputs (hex) {
  const buf = Buffer.from(hex, 'hex')
  let offset = 4 // version

  const readVarInt = () => {
    const first = buf[offset]
    offset += 1
    if (first < 0xfd) return first
    if (first === 0xfd) {
      const value = buf.readUInt16LE(offset)
      offset += 2
      return value
    }
    throw new Error('unsupported varint in test helper')
  }

  const inputCount = readVarInt()
  for (let i = 0; i < inputCount; i++) {
    offset += 32 // txid
    offset += 4 // vout
    const scriptLen = readVarInt()
    offset += scriptLen
    offset += 4 // sequence
  }

  const outputCount = readVarInt()
  const outputs = []
  for (let i = 0; i < outputCount; i++) {
    const value = Number(buf.readBigUInt64LE(offset))
    offset += 8
    const scriptLen = readVarInt()
    const script = buf.subarray(offset, offset + scriptLen).toString('hex')
    offset += scriptLen
    outputs.push({ value, script })
  }

  return outputs
}

function sumInputValues (hex, utxos = FAKE_UTXOS) {
  const buf = Buffer.from(hex, 'hex')
  let offset = 4
  const inputCount = buf[offset]
  offset += 1
  let total = 0
  for (let i = 0; i < inputCount; i++) {
    const txHash = buf.subarray(offset, offset + 32).toString('hex')
    offset += 32
    const vout = buf.readUInt32LE(offset)
    offset += 4
    const scriptLen = buf[offset]
    offset += 1 + scriptLen + 4
    const utxo = utxos.find(u => u.tx_hash === txHash && u.tx_pos === vout)
    if (!utxo) throw new Error('test helper could not map input to a fake UTXO')
    total += utxo.value
  }
  return { inputCount, total }
}

function buildPaymentTransaction (wallet, address, amountSat = PAYMENT_SAT) {
  const walletInfo = {
    mnemonic: TEST_MNEMONIC,
    hdPath: TEST_HD_PATH,
    cashAddress: wallet.walletInfo.cashAddress,
    fee: 1.0
  }

  return wallet.sendBch.createTransaction(
    [{ address, amountSat }],
    walletInfo,
    JSON.parse(JSON.stringify(FAKE_UTXOS))
  )
}

const tests = []
function test (name, fn) {
  tests.push({ name, fn })
}

async function run () {
  // Silence the wallet's informational logs while tests run.
  const originalLog = console.log
  console.log = () => {}

  let wallet
  try {
    // minimal-slp-wallet 7.x is ESM-first. Its CJS dist bundle renames bigi's
    // BigInteger constructor, which breaks typeforce signing, so import the
    // ESM entry for the node wallet.
    const { default: BchWallet } = await import('minimal-slp-wallet')
    wallet = new BchWallet(TEST_MNEMONIC, {
      restURL: 'http://localhost:1/',
      interface: 'rest-api',
      hdPath: TEST_HD_PATH
    })
    await wallet.walletInfoPromise
  } catch (err) {
    console.log = originalLog
    console.error('Could not create offline test wallet:', err)
    process.exit(1)
  }

  test('should have native P2SH32 support in the node wallet and the bundled wallet', async () => {
    const hint = 'minimal-slp-wallet 7.x must expose P2SH32 support natively'

    assert.strictEqual(typeof wallet.bchjs.Address.isP2SH32Address, 'function', hint)
    assert.strictEqual(
      typeof wallet.bchjs.TransactionBuilder.p2sh32OutputScript,
      'function',
      hint
    )

    const bundledWallet = new BundledWallet(TEST_MNEMONIC, {
      restURL: 'http://localhost:1/',
      interface: 'rest-api',
      hdPath: TEST_HD_PATH
    })
    await bundledWallet.walletInfoPromise

    assert.strictEqual(
      typeof bundledWallet.bchjs.Address.isP2SH32Address,
      'function',
      hint
    )
    assert.strictEqual(
      typeof bundledWallet.bchjs.TransactionBuilder.p2sh32OutputScript,
      'function',
      hint
    )
  })

  test('should encode/decode the P2SH32 test address as version byte 11', async () => {
    const decoded = wallet.bchjs.Address._decodeCashAddress(P2SH32_ADDRESS)

    assert.strictEqual(decoded.prefix, 'bitcoincash')
    assert.strictEqual(decoded.type, 'P2SH')
    assert.strictEqual(decoded.hash.length, 32)
    assert.strictEqual(Buffer.from(decoded.hash).toString('hex'), P2SH32_HASH)

    // Round-trip through ecashaddrjs and bch-js.
    assert.strictEqual(
      ecashaddr.encode(decoded.prefix, decoded.type, decoded.hash),
      P2SH32_ADDRESS
    )
    assert.strictEqual(
      wallet.bchjs.Address.toCashAddress(P2SH32_ADDRESS),
      P2SH32_ADDRESS
    )
  })

  test('should detect P2SH32 addresses only', async () => {
    assert.strictEqual(wallet.bchjs.Address.isP2SH32Address(P2SH32_ADDRESS), true)
    assert.strictEqual(wallet.bchjs.Address.isP2SH32Address(P2PKH_ADDRESS), false)
    assert.strictEqual(wallet.bchjs.Address.isP2SH32Address(P2SH20_ADDRESS), false)
    assert.strictEqual(
      wallet.bchjs.Address.isP2SH32Address(P2PKH_LEGACY_ADDRESS),
      false
    )
    assert.strictEqual(wallet.bchjs.Address.isP2SH32Address('not-an-address'), false)
    assert.strictEqual(wallet.bchjs.Address.isP2SH32Address(null), false)
    assert.strictEqual(wallet.bchjs.Address.isP2SH32Address(undefined), false)
  })

  test('should build the OP_HASH256 <hash256> OP_EQUAL locking script', async () => {
    const script = wallet.bchjs.TransactionBuilder.p2sh32OutputScript(
      P2SH32_ADDRESS
    )

    assert.strictEqual(script.toString('hex'), P2SH32_LOCKING_SCRIPT)
    assert.strictEqual(script.length, 35)
    assert.strictEqual(script[0], 0xaa)
    assert.strictEqual(script[1], 0x20)
    assert.strictEqual(script[34], 0x87)

    assert.strictEqual(
      wallet.bchjs.TransactionBuilder.p2sh32OutputScript(P2PKH_ADDRESS),
      null
    )
    assert.strictEqual(
      wallet.bchjs.TransactionBuilder.p2sh32OutputScript(P2SH20_ADDRESS),
      null
    )
    assert.strictEqual(
      wallet.bchjs.TransactionBuilder.p2sh32OutputScript(P2PKH_LEGACY_ADDRESS),
      null
    )
    assert.strictEqual(
      wallet.bchjs.TransactionBuilder.p2sh32OutputScript('not-an-address'),
      null
    )
    assert.strictEqual(
      wallet.bchjs.TransactionBuilder.p2sh32OutputScript(null),
      null
    )
  })

  test('should add P2SH32 output while keeping P2PKH/P2SH20 scripts unchanged', async () => {
    const tb = new wallet.bchjs.TransactionBuilder()
    tb.addOutput(P2SH32_ADDRESS, PAYMENT_SAT)
    const out = tb.transaction.tx.outs[0]
    assert.strictEqual(out.value, PAYMENT_SAT)
    assert.strictEqual(out.script.toString('hex'), P2SH32_LOCKING_SCRIPT)

    const p2pkhTb = new wallet.bchjs.TransactionBuilder()
    p2pkhTb.addOutput(P2PKH_ADDRESS, PAYMENT_SAT)
    assert.strictEqual(
      p2pkhTb.transaction.tx.outs[0].script.toString('hex'),
      P2PKH_LOCKING_SCRIPT
    )

    const p2sh20Tb = new wallet.bchjs.TransactionBuilder()
    p2sh20Tb.addOutput(P2SH20_ADDRESS, PAYMENT_SAT)
    assert.strictEqual(
      p2sh20Tb.transaction.tx.outs[0].script.toString('hex'),
      P2SH20_LOCKING_SCRIPT
    )
  })

  test('should build a P2SH32 payment transaction offline (BIP39 vector + fake UTXOs)', async () => {
    const tx = await buildPaymentTransaction(wallet, P2SH32_ADDRESS)

    assert.match(tx.txid, /^[0-9a-f]{64}$/)
    assert.match(tx.hex, /^[0-9a-f]+$/)
    assert.strictEqual(tx.txid, P2SH32_TXID)
    assert.ok(tx.hex.includes(P2SH32_OUTPUT_HEX))

    const outputs = parseOutputs(tx.hex)
    const payout = outputs.find(o => o.script === P2SH32_LOCKING_SCRIPT)
    assert.ok(payout, 'P2SH32 payout output should be present')
    assert.strictEqual(payout.value, PAYMENT_SAT)
  })

  test('should keep the P2PKH transaction byte-identical', async () => {
    const tx = await buildPaymentTransaction(wallet, P2PKH_ADDRESS)
    assert.strictEqual(tx.txid, GOLDEN_P2PKH_TXID)
    assert.strictEqual(tx.hex, GOLDEN_P2PKH_HEX)
  })

  test('should keep the P2SH20 transaction byte-identical', async () => {
    const tx = await buildPaymentTransaction(wallet, P2SH20_ADDRESS)
    assert.strictEqual(tx.txid, GOLDEN_P2SH20_TXID)
    assert.strictEqual(tx.hex, GOLDEN_P2SH20_HEX)
  })

  test('should pad a 546-sat P2SH32 output to the dust floor (600 sats)', async () => {
    assert.strictEqual(P2SH32_LOCKING_SCRIPT.length / 2, 35)
    assert.strictEqual(P2SH32_DUST_FLOOR, 549)
    assert.ok(CANARY_QUOTE_SAT < P2SH32_DUST_FLOOR)

    const tx = await buildPaymentTransaction(
      wallet,
      P2SH32_ADDRESS,
      CANARY_QUOTE_SAT
    )
    const payout = parseOutputs(tx.hex).find(
      o => o.script === P2SH32_LOCKING_SCRIPT
    )
    assert.ok(payout, 'P2SH32 payout output should be present')
    assert.ok(payout.value >= P2SH32_DUST_FLOOR)
    assert.strictEqual(payout.value, 600)
    assert.ok(payout.value - CANARY_QUOTE_SAT < 100)
  })

  test('should absorb P2SH32 dust padding from change, leaving fee unchanged', async () => {
    const paddedTx = await buildPaymentTransaction(
      wallet,
      P2SH32_ADDRESS,
      CANARY_QUOTE_SAT
    )
    const unpaddedTx = await buildPaymentTransaction(
      wallet,
      P2PKH_ADDRESS,
      CANARY_QUOTE_SAT
    )

    const feeOf = hex => {
      const { total } = sumInputValues(hex)
      const outputTotal = parseOutputs(hex).reduce((sum, o) => sum + o.value, 0)
      return total - outputTotal
    }

    assert.strictEqual(feeOf(paddedTx.hex), feeOf(unpaddedTx.hex))
    assert.ok(feeOf(paddedTx.hex) >= 260)
  })

  test('should not pad P2PKH or P2SH20 outputs quoted at 546 sats', async () => {
    const p2pkhTx = await buildPaymentTransaction(
      wallet,
      P2PKH_ADDRESS,
      CANARY_QUOTE_SAT
    )
    const p2pkhPayout = parseOutputs(p2pkhTx.hex).find(
      o => o.script === P2PKH_LOCKING_SCRIPT
    )
    assert.strictEqual(p2pkhPayout.value, CANARY_QUOTE_SAT)

    const p2sh20Tx = await buildPaymentTransaction(
      wallet,
      P2SH20_ADDRESS,
      CANARY_QUOTE_SAT
    )
    const p2sh20Payout = parseOutputs(p2sh20Tx.hex).find(
      o => o.script === P2SH20_LOCKING_SCRIPT
    )
    assert.strictEqual(p2sh20Payout.value, CANARY_QUOTE_SAT)
  })

  test('should ship the P2SH32 fix in public/minimal-slp-wallet.min.js', async () => {
    const bundledWallet = new BundledWallet(TEST_MNEMONIC, {
      restURL: 'http://localhost:1/',
      interface: 'rest-api',
      hdPath: TEST_HD_PATH
    })
    await bundledWallet.walletInfoPromise

    assert.strictEqual(
      bundledWallet.bchjs.Address.isP2SH32Address(P2SH32_ADDRESS),
      true
    )
    assert.strictEqual(
      bundledWallet.bchjs.TransactionBuilder.p2sh32OutputScript(
        P2SH32_ADDRESS
      ).toString('hex'),
      P2SH32_LOCKING_SCRIPT
    )

    const tx = await buildPaymentTransaction(bundledWallet, P2SH32_ADDRESS)
    assert.strictEqual(tx.txid, P2SH32_TXID)
    assert.ok(tx.hex.includes(P2SH32_OUTPUT_HEX))
  })

  console.log = originalLog

  let failed = 0
  for (const { name, fn } of tests) {
    console.log = () => {}
    try {
      await fn()
      console.log = originalLog
      originalLog(`  ok  ${name}`)
    } catch (err) {
      console.log = originalLog
      failed++
      originalLog(`FAIL  ${name}`)
      originalLog(err.stack || err)
    }
  }

  console.log = originalLog
  originalLog(`\n${tests.length - failed}/${tests.length} tests passed`)
  if (failed > 0) process.exit(1)
}

run().catch(err => {
  console.error(err)
  process.exit(1)
})
