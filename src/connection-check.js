import {io} from 'socket.io-client';
import {getServerUrl} from './utils/serverUrl.js';

const api = new URL(getServerUrl()).href.replace(/\/$/, '');
const get = id => document.getElementById(id);
get('school-address').textContent = window.location.origin;
get('api-address').textContent = api;
const states = {NEW: '等待建校', CONFIGURING: '正在初始化', COMPLETED: '已完成初始化'};

function show(id, state, message) {
  const field = get(id);
  field.textContent = message;
  field.dataset.state = state;
}

async function checkHttp() {
  try {
    const response = await fetch(api + '/api/v2/setup/status', {
      cache: 'no-store', credentials: 'omit', redirect: 'error', signal: window.AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      show('http-status', 'error', `收到 HTTP ${response.status}。请核对 KV 地址和安装状态接口是否可用。`);
      return;
    }
    const result = await response.json().catch(() => null);
    if (result?.success !== true || !Object.hasOwn(states, result.data?.state)) {
      show('http-status', 'error', '该地址没有返回 KV 安装状态。请检查 /api 是否被转发到 KV。');
      return;
    }
    show('http-status', 'ok', '浏览器已读到 KV 状态 · ' + states[result.data.state]);
  } catch {
    show('http-status', 'error', '浏览器未能读取 KV。请核对网络、HTTPS 证书，以及 KV 是否允许上方的师生网页地址。');
  }
}

function checkRealtime() {
  return new Promise(resolve => {
    const socket = io(api, {
      autoConnect: false, forceNew: true, reconnection: false, timeout: 8000,
      transports: ['polling', 'websocket'], withCredentials: false, auth: {},
    });
    function finish(state, message) {
      socket.off();
      socket.disconnect();
      show('socket-status', state, message);
      resolve();
    }
    socket.once('connect', () => finish('ok', '浏览器已建立 Socket.IO 连接'));
    socket.once('connect_error', () => finish('error', '实时连接未建立。请核对 /socket.io 的网关转发和网页来源设置。'));
    socket.connect();
  });
}

async function check() {
  const retry = get('retry');
  retry.disabled = true;
  show('http-status', 'pending', '正在读取安装状态…');
  show('socket-status', 'pending', '正在建立实时连接…');
  try {
    await Promise.all([checkHttp(), checkRealtime()]);
  } finally {
    retry.disabled = false;
  }
}

// The optional expected address is for comparison only. All network requests use the build setting.
window.addEventListener('hashchange', () => window.location.reload());
const expected = new URLSearchParams(window.location.hash.slice(1)).get('expected');
const expectedUrl = expected && URL.canParse(expected) ? new URL(expected) : null;
const publicExpected = expectedUrl && ['http:', 'https:'].includes(expectedUrl.protocol) &&
  !expectedUrl.username && !expectedUrl.password && !expectedUrl.hash && !expectedUrl.search
  ? expectedUrl.href.replace(/\/$/, '') : null;
if (expected && publicExpected !== api) {
  const comparison = get('comparison');
  comparison.hidden = false;
  if (publicExpected) {
    get('expected-label').hidden = get('expected-address').hidden = false;
    get('expected-address').textContent = publicExpected;
  }
  show('comparison', 'error', publicExpected ? '两个 KV 地址不同。请回 Console 核对填写的地址。如果网页连错了服务，请部署人员更正配置并重新发布网页。' : '请从 Console 重新打开检查页，所选地址无效。');
  show('http-status', 'error', '等待确认目标 KV');
  show('socket-status', 'pending', '等待地址核对');
  get('retry').textContent = '重新读取网页配置';
  get('retry').addEventListener('click', () => window.location.reload());
} else {
  get('retry').addEventListener('click', check);
  void check();
}
