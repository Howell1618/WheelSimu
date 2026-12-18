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
