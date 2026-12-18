/* Original WheelSimu 7.0.2.21 modules, bundled without external dependencies. */
(()=>{const modules={};const cache={};function require(id){if(!cache[id]){if(!modules[id])throw Error('Module '+id);const module={exports:{}};cache[id]=module;modules[id](module,module.exports,require)}return cache[id].exports}
modules['./protocol']=(module,exports,require)=>{
const clamp = (value, min, max) => Math.max(min, Math.min(max, value))
const percent = value => Number.isFinite(value) ? Math.round(clamp(value, 0, 100)) : 0
const DISCOVER = 'WHEELSIMU_DISCOVER_V1'
const NEUTRAL = Object.freeze({ angle: 0, throttle: 0, brake: 0, clutch: 0, handbrake: 0, up: false, down: false })

function encode(state, sequence, options) {
  const angle = Number.isFinite(state.angle) ? state.angle : 0
  const pedal = value => options.pedalMode === 1 ? Number(value > 0) : percent(value)
  const fields = [
    'A=' + clamp(angle, -900, 900).toFixed(3),
    'T=' + pedal(state.throttle), 'B=' + pedal(state.brake),
    'C=' + pedal(state.clutch), 'H=' + pedal(state.handbrake),
    'Gu=' + Number(Boolean(state.up)), 'Gd=' + Number(Boolean(state.down)),
    'S=0', 'SR=0', 'TB=' + options.pedalMode, 'TS=' + options.step, 'CC=' + sequence
  ]
  if (options.compact) fields.push('PV=2', 'AF=' + effectiveAckHz(options))
  return fields.join(',') + '@'
}

function effectiveAckHz(options) {
  return options.compact && options.sendMode === 'stream' ? options.ackHz : 0
}

function bytesToText(value) {
  if (typeof value === 'string') return value
  const bytes = value instanceof ArrayBuffer ? new Uint8Array(value) : value
  if (!(bytes instanceof Uint8Array) || bytes.length > 65536) return ''
  let text = ''
  for (let i = 0; i < bytes.length; i++) text += String.fromCharCode(bytes[i])
  return text
}

class Framer {
  constructor() {
    this.pending = ''
    this.discard = false
  }

  feed(data) {
    const results = []
    for (const char of bytesToText(data)) {
      if (char === '\0') continue
      if (char === '@') {
        if (!this.discard) {
          const match = /^OK:FF=(-?\d+),CC=(\d+)$/.exec(this.pending)
          if (match) {
            const force = Number(match[1])
            const seq = Number(match[2])
            if (seq <= 2147483647 && force >= -2147483648 && force <= 2147483647) results.push({ force, seq })
          }
        }
        this.pending = ''
        this.discard = false
      } else if (!this.discard) {
        this.pending += char
        if (this.pending.length > 512) {
          this.pending = ''
          this.discard = true
        }
      }
    }
    return results
  }
}

function ipv4(value) {
  return typeof value === 'string' && /^\d{1,3}(\.\d{1,3}){3}$/.test(value) &&
    value.split('.').every(part => Number(part) <= 255 && part === String(Number(part)))
}

function parseEndpoint(value, transport) {
  const match = /^(\d{1,3}(?:\.\d{1,3}){3})(?::(\d{1,5}))?$/.exec(String(value).trim())
  if (!match || !ipv4(match[1]) || match[1] === '0.0.0.0' || match[1] === '255.255.255.255') return null
  const port = match[2] === undefined ? (transport === 'TCP' ? 5050 : 5051) : Number(match[2])
  return port >= 1 && port <= 65535 ? { address: match[1], port, transport } : null
}

function parsePeer(data, address) {
  const text = bytesToText(data)
  let decoded = text
  try {
    decoded = decodeURIComponent(Array.from(text, c => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')).join(''))
  } catch (_) {}
  const fields = decoded.split('|')
  if (fields.length !== 4 || fields[0] !== 'WHEELSIMU_V1' || !/^\d{1,5}$/.test(fields[2]) ||
      (fields[3] !== 'UDP' && fields[3] !== 'TCP')) return null
  const endpoint = parseEndpoint(address + ':' + fields[2], fields[3])
  return endpoint && { ...endpoint, name: fields[1] }
}

module.exports = { clamp, DISCOVER, NEUTRAL, encode, effectiveAckHz, Framer, ipv4, parseEndpoint, parsePeer }

};
modules['./settings']=(module,exports,require)=>{
const STORAGE = 'wheelsimu-wechat-v7'
const CONTROLS = {
  down: [0.02, 0.02, 0.20, 0.29],
  up: [0.78, 0.02, 0.20, 0.29],
  brake: [0.02, 0.42, 0.20, 0.55],
  throttle: [0.78, 0.42, 0.20, 0.55],
  clutch: [0.25, 0.55, 0.16, 0.40],
  handbrake: [0.56, 0.55, 0.16, 0.40],
  zero: [0.43, 0.29, 0.16, 0.18]
}
const DEFAULTS = {
  transport: 'UDP', address: '', port: 5051, udpLocalAddress: '', language: 'auto', compact: true, ackHz: 0,
  legacy: false, period: 10, sendMode: 'stream', window: 4, sensor: 'fusion', sampling: 'game',
  range: 900, reverse: false, vibration: true, ffbRatio: 300, ffbThreshold: 20, pedalMode: 2, step: 300,
  orientationUnit: 'deg', showEndpointStatus: true, showErrors: true, showMetrics: true
}

function load(api) {
  let saved
  try { saved = api.getStorageSync(STORAGE) } catch (_) {}
  const options = { ...DEFAULTS, ...(saved && typeof saved === 'object' ? saved : {}) }
  options.layout = options.layout && typeof options.layout === 'object' ? options.layout : {}
  options.endpoints = options.endpoints && typeof options.endpoints === 'object' ? options.endpoints : {}
  options.endpoints[options.transport] = { address: options.address, port: options.port }
  if (options.sensor === 'legacy') {
    options.sensor = 'fusion'
    options.legacy = true
  }
  return options
}

function save(api, options) {
  api.setStorageSync(STORAGE, options)
}

module.exports = { CONTROLS, load, save }

};
modules['./steering']=(module,exports,require)=>{
const { clamp } = require('./protocol')
const DEGREES = 180 / Math.PI
const RADIANS = Math.PI / 180
const ACCEL_FILTER_SECONDS = 0.045
const ACCEL_FAST_FILTER_SECONDS = 0.014
const GRAVITY = 9.80665
const GRAVITY_MIN_PLANE_G = 0.35
const GRAVITY_READY_PLANE_G = 0.8
const GRAVITY_SETTLE_MS = 180
const GRAVITY_SETTLE_DEGREES = 6
const ORIENTATION_MIN_PLANE_G = 0.5
const ORIENTATION_MAX_STEP_DEGREES = 45

class Steering {
  constructor(options) {
    this.options = options
    this.last = null
    this.resetGyro()
    this.rawWrapped = null
    this.wrapped = null
    this.relative = 0
    this.offset = 0
    this.orientationOrigin = null
    this.orientationUnwrapped = null
    this.orientationRaw = null
    this.gravityPending = false
    this.gravityStableSince = null
    this.gravityStableBearing = null
    this.angle = 0
    this.valid = false
    this.vector = null
    this.sampleHz = 0
    this.rateStart = null
    this.samples = 0
    this.sampleGap = 0
    this.peakGap = 0
  }

  resetGyro() {
    this.lastGyro = null
    this.gyroReady = false
    this.gyroSpeed = 0
    this.gyroRateStart = null
    this.gyroSamples = 0
    this.gyroHz = 0
  }

  resetGravityReference() {
    this.gravityPending = true
    this.gravityStableSince = null
    this.gravityStableBearing = null
    this.relative = 0
    this.offset = 0
    this.angle = 0
    this.valid = false
    this.vector = null
    this.rawWrapped = null
    this.wrapped = null
    this.gyroReady = false
    this.gyroSpeed = 0
  }

  orientation({ beta, gamma }, now) {
    if (!Number.isFinite(beta) || !Number.isFinite(gamma)) return
    this.orientationRaw = { beta, gamma }
    // The tested WeChat client delivers degrees. Allow radians for clients
    // that follow the documented radian ranges.
    const unit = this.options.orientationUnit === 'rad' ? 1 : RADIANS
    beta *= unit
    gamma *= unit
    if (Math.abs(beta) > Math.PI + 0.05 || Math.abs(gamma) > Math.PI / 2 + 0.05) {
      this.orientationError = 'range'
      this.valid = false
      return
    }
    this.orientationError = null
    // Rotate Earth's vertical into the phone's
    // axes, then pass it through the same wheel calibration as the accelerometer.
    // Heading alpha does not affect the gravity direction or wheel rotation.
    const cosBeta = Math.cos(beta)
    this.reference({
      x: cosBeta * Math.sin(gamma),
      y: -Math.sin(beta),
      z: -cosBeta * Math.cos(gamma)
    }, now)
  }

  reference(sample, now) {
    // The native bridge can deliver multiple callbacks in the same JS clock tick.
    if (this.last !== null && now <= this.last) return
    const dt = this.last === null ? 0 : (now - this.last) / 1000
    if (this.rateStart === null) this.rateStart = now
    else {
      this.samples++
      this.peakGap = Math.max(this.peakGap, dt * 1000)
      if (now - this.rateStart >= 500) {
        this.sampleHz = this.samples * 1000 / (now - this.rateStart)
        this.sampleGap = this.peakGap
        this.peakGap = 0
        this.samples = 0
        this.rateStart = now
      }
    }

    // Convert WeChat accelerometer g units to the sign and units used by WheelSimu.
    const vector = [sample.x, sample.y, sample.z].map(value => -value * GRAVITY)
    this.last = now
    const minPlane = (this.options.sensor === 'orientation' ? ORIENTATION_MIN_PLANE_G : GRAVITY_MIN_PLANE_G) * GRAVITY
    if (vector.some(value => !Number.isFinite(value)) || Math.hypot(vector[0], vector[1]) < minPlane) {
      if (this.options.sensor !== 'orientation') this.resetGravityReference()
      this.valid = false
      this.vector = null
      this.rawWrapped = null
      this.wrapped = null
      return
    }
    const raw = Math.atan2(vector[1], vector[0]) * DEGREES
    const rawDelta = this.rawWrapped === null ? Infinity : Math.abs((raw - this.rawWrapped + 540) % 360 - 180)
    this.rawWrapped = raw
    const accelOnly = this.options.sensor === 'orientation' ||
      (this.options.sensor === 'accel' && !this.options.legacy)
    const gravityLike = Math.abs(Math.hypot(...vector) / GRAVITY - 1) <= 0.12
    const filterSeconds = accelOnly && gravityLike ? ACCEL_FAST_FILTER_SECONDS : ACCEL_FILTER_SECONDS
    const alpha = this.vector && dt > 0 && dt <= 0.5 ? dt / (filterSeconds + dt) : 1
    this.vector = vector.map((value, i) => this.vector ? this.vector[i] + alpha * (value - this.vector[i]) : value)
    const [x, y, z] = this.vector
    this.valid = Math.hypot(x, y) >= minPlane
    if (!this.valid) {
      if (this.options.sensor !== 'orientation') this.resetGravityReference()
      this.wrapped = null
      return
    }
    let wrapped = Math.atan2(y, x) * DEGREES
    if (this.options.legacy && this.options.sensor !== 'orientation') {
      const denominator = Math.sqrt(Math.max(0, 9.8 * 9.8 - z * z))
      if (denominator < 1e-6) {
        this.resetGravityReference()
        this.valid = false
        this.wrapped = null
        return
      }
      const principal = Math.asin(clamp(y / denominator, -1, 1)) * DEGREES
      wrapped = x >= 0 ? principal : y >= 0 ? 180 - principal : -180 - principal
    }
    if (this.options.sensor === 'orientation') {
      if (this.orientationOrigin === null) this.orientationOrigin = wrapped
      // Anchor each reading to the calibrated pose. Unwrap only to select the
      // nearest complete turn; never sum incremental sensor errors into drift.
      let relative = (wrapped - this.orientationOrigin + 540) % 360 - 180
      if (this.orientationUnwrapped !== null) {
        relative += 360 * Math.round((this.orientationUnwrapped - relative) / 360)
        if (dt > 0 && dt < 0.1 && Math.abs(relative - this.orientationUnwrapped) > ORIENTATION_MAX_STEP_DEGREES) {
          this.valid = false
          this.vector = null
          this.wrapped = null
          return
        }
      }
      this.orientationUnwrapped = relative
      this.relative = relative
      this.wrapped = wrapped
      this.angle = relative - this.offset
      return
    }
    if (this.gravityPending) {
      // Gravity projected into a flat phone's screen cannot define a wheel
      // angle. Wait for a steady upright pose before establishing a new zero.
      if (Math.hypot(x, y) < GRAVITY_READY_PLANE_G * GRAVITY) {
        this.gravityStableSince = null
        this.valid = false
        return
      }
      const change = this.gravityStableBearing === null ? Infinity :
        Math.abs((wrapped - this.gravityStableBearing + 540) % 360 - 180)
      if (change > GRAVITY_SETTLE_DEGREES) {
        this.gravityStableBearing = wrapped
        this.gravityStableSince = now
      }
      if (now - this.gravityStableSince < GRAVITY_SETTLE_MS) {
        this.valid = false
        return
      }
      this.relative = 0
      this.offset = 0
      this.angle = 0
      this.wrapped = wrapped
      this.gravityPending = false
      this.gyroReady = false
      return
    }
    const previous = this.wrapped
    if (previous !== null && dt <= 0.5) this.relative += (wrapped - previous + 540) % 360 - 180
    this.wrapped = wrapped
    const reference = this.relative - this.offset
    if (this.options.sensor === 'fusion' && !this.options.legacy && previous !== null && dt > 0 && dt <= 0.5 &&
      this.usingGyro(now)) {
      // Once the phone stops moving, settle any residual error faster.
      const settled = Math.abs(this.gyroSpeed) < 5 && rawDelta < 0.6
      const correctionSeconds = settled ? 0.075 : 0.45
      this.angle += clamp(reference - this.angle, -90, 90) * (1 - Math.exp(-dt / correctionSeconds))
    } else {
      this.angle = reference
    }
  }

  gyro({ x, y, z }, now) {
    if (![x, y, z].every(Number.isFinite) || (this.lastGyro !== null && now <= this.lastGyro)) return
    const dt = this.lastGyro === null ? 0 : (now - this.lastGyro) / 1000
    this.lastGyro = now
    if (this.gyroRateStart === null || dt > 0.5) {
      this.gyroRateStart = now
      this.gyroSamples = 0
      this.gyroHz = 0
    } else {
      this.gyroSamples++
      if (now - this.gyroRateStart >= 500) {
        this.gyroHz = 1000 * this.gyroSamples / (now - this.gyroRateStart)
        this.gyroRateStart = now
        this.gyroSamples = 0
      }
    }
    this.gyroReady = false
    if (this.options.sensor !== 'fusion' || this.options.legacy || !this.ready(now) || dt <= 0 || dt > 0.1) return
    const [gx, gy, gz] = this.vector
    const projection = gx * gx + gy * gy
    const rate = (-z + gz * (x * gx + y * gy) / projection) * DEGREES
    if (Number.isFinite(rate)) {
      this.gyroSpeed = rate
      this.angle += rate * dt
      this.gyroReady = true
    }
  }

  usingGyro(now) {
    return this.gyroReady && now - this.lastGyro < 120
  }

  accelGap(now) {
    return this.last === null ? null : Math.max(this.sampleGap, this.peakGap, now - this.last)
  }

  fresh(now) {
    return this.last !== null && now - this.last <= 500
  }

  ready(now) {
    return this.valid && this.fresh(now)
  }

  zero() {
    if (this.options.sensor !== 'orientation' && this.gravityPending) {
      this.resetGravityReference()
      return
    }
    this.offset = this.relative
    this.angle = 0
  }

  output() {
    return clamp(this.angle * (this.options.reverse ? -1 : 1), -this.options.range / 2, this.options.range / 2)
  }
}

module.exports = Steering

};
modules['./session']=(module,exports,require)=>{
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

};
modules['./main']=(module,exports,require)=>{
const { clamp, NEUTRAL, parseEndpoint, effectiveAckHz, ipv4 } = require('./protocol')
const { Session, discover } = require('./session')
const Steering = require('./steering')
const { CONTROLS, load, save } = require('./settings')

const WIDTH = 760
const HEIGHT = 360
const CONTROL_AREA = { x: 15, y: 116, w: 730, h: 235 }
const VERSION = '7.0.2.21'
const BACK = { x: 546, y: 12 }
const SENSOR_WAIT_MS = 900
const SLOW_ACCEL_GAP_MS = 120
const SLOW_ACCEL_SAMPLES = 3
const RESUME_GAP_MS = 800
const SETTINGS = { x: 0, y: 54, w: WIDTH, h: 259 }
const ABOUT = { x: 0, y: 54, w: WIDTH, h: 306 }
const COLORS = { background: '#080f17', header: '#111c28', panel: '#182432', text: '#f0f5fb', muted: '#b9c9d9', accent: '#63d9ac', ink: '#00382a', border: '#496680' }
const ERRORS = {
  ackTimeout: ['服务端回执超时（1.5 秒）', 'Server ACK timed out (1.5 s)'],
  connectTimeout: ['连接超时，请核对电脑地址、端口及局域网权限', 'Connection timed out. Check PC address, port and LAN permission'],
  sensorLost: ['转向参考无效或超时，已断开', 'Steering reference lost. Disconnected'],
  socketError: ['网络连接中断，请检查服务端和局域网权限', 'Connection interrupted. Check server and LAN permission'],
  unsupported: ['当前微信版本不支持所选连接方式', 'This WeChat version does not support the selected transport'],
  localIp: ['无法识别手机 IPv4，可在设置中手动输入', 'Phone IPv4 unavailable. Set it manually in Settings']
}

class Game {
  constructor(api, frame = requestAnimationFrame) {
    this.api = api
    this.canvas = api.createCanvas()
    this.ctx = this.canvas.getContext('2d')
    this.options = load(api)
    this.page = 'home'
    this.status = null
    this.peers = []
    this.inputs = {}
    this.touches = new Map()
    this.actions = []
    this.active = true
    this.size()
    this.images = {}
    for (const [key, name] of Object.entries({
      cover: 'pic_main.jpg', drive: 'drive_icon.png', friend: 'wchat_friend.jpg', pay: 'wchat_pay.png', games: 'supgames.png'
    })) {
      const image = api.createImage()
      image.onload = () => { this.images[key] = image }
      image.src = 'images/' + name
    }
    this.scroll = 0
    this.scrollMax = 0
    this.keepScreen(true)
    api.onTouchStart(event => this.touchStart(event))
    api.onTouchMove(event => this.touchMove(event))
    api.onTouchEnd(event => this.touchEnd(event, true))
    api.onTouchCancel(event => this.touchEnd(event, false))
    api.onHide(() => this.hide())
    api.onShow(() => this.show())
    if (api.onWindowResize) api.onWindowResize(() => {
      this.release()
      this.size()
      if (this.active) this.render()
    })
    this.frame = frame
    const cancel = typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : null
    this.cancelFrame = cancel
    if (api.setPreferredFramesPerSecond) api.setPreferredFramesPerSecond(60)
    this.startDrawing()
  }

  startDrawing() {
    this.stopDrawing()
    const generation = this.drawGeneration
    let lastDraw = Date.now()
    this.lastFrame = lastDraw
    let rateStart = lastDraw
    let frameCount = 0
    let peakFrameGap = 0
    this.driveFps = 0
    this.driveFrameGap = 0
    const draw = () => {
      if (!this.active || generation !== this.drawGeneration) return
      const now = Date.now()
      const gap = now - this.lastFrame
      this.lastFrame = now
      if (gap >= RESUME_GAP_MS) {
        rateStart = now
        frameCount = 0
        this.driveFps = 0
        if (this.page === 'drive') this.disconnect()
      }
      if (this.page === 'drive') {
        this.checkSensorHealth(now)
        frameCount++
        peakFrameGap = Math.max(peakFrameGap, gap)
        if (now - rateStart >= 500) {
          this.driveFps = Math.round(1000 * frameCount / (now - rateStart))
          this.driveFrameGap = peakFrameGap
          rateStart = now
          frameCount = 0
          peakFrameGap = 0
        }
      } else {
        rateStart = now
        frameCount = 0
        this.driveFps = 0
        peakFrameGap = 0
        this.driveFrameGap = 0
      }
      if (this.page === 'drive' || now - lastDraw >= 30) {
        this.render()
        lastDraw = now
      }
      this.frameId = this.frame(draw)
    }
    this.render()
    this.frameId = this.frame(draw)
  }

  stopDrawing() {
    this.drawGeneration = (this.drawGeneration || 0) + 1
    if (this.cancelFrame && this.frameId != null) this.cancelFrame(this.frameId)
    this.frameId = null
  }

  show() {
    const returned = !this.active || Date.now() - this.lastFrame >= RESUME_GAP_MS
    this.active = true
    this.keepScreen(true)
    this.size()
    if (this.api.setPreferredFramesPerSecond) this.api.setPreferredFramesPerSecond(60)
    if (returned && this.page === 'drive') {
      this.sensorRecoveryAttempts = 0
      this.startSensors()
    }
    this.startDrawing()
  }

  get english() {
    return this.options.language === 'en' || (this.options.language === 'auto' && !this.isChinese)
  }

  tr(zh, en) { return this.english ? en : zh }

  size() {
    const info = this.api.getWindowInfo ? this.api.getWindowInfo() : this.api.getSystemInfoSync()
    const base = this.api.getAppBaseInfo ? this.api.getAppBaseInfo() : this.api.getSystemInfoSync()
    this.isChinese = /^zh/i.test(base.language || 'zh')
    const { windowWidth: w, windowHeight: h, pixelRatio = 1 } = info
    const safe = info.safeArea
    let bounds = { left: 0, top: 0, right: w, bottom: h }
    if (safe && safe.right <= w && safe.bottom <= h && safe.left >= 0 && safe.top >= 0 &&
      safe.right - safe.left > w / 2 && safe.bottom - safe.top > h / 2) {
      bounds = safe
    } else if (safe && w > h && safe.left >= 0 && safe.top >= 0 && safe.right <= h && safe.bottom <= w &&
      safe.bottom - safe.top > w / 2 && safe.right - safe.left > h / 2) {
      // Some clients return portrait safe-area coordinates in a landscape window.
      const side = Math.max(safe.top, w - safe.bottom)
      const vertical = Math.max(safe.left, h - safe.right)
      bounds = { left: side, top: vertical, right: w - side, bottom: h - vertical }
    }
    // The page fills the viewport. Only foreground controls need cutout clearance.
    const left = Math.max(0, bounds.left - 8 * w / WIDTH)
    const right = Math.min(w, bounds.right + 8 * w / WIDTH)
    const top = Math.max(0, bounds.top - 7 * h / HEIGHT)
    const bottom = Math.min(h, bounds.bottom + 6 * h / HEIGHT)
    this.scaleX = (right - left) / WIDTH
    this.scaleY = (bottom - top) / HEIGHT
    this.origin = { x: left, y: top }
    this.dpr = Math.min(pixelRatio, 3)
    const pixelWidth = Math.round(w * this.dpr)
    const pixelHeight = Math.round(h * this.dpr)
    if (this.canvas.width !== pixelWidth) this.canvas.width = pixelWidth
    if (this.canvas.height !== pixelHeight) this.canvas.height = pixelHeight
  }

  persist() {
    try { save(this.api, this.options) } catch (_) {
      this.toast(this.tr('无法保存设置', 'Could not save settings'))
    }
  }

  toast(title) { this.api.showToast({ title, icon: 'none' }) }

  keyboard(defaultValue, onValue, maxLength = 21) {
    this.endKeyboard()
    const confirm = ({ value }) => {
      this.endKeyboard()
      onValue(value.trim())
    }
    const complete = () => this.endKeyboard(false)
    this.keyboardEvents = { confirm, complete }
    this.api.onKeyboardConfirm(confirm)
    this.api.onKeyboardComplete(complete)
    this.api.showKeyboard({
      defaultValue, maxLength, multiple: false, confirmHold: false, confirmType: 'done',
      fail: () => { this.endKeyboard(false); this.toast(this.tr('无法打开键盘', 'Could not open keyboard')) }
    })
  }

  endKeyboard(hide = true) {
    if (!this.keyboardEvents) return
    this.api.offKeyboardConfirm(this.keyboardEvents.confirm)
    this.api.offKeyboardComplete(this.keyboardEvents.complete)
    this.keyboardEvents = null
    if (hide) this.api.hideKeyboard({})
  }

  pickEndpoint({ address, port, transport }) {
    this.options.endpoints[transport] = { address, port }
    Object.assign(this.options, { address, port, transport })
    this.persist()
    this.status = null
  }

  startScan() {
    if (this.cancelScan) return
    this.peers = []
    this.status = null
    this.cancelScan = discover(this.api, peers => {
      this.cancelScan = null
      this.peers = peers
      this.peerIndex = 0
    }, {
      known: [this.options.address, ...Object.values(this.options.endpoints).map(endpoint => endpoint && endpoint.address)],
      localAddress: this.options.udpLocalAddress
    })
  }

  stopScan() {
    if (this.cancelScan) this.cancelScan()
    this.cancelScan = null
  }

  go(page) {
    const leavingDrive = this.page === 'drive' && page !== 'drive'
    if (leavingDrive) this.disconnect()
    this.stopScan()
    this.endKeyboard()
    this.release()
    if (this.page === 'edit' && this.layoutBeforeEdit) {
      this.options.layout = this.layoutBeforeEdit
      this.layoutBeforeEdit = null
    }
    if (page === 'edit') {
      this.layoutBeforeEdit = this.options.layout
      this.options.layout = { ...this.options.layout }
    }
    this.page = page
    if (leavingDrive) this.steering = null
    this.scroll = 0
    this.scrollMax = 0
    this.previewImage = null
    this.supportStarted = null
    this.status = null
    this.selected = null
    if (page === 'drive') {
      this.driveControlTop = this.baseControlTop()
      this.sensorRecoveryAttempts = 0
      this.startSensors()
    }
  }

  hide() {
    this.active = false
    this.stopDrawing()
    this.supportStarted = null
    this.keepScreen(false)
    this.endKeyboard()
    this.stopScan()
    this.disconnect()
    this.stopSensors()
  }

  keepScreen(keepScreenOn) {
    if (this.api.setKeepScreenOn) this.api.setKeepScreenOn({ keepScreenOn, fail: () => {} })
  }

  exit() {
    this.disconnect()
    this.stopSensors()
    if (this.api.exitMiniProgram) {
      this.api.exitMiniProgram({ fail: () => this.toast(this.tr('请用微信右上角关闭小游戏', 'Use WeChat’s close button to exit')) })
    } else {
      this.toast(this.tr('请用微信右上角关闭小游戏', 'Use WeChat’s close button to exit'))
    }
  }

  sensorInterval() {
    return ['game', 'ui', 'normal'].includes(this.options.sampling) ? this.options.sampling : 'game'
  }

  wantsGyro() {
    return this.options.sensor === 'fusion' && !this.options.legacy
  }

  sensorStale(sensors, now) {
    const last = sensors.lastReference == null ? sensors.startedAt : sensors.lastReference
    return now - last >= SENSOR_WAIT_MS
  }

  checkSensorHealth(now) {
    const sensors = this.sensors
    if (!sensors || sensors.lastReference == null || !this.steering || this.sensorShutdown || this.sensorRecoveryAttempts >= 1 ||
      now - sensors.enteredAt < SENSOR_WAIT_MS || !this.sensorStale(sensors, now)) return
    this.sensorRecoveryAttempts++
    this.stopSensors()
  }

  startSensors() {
    if (!this.active || this.page !== 'drive' || this.sensorShutdown) return
    if (this.steering) return
    const interval = this.sensorInterval()
    const kind = this.options.sensor === 'orientation' ? 'DeviceMotion' : 'Accelerometer'
    const gyro = Boolean(this.wantsGyro() && this.api.startGyroscope && this.api.onGyroscopeChange)
    if (this.sensors && (this.sensors.interval !== interval || this.sensors.kind !== kind || this.sensors.gyro !== gyro)) {
      this.stopSensors()
      return
    }
    const now = Date.now()
    const sensors = this.sensors || {
      id: (this.sensorStartCount || 0) + 1,
      interval,
      kind,
      gyro,
      startedAt: now,
      channels: [],
      slowSamples: 0
    }
    const reused = this.sensors === sensors
    if (reused && this.sensorStale(sensors, now) && (this.sensorRecoveryAttempts || 0) < 1) {
      this.sensorRecoveryAttempts = 1
      this.stopSensors()
      return
    }
    sensors.reused = reused
    sensors.enteredAt = now
    sensors.slowSamples = 0
    this.sensors = sensors
    this.steering = new Steering(this.options)
    if (reused) return
    this.sensorStartCount = sensors.id

    this.openSensor(sensors, kind, sample => {
      if (!sample || !(kind === 'DeviceMotion' ?
        [sample.beta, sample.gamma] : [sample.x, sample.y, sample.z]).every(Number.isFinite)) return
      const now = Date.now()
      const previous = sensors.lastReference
      if (previous != null && now <= previous) return
      if (previous != null) {
        sensors.slowSamples = now - previous >= SLOW_ACCEL_GAP_MS ? sensors.slowSamples + 1 : 0
      }
      sensors.lastReference = now
      if (!this.steering) return
      if (kind === 'DeviceMotion') this.steering.orientation(sample, now)
      else this.steering.reference(sample, now)
      if (this.connected && !this.steering.valid) this.session.fail('sensorLost')
    })
    if (sensors.gyro) {
      this.openSensor(sensors, 'Gyroscope', sample => {
        if (this.steering && sample) this.steering.gyro(sample, Date.now())
      })
    }
  }

  sensorCall(method, options = {}) {
    return new Promise(resolve => {
      const finish = (ok, response) => resolve({
        ok,
        error: ok ? '' : String(response && (response.errMsg || response.message) || method + ' unavailable')
      })
      try {
        this.api[method]({
          ...options,
          success: response => finish(true, response),
          fail: response => finish(false, response),
          complete: response => finish(Boolean(response && /:ok$/.test(response.errMsg)), response)
        })
      } catch (error) {
        finish(false, error)
      }
    })
  }

  openSensor(sensors, type, receive) {
    const api = this.api
    const channel = { type, state: '…', error: '' }
    sensors.channels.push(channel)
    const on = type === 'DeviceMotion' ? 'onDeviceMotionChange' : 'on' + type + 'Change'
    const off = type === 'DeviceMotion' ? 'offDeviceMotionChange' : 'off' + type + 'Change'
    const start = type === 'DeviceMotion' ? 'startDeviceMotionListening' : 'start' + type
    const listener = sample => {
      if (this.sensors !== sensors || !this.active) return
      channel.received = true
      if (channel.state === 'FAIL' && !channel.listenFailed) channel.state = 'FALLBACK'
      receive(sample)
    }
    channel.started = (async () => {
      let result = { ok: false, error: on + ' unavailable' }
      if (typeof api[on] === 'function') {
        channel.requested = typeof api[start] === 'function'
        result = await this.sensorCall(start, { interval: sensors.interval })
      }
      if (this.sensors === sensors) {
        try {
          if (typeof api[off] === 'function') {
            channel.detach = () => api[off](listener)
            api[on](listener)
          } else {
            // Older clients cannot remove callbacks. Keep one dispatcher for this sensor.
            if (!this.sensorDispatch) this.sensorDispatch = {}
            this.sensorDispatch[type] = listener
            channel.detach = () => { this.sensorDispatch[type] = null }
            if (!this.sensorDispatch[type + 'Registered']) {
              api[on](sample => {
                const dispatch = this.sensorDispatch[type]
                if (dispatch) dispatch(sample)
              })
              this.sensorDispatch[type + 'Registered'] = true
            }
          }
        } catch (error) {
          result = { ok: false, error: on + ': ' + String(error.errMsg || error.message || error) }
          channel.listenFailed = true
        }
      }
      channel.state = result.ok ? 'OK' : channel.received && !channel.listenFailed ? 'FALLBACK' : 'FAIL'
      channel.error = result.error
      if (result.error) console.warn('[WheelSimu sensor]', sensors.id, sensors.interval, type, result.error)
    })()
  }

  stopSensors() {
    this.steering = null
    const sensors = this.sensors
    if (!sensors) return
    this.sensors = null
    const shutdown = { startedAt: Date.now(), error: '' }
    this.sensorShutdown = shutdown
    Promise.all(sensors.channels.map(async channel => {
      // A stop issued before an asynchronous start settles can leave a late native start running.
      await channel.started
      let detachError = ''
      try {
        if (channel.detach) channel.detach()
      } catch (error) {
        detachError = String(error.errMsg || error.message || error)
      }
      const stop = channel.type === 'DeviceMotion' ? 'stopDeviceMotionListening' : 'stop' + channel.type
      const result = channel.requested ? await this.sensorCall(stop) : { error: '' }
      return detachError || result.error
    })).then(errors => {
      shutdown.error = errors.filter(Boolean).join(' / ')
      if (shutdown.error) {
        console.warn('[WheelSimu sensor] stop', sensors.id, shutdown.error)
      }
      this.sensorShutdown = null
      this.startSensors()
    })
  }

  connect() {
    if (this.session) return this.disconnect()
    if (!this.steering || !this.steering.fresh(Date.now())) return
    const endpoint = parseEndpoint(this.options.address + ':' + this.options.port, this.options.transport)
    if (!endpoint) {
      this.status = ['请先在设置中输入电脑地址或搜索电脑', 'Enter a PC address or find a PC in Settings']
      return
    }
    if (!this.steering.ready(Date.now())) {
      this.status = ['请立起手机，等待传感器就绪', 'Hold the phone upright and wait for the sensor']
      return
    }
    this.release()
    this.status = ['正在等待服务端回执…', 'Waiting for server ACK…']
    const session = new Session(this.api, endpoint, { ...this.options }, {
      state: () => ({ ...NEUTRAL, ...this.inputs, angle: this.steering.output() }),
      sensorReady: () => this.steering.ready(Date.now()),
      connected: () => {
        this.release()
        this.steering.zero()
        this.connected = true
        this.status = ['已连接 · ' + endpoint.transport, 'Connected · ' + endpoint.transport]
      },
      feedback: force => this.vibrate(force),
      closed: reason => {
        if (this.session !== session) return
        this.session = null
        this.connected = false
        this.release()
        this.status = ERRORS[reason]
      }
    })
    this.session = session
    session.open()
  }

  disconnect() {
    const session = this.session
    this.session = null
    this.connected = false
    this.release()
    if (session) session.close()
    if (this.page === 'drive') this.status = ['已断开', 'Disconnected']
  }

  vibrate(force) {
    const now = Date.now()
    if (!this.options.vibration || !this.api.vibrateShort || now - (this.lastBuzz || 0) < 60) return
    const duration = Math.min(Math.floor(Math.abs(force) / this.options.ffbRatio), 120)
    if (duration <= this.options.ffbThreshold) return
    this.lastBuzz = now
    this.api.vibrateShort({ type: duration >= 80 ? 'heavy' : duration >= 45 ? 'medium' : 'light', fail: () => {} })
  }

  release() {
    this.touches.clear()
    this.inputs = {}
  }

  point(touch) {
    const x = touch.clientX === undefined ? touch.x : touch.clientX
    const y = touch.clientY === undefined ? touch.y : touch.clientY
    return { x: (x - this.origin.x) / this.scaleX, y: (y - this.origin.y) / this.scaleY }
  }

  hit(point, box) {
    return point.x >= box.x && point.y >= box.y && point.x <= box.x + box.w && point.y <= box.y + box.h
  }

  touchStart(event) {
    for (const touch of event.changedTouches) {
      const point = this.point(touch)
      const scrollArea = this.page === 'settings' ? SETTINGS : this.page === 'about' && !this.previewImage ? ABOUT : null
      const scrolling = scrollArea && this.hit(point, scrollArea)
      const item = this.actions.find(action => this.hit(point, action.hitBox || action)) || (scrolling ? {} : null)
      if (!item) continue
      if (item.control && Array.from(this.touches.values()).some(held => held.item.control === item.control)) continue
      this.touches.set(touch.identifier, { item, point, start: point, scrolling, page: this.page })
      if (item.slide) item.slide(point.x)
      if (item.control && this.page === 'edit') this.selected = item.control
      if (item.control && this.page === 'drive' && this.connected) this.updateControl(item, point)
    }
  }

  touchMove(event) {
    for (const touch of event.changedTouches) {
      const held = this.touches.get(touch.identifier)
      if (!held) continue
      const point = this.point(touch)
      if (held.item.slide) {
        held.item.slide(point.x)
        continue
      }
      if (held.scrolling && (held.moved || Math.abs(held.start.y - point.y) >= 7)) {
        this.scroll = clamp(this.scroll + held.point.y - point.y, 0, this.scrollMax)
        held.moved = true
        held.point = point
        continue
      }
      if (!held.item.control) continue
      if (this.page === 'drive' && this.connected) this.updateControl(held.item, point)
      if (this.page === 'edit') {
        const id = held.item.control
        const layout = this.layout(id)
        const box = this.controlBox(id)
        const area = this.controlArea()
        this.options.layout[id] = {
          ...layout,
          x: clamp(layout.x + (point.x - held.point.x) / area.w, 0, 1 - box.w / area.w),
          y: clamp(layout.y + (point.y - held.point.y) / area.h, 0, 1 - box.h / area.h)
        }
        held.point = point
      }
    }
  }

  touchEnd(event, invoke) {
    const callbacks = []
    for (const touch of event.changedTouches) {
      const held = this.touches.get(touch.identifier)
      if (!held) continue
      this.touches.delete(touch.identifier)
      if (held.item.control) delete this.inputs[held.item.control]
      if (held.item.slide) this.persist()
      if (invoke && !held.moved && held.item.click && this.hit(this.point(touch), held.item.hitBox || held.item)) callbacks.push(held)
    }
    for (const held of callbacks) if (held.page === this.page) held.item.click()
  }

  updateControl(item, point) {
    const id = item.control
    if (id === 'zero') return
    const gear = id === 'up' || id === 'down'
    this.inputs[id] = gear || this.options.pedalMode === 1 ? 100 : clamp((1 - (point.y - item.y) / item.h) * 100, 0, 100)
  }

  layout(id) {
    const [x, y] = CONTROLS[id]
    return { x, y, size: 1, visible: true, ...this.options.layout[id] }
  }

  baseControlTop() {
    return this.options.showMetrics ? 104 : 60
  }

  controlArea() {
    const y = this.page === 'drive' ? (this.driveControlTop || this.baseControlTop()) :
      this.page === 'edit' ? this.baseControlTop() : CONTROL_AREA.y
    return { x: CONTROL_AREA.x, y, w: CONTROL_AREA.w, h: HEIGHT - y - 9 }
  }

  controlBox(id) {
    const [, , w, h] = CONTROLS[id]
    const layout = this.layout(id)
    const width = clamp(w * layout.size, 0.10, 0.35)
    const height = clamp(h * layout.size, 0.18, 0.85)
    const area = this.controlArea()
    return {
      x: area.x + clamp(layout.x, 0, 1 - width) * area.w,
      y: area.y + clamp(layout.y, 0, 1 - height) * area.h,
      w: width * area.w, h: height * area.h
    }
  }

  label(value, x, y, size = 18, color = COLORS.text, align = 'left') {
    const ctx = this.ctx
    ctx.fillStyle = color
    ctx.font = size + 'px sans-serif'
    ctx.textAlign = align
    ctx.textBaseline = 'middle'
    ctx.fillText(value, x, y)
  }

  textWidth(value, size) {
    const result = this.ctx.measureText && this.ctx.measureText(value)
    if (result && Number.isFinite(result.width)) return result.width
    return Array.from(value).reduce((sum, char) => sum + (/[^\x00-\x7f]/.test(char) ? size : size * 0.57), 0)
  }

  clippedLabel(value, x, y, size, width, color = COLORS.text) {
    const input = String(value)
    this.ctx.font = size + 'px sans-serif'
    if (this.textWidth(input, size) <= width) return this.label(input, x, y, size, color)
    let end = input.length
    while (end && this.textWidth(input.slice(0, end) + '…', size) > width) end--
    this.label(input.slice(0, end) + '…', x, y, size, color)
  }

  errorPanel(message, top) {
    const size = 12
    const width = 700
    this.tile(15, top + 2, 730, 51, COLORS.border)
    this.tile(16, top + 3, 728, 49, COLORS.panel)
    this.ctx.font = size + 'px sans-serif'
    const lines = []
    let line = ''
    const input = this.tr('错误：', 'Error: ') + String(message)
    for (const char of input) {
      if (this.textWidth(line + char, size) > width && line) {
        lines.push(line)
        line = ''
      }
      line += char
    }
    if (line) lines.push(line)
    if (lines.length > 3) {
      lines[2] = lines.slice(2).join('')
      const suffix = this.tr('…（点此查看全部）', '… (tap for full text)')
      while (this.textWidth(lines[2] + suffix, size) > width) lines[2] = lines[2].slice(0, -1)
      lines[2] += suffix
    }
    lines.slice(0, 3).forEach((text, i) => this.label(text, 24, top + 13 + 14 * i, size, COLORS.text))
    if (this.api.showModal) this.actions.push({ x: 15, y: top + 2, w: 730, h: 51, click: () =>
      this.api.showModal({ title: this.tr('完整报错', 'Full error'), content: String(message), showCancel: false }) })
  }

  tile(x, y, w, h, fill) {
    const c = this.ctx
    const r = Math.max(0, Math.min(7, w / 2, h / 2))
    c.beginPath()
    c.moveTo(x + r, y)
    c.arcTo(x + w, y, x + w, y + h, r)
    c.arcTo(x + w, y + h, x, y + h, r)
    c.arcTo(x, y + h, x, y, r)
    c.arcTo(x, y, x + w, y, r)
    c.closePath()
    c.fillStyle = fill
    c.fill()
  }

  button(value, x, y, w, h, click, selected = false) {
    this.tile(x, y, w, h, selected ? COLORS.accent : COLORS.panel)
    this.label(value, x + w / 2, y + h / 2, 16, selected ? COLORS.ink : COLORS.text, 'center')
    if (click) this.actions.push({ x, y, w, h, click })
  }

  back(callback = () => this.go('home')) {
    const { x, y } = BACK
    const ctx = this.ctx
    const points = [[20, 11], [7.83, 11], [13.42, 5.41], [12, 4], [4, 12], [12, 20], [13.42, 18.59], [7.83, 13], [20, 13]]
    ctx.beginPath()
    points.forEach(([px, py], i) => ctx[i === 0 ? 'moveTo' : 'lineTo'](x + 12 + px, y + 8 + py))
    ctx.closePath()
    ctx.fillStyle = COLORS.text
    ctx.fill()
    this.actions.push({ x, y, w: 48, h: 40, click: callback })
  }

  choose(key, value) {
    if (key === 'transport' && this.options.transport !== value) {
      const endpoint = this.options.endpoints[value] || { address: '', port: value === 'TCP' ? 5050 : 5051 }
      return this.pickEndpoint({ ...endpoint, transport: value })
    }
    this.options[key] = value
    this.persist()
  }

  choices(key, items, x, y, width) {
    const gap = 7
    const w = (width - gap * (items.length - 1)) / items.length
    items.forEach(([value, display], i) => {
      this.button(String(display === undefined ? value : display), x + i * (w + gap), y, w, 32,
        () => this.choose(key, value), this.options[key] === value)
    })
  }

  row(label, key, items, y) {
    this.label(label, 22, y + 16, 16)
    this.choices(key, items, 214, y, 520)
  }

  drawImage(key, x, y, w, h) {
    const img = this.images[key]
    if (!img) return
    const scale = Math.min(w / img.width, h / img.height)
    const width = img.width * scale
    const height = img.height * scale
    this.ctx.drawImage(img, x + (w - width) / 2, y + (h - height) / 2, width, height)
  }

  home() {
    const elapsed = this.supportStarted == null ? null : Date.now() - this.supportStarted
    if (elapsed !== null && elapsed >= 420) {
      this.go('about')
      this.about()
      return
    }
    const w = WIDTH * 500 / 1920
    const h = HEIGHT * 200 / 1080
    const gap = WIDTH * 20 / 1920
    const left = (WIDTH - w * 2 - gap) / 2
    const top = (HEIGHT - h * 2 - 4) / 2
    const right = left + w + gap
    const bottom = top + h + 4
    const action = fn => elapsed === null ? fn : null
    this.tile(left, top, w, h, COLORS.accent)
    this.drawImage('drive', left + w / 2 - 42, top + h / 2 - 12, 24, 24)
    this.label(this.tr('开始', 'PLAY'), left + w / 2 + 11, top + h / 2, 17, COLORS.ink, 'center')
    if (elapsed === null) this.actions.push({ x: left, y: top, w, h, click: () => this.go('drive') })
    this.button(this.tr('设置', 'Settings'), right, top, w, h, action(() => this.go('settings')), true)
    this.button(this.tr('关于', 'About'), left, bottom, w, h, action(() => this.go('about')), true)
    this.button(this.tr('退出', 'Exit'), right, bottom, w, h, action(() => this.exit()), true)
    const badge = { x: left - 144 + 24, y: bottom, w: 144, h }
    this.supportBadge(badge, elapsed === null ? 0 : elapsed / 420)
    if (elapsed === null) this.actions.unshift({ ...badge, click: () => { this.supportStarted = Date.now() } })
    this.tile(WIDTH - 156, HEIGHT - 32, 143, 21, 'rgba(0,0,0,.62)')
    this.label(VERSION + '  ·  ' + this.tr('预览', 'Preview'), WIDTH - 84, HEIGHT - 21, 12, '#fff', 'center')
  }

  supportBadge(box, progress) {
    const path = [[3,38],[15,28],[7,17],[32,20],[30,5],[50,14],[60,2],[73,13],[90,3],[94,15],[119,7],[115,21],
      [139,18],[129,32],[142,38],[130,46],[139,59],[116,55],[118,70],[95,61],[85,74],[72,63],[56,73],[49,61],
      [29,69],[33,55],[9,59],[17,46]]
    const c = this.ctx
    const cx = box.x + box.w / 2
    const cy = box.y + box.h / 2
    const spread = 1 + Math.min(2 * progress, 0.42)
    c.save()
    c.translate(cx, cy)
    c.scale(box.w / 144 * spread, box.h / 76 * spread)
    c.globalAlpha = Math.max(0, 1 - progress * 1.7)
    c.beginPath()
    path.forEach(([x, y], i) => c[i === 0 ? 'moveTo' : 'lineTo'](x - 72, y - 38))
    c.closePath()
    c.fillStyle = '#ffd54f'
    c.fill()
    c.strokeStyle = '#e86a25'
    c.lineWidth = 2.5
    c.lineJoin = 'round'
    c.stroke()
    if (this.english) {
      this.label('Thanks for', 0, -7, 13, '#54220b', 'center')
      this.label('your support!', 0, 8, 13, '#54220b', 'center')
    } else this.label('感谢支持！', 0, 0, 16, '#54220b', 'center')
    c.restore()
    if (progress === 0) return
    const fade = 1 - progress
    c.save()
    c.translate(cx, cy)
    c.globalAlpha = fade * 0.65
    c.strokeStyle = '#ffd54f'
    c.lineWidth = 3 * fade + 1
    c.beginPath()
    c.arc(0, 0, 22 + progress * 78, 0, 2 * Math.PI)
    c.stroke()
    c.lineCap = 'round'
    for (let i = 0; i < 16; i++) {
      const angle = i * 2 * Math.PI / 16
      const distance = 14 + progress * (i % 2 === 0 ? 94 : 68)
      const dx = Math.cos(angle)
      const dy = Math.sin(angle)
      c.globalAlpha = fade
      c.strokeStyle = i % 3 === 0 ? '#fff' : i % 2 === 0 ? '#ffd54f' : '#ff792d'
      c.beginPath()
      c.moveTo(dx * (distance - 12 * fade), dy * (distance - 12 * fade))
      c.lineTo(dx * distance, dy * distance)
      c.stroke()
    }
    c.restore()
  }

  scrollContent(box, contentHeight, draw) {
    this.scrollMax = Math.max(0, contentHeight - box.h)
    this.scroll = clamp(this.scroll, 0, this.scrollMax)
    const c = this.ctx
    c.save()
    c.beginPath()
    c.rect(box.x, box.y, box.w, box.h)
    c.clip()
    const start = this.actions.length
    draw(box.y - this.scroll)
    c.restore()
    const visible = this.actions.splice(start).filter(action => action.y + action.h > box.y && action.y < box.y + box.h)
    for (const action of visible) {
      const y = Math.max(box.y, action.y)
      const h = Math.min(box.y + box.h, action.y + action.h) - y
      this.actions.push({ ...action, hitBox: { x: action.x, y, w: action.w, h } })
    }
    if (this.scrollMax > 0) {
      const thumb = Math.max(24, box.h * box.h / contentHeight)
      c.fillStyle = COLORS.border
      c.fillRect(box.x + box.w - 3, box.y + (box.h - thumb) * this.scroll / this.scrollMax, 2, thumb)
    }
  }

  settings() {
    this.label(this.tr('设置', 'Settings'), 22, 26, 22)
    this.back()
    const peerHeight = Math.max(this.options.transport === 'UDP' ? 4 : 3, this.peers.length) * 38
    const contentHeight = 813 + peerHeight
    this.scrollContent(SETTINGS, contentHeight, top => {
      this.row(this.tr('语言', 'Language'), 'language',
        [['auto', this.tr('跟随系统', 'System')], ['zh', '中文'], ['en', 'English']], top)
      this.connectionSettings(top + 47)
      this.visibilitySettings(top + 92 + peerHeight)
      this.timingSettings(top + 300 + peerHeight)
      this.controlSettings(top + 606 + peerHeight)
    })
    this.button(this.tr('保存设置', 'Save settings'), 22, 319, 151, 33, () => {
      this.persist()
      this.go('home')
    }, true)
    this.button(this.tr('编辑布局', 'Edit layout'), 183, 319, 151, 33, () => this.go('edit'))
  }

  connectionSettings(y) {
    this.label(this.tr('连接方式', 'Connection'), 22, y + 14, 18)
    this.choices('transport', [['UDP'], ['TCP']], 22, y + 34, 320)
    this.button(this.options.address || this.tr('电脑 IPv4 地址', 'PC IPv4 address'), 22, y + 73, 320, 32, () =>
      this.keyboard(this.options.address, value => {
        const { transport, port } = this.options
        const endpoint = parseEndpoint(value.includes(':') ? value : value + ':' + port, transport)
        if (endpoint) this.pickEndpoint(endpoint)
        else this.toast(this.tr('地址格式错误', 'Invalid IP or port'))
      }))
    this.button(this.tr('端口 ', 'Port ') + this.options.port, 22, y + 111, 320, 32, () => {
      this.keyboard(String(this.options.port), value => {
        if (/^\d{1,5}$/.test(value) && Number(value) >= 1 && Number(value) <= 65535) this.pickEndpoint({
          ...this.options, port: Number(value)
        })
        else this.toast(this.tr('端口应在 1–65535', 'Port must be 1–65535'))
      }, 5)
    })
    if (this.options.transport === 'UDP') {
      const phoneIp = this.options.udpLocalAddress
      const title = phoneIp ? this.tr('手机 IPv4 ', 'Phone IPv4 ') + phoneIp : this.tr('手机 IPv4 · 自动', 'Phone IPv4 · Auto')
      this.button(title, 22, y + 149, 320, 32, () => this.keyboard(phoneIp, value => {
        if (!value || (ipv4(value) && value !== '0.0.0.0' && value !== '255.255.255.255' &&
          !value.startsWith('127.') && value !== this.options.address)) this.choose('udpLocalAddress', value)
        else this.toast(this.tr('请输入手机的 IPv4，留空恢复自动', 'Enter the phone IPv4 or leave blank for Auto'))
      }, 15))
    }
    this.label(this.tr('附近电脑', 'Nearby PCs'), 370, y + 15, 18)
    this.button(this.cancelScan ? this.tr('搜索中…', 'Searching…') : this.tr('搜索', 'Find PCs'), 622, y, 112, 30, () => this.startScan())
    if (this.peers.length === 0 && !this.cancelScan) {
      this.label(this.peerIndex === 0 ? this.tr('未发现电脑，可手动输入地址。', 'No PCs found. Enter an address manually.') :
        this.tr('手机和电脑需在同一局域网。', 'Keep the phone and PC on the same LAN.'), 370, y + 60, 14, COLORS.muted)
    }
    this.peers.forEach((peer, i) => {
      const name = peer.name.length > 14 ? peer.name.slice(0, 14) + '…' : peer.name
      this.button(name + ' · ' + peer.address + ':' + peer.port + ' · ' + peer.transport,
        370, y + 33 + 38 * i, 364, 32, () => this.pickEndpoint(peer),
        peer.address === this.options.address && peer.port === this.options.port && peer.transport === this.options.transport)
    })
  }

  visibilitySettings(y) {
    this.label(this.tr('控制可见性', 'Control visibility'), 22, y + 16, 18)
    const ids = Object.keys(CONTROLS)
    ids.forEach((id, i) => this.button(this.controlName(id), 22 + i * 102, y + 34, 96, 34, () => {
      const layout = this.layout(id)
      this.options.layout[id] = { ...layout, visible: !layout.visible }
      this.persist()
    }, this.layout(id).visible))
    this.button(this.tr('显示所有控件', 'Show all controls'), 22, y + 76, 164, 32, () => {
      for (const id of ids) this.options.layout[id] = { ...this.layout(id), visible: true }
      this.persist()
    })
    this.label(this.tr('Play 页面诊断信息', 'Play diagnostics'), 22, y + 135, 16)
    const items = [
      ['showEndpointStatus', this.tr('IP / 传感器状态', 'IP / sensor status')],
      ['showErrors', this.tr('完整报错', 'Error details')],
      ['showMetrics', this.tr('频率 / 网络统计', 'Rate / network stats')]
    ]
    items.forEach(([key, title], i) => this.button(title, 22 + i * 240, y + 151, 224, 34,
      () => this.choose(key, !this.options[key]), this.options[key]))
  }

  timingSettings(y) {
    this.row(this.tr('转向传感器', 'Steering sensor'), 'sensor',
      [['fusion', this.tr('陀螺仪融合', 'Gyro fusion')], ['accel', this.tr('加速度计', 'Accel')],
        ['orientation', this.tr('方向传感器', 'Orientation')]], y)
    this.row(this.tr('传感器刷新', 'Sensor cadence'), 'sampling',
      [['game', this.tr('快速', 'Game')], ['ui', this.tr('标准', 'UI')], ['normal', this.tr('省电', 'Normal')]], y + 38)
    this.label(this.tr('发包目标 ', 'TX target ') + this.options.period + ' ms', 22, y + 85, 16)
    this.label(this.tr('传感器采样独立', 'Sensor sampling is separate'), 22, y + 104, 12, COLORS.muted)
    this.slider(214, y + 76, 520, 32)
    this.row(this.tr('发送模式', 'Send mode'), 'sendMode',
      [['stream', this.tr('连续', 'Continuous')], ['stop', this.tr('停等', 'Stop-and-wait')], ['window', this.tr('窗口', 'Window')]], y + 114)
    if (this.options.sendMode === 'window') this.row(this.tr('窗口大小', 'Window size'), 'window', [2, 4, 8, 16].map(n => [n]), y + 152)
    this.row(this.tr('回执格式', 'ACK format'), 'compact',
      [[true, this.tr('紧凑', 'Compact')], [false, this.tr('传统 64 B', 'Legacy 64 B')]], y + 190)
    if (this.options.compact && this.options.sendMode === 'stream') {
      this.row(this.tr('回执上限（Hz）', 'ACK limit (Hz)'), 'ackHz',
        [[0, this.tr('逐帧', 'Per frame')], [5], [10], [20], [25], [50], [100]], y + 228)
    }
    this.label(this.tr('当前回执', 'Effective ACK') + '  ' + (effectiveAckHz(this.options) || this.tr('逐帧', 'Per frame')),
      22, y + 277, 14, COLORS.muted)
  }

  slider(x, y, w, h) {
    const c = this.ctx
    const start = x + 12
    const track = w - 24
    const current = track * (this.options.period - 5) / 95
    c.fillStyle = COLORS.border
    c.fillRect(start, y + h / 2 - 2, track, 4)
    c.fillStyle = COLORS.accent
    c.fillRect(start, y + h / 2 - 2, current, 4)
    c.beginPath()
    c.arc(start + current, y + h / 2, 8, 0, 2 * Math.PI)
    c.fill()
    this.actions.push({ x, y, w, h, slide: px => {
      this.options.period = Math.round(clamp(5 + 95 * (px - start) / track, 5, 100))
    } })
  }

  controlSettings(y) {
    this.row(this.tr('总转向范围', 'Steering range'), 'range', [180, 270, 360, 540, 900, 1080, 1800].map(n => [n, n + '°']), y)
    const flip = (key, label, x, width) => this.button(label, x, y + 42, width, 34,
      () => this.choose(key, !this.options[key]), this.options[key])
    flip('legacy', this.tr('旧 asin 对照', 'Legacy asin'), 22, 157)
    flip('reverse', this.tr('反转方向', 'Reverse steering'), 188, 157)
    flip('vibration', this.tr('震动反馈', 'Vibration'), 354, 157)
    this.button(this.tr('方向单位 ', 'Orientation units ') + (this.options.orientationUnit === 'rad' ? 'rad' : '°'),
      520, y + 42, 214, 34, () => this.choose('orientationUnit', this.options.orientationUnit === 'rad' ? 'deg' : 'rad'))
    this.row(this.tr('踏板模式', 'Pedal mode'), 'pedalMode', [[2, this.tr('线性', 'Linear')], [1, this.tr('按键', 'Button')]], y + 84)
    const fields = [
      ['step', this.tr('按钮步进 TS', 'Button step TS'), 1, 10000],
      ['ffbRatio', this.tr('FFB 比例', 'FFB divisor'), 1, 100000],
      ['ffbThreshold', this.tr('FFB 阈值', 'FFB threshold'), 0, 120]
    ]
    fields.forEach(([key, label, min, max], i) => {
      const x = 22 + 240 * i
      this.label(label, x, y + 139, 15)
      this.button(String(this.options[key]), x, y + 154, 225, 35, () => this.keyboard(String(this.options[key]), value => {
        const number = Number(value)
        if (/^\d+$/.test(value) && number >= min && number <= max) this.choose(key, number)
        else this.toast(this.tr('请输入整数 ', 'Enter an integer ') + min + '–' + max)
      }, 6))
    })
  }

  drive() {
    this.back()
    this.button(this.session ? this.tr('断开', 'Disconnect') : this.tr('连接', 'Connect'),
      23, 16, 114, 36, () => this.connect(), !this.session)
    const now = Date.now()
    const steering = this.steering
    const usable = steering && steering.ready(now)
    const angle = usable ? steering.output().toFixed(1) + '°' : '—'
    this.label(angle, WIDTH / 2, 33, 28, COLORS.text, 'center')
    const sensors = this.sensors
    const shutdown = this.sensorShutdown
    const slow = sensors && sensors.interval !== 'normal' && sensors.slowSamples >= SLOW_ACCEL_SAMPLES
    const sensorName = this.options.sensor === 'orientation' ?
      ['方向传感器', 'Orientation sensor'] : ['加速度计', 'Accelerometer']
    const status = shutdown ? (shutdown.error || now - shutdown.startedAt >= SENSOR_WAIT_MS ?
      ['传感器停止未确认，请关闭并重开小游戏', 'Sensor stop unconfirmed. Reopen the game'] :
      ['正在清理上次传感器…', 'Stopping previous sensors…']) :
      sensors && sensors.channels[0].error && !sensors.channels[0].received ? (sensors.channels[0].listenFailed ?
        [sensorName[0] + '监听注册失败', sensorName[1] + ' listener registration failed'] :
        [sensorName[0] + '启动报错，等待回调', sensorName[1] + ' start error. Waiting for data']) :
      this.options.sensor === 'orientation' && steering && steering.orientationError === 'range' ?
        ['方向读数超出单位范围，请在设置中切换单位', 'Orientation values out of range. Change units in Settings'] :
      this.options.sensor !== 'orientation' && steering && steering.gravityPending && steering.fresh(now) ?
        ['请立起手机并保持片刻，自动回正', 'Hold the phone upright briefly to recenter'] :
      !steering || !steering.fresh(now) ? (sensors && now - sensors.enteredAt >= SENSOR_WAIT_MS &&
        (!sensors.lastReference || now - sensors.lastReference > 500) ?
        ['未收到' + sensorName[0] + '数据', 'No ' + sensorName[1] + ' data'] :
        sensors && sensors.lastReference ?
        ['已收到方向数据，姿态暂不可用', 'Orientation received, pose unavailable'] :
        ['正在等待' + sensorName[0] + '数据…', 'Waiting for ' + sensorName[1] + ' data…']) :
      slow ? [sensorName[0] + '回调偏慢', sensorName[1] + ' callbacks are slow'] :
      sensors && sensors.channels[0].state === 'FALLBACK' ?
        [sensorName[0] + '已恢复，检查实测频率', sensorName[1] + ' recovered. Check actual rate'] :
      this.status || (usable ? [this.options.address || '请先设置电脑地址', this.options.address || 'Set the PC address first'] :
        ['请立起手机', 'Hold the phone upright'])
    const metrics = this.session ? this.session.ledger.snapshot(now) :
      { txHz: 0, ackHz: 0, rtt: null, expired: 0, skipped: 0, inFlight: 0 }
    const gyroFresh = steering && steering.usingGyro(now)
    const source = this.options.sensor === 'orientation' ? this.tr('方向', 'Orientation') :
      this.options.legacy ? 'Legacy asin' : gyroFresh ? this.tr('融合', 'Fusion') : this.tr('加速度计', 'Accel')
    const hz = steering && steering.last !== null && now - steering.last <= 500 ? Math.round(steering.sampleHz) : 0
    const errorDetail = shutdown ? shutdown.error : sensors && sensors.channels.map(channel => channel.error).filter(Boolean).join(' / ')
    if (this.options.showEndpointStatus) {
      const endpoint = this.options.address ? this.options.address + ':' + this.options.port + ' · ' + this.options.transport :
        this.tr('未设置电脑 IP', 'No PC IP set')
      this.clippedLabel(endpoint, 145, 26, 12, 187, COLORS.text)
      const channelState = sensors ? sensors.channels.map(channel =>
        (channel.type === 'Accelerometer' ? 'ACC ' : channel.type === 'DeviceMotion' ? 'ORI ' : 'GYR ') +
        (channel.state === '…' && now - sensors.startedAt >= SENSOR_WAIT_MS ? 'WAIT' : channel.state)).join(' · ') : ''
      const compactStatus = this.options.sensor !== 'orientation' && steering && steering.gravityPending && steering.fresh(now) ?
        this.tr('ACC 稳定后自动回正…', 'ACC settling; recentering…') :
        channelState ? '#' + sensors.id + ' ' + sensors.interval + ' ' + channelState + (slow ? ' · SLOW' : '') : this.tr(...status)
      this.clippedLabel(compactStatus,
        145, 44, 12, 187, channelState ? COLORS.muted : COLORS.text)
    }
    if (this.options.showMetrics) {
      this.label('FPS', 612, 25, 12, COLORS.muted)
      this.label(String(this.driveFps), 660, 25, 13, COLORS.text, 'right')
      this.label('GYR', 679, 25, 12, COLORS.muted)
      const gyroHz = steering && steering.lastGyro !== null && now - steering.lastGyro < 120 ? steering.gyroHz : 0
      this.label(String(Math.round(gyroHz)), 731, 25, 13, COLORS.text, 'right')
      this.label('Hz', 735, 25, 11, COLORS.muted)
      const gap = steering && steering.accelGap(now)
      this.label(this.tr('采样', 'Sample'), 612, 46, 11, COLORS.muted)
      this.label(gap == null ? '—' : String(Math.min(999, Math.round(gap))), 660, 46, 12, COLORS.text, 'right')
      this.label(this.tr('绘制', 'Frame'), 679, 46, 11, COLORS.muted)
      this.label(this.driveFrameGap ? String(Math.min(999, this.driveFrameGap)) : '—', 731, 46, 12, COLORS.text, 'right')
      this.label('ms', 735, 46, 10, COLORS.muted)
      this.label(source, 147, 74, 13, COLORS.muted, 'right')
      const fields = [
        ['Sensor', hz, 'Hz', 158], ['TX', Math.round(metrics.txHz), 'Hz', 291],
        ['ACK', Math.round(metrics.ackHz), 'Hz', 396], ['RTT', metrics.rtt, 'ms', 509]
      ]
      for (const [name, value, unit, x] of fields) {
        this.label(name, x, 74, 14, COLORS.muted)
        this.label(value === null ? '—' : String(Math.round(value)), x + (name === 'Sensor' ? 76 : 61), 74, 14, COLORS.text, 'right')
        this.label(unit, x + (name === 'Sensor' ? 82 : 67), 74, 13, COLORS.muted)
      }
      if (this.options.sensor === 'orientation' && steering && steering.orientationRaw) {
        const { beta, gamma } = steering.orientationRaw
        this.clippedLabel('β ' + beta.toFixed(2) + '  γ ' + gamma.toFixed(2) +
          (this.options.orientationUnit === 'rad' ? ' rad' : ' °'), 22, 94, 11, 215, COLORS.muted)
      }
      if (this.session) {
        const counts = 'ACK ' + metrics.ack + '/' + metrics.sent + ' · ' + this.tr('在途 ', 'Pending ') + metrics.inFlight +
          ' · ' + this.tr('超时 ', 'Expired ') + metrics.expired + ' · ' + this.tr('未确认 ', 'Unconfirmed ') + metrics.skipped
        this.clippedLabel(counts, 248, 94, 11, 490, COLORS.muted)
      }
    }
    const notice = this.status && !this.connected && this.status[0] !== '已断开' ? this.tr(...this.status) : ''
    const detailedMessage = errorDetail || notice
    if (this.options.showErrors && detailedMessage) {
      this.errorPanel(detailedMessage, this.baseControlTop())
      this.driveControlTop = this.baseControlTop() + 57
    } else {
      this.driveControlTop = this.baseControlTop()
    }
    this.drawControls(false)
  }

  edit() {
    this.label(this.tr('控制布局', 'Control layout'), 184, 34, 22)
    this.button(this.tr('保存布局', 'Save layout'), 22, 16, 140, 36, () => {
      this.layoutBeforeEdit = null
      this.persist()
      this.go('settings')
    }, true)
    this.button(this.tr('恢复默认', 'Reset'), 610, 16, 124, 36, () => {
      this.options.layout = Object.fromEntries(Object.keys(CONTROLS).map(id => [id, { visible: this.layout(id).visible }]))
      this.selected = null
    })
    this.label(this.tr('拖动控件 · −/+ 缩放', 'Drag controls · −/+ to resize'), 22, 84, 16, COLORS.muted)
    this.drawControls(true)
  }

  controlName(id) {
    const names = {
      down: this.tr('− 降挡', '− Shift down'), up: this.tr('+ 升挡', '+ Shift up'),
      brake: this.tr('刹车', 'Brake'), throttle: this.tr('油门', 'Throttle'),
      clutch: this.tr('离合', 'Clutch'), handbrake: this.tr('手刹', 'Handbrake'),
      zero: this.tr('转向回正', 'Center steering')
    }
    return names[id]
  }

  drawControls(editing) {
    for (const id of Object.keys(CONTROLS)) {
      const layout = this.layout(id)
      if (!editing && !layout.visible) continue
      const control = this.controlBox(id)
      const { x, y, w, h } = control
      const ctx = this.ctx
      ctx.globalAlpha = layout.visible ? 1 : 0.36
      const frame = id === 'brake' ? '#b4515d' : id === 'throttle' ? '#1f9274' : '#405b78'
      this.tile(x, y, w, h, this.selected === id && editing ? COLORS.border : frame)
      this.tile(x + 1, y + 1, w - 2, h - 2, COLORS.panel)
      const amount = this.inputs[id] || 0
      if (amount > 0) {
        const height = h * amount / 100
        ctx.globalAlpha = 0.67
        this.tile(x + 1, y + h - height + 1, w - 2, Math.max(0, height - 2), frame)
        ctx.globalAlpha = 1
      }
      const hasPercent = !editing && id !== 'zero' && id !== 'up' && id !== 'down'
      const name = this.controlName(id)
      const font = Math.min(18, w / (name.length * (this.english ? 0.64 : 1) + 0.5))
      this.label(name, x + w / 2, y + (editing ? h * 0.28 : h / 2) - (hasPercent ? 11 : 0), font, COLORS.text, 'center')
      if (hasPercent) this.label(Math.round(amount) + '%', x + w / 2, y + h / 2 + 13, 21, COLORS.text, 'center')
      ctx.globalAlpha = 1
      const click = !editing && id === 'zero' ? () => {
        if (this.steering && (this.steering.ready(Date.now()) || this.steering.gravityPending)) this.steering.zero()
      } : null
      const action = { ...control, control: id, click }
      if (!editing) {
        this.actions.unshift(action)
        continue
      }
      const box = { x: x + w * 0.12, y: y + h * 0.51, w: w * 0.35, h: h * 0.44 }
      const plus = { ...box, x: x + w * 0.53 }
      const resize = direction => () => {
        const current = this.layout(id)
        this.selected = id
        this.options.layout[id] = { ...current, size: clamp(current.size + direction * 0.1, 0.65, 1.5) }
      }
      this.label('−', box.x + box.w / 2, box.y + box.h / 2, 15, COLORS.accent, 'center')
      this.label('+', plus.x + plus.w / 2, plus.y + plus.h / 2, 15, COLORS.accent, 'center')
      this.actions.unshift({ ...box, click: resize(-1) }, { ...plus, click: resize(1) }, action)
    }
  }

  about() {
    this.label(this.tr('关于', 'About'), 22, 26, 22)
    this.back(() => {
      if (this.previewImage) this.previewImage = null
      else this.go('home')
    })
    if (this.previewImage) {
      this.drawImage(this.previewImage, 24, 48, 712, 301)
      this.actions.push({ x: 24, y: 48, w: 712, h: 301, click: () => { this.previewImage = null } })
      return
    }
    this.scrollContent(ABOUT, 402, y => {
      const cards = [
        ['friend', this.tr('微信联系', 'Friend me on WeChat'), 31, 160],
        ['pay', this.tr('微信支持', 'Support me on WeChat'), 398, 203]
      ]
      cards.forEach(([key, name, x, height]) => {
        this.label(name, x + 165, y + 15, 17, COLORS.text, 'center')
        this.drawImage(key, x, y + 31, 330, height)
        this.actions.push({ x, y: y + 31, w: 330, h: height, click: () => { this.previewImage = key } })
      })
      this.label(this.tr('支持的游戏', 'Supported Games'), WIDTH / 2, y + 254, 17, COLORS.text, 'center')
      this.drawImage('games', 100, y + 268, 560, 53)
      this.label('QQ ' + this.tr('群', 'Group') + '  151973989', WIDTH / 2, y + 335, 16, COLORS.text, 'center')
    })
  }

  render() {
    this.actions = []
    const ctx = this.ctx
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.fillStyle = COLORS.background
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height)
    if (this.page !== 'home') {
      const headerHeight = this.page === 'drive' || this.page === 'edit' ? 114 : 53
      ctx.fillStyle = COLORS.header
      ctx.fillRect(0, 0, this.canvas.width, (this.origin.y + headerHeight * this.scaleY) * this.dpr)
      if (this.page === 'settings') {
        const footer = (this.origin.y + 313 * this.scaleY) * this.dpr
        ctx.fillRect(0, footer, this.canvas.width, this.canvas.height - footer)
      }
    }
    const cover = this.page === 'home' && this.images.cover
    if (cover && (this.supportStarted == null || Date.now() - this.supportStarted < 420)) {
      const w = this.canvas.width
      const h = this.canvas.height
      const scale = Math.max(w / cover.width, h / cover.height)
      const width = cover.width * scale
      const height = cover.height * scale
      ctx.drawImage(cover, (w - width) / 2, (h - height) / 2, width, height)
    }
    ctx.setTransform(this.dpr * this.scaleX, 0, 0, this.dpr * this.scaleY, this.origin.x * this.dpr, this.origin.y * this.dpr)
    this[this.page]()
  }
}

module.exports = Game

};
window.WheelSimuGame=require('./main');})();
