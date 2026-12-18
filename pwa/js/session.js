const { encode, effectiveAckHz, Framer, ipv4, parsePeer, DISCOVER, NEUTRAL } = require('./protocol')

const ACK_TIMEOUT = 1500
const CONNECT_TIMEOUT = 3000
const SLOT_TIMEOUT = 500
const UDP_PROBE_MS = 450

function usableLocalIp(ip) {
  return ipv4(ip) && !ip.startsWith('127.') && ip !== '0.0.0.0' && ip !== '255.255.255.255'
}

class Ledger {
  constructor(options, start) {
    this.pending = new Map()
    this.limit = options.sendMode === 'stop' ? 1 : options.sendMode === 'window' ? options.window : Infinity
    this.limitedAck = effectiveAckHz(options) > 0
    this.latest = 0
    this.sent = 0
    this.ack = 0
    this.expired = 0
    this.skipped = 0
    this.rtt = null
    this.lastReport = { start, sent: 0, ack: 0 }
    this.txHz = 0
    this.ackHz = 0
  }

  expire(now) {
    for (const [seq, time] of this.pending) {
      if (now - time < SLOT_TIMEOUT) break
      this.pending.delete(seq)
      if (this.limitedAck) this.skipped++
      else this.expired++
    }
  }

  reserve(seq, now) {
    if (this.pending.size >= this.limit) return false
    this.pending.set(seq, now)
    this.sent++
    return true
  }

  accept(seq, now) {
    this.expire(now)
    const time = this.pending.get(seq)
    if (time === undefined) return false
    this.pending.delete(seq)
    this.ack++
    if (seq <= this.latest) return false
    this.latest = seq
    this.rtt = Math.max(0, now - time)
    if (this.limitedAck) {
      for (const previous of this.pending.keys()) {
        if (previous >= seq) break
        this.pending.delete(previous)
        this.skipped++
      }
    }
    return true
  }

  snapshot(now) {
    const last = this.lastReport
    if (now - last.start >= 500) {
      const seconds = (now - last.start) / 1000
      this.txHz = (this.sent - last.sent) / seconds
      this.ackHz = (this.ack - last.ack) / seconds
      this.lastReport = { start: now, sent: this.sent, ack: this.ack }
    }
    return {
      rtt: this.rtt, sent: this.sent, ack: this.ack, expired: this.expired, skipped: this.skipped,
      txHz: this.txHz, ackHz: this.ackHz, inFlight: this.pending.size
    }
  }
}

class Session {
  constructor(api, endpoint, options, handlers, now = Date.now) {
    this.api = api
    this.endpoint = endpoint
    this.options = options
    this.handlers = handlers
    this.now = now
    this.sequence = 0
    this.running = false
    this.ready = false
    this.lastGreeting = -Infinity
    this.framer = new Framer()
  }

  open() {
    this.running = true
    this.lastAck = this.now()
    this.ledger = new Ledger(this.options, this.lastAck)
    this.watchdog = setInterval(() => {
      if (!this.running) return
      this.checkTimeout(this.now())
    }, 50)
    try {
      if (this.endpoint.transport === 'TCP') this.openTcp()
      else this.openUdp()
    } catch (_) {
      this.fail('socketError')
    }
  }

  bind(socket) {
    this.socket = socket
    socket.onMessage(event => this.receive(event), this.endpoint.transport === 'UDP')
    socket.onError(() => this.fail('socketError'))
    if (socket.onClose) socket.onClose(() => this.fail('socketError'))
  }

  openTcp() {
    if (!this.api.createTCPSocket) return this.fail('unsupported')
    const socket = this.api.createTCPSocket()
    this.bind(socket)
    this.write = packet => socket.write(packet)
    socket.onConnect(() => this.startSending())
    socket.connect({ address: this.endpoint.address, port: this.endpoint.port, timeout: 3 })
  }

  openUdp() {
    if (!this.api.createUDPSocket) return this.fail('unsupported')
    const socket = this.api.createUDPSocket()
    this.socket = socket
    const port = socket.bind()
    if (!Number.isInteger(port) || port < 1 || port > 65535) return this.fail('socketError')
    const { address, port: remotePort } = this.endpoint
    const destination = { address, port: remotePort }
    let reportedIp
    let probeDone = false
    const start = ip => {
      if (!this.running || this.ready) return
      if (!usableLocalIp(ip) || ip === address) return this.fail('localIp')
      clearTimeout(this.probeTimer)
      try {
        if (socket.connect && socket.write) {
          socket.connect(destination)
          this.write = message => socket.write({ ...destination, message })
        } else {
          this.write = message => socket.send({ ...destination, message })
        }
        this.greeting = ip + ':' + port
        this.startSending()
      } catch (_) {
        this.fail('socketError')
      }
    }
    const finishProbe = () => {
      probeDone = true
      if (reportedIp !== undefined) start(reportedIp)
    }
    socket.onMessage(event => {
      if (this.ready) return this.receive(event)
      if (!this.running || !event || !event.remoteInfo || event.remoteInfo.address !== address) return
      const peer = parsePeer(event.message, address)
      const local = event.localInfo && event.localInfo.address
      if (peer && peer.transport === 'UDP' && peer.port === remotePort && usableLocalIp(local) && local !== address) start(local)
    }, true)
    socket.onError(() => { if (this.ready) this.fail('socketError') })
    if (socket.onClose) socket.onClose(() => this.fail('socketError'))
    if (this.options.udpLocalAddress) return start(this.options.udpLocalAddress)

    // Ask the selected PC to reply so the UDP receive metadata can identify the actual interface.
    this.probeTimer = setTimeout(finishProbe, UDP_PROBE_MS)
    const fallback = ip => {
      if (!this.running || this.ready) return
      reportedIp = usableLocalIp(ip) ? ip : null
      if (probeDone) start(reportedIp)
    }
    try {
      if (this.api.getLocalIPAddress) this.api.getLocalIPAddress({
        success: event => fallback(event && event.localip), fail: () => fallback(null)
      })
      else fallback(null)
    } catch (_) {
      fallback(null)
    }
    try {
      if (socket.send) socket.send({ address, port: 5052, message: DISCOVER })
      else finishProbe()
    } catch (_) {
      finishProbe()
    }
  }

  startSending() {
    if (!this.running || this.ready) return
    this.ready = true
    this.lastAck = this.now()
    this.writer = setInterval(() => this.tick(), this.options.period)
    this.tick()
  }

  checkTimeout(now) {
    const connected = this.ledger.latest > 0
    if (now - this.lastAck < (connected ? ACK_TIMEOUT : CONNECT_TIMEOUT)) return false
    this.fail(connected ? 'ackTimeout' : this.endpoint.transport === 'UDP' && !this.ready ? 'localIp' : 'connectTimeout')
    return true
  }

  tick() {
    if (!this.running || !this.ready) return
    const now = this.now()
    if (this.checkTimeout(now)) return
    if (this.ledger.latest && !this.handlers.sensorReady()) return this.fail('sensorLost')
    try {
      if (this.greeting && !this.ledger.latest && now - this.lastGreeting >= 200) {
        this.write(this.greeting)
        this.lastGreeting = now
      }
      this.ledger.expire(now)
      if (this.ledger.reserve(this.sequence + 1, now)) {
        this.sequence++
        this.write(encode(this.ledger.latest ? this.handlers.state() : NEUTRAL, this.sequence, this.options))
      }
    } catch (_) {
      this.fail('socketError')
    }
  }

  receive(event) {
    if (!this.running || !this.ready) return
    const udp = this.endpoint.transport === 'UDP'
    if (udp && (!event || !event.remoteInfo || event.remoteInfo.address !== this.endpoint.address ||
      Number(event.remoteInfo.port) !== this.endpoint.port)) return
    const data = event && event.message !== undefined ? event.message : event
    const frames = (udp ? new Framer() : this.framer).feed(data)
    for (const frame of frames) {
      const now = this.now()
      if (this.checkTimeout(now)) return
      const first = this.ledger.latest === 0
      if (!this.ledger.accept(frame.seq, now)) continue
      if (!this.handlers.sensorReady()) return this.fail('sensorLost')
      this.lastAck = now
      if (first) this.handlers.connected()
      if (this.running && !first) this.handlers.feedback(frame.force)
    }
  }

  fail(reason) {
    if (!this.running) return
    this.close()
    this.handlers.closed(reason)
  }

  close() {
    if (!this.running) return
    this.running = false
    clearInterval(this.writer)
    clearInterval(this.watchdog)
    clearTimeout(this.probeTimer)
    if (!this.socket) return
    const socket = this.socket
    const closeSocket = () => {
      try { socket.close() } catch (_) {}
    }
    if (this.ready) {
      try {
        this.write(encode(NEUTRAL, ++this.sequence, this.options))
        // WeChat queues socket writes across the native bridge. Let the final frame flush.
        setTimeout(closeSocket, 60)
        return
      } catch (_) {}
    }
    closeSocket()
  }
}

function discover(api, onDone, { known = [], localAddress = '' } = {}) {
  let socket
  let retry
  let timeout
  let active = true
  const targets = new Map()
  const found = new Map()
  const addLocalBroadcast = (ip, mask) => {
    if (!usableLocalIp(ip)) return
    const octets = ip.split('.').map(Number)
    const bits = ipv4(mask) ? mask.split('.').map(Number) : [255, 255, 255, 0]
    if (bits.every(n => n === 255)) return
    const address = octets.map((n, i) => n | (255 ^ bits[i])).join('.')
    if (address !== ip) targets.set(address, true)
  }
  for (const ip of known) if (usableLocalIp(ip)) targets.set(ip, false)
  targets.set('255.255.255.255', true)
  addLocalBroadcast(localAddress)
  const stop = () => {
    if (!active) return
    active = false
    clearTimeout(retry)
    clearTimeout(timeout)
    if (socket) {
      try { socket.close() } catch (_) {}
    }
  }
  const finish = () => {
    if (!active) return
    stop()
    onDone(Array.from(found.values()))
  }
  const send = () => {
    if (!active) return
    for (const [address, broadcast] of targets) {
      try { socket.send({ address, port: 5052, message: DISCOVER, setBroadcast: broadcast }) } catch (_) {}
    }
  }
  try {
    socket = api.createUDPSocket()
    socket.onMessage(event => {
      if (!active || !event || !event.remoteInfo) return
      const peer = parsePeer(event.message, event.remoteInfo.address)
      if (peer) found.set(peer.transport + ':' + peer.address + ':' + peer.port, peer)
    }, true)
    // One failed broadcast must not close the socket while other targets can reply.
    socket.onError(() => {})
    socket.bind()
    timeout = setTimeout(finish, 1500)
    retry = setTimeout(send, 650)
    if (api.getLocalIPAddress) {
      try {
        api.getLocalIPAddress({
          success: info => { if (active && info) addLocalBroadcast(info.localip, info.netmask) }
        })
      } catch (_) {}
    }
    setTimeout(send, 0)
  } catch (_) {
    setTimeout(finish, 0)
  }
  return stop
}

module.exports = { Session, Ledger, discover }
