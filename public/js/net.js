// WebSocket з автоматичним перепідключенням
export class Net extends EventTarget {
  constructor(url) {
    super();
    this.url = url;
    this.ws = null;
    this.retry = 0;
    this.stopped = false;
    this.queue = [];
  }

  connect() {
    this.stopped = false;
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.addEventListener('open', () => {
      this.retry = 0;
      this.emit('open');
      for (const m of this.queue.splice(0)) ws.send(m);
    });
    ws.addEventListener('message', (e) => {
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      this.emit('message', msg);
      this.emit(msg.type, msg);
    });
    ws.addEventListener('close', (e) => {
      this.emit('close', { code: e.code });
      if (this.stopped || e.code === 4000) return; // 4000 = відкрили в іншій вкладці
      const delay = Math.min(5000, 500 * 2 ** this.retry++);
      setTimeout(() => this.connect(), delay);
    });
  }

  send(type, data = {}) {
    const m = JSON.stringify({ type, ...data });
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(m);
    else this.queue.push(m);
  }

  close() {
    this.stopped = true;
    this.ws?.close();
  }

  emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  on(type, fn) {
    this.addEventListener(type, (e) => fn(e.detail));
  }
}
