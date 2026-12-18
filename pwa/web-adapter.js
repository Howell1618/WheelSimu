/* Browser adapter for the original 7.0.2.21 Game class. */
(() => {
  'use strict'
  const canvas = document.getElementById('wheel')
  const dialog = document.getElementById('bridge-dialog')
  const button = document.getElementById('bridge-button')
  const input = document.getElementById('bridge-url')
  const hint = document.getElementById('bridge-hint')
  const toast = document.getElementById('toast')
  const callbacks = { accelerometer: new Set(), gyroscope: new Set(), orientation: new Set() }
  const listeners = { start: [], move: [], end: [], cancel: [], hide: [], show: [], resize: [] }
  const permissionPromises = {}
  let toastTimer
  let game
  const savedBridge = () => localStorage.getItem('wheelsimu-bridge') || ''
  const getSafe = () => {
    const style = getComputedStyle(document.getElementById('safe-area'))
    const px = name => parseFloat(style.getPropertyValue('padding-' + name)) || 0
    return { left: px('left'), top: px('top'), right: innerWidth - px('right'), bottom: innerHeight - px('bottom') }
  }
  const emit = (kind, value) => listeners[kind].forEach(fn => fn(value))
  const report = message => {
    toast.textContent = message
    toast.style.display = 'block'
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => { toast.style.display = 'none' }, 3000)
  }
  function openBridge() { input.value = savedBridge(); dialog.showModal(); input.focus() }
  button.addEventListener('click', openBridge)
  document.getElementById('bridge-save').addEventListener('click', () => {
    const value = input.value.trim()
    let valid = !value
    try { valid = valid || (new URL(value).protocol === 'wss:' && Boolean(new URL(value).searchParams.get('token'))) } catch (_) {}
    if (!valid) {
      hint.textContent = '请输入完整的 wss:// 地址，并包含 ?token=…'
      return
    }
    localStorage.setItem('wheelsimu-bridge', value)
    if (value && game) {
      game.options.transport = 'TCP'
      game.options.address = '127.0.0.1'
      game.options.port = 5050
      game.persist()
    }
    dialog.close()
    report(value ? '安全连接地址已保存；进入驾驶界面后点击连接' : '连接地址已清除')
  })
  const touch = event => ({
    changedTouches: [{ identifier: event.pointerId, clientX: event.clientX, clientY: event.clientY }],
    touches: event.type === 'pointerup' || event.type === 'pointercancel' ? [] : [{ identifier: event.pointerId, clientX: event.clientX, clientY: event.clientY }]
  })
  for (const [type, name] of [['pointerdown', 'start'], ['pointermove', 'move'], ['pointerup', 'end'], ['pointercancel', 'cancel']]) {
    canvas.addEventListener(type, event => {
      event.preventDefault()
      if (type === 'pointerdown') canvas.setPointerCapture(event.pointerId)
      emit(name, touch(event))
      requestAnimationFrame(() => document.body.classList.toggle('driving', game && game.page === 'drive'))
    }, { passive: false })
  }
  canvas.addEventListener('contextmenu', event => event.preventDefault())
  document.addEventListener('gesturestart', event => event.preventDefault(), { passive: false })
  document.addEventListener('visibilitychange', () => emit(document.hidden ? 'hide' : 'show'))
  addEventListener('resize', () => emit('resize'))
  async function sensorPermission(type) {
    if (!isSecureContext) throw Error('传感器需要 HTTPS')
    if (!permissionPromises[type]) {
      const Device = type === 'orientation' ? window.DeviceOrientationEvent : window.DeviceMotionEvent
      if (!Device) throw Error('此浏览器没有运动传感器')
      permissionPromises[type] = typeof Device.requestPermission === 'function'
        ? Device.requestPermission().then(value => { if (value !== 'granted') throw Error('未授权运动传感器') })
        : Promise.resolve()
    }
    return permissionPromises[type]
  }
  function start(type, options) {
    sensorPermission(type).then(() => options.success && options.success({ errMsg: 'sensor:ok' }))
      .catch(error => { permissionPromises[type] = null; options.fail && options.fail({ errMsg: String(error.message || error) }); report(String(error.message || error)) })
  }
  function stop(options) { options.success && options.success({ errMsg: 'sensor:ok' }) }
  addEventListener('devicemotion', event => {
    const gravity = event.accelerationIncludingGravity
    if (gravity && [gravity.x, gravity.y, gravity.z].every(Number.isFinite)) {
      // iOS reports m/s²; WeChat's original input uses g and the opposite sign.
      const data = { x: -gravity.x / 9.80665, y: -gravity.y / 9.80665, z: -gravity.z / 9.80665 }
      callbacks.accelerometer.forEach(fn => fn(data))
    }
    const rate = event.rotationRate
    if (rate && [rate.alpha, rate.beta, rate.gamma].every(Number.isFinite)) {
      callbacks.gyroscope.forEach(fn => fn({ x: rate.beta, y: rate.gamma, z: rate.alpha }))
    }
  })
  addEventListener('deviceorientation', event => {
    if (Number.isFinite(event.beta) && Number.isFinite(event.gamma)) {
      callbacks.orientation.forEach(fn => fn({ beta: event.beta, gamma: event.gamma }))
    }
  })
  const api = {
    createCanvas: () => canvas,
    createImage: () => new Image(),
    getWindowInfo: () => ({ windowWidth: innerWidth, windowHeight: innerHeight, pixelRatio: devicePixelRatio || 1, safeArea: getSafe() }),
    getAppBaseInfo: () => ({ language: navigator.language }),
    getStorageSync: key => { try { return JSON.parse(localStorage.getItem(key)) } catch (_) { return null } },
    setStorageSync: (key, value) => localStorage.setItem(key, JSON.stringify(value)),
    showToast: ({ title }) => report(title),
    showModal: ({ title, content }) => alert(title + '\n\n' + content),
    setKeepScreenOn: () => {},
    setPreferredFramesPerSecond: () => {},
    vibrateShort: () => { if (navigator.vibrate) navigator.vibrate(20) },
    exitMiniProgram: ({ fail }) => fail && fail(),
    createTCPSocket: () => {
      let ws
      const handlers = {}
      return {
        onMessage: fn => { handlers.message = fn }, onError: fn => { handlers.error = fn },
        onClose: fn => { handlers.close = fn }, onConnect: fn => { handlers.connect = fn },
        connect: () => {
          const url = savedBridge()
          if (!url) { openBridge(); setTimeout(() => handlers.error && handlers.error(), 0); return }
          try {
            ws = new WebSocket(url)
            ws.addEventListener('open', () => handlers.connect && handlers.connect())
            ws.addEventListener('message', event => handlers.message && handlers.message({ message: event.data }))
            ws.addEventListener('error', () => handlers.error && handlers.error())
            ws.addEventListener('close', () => handlers.close && handlers.close())
          } catch (_) { setTimeout(() => handlers.error && handlers.error(), 0) }
        },
        write: value => { if (!ws || ws.readyState !== WebSocket.OPEN) throw Error('WebSocket closed'); ws.send(value) },
        close: () => { if (ws) ws.close() }
      }
    },
    onTouchStart: fn => listeners.start.push(fn), onTouchMove: fn => listeners.move.push(fn),
    onTouchEnd: fn => listeners.end.push(fn), onTouchCancel: fn => listeners.cancel.push(fn),
    onHide: fn => listeners.hide.push(fn), onShow: fn => listeners.show.push(fn),
    onWindowResize: fn => listeners.resize.push(fn),
    startAccelerometer: options => start('motion', options), stopAccelerometer: stop,
    startGyroscope: options => start('motion', options), stopGyroscope: stop,
    startDeviceMotionListening: options => start('orientation', options), stopDeviceMotionListening: stop,
    onAccelerometerChange: fn => callbacks.accelerometer.add(fn), offAccelerometerChange: fn => callbacks.accelerometer.delete(fn),
    onGyroscopeChange: fn => callbacks.gyroscope.add(fn), offGyroscopeChange: fn => callbacks.gyroscope.delete(fn),
    onDeviceMotionChange: fn => callbacks.orientation.add(fn), offDeviceMotionChange: fn => callbacks.orientation.delete(fn),
    onKeyboardConfirm: fn => { api.keyboardConfirm = fn }, onKeyboardComplete: fn => { api.keyboardComplete = fn },
    offKeyboardConfirm: () => { api.keyboardConfirm = null }, offKeyboardComplete: () => { api.keyboardComplete = null },
    showKeyboard: ({ defaultValue, maxLength }) => {
      const value = prompt('请输入', defaultValue)
      if (value !== null && api.keyboardConfirm) api.keyboardConfirm({ value: value.slice(0, maxLength) })
      else if (api.keyboardComplete) api.keyboardComplete()
    },
    hideKeyboard: () => {}
  }
  const Game = window.WheelSimuGame
  game = new Game(api)
  if (savedBridge() && !game.options.address) {
    game.options.transport = 'TCP'; game.options.address = '127.0.0.1'; game.options.port = 5050; game.persist()
  }
  window.wheelSimu = game // Exposed for local diagnostics.
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(console.warn)
})()
