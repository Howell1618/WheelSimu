/* Node.js 18+ bridge: authenticated WebSocket to the existing localhost TCP 5050 service. */
'use strict'
const http = require('node:http')
const net = require('node:net')
const crypto = require('node:crypto')
const { URL } = require('node:url')
const port = Number(process.env.BRIDGE_PORT || 8765)
const tcpPort = Number(process.env.WHEELSIMU_TCP_PORT || 5050)
const token = process.env.BRIDGE_TOKEN || crypto.randomBytes(24).toString('hex')
const allowedOrigin = process.env.BRIDGE_ORIGIN || 'https://howell1618.github.io'
const safeEqual = (a, b) => {
  const aa = Buffer.from(a || ''), bb = Buffer.from(b || '')
  return aa.length === bb.length && crypto.timingSafeEqual(aa, bb)
}
function frame(payload, opcode = 1) {
  payload = Buffer.isBuffer(payload) ? payload : Buffer.from(payload)
  if (payload.length > 65535) return null
  const header = payload.length < 126 ? Buffer.from([0x80 | opcode, payload.length])
    : Buffer.from([0x80 | opcode, 126, payload.length >> 8, payload.length & 255])
  return Buffer.concat([header, payload])
}
const server = http.createServer((_req, res) => { res.writeHead(404); res.end('Not found') })
server.on('upgrade', (req, socket, head) => {
  let url
  try { url = new URL(req.url, 'http://localhost') } catch (_) { socket.destroy(); return }
  const ok = url.pathname === '/' && req.headers.origin === allowedOrigin && safeEqual(url.searchParams.get('token'), token) &&
    req.headers.upgrade?.toLowerCase() === 'websocket' && /^13$/.test(req.headers['sec-websocket-version'] || '') &&
    /^[A-Za-z0-9+/]{22}==$/.test(req.headers['sec-websocket-key'] || '')
  if (!ok) { socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); socket.destroy(); return }
  const key = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + key + '\r\n\r\n')
  const pc = net.connect({ host: '127.0.0.1', port: tcpPort })
  pc.setNoDelay(true)
  let buffer = head || Buffer.alloc(0)
  let closed = false
  const close = () => {
    if (closed) return
    closed = true
    if (pc.writable) pc.write('A=0,T=0,B=0,C=0,H=0,Gu=0,Gd=0,S=0,SR=0,TB=2,TS=300,CC=0@')
    setTimeout(() => { pc.destroy(); socket.destroy() }, 50)
  }
  socket.on('error', close); socket.on('close', close)
  pc.on('error', close); pc.on('close', close)
  pc.on('data', data => { const out = frame(data); if (out && !closed) socket.write(out) })
  socket.on('data', data => { buffer = Buffer.concat([buffer, data]); parse() })
  function parse() {
    while (buffer.length >= 2 && !closed) {
      const opcode = buffer[0] & 15
      if ((buffer[0] & 0x70) || !(buffer[0] & 0x80) || !(buffer[1] & 0x80)) return close()
      let length = buffer[1] & 127, offset = 2
      if (length === 126) { if (buffer.length < 4) return; length = buffer.readUInt16BE(2); offset = 4 }
      if (length === 127 || length > 4096) return close()
      if (buffer.length < offset + 4 + length) return
      const mask = buffer.subarray(offset, offset + 4)
      const payload = Buffer.from(buffer.subarray(offset + 4, offset + 4 + length))
      buffer = buffer.subarray(offset + 4 + length)
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3]
      if (opcode === 8) return close()
      if (opcode === 9) { socket.write(frame(payload, 10)); continue }
      if (opcode !== 1 && opcode !== 2) return close()
      if (!closed && pc.writable) pc.write(payload)
    }
  }
  if (buffer.length) parse()
})
server.listen(port, '127.0.0.1', () => {
  console.log('WheelSimu bridge on http://127.0.0.1:' + port)
  console.log('Token: ' + token)
  console.log('Allowed browser origin: ' + allowedOrigin)
  console.log('Windows WheelSimuServer TCP target: 127.0.0.1:' + tcpPort)
  console.log('After cloudflared starts, use: wss://<its-hostname>/?token=' + token)
})
