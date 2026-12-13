import { loadModel } from './renderer.js';

const defaults = (game, light = 0) => ({
  light, shadows: game === 'endfield', yaw: 0, pitch: 0, zoom: 1, pan: 0,
  framing: 'portrait', outline: true, postprocess: true, mode: 0
});
const clamp = (x, min, max) => Math.min(max, Math.max(min, x));

function mount(root) {
  const canvas = root.querySelector('canvas');
  const status = root.querySelector('[role=status]');
  const retry = root.querySelector('[data-action=retry]');
  const fullscreen = root.querySelector('[data-action=fullscreen]');
  const range = root.querySelector('[type=range]');
  const switches = root.querySelectorAll('[type=checkbox]');
  const state = defaults(root.dataset.model);
  let controller, render, frame, initialLight;
  function invalidate() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const refining = !!render?.(state);
      root.toggleAttribute('data-refining', refining);
      if (refining) invalidate();
    });
  }

  function update() {
    for (const attr of ['framing', 'mode', 'game']) {
      const value = attr === 'game' ? root.dataset.model : String(state[attr]);
      root.querySelectorAll('[data-' + attr + ']').forEach(btn =>
        btn.setAttribute('aria-pressed', String(btn.dataset[attr] === value)));
    }
    const angle = Math.round(state.light);
    range.value = angle;
    root.querySelector('output').value = angle + '°';
    range.setAttribute('aria-valuetext', angle + ' 度');
    range.disabled = !render || state.mode !== 0;
    switches.forEach(input => {
      input.checked = state[input.name];
      input.disabled = state.mode !== 0;
    });
    invalidate();
  }

  async function select(game) {
    controller?.abort();
    controller = new AbortController();
    const request = controller;
    render = null;
    initialLight = 0;
    root.dataset.model = game;
    for (const button of root.querySelectorAll('[data-framing="eyes"], [data-framing="roster"]')) {
      button.hidden = game !== 'genshin';
    }
    const button = root.querySelector('[data-game="' + game + '"]');
    if (button) root.querySelector('[data-shadow-name]').textContent = button.dataset.shadowLabel;
    root.toggleAttribute('data-loading', true);
    root.removeAttribute('data-refining');
    status.textContent = '正在加载角色…';
    retry.hidden = true;
    root.querySelectorAll('[data-copy]').forEach(item => {
      item.hidden = item.dataset.copy !== game;
      if (!item.hidden) canvas.setAttribute('aria-label', item.querySelector('h2').firstChild.textContent + '的三维模型');
    });
    Object.assign(state, defaults(root.dataset.model, initialLight));
    update();
    try {
      const draw = await loadModel(canvas, game, request.signal);
      if (request.signal.aborted) return;
      render = draw.render;
      initialLight = state.light = draw.light.azimuth;
      range.closest('label').title = '以模型正面为 0°，负值从左侧照入，正值从右侧照入。仰角 ' + draw.light.elevation.toFixed(1) + '°';
      update();
      status.textContent = '';
      root.removeAttribute('data-loading');
      invalidate();
    } catch (err) {
      if (request.signal.aborted) return;
      request.abort();
      console.error(err);
      status.textContent = err.message.includes('WebGL 2')
        ? '当前浏览器无法启动 WebGL 2，仍可阅读全文。' : '模型加载失败，请检查网络或资源文件后重试。';
      retry.hidden = false;
    }
  }

  function zoom(factor) {
    state.zoom = clamp(state.zoom * factor, 0.65, 4);
    invalidate();
  }

  function rotate(dx, dy) {
    state.yaw = (state.yaw - dx) % 360;
    state.pitch = clamp(state.pitch + dy, -62, 68);
    invalidate();
  }

  range.addEventListener('input', () => { state.light = range.valueAsNumber; update(); });
  switches.forEach(input => input.addEventListener('change', () => {
    state[input.name] = input.checked;
    invalidate();
  }));
  root.addEventListener('click', event => {
    const btn = event.target.closest('button');
    if (!btn) return;
    const { action, game, mode, framing } = btn.dataset;
    if (game && game !== root.dataset.model) return select(game);
    if (mode !== undefined) state.mode = Number(mode);
    if (framing) Object.assign(state, { framing, zoom: 1, pan: 0 });
    if (framing === 'roster') Object.assign(state, { yaw: 0, pitch: 0 });
    if (action === 'reset') Object.assign(state, defaults(root.dataset.model, initialLight));
    if (action === 'retry') {
      canvas.focus();
      return select(root.dataset.model);
    }
    if (action === 'in') zoom(1.2);
    if (action === 'out') zoom(1 / 1.2);
    if (action === 'fullscreen') {
      const change = document.fullscreenElement === root ? document.exitFullscreen() : root.requestFullscreen();
      change.catch(() => { status.textContent = '无法进入全屏，请检查浏览器权限。'; });
    }
    update();
  });
  fullscreen.hidden = !document.fullscreenEnabled;
  document.addEventListener('fullscreenchange', () => {
    const active = document.fullscreenElement === root;
    fullscreen.title = active ? '退出全屏' : '全屏查看';
    fullscreen.setAttribute('aria-label', fullscreen.title);
    fullscreen.firstElementChild.className = active ? 'fa fa-compress' : 'fa fa-expand';
  });
  canvas.addEventListener('keydown', e => {
    const keys = {
      ArrowLeft: () => rotate(-8, 0), ArrowRight: () => rotate(8, 0),
      ArrowUp: () => rotate(0, -6), ArrowDown: () => rotate(0, 6),
      '+': () => zoom(1.2), '=': () => zoom(1.2), '-': () => zoom(1 / 1.2),
      Home: () => { Object.assign(state, defaults(root.dataset.model, initialLight)); update(); }
    };
    if (!e.ctrlKey && !e.metaKey && Object.hasOwn(keys, e.key)) {
      e.preventDefault();
      keys[e.key]();
    }
  });
  canvas.addEventListener('wheel', e => {
    if (e.ctrlKey || e.metaKey || !render) return;
    const factor = Math.exp(-Math.sign(e.deltaY) * 0.12);
    if (state.zoom * factor < 0.65 || state.zoom * factor > 4) return;
    e.preventDefault();
    zoom(factor);
  }, { passive: false });

  const pointers = new Map();
  const distance = () => {
    const [a, b] = pointers.values();
    return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  };
  canvas.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, e);
  });
  canvas.addEventListener('lostpointercapture', e => pointers.delete(e.pointerId));
  canvas.addEventListener('pointermove', e => {
    const old = pointers.get(e.pointerId);
    if (!old) return;
    const previous = pointers.size === 2 ? distance() : 0;
    pointers.set(e.pointerId, e);
    if (previous) return zoom(distance() / previous);
    const dx = e.clientX - old.clientX, dy = e.clientY - old.clientY;
    if (e.shiftKey) {
      state.pan = clamp(state.pan + dy / canvas.clientHeight / state.zoom, -1.5, 1);
      invalidate();
    } else rotate(dx * 0.45, dy * 0.32);
  });
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    controller?.abort();
    render = null;
    root.removeAttribute('data-refining');
    status.textContent = '图形上下文已中断，等待恢复…';
    retry.hidden = false;
  });
  canvas.addEventListener('webglcontextrestored', () => select(root.dataset.model));
  new ResizeObserver(invalidate).observe(canvas);
  select(root.dataset.model);
}

document.querySelectorAll('.peanut').forEach(mount);
