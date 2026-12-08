/*
  This view renders the pin receipt that is backed by a BCH payment txid.

  It is a presentation layer only: it adds no data path. The authoritative
  document is the JSON served by the FPP back end at
  `${serverUrl}/ipfs/pin-by-payment/<txid>` (a pin-service route, relayed by the
  consumer). The page exists so a human who receives a /tx/<txid> link sees the
  receipt, and so the site stops implying that the JSON lives here.

  No wallet is needed to render this view; see the wallet-less fast path in
  App.js.
*/

// Global npm libraries
import React, { useCallback, useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { Alert, Col, Container, Row, Spinner } from 'react-bootstrap'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faCheck, faClock, faCopy, faHourglassHalf, faXmark } from '@fortawesome/free-solid-svg-icons'
import axios from 'axios'

// Local libraries
import { formatFileSize } from '../../../utils/format-file-size'
import '../../../App.css'

// A BCH transaction ID is exactly 64 hexadecimal characters. Anything else is
// rejected locally, before a request is made, so a pasted garbage URL cannot
// burn a rate-limit slot on the back end (pin reads share a 30/min/IP budget).
const txidRegex = /^[0-9a-f]{64}$/i

// The back end computes pinStatus from validClaim + dataPinned. It is the one
// field a caller should branch on: 'pinned' is done, 'awaiting-pin' was paid
// and validated but the bytes are not on the node yet, 'pending' means intake
// validation has not finished, 'rejected' means the payment bought nothing.
const statusBadges = {
  pinned: { icon: faCheck, label: 'Pinned', color: '#166534', background: '#dcfce7' },
  'awaiting-pin': { icon: faClock, label: 'Awaiting pin', color: '#92400e', background: '#fef3c7' },
  pending: { icon: faHourglassHalf, label: 'Pending validation', color: '#3730a3', background: '#e0e7ff' },
  rejected: { icon: faXmark, label: 'Rejected', color: '#991b1b', background: '#fee2e2' }
}

const monoStyle = { fontFamily: "'SF Mono', 'Monaco', 'Inconsolata', monospace", wordBreak: 'break-all' }

// One label/value line of the receipt.
const ReceiptRow = ({ label, children }) => (
  <Row className='py-2 border-bottom'>
    <Col sm={3} style={{ fontWeight: 600 }}>{label}</Col>
    <Col sm={9} style={monoStyle}>{children}</Col>
  </Row>
)

// Copy-to-clipboard icon, in the same spirit as the one in explorer/table.js.
// The value is copied with appData.appUtil.copyToClipboard().
const CopyIcon = ({ field, value, copiedField, onCopy }) => {
  if (copiedField === field) {
    return <span style={{ color: 'green', fontSize: '0.8rem', marginLeft: '0.5rem' }}>Copied!</span>
  }

  return (
    <FontAwesomeIcon
      icon={faCopy}
      id='table-icon'
      onClick={() => onCopy(field, value)}
      style={{ cursor: 'pointer', color: '#6366f1', marginLeft: '0.5rem' }}
    />
  )
}

function TxView (props) {
  const { appData } = props

  // Route parameter: /tx/:txid
  const { txid } = useParams()
  const paymentTxid = (txid || '').trim()
  const validTxid = txidRegex.test(paymentTxid)

  // The contract with the back end. Nothing else in this view invents data.
  const jsonUrl = `${appData.serverUrl}/ipfs/pin-by-payment/${paymentTxid}`
  const curlCommand = `curl -s ${jsonUrl} | jq .`

  const [receipt, setReceipt] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [copiedField, setCopiedField] = useState(null)

  const handleCopy = useCallback((field, value) => {
    appData.appUtil.copyToClipboard(value)

    setCopiedField(field)
    setTimeout(function () {
      setCopiedField(null)
    }, 1000)
  }, [appData.appUtil])

  useEffect(() => {
    // Garbage in the URL is answered without touching the network.
    if (!validTxid) {
      setReceipt(null)
      setError(null)
      setLoading(false)
      return
    }

    let cancelled = false

    const fetchReceipt = async () => {
      setLoading(true)
      setError(null)

      try {
        const response = await axios.get(jsonUrl)
        const body = response.data

        // A failure envelope can arrive with a 200 (the JSON-RPC relay spreads
        // its envelope onto the document), so check `success` as well.
        if (!body || body.success === false) {
          throw new Error((body && body.message) || 'The back end returned an unexpected response.')
        }

        if (!cancelled) {
          setReceipt(body)
          setError(null)
        }
      } catch (err) {
        const body = err.response && err.response.data
        let message = (body && body.message) || err.message

        // Not every back-end error body is JSON (the relay's shared error
        // middleware returns plain strings), so give a 404 a useful sentence.
        if (err.response && err.response.status === 404 && !(body && body.message)) {
          message = 'The back end has no pin record for this payment txid (HTTP 404).'
        }

        if (!cancelled) {
          setReceipt(null)
          setError(message)
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    fetchReceipt()

    return () => { cancelled = true }
  }, [jsonUrl, validTxid])

  // Clickable file links are built from the consumer URL, not from the
  // document's viewLink/downloadLink: those two are built from the pin
  // service's config.domainName, which is not necessarily reachable (it is
  // http://localhost:5031 for some records). They stay in the JSON block as
  // informational fields.
  const viewUrl = receipt ? `${appData.serverUrl}/ipfs/view/${receipt.cid}` : null
  const downloadUrl = receipt ? `${appData.serverUrl}/ipfs/download/${receipt.cid}` : null
  const badge = receipt
    ? (statusBadges[receipt.pinStatus] || {
        icon: faClock,
        label: receipt.pinStatus || 'unknown',
        color: '#374151',
        background: '#f3f4f6'
      })
    : null

  return (
    <Container className='my-4'>
      <Row>
        <Col lg={{ span: 10, offset: 1 }}>
          <h2 className='text-center'>Pin Payment Receipt</h2>
          <p className='text-center text-muted'>
            Which file did this BCH payment pin, and is that file pinned?
          </p>

          {/** The txid in the URL is not a txid at all. */}
          {!validTxid && (
            <Alert variant='danger'>
              <Alert.Heading>Not a transaction ID</Alert.Heading>
              <span style={monoStyle}>{paymentTxid || '(empty)'}</span> is not a BCH
              transaction ID. A transaction ID is exactly 64 hexadecimal characters
              (0-9, a-f). Nothing was requested from the back end.
            </Alert>
          )}

          {/** Waiting on the back end. */}
          {validTxid && loading && (
            <div className='balance-spinner-container d-flex justify-content-center align-items-center' style={{ height: '40vh' }}>
              <Spinner animation='border' />
              <span className='text-muted'>Looking up this payment...</span>
            </div>
          )}

          {/** 404 (no pin record) or a back-end failure. */}
          {validTxid && !loading && error && (
            <Alert variant='warning'>
              <Alert.Heading>No receipt to show</Alert.Heading>
              {error}
            </Alert>
          )}

          {/** The receipt. */}
          {validTxid && !loading && !error && receipt && badge && (
            <>
              <div className='text-center my-3'>
                <span style={{ color: badge.color, backgroundColor: badge.background, borderRadius: '50rem', fontWeight: 600, padding: '0.5rem 1rem' }}>
                  <FontAwesomeIcon icon={badge.icon} /> {badge.label}
                </span>
              </div>

              <div className='mb-4'>
                <ReceiptRow label='Payment txid'>
                  {receipt.paymentTxid}
                  <CopyIcon field='paymentTxid' value={receipt.paymentTxid} copiedField={copiedField} onCopy={handleCopy} />
                </ReceiptRow>
                <ReceiptRow label='Claim txid'>
                  {receipt.claimTxid}
                  <CopyIcon field='claimTxid' value={receipt.claimTxid} copiedField={copiedField} onCopy={handleCopy} />
                </ReceiptRow>
                <ReceiptRow label='CID'>
                  {receipt.cid}
                  <CopyIcon field='cid' value={receipt.cid} copiedField={copiedField} onCopy={handleCopy} />
                </ReceiptRow>
                <ReceiptRow label='File name'>{receipt.filename}</ReceiptRow>
                <ReceiptRow label='File size'>{formatFileSize(receipt.fileSize)}</ReceiptRow>
                <ReceiptRow label='Sats paid'>{receipt.satsPaid} sats</ReceiptRow>
                <ReceiptRow label='Payout address'>
                  {receipt.payoutAddress}
                  <CopyIcon field='payoutAddress' value={receipt.payoutAddress} copiedField={copiedField} onCopy={handleCopy} />
                </ReceiptRow>
                <ReceiptRow label='Recorded'>
                  {receipt.recordedAt || (receipt.recordTime ? new Date(receipt.recordTime).toLocaleString() : 'unknown')}
                </ReceiptRow>
                <ReceiptRow label='Lighthouse'>{receipt.lighthouseStatus || 'not attempted'}</ReceiptRow>
              </div>

              <div className='d-flex justify-content-center gap-3 mb-4'>
                <a
                  className='action-button view-button'
                  style={{ color: 'white', textDecoration: 'none' }}
                  href={viewUrl}
                  target='_blank'
                  rel='noopener noreferrer'
                >
                  View file
                </a>
                <a
                  className='action-button download-button'
                  style={{ color: 'white', textDecoration: 'none' }}
                  href={downloadUrl}
                  target='_blank'
                  rel='noopener noreferrer'
                >
                  Download file
                </a>
              </div>

              {/** The literal verifiability artifact. */}
              <h5>The JSON document</h5>
              <pre style={{ backgroundColor: '#0f172a', color: '#e2e8f0', borderRadius: '8px', fontSize: '0.8rem', maxHeight: '24rem', overflow: 'auto', padding: '1rem' }}>
                {JSON.stringify(receipt, null, 2)}
              </pre>
            </>
          )}

          {/** Footnote: where the JSON really comes from, and how to get it without a browser. */}
          {validTxid && (
            <>
              <hr />
              <p className='small text-muted'>
                This page renders the JSON document served at{' '}
                <a href={jsonUrl} target='_blank' rel='noopener noreferrer'>{jsonUrl}</a>,
                which is produced by the FPP back end, not by explorer.psffpp.com.
                That document is the authoritative record. It can be fetched without
                a browser:
              </p>
              <pre className='small' style={{ backgroundColor: '#f1f5f9', borderRadius: '8px', padding: '0.75rem' }}>{curlCommand}</pre>
              <p className='small text-muted'>
                <CopyIcon field='curl' value={curlCommand} copiedField={copiedField} onCopy={handleCopy} />
                {' '}File names are claimed by the uploader and are not verified content;
                the CID and the pinned flag are what matter.
              </p>
            </>
          )}
        </Col>
      </Row>
    </Container>
  )
}

export default TxView
