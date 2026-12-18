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
