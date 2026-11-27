// Wiedergabe: zwei Audio-Elemente (für Überblenden und lückenloses Weiter), dahinter Web Audio mit
// Equalizer, Lautstärke-Ausgleich und Analyse für den Visualizer. Die Warteschlange ist eine Liste von Pfaden.
export const EQ_FREQS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const EQ_PRESETS = {
  flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  bass: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
  treble: [0, 0, 0, 0, 0, 1, 2, 4, 5, 6],
  pop: [-1, 1, 3, 4, 3, 1, 0, -1, -1, -1],
  rock: [5, 4, 2, 0, -1, -1, 1, 3, 4, 5],
  electro: [5, 4, 1, 0, -2, 1, 0, 1, 4, 5],
  classic: [4, 3, 2, 1, 0, 0, 0, 1, 2, 3],
  voice: [-3, -2, 0, 2, 4, 4, 3, 1, 0, -2],
  acoustic: [3, 3, 2, 1, 1, 1, 2, 3, 2, 1],
  loud: [5, 4, 0, 0, -1, 0, 0, 0, 4, 5],
};

// Handy: die App setzt urlFor (Datei im App-Speicher oder Blob im Browser)
export const mediaUrl = (p) => p;

function shuffled(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export class Player extends EventTarget {
  constructor() {
    super();
    this.queue = [];        // Pfade in Abspielreihenfolge
    this.original = null;   // Reihenfolge vor dem Mischen
    this.pos = -1;
    this.shuffle = false;
    this.repeat = 'off';    // off | all | one
    this.volume = 0.8;
    this.muted = false;
    this.crossfade = 0;     // Sekunden
    this.counted = false;   // dieser Durchlauf schon als „gehört“ gezählt
    this.sleepAt = 0;       // Zeitpunkt (ms) oder -1 = nach diesem Song
    this.rate = 1;          // Tempo
    this.effect = 'none';   // none | nightcore | slowed
    this.decks = [this.makeDeck(), this.makeDeck()];
    this.cur = 0;           // aktives Deck
    this.fading = false;
    this.ctx = null;
    this.urlFor = mediaUrl;
    this.timer = setInterval(() => this.tick(), 200);
  }

  makeDeck() {
    const el = new Audio();
    el.preload = 'auto';
    el.crossOrigin = 'anonymous';
    const deck = { el, path: null, gain: null, src: null };
    el.addEventListener('ended', () => {
      if (this.deck() === deck) this.onEnded();
    });
    el.addEventListener('error', () => {
      if (this.deck() === deck && deck.path) {
        this.emit('error', { path: deck.path });
        // kaputte oder fehlende Datei überspringen
        if (this.pos < this.queue.length - 1) setTimeout(() => this.next(true), 400);
        else this.emit('state');
      }
    });
    for (const ev of ['play', 'pause', 'loadedmetadata', 'durationchange']) el.addEventListener(ev, () => {
      if (this.deck() === deck) this.emit('state');
    });
    return deck;
  }
  deck() {
    return this.decks[this.cur];
  }
  other() {
    return this.decks[1 - this.cur];
  }
  emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  // ---------------------------------------------------------------- Web Audio (erst beim ersten Abspielen)
  graph() {
    // Handy: ohne Web Audio, sonst schläft der Ton im Hintergrund ein
    if (this.noGraph) return;
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const ctx = (this.ctx = new AudioContext());
    this.eq = EQ_FREQS.map((f, i) => {
      const b = ctx.createBiquadFilter();
      b.type = i === 0 ? 'lowshelf' : i === EQ_FREQS.length - 1 ? 'highshelf' : 'peaking';
      b.frequency.value = f;
      b.Q.value = 1.1;
      b.gain.value = 0;
      return b;
    });
    this.pre = ctx.createGain();
    this.comp = ctx.createDynamicsCompressor();
    this.master = ctx.createGain();
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.78;
    let node = this.pre;
    for (const b of this.eq) {
      node.connect(b);
      node = b;
    }
    // Hall für Slowed + Reverb: eigener Zweig, der dazugemischt wird
    this.revIn = ctx.createGain();
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this.impulse(ctx, 3.2);
    this.revWet = ctx.createGain();
    this.revWet.gain.value = 0;
    node.connect(this.revIn);
    this.revIn.connect(this.reverb).connect(this.revWet).connect(this.master);
    this.eqOut = node;
    this.wire();
    this.master.connect(this.analyser);
    this.analyser.connect(ctx.destination);
    for (const d of this.decks) {
      d.src = ctx.createMediaElementSource(d.el);
      d.gain = ctx.createGain();
      d.gain.gain.value = d === this.deck() ? 1 : 0;
      d.src.connect(d.gain).connect(this.pre);
    }
    this.applyEq();
    this.applyVolume();
  }
  /** Hall-Antwort: Rauschen, das abklingt (kein Bild, keine Datei nötig) */
  impulse(ctx, secs) {
    const len = Math.floor(ctx.sampleRate * secs);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
    }
    return buf;
  }
  /** Tempo und Effekt: Nightcore = schneller und höher, Slowed = langsamer, tiefer, mit Hall */
  setTempo(rate, effect) {
    this.rate = Math.max(0.5, Math.min(2, rate || 1));
    this.effect = effect || 'none';
    this.applyRate();
    this.emit('state');
  }
  effectiveRate() {
    return this.effect === 'nightcore' ? 1.25 : this.effect === 'slowed' ? 0.82 : this.rate;
  }
  applyRate() {
    const r = this.effectiveRate();
    for (const d of this.decks) {
      d.el.preservesPitch = this.effect === 'none';
      d.el.playbackRate = r;
    }
    if (this.ctx) this.revWet.gain.setTargetAtTime(this.effect === 'slowed' ? 0.45 : 0, this.ctx.currentTime, 0.1);
  }
  /** Lautstärke-Ausgleich: Kompressor zwischen Equalizer und Lautstärke - oder direkt durch */
  wire() {
    this.eqOut.disconnect();
    this.comp.disconnect();
    if (this.normalize) {
      this.comp.threshold.value = -22;
      this.comp.knee.value = 18;
      this.comp.ratio.value = 4;
      this.comp.attack.value = 0.01;
      this.comp.release.value = 0.3;
      this.eqOut.connect(this.comp).connect(this.master);
    } else this.eqOut.connect(this.master);
  }
  setNormalize(on) {
    this.normalize = !!on;
    if (this.ctx) {
      this.wire();
      this.applyVolume();
    }
  }
  setEq(gains, on) {
    this.eqGains = gains.slice();
    this.eqOn = !!on;
    this.applyEq();
  }
  applyEq() {
    if (!this.ctx || !this.eqGains) return;
    const t = this.ctx.currentTime;
    this.eq.forEach((b, i) => b.gain.setTargetAtTime(this.eqOn ? this.eqGains[i] || 0 : 0, t, 0.03));
    // Anheben darf nicht übersteuern: Vorverstärkung um die größte Anhebung senken
    const peak = this.eqOn ? Math.max(0, ...this.eqGains) : 0;
    this.pre.gain.setTargetAtTime(Math.pow(10, -peak * 0.75 / 20), t, 0.03);
  }
  applyVolume() {
    const v = this.muted ? 0 : this.volume * this.volume; // gefühlt gleichmäßiger
    const boost = this.normalize ? 1.5 : 1;
    if (this.ctx) this.master.gain.setTargetAtTime(v * boost, this.ctx.currentTime, 0.02);
    else for (const d of this.decks) d.el.volume = Math.min(1, v);
  }
  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.volume > 0) this.muted = false;
    this.applyVolume();
    this.emit('volume');
  }
  toggleMute() {
    this.muted = !this.muted;
    this.applyVolume();
    this.emit('volume');
  }

  // ---------------------------------------------------------------- Abspielen
  get path() {
    return this.queue[this.pos] || null;
  }
  get playing() {
    return !!this.deck().path && !this.deck().el.paused;
  }
  get time() {
    return this.deck().el.currentTime || 0;
  }
  get duration() {
    const d = this.deck().el.duration;
    return Number.isFinite(d) ? d : 0;
  }

  load(autoplay = true, at = 0) {
    const p = this.path;
    const d = this.deck();
    // ein eventuell noch laufendes Überblenden beenden
    const o = this.other();
    o.el.pause();
    o.path = null;
    this.fading = false;
    if (this.ctx) {
      const t = this.ctx.currentTime;
      d.gain.gain.cancelScheduledValues(t);
      d.gain.gain.setValueAtTime(1, t);
      o.gain.gain.cancelScheduledValues(t);
      o.gain.gain.setValueAtTime(0, t);
    }
    this.counted = false;
    if (!p) {
      d.path = null;
      d.el.removeAttribute('src');
      d.el.load();
      this.emit('track');
      this.emit('state');
      return;
    }
    if (d.path !== p) {
      d.path = p;
      d.el.src = this.urlFor(p);
    }
    if (at) {
      const seek = () => {
        d.el.currentTime = at;
        d.el.removeEventListener('loadedmetadata', seek);
      };
      if (d.el.readyState >= 1) seek();
      else d.el.addEventListener('loadedmetadata', seek);
    }
    this.applyRate();
    if (autoplay) this.resume();
    this.emit('track');
    this.emit('state');
  }
  resume() {
    if (!this.path) return;
    this.graph();
    this.deck().el.play().catch(() => {});
  }
  pause() {
    this.deck().el.pause();
    if (this.fading) this.other().el.pause();
  }
  toggle() {
    if (!this.path) {
      if (this.queue.length) {
        this.pos = Math.max(0, this.pos);
        this.load(true);
      }
      return;
    }
    if (this.deck().el.paused) this.resume();
    else this.pause();
  }
  stop() {
    this.pause();
    this.deck().el.currentTime = 0;
    this.emit('state');
  }
  seek(t) {
    const el = this.deck().el;
    if (!this.path || !Number.isFinite(t)) return;
    el.currentTime = Math.max(0, Math.min(this.duration || t, t));
    this.emit('state');
  }

  /** Liste abspielen ab index; beim Mischen kommt der gewählte Song zuerst */
  playList(paths, index = 0) {
    if (!paths.length) return;
    index = Math.max(0, Math.min(paths.length - 1, index));
    if (this.shuffle) {
      const first = paths[index];
      const rest = paths.filter((_p, i) => i !== index);
      this.original = paths.slice();
      this.queue = [first, ...shuffled(rest)];
      this.pos = 0;
    } else {
      this.original = null;
      this.queue = paths.slice();
      this.pos = index;
    }
    this.load(true);
    this.emit('queue');
  }
  playNext(paths) {
    if (!this.queue.length) return this.playList(paths, 0);
    this.queue.splice(this.pos + 1, 0, ...paths);
    if (this.original) this.original.push(...paths);
    this.emit('queue');
  }
  enqueue(paths) {
    if (!this.queue.length) {
      this.queue = paths.slice();
      this.pos = 0;
      this.load(false);
      this.emit('queue');
      return;
    }
    this.queue.push(...paths);
    if (this.original) this.original.push(...paths);
    this.emit('queue');
  }
  jump(index) {
    if (index < 0 || index >= this.queue.length) return;
    this.pos = index;
    this.load(true);
    this.emit('queue');
  }
  /** Song aus „Als Nächstes“ jetzt spielen: er rückt nach vorn, alles andere bleibt in der Warteschlange */
  playUpcoming(index) {
    if (index <= this.pos || index >= this.queue.length) return this.jump(index);
    if (index > this.pos + 1) this.move([index], this.pos + 1);
    this.pos++;
    this.load(true);
    this.emit('queue');
  }
  removeAt(indexes) {
    // Einträge statt Pfade: gleiche Songs können mehrmals in der Warteschlange stehen
    const drop = new Set(indexes);
    const wasCurrent = drop.has(this.pos);
    const wasPlaying = this.playing;
    const entries = this.queue.map((p, i) => ({ p, cur: i === this.pos, i }));
    const keep = entries.filter((e) => !drop.has(e.i));
    this.queue = keep.map((e) => e.p);
    if (wasCurrent) {
      const after = keep.findIndex((e) => e.i > this.pos);
      this.pos = after >= 0 ? after : keep.length - 1;
      this.load(wasPlaying && this.queue.length > 0);
    } else this.pos = keep.findIndex((e) => e.cur);
    this.emit('queue');
  }
  move(indexes, to) {
    // Einträge mitnehmen, damit der laufende Song seine Stelle behält (Pfade können doppelt vorkommen)
    const entries = this.queue.map((p, i) => ({ p, cur: i === this.pos }));
    const sel = [...new Set(indexes)].sort((a, b) => a - b).filter((i) => i >= 0 && i < entries.length);
    const moving = sel.map((i) => entries[i]);
    const before = sel.filter((i) => i < to).length;
    const rest = entries.filter((_x, i) => !sel.includes(i));
    rest.splice(Math.max(0, Math.min(rest.length, to - before)), 0, ...moving);
    this.queue = rest.map((e) => e.p);
    this.pos = rest.findIndex((e) => e.cur);
    this.emit('queue');
  }
  clearUpcoming() {
    this.queue = this.queue.slice(0, this.pos + 1);
    this.original = null;
    this.emit('queue');
  }

  next(auto = false) {
    if (!this.queue.length) return;
    if (this.pos < this.queue.length - 1) this.pos++;
    else if (this.repeat === 'all' || !auto) this.pos = 0;
    else {
      this.pause();
      this.deck().el.currentTime = 0;
      this.emit('state');
      return;
    }
    this.load(true);
    this.emit('queue');
  }
  prev() {
    if (this.time > 3 || this.pos <= 0) {
      this.seek(0);
      if (!this.playing) this.resume();
      return;
    }
    this.pos--;
    this.load(true);
    this.emit('queue');
  }
  setShuffle(on) {
    this.shuffle = !!on;
    if (this.queue.length) {
      const cur = this.path;
      if (on) {
        this.original = this.queue.slice();
        const rest = this.queue.filter((_p, i) => i !== this.pos);
        this.queue = cur ? [cur, ...shuffled(rest)] : shuffled(rest);
        this.pos = cur ? 0 : -1;
      } else if (this.original) {
        this.queue = this.original;
        this.original = null;
        this.pos = Math.max(0, this.queue.indexOf(cur));
      }
      this.emit('queue');
    }
    this.emit('state');
  }
  cycleRepeat() {
    this.repeat = this.repeat === 'off' ? 'all' : this.repeat === 'all' ? 'one' : 'off';
    this.emit('state');
  }

  onEnded() {
    if (this.sleepAt === -1) {
      this.sleepAt = 0;
      this.emit('sleep');
      this.emit('state');
      return;
    }
    if (this.repeat === 'one') {
      this.counted = false;
      this.seek(0);
      this.resume();
      return;
    }
    this.next(true);
  }

  /** Überblenden: kurz vor Schluss startet der nächste Song auf dem zweiten Deck */
  startFade() {
    const nextPos = this.pos < this.queue.length - 1 ? this.pos + 1 : this.repeat === 'all' ? 0 : -1;
    if (nextPos < 0 || this.repeat === 'one' || this.sleepAt === -1) return;
    const from = this.deck(), to = this.other();
    const len = Math.max(1, Math.min(this.crossfade, (this.duration - this.time)));
    this.fading = true;
    this.cur = 1 - this.cur;
    this.pos = nextPos;
    to.path = this.queue[nextPos];
    to.el.src = this.urlFor(to.path);
    to.el.currentTime = 0;
    const t = this.ctx.currentTime;
    to.gain.gain.cancelScheduledValues(t);
    to.gain.gain.setValueAtTime(0, t);
    to.gain.gain.linearRampToValueAtTime(1, t + len);
    from.gain.gain.cancelScheduledValues(t);
    from.gain.gain.setValueAtTime(from.gain.gain.value, t);
    from.gain.gain.linearRampToValueAtTime(0, t + len);
    this.applyRate();
    to.el.play().catch(() => {});
    this.counted = false;
    setTimeout(() => {
      from.el.pause();
      from.path = null;
      this.fading = false;
    }, len * 1000 + 200);
    this.emit('track');
    this.emit('queue');
    this.emit('state');
  }

  tick() {
    const el = this.deck().el;
    if (!this.path || el.paused) return;
    // als gehört zählen: nach 30 Sekunden oder der Hälfte
    if (!this.counted && (el.currentTime >= 30 || (this.duration && el.currentTime >= this.duration / 2))) {
      this.counted = true;
      this.emit('played', { path: this.path });
    }
    if (this.sleepAt > 0 && Date.now() >= this.sleepAt) {
      this.sleepAt = 0;
      this.pause();
      this.emit('sleep');
    }
    if (this.crossfade > 0 && this.ctx && !this.fading && this.duration > this.crossfade * 2 + 2
      && this.duration - el.currentTime <= this.crossfade) this.startFade();
    this.emit('time');
  }

  /** Datei freigeben (zum Tags-Schreiben): liefert eine Funktion, die danach weiterspielt */
  release(p) {
    if (this.path !== p) return () => {};
    const d = this.deck();
    const wasPlaying = !d.el.paused, at = d.el.currentTime;
    d.el.pause();
    d.el.removeAttribute('src');
    d.el.load();
    d.path = null;
    return () => {
      if (this.path !== p) return;
      d.path = p;
      d.el.src = this.urlFor(p);
      const go = () => {
        d.el.currentTime = at;
        if (wasPlaying) this.resume();
        d.el.removeEventListener('loadedmetadata', go);
      };
      d.el.addEventListener('loadedmetadata', go);
    };
  }
}
