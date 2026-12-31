/* eslint-disable @typescript-eslint/no-require-imports */
const { Animation } = require('./player.cjs');
const { HidOutput } = require('./hid-output.cjs');
const { keyActionUUID, version } = require('../src/lib/screenPlayer.json');

const REGIONS = [
    { left: 0, top: 0, width: 720, height: 384 },
    ...[448, 672, 896, 1120].flatMap(top => [56, 280, 504].map(left => ({ left, top, width: 160, height: 160 }))),
];

// Cut one axis of the source down to the part that its view shows on the canvas.
// Rounding outwards to whole source pixels keeps the position within one pixel.
function fitAxis(size, start, length, limit) {
    const scale = length / size;
    const from = Math.max(0, Math.floor(-start / scale));
    const to = Math.min(size, Math.ceil((limit - start) / scale));
    const first = Math.round(start + from * scale);
    const last = Math.max(first + 1, Math.round(start + to * scale));
    const before = Math.max(0, first), after = Math.max(0, limit - last);
    return { from, count: to - from, length: last - first, skip: before - first, visible: limit - before - after, before, after };
}

// Original GIFs are placed on the 720x1280 canvas exactly like the Studio preview.
function fitFrame(sharp, pixels, { width, height, view }) {
    const x = fitAxis(width, view.x, view.width, 720), y = fitAxis(height, view.y, view.height, 1280);
    return sharp(pixels, { raw: { width, height, channels: 4 } })
        .extract({ left: x.from, top: y.from, width: x.count, height: y.count })
        .resize(x.length, y.length, { fit: 'fill' })
        .extract({ left: x.skip, top: y.skip, width: x.visible, height: y.visible })
        .extend({ left: x.before, right: x.after, top: y.before, bottom: y.after, background: '#000' })
        .raw().toBuffer();
}

async function encodeFrame(pixels, source) {
    const sharp = require('sharp');
    if (source?.view) pixels = await fitFrame(sharp, pixels, source);
    return Promise.all(REGIONS.map(region => sharp(pixels, { raw: { width: 720, height: 1280, channels: 4 } })
        .extract(region).jpeg({ quality: 85, chromaSubsampling: '4:4:4', progressive: false }).toBuffer()));
}

const CACHE_LIMIT = 32 * 1024 * 1024;
// Twelve desktop previews at once keep Stream Deck busy for 20 to 30 ms, which
// the host gate cannot tell from a page change. Send one key per interval.
const PREVIEW_INTERVAL = 60;
const START_DELAY = 200;
const RECONNECT_DELAY = 1000; // Let Stream Deck repaint the returning device first.
const ERRORS = {
    'incomplete-profile': 'Import an SD100 profile and keep the main animation action.',
    'invalid-position': 'Check the position of this action on the 3 by 4 keypad.',
    'conflicting-animation': 'This action belongs to another animation or duplicates the main action.',
    'display-io': 'Unable to access the GALLEON display. Check the connection and retry.',
    'playback-failed': 'Unable to play this animation.',
};

const isView = view => Boolean(view) && [view.x, view.y, view.width, view.height].every(Number.isFinite) && view.width > 0 && view.height > 0;

function position(coordinates, fallback) {
    if (coordinates === undefined) return fallback;
    const { column, row } = coordinates || {};
    return Number.isInteger(column) && column >= 0 && column < 3 && Number.isInteger(row) && row >= 0 && row < 4
        ? row * 3 + column : -1;
}

// Only unambiguous physical positions may be painted during a drag or swap.
function keyOwners(group) {
    const owners = new Map();
    for (const [context, key] of group.contexts) owners.set(key, owners.has(key) ? null : context);
    for (const [key, owner] of owners) if (owner === null) owners.delete(key);
    return owners;
}

class SyncPlayer {
    constructor(send, { now = () => performance.now(), schedule = setTimeout, cancel = clearTimeout,
        open = () => HidOutput.open(), encode = encodeFrame, ready = () => true, gate = null } = {}) {
        Object.assign(this, { send, now, schedule, cancel, open, encode, ready, gate });
        this.groups = new Map();
        this.contexts = new Map();
        this.invalid = new Map();
        this.closing = Promise.resolve();
    }
    diagnostics(device, context) {
        const matches = item => item && (!device || item.device === device);
        const groups = [...this.groups.values()].filter(matches);
        const group = context ? this.contexts.get(context) :
            groups.find(g => g.run) || groups.find(g => g.owner) || groups[0];
        const invalid = context ? this.invalid.get(context) : [...this.invalid.values()].find(matches);
        const visible = matches(group);
        const owners = visible ? keyOwners(group) : new Map();
        const run = visible && group.run;
        const stats = visible && group.stats;
        let errorCode = null;
        if (visible) {
            errorCode = group.errorCode;
            if (!errorCode && !group.owner) errorCode = groups.some(g => g.run && g.device === group.device)
                ? 'conflicting-animation' : 'incomplete-profile';
            if (!errorCode && owners.size !== group.contexts.size) errorCode = 'invalid-position';
        } else if (matches(invalid)) errorCode = invalid.code;
        const status = run ? (stats.framesSent ? 'playing' : 'starting')
            : visible && group.errorCode ? 'error' : errorCode ? 'incomplete' : 'idle';
        const now = this.now();
        const elapsed = run && stats.framesSent ? Math.min(2000, now - run.epoch) : 0;
        const recent = elapsed && group.animation.frames.length > 1
            ? run.completions.filter(t => t > now - 2000).length : 0;
        const due = (stats?.droppedFrames ?? 0) + (stats?.framesSent ?? 0);
        return {
            version, status, keyCount: owners.size, hasMaster: Boolean(visible && group.owner), errorCode,
            targetFps: run && group.animation.frames.length > 1
                ? Math.round(group.animation.frames.length * 10000 / group.animation.duration) / 10 : 0,
            fps: elapsed >= 500 ? Math.round(recent * 10000 / elapsed) / 10 : 0,
            dropRate: due ? Math.round(stats.droppedFrames * 1000 / due) / 10 : 0,
            droppedFrames: stats?.droppedFrames ?? 0, framesSent: stats?.framesSent ?? 0,
            usbWriteMs: stats?.usbWriteMs ?? 0, cacheBytes: run?.cacheBytes ?? 0,
            cacheHits: stats?.cacheHits ?? 0, previewDrops: stats?.previewDrops ?? 0,
        };
    }
    // A visible key whose settings are tiny. Never the main key: it holds the GIF.
    probe() {
        for (const group of this.groups.values()) {
            if (group.run) for (const context of group.contexts.keys()) if (context !== group.owner) return context;
        }
        return null;
    }
    report(context) {
        this.send({ event: 'sendToPropertyInspector', action: keyActionUUID, context,
            payload: { diagnostics: this.diagnostics(undefined, context) } });
    }
    alert(context, code, error = ERRORS[code]) {
        this.send({ event: 'showAlert', context });
        this.send({ event: 'sendToPropertyInspector', action: keyActionUUID, context, payload: { error, code } });
    }
    // Visibility outlives the USB session. Keep the other keys registered if
    // the master is moved, or if opening/writing the display failed.
    release(group) {
        const run = group.run;
        if (!run) return;
        group.run = null;
        group.animation = null;
        this.gate?.cancel();
        if (run.timer != null) this.cancel(run.timer);
        this.closing = Promise.allSettled([this.closing, run.running]).then(async () => {
            run.cache.clear();
            if (run.output) await run.output.close();
        }).catch(() => {});
    }
    detach(context) {
        this.invalid.delete(context);
        const group = this.contexts.get(context);
        if (!group) return;
        this.contexts.delete(context);
        group.contexts.delete(context);
        this.gate?.cancel();
        if (group.owner === context) {
            this.release(group);
            group.owner = group.masterGif = group.view = group.stats = group.errorCode = null;
        }
        if (!group.contexts.size) this.groups.delete(group.id);
        else this.refreshStatic(group);
    }
    fail(group, error, fallback) {
        const code = ['display-not-found', 'multiple-devices', 'transfer-incomplete'].includes(error?.code)
            ? error.code : fallback;
        const message = ERRORS[code] || error.message;
        this.release(group);
        group.errorCode = code;
        for (const context of group.contexts.keys()) this.alert(context, code, message);
        this.send({ event: 'logMessage', payload: { message: 'GALLEON synchronized player: ' + code } });
    }
    launch(group, delay = START_DELAY) {
        this.release(group);
        group.errorCode = null;
        group.stats = { framesSent: 0, droppedFrames: 0, previewDrops: 0, cacheHits: 0, usbWriteMs: 0 };
        try {
            group.animation = new Animation(group.masterGif, group.view ? { view: group.view } : { width: 720, height: 1280 });
        } catch (error) {
            this.fail(group, error, 'invalid-animation');
            return;
        }
        // Only a validated master can take over. An unrelated follower may
        // appear first during a page change or be pasted onto the current page.
        for (const old of this.groups.values()) {
            if (old.device === group.device && old.run) {
                this.release(old);
                old.errorCode = 'conflicting-animation';
            }
        }
        const run = group.run = { cache: new Map(), cacheBytes: 0, nextPreview: 0, preview: { keys: [] }, nextOffset: 0, ordinal: -1, completions: [] };
        run.timer = this.schedule(() => {
            run.timer = null;
            run.running = (async () => {
                await this.closing;
                if (group.run !== run) return;
                run.output = await this.open();
                if (group.run !== run) return;
                run.epoch = this.now();
                await this.tick(group, run);
            })().catch(error => this.onError(group, run, error));
        }, delay);
    }
    onError(group, run, error) {
        if (group.run === run) this.fail(group, error, run.output && !run.writing ? 'playback-failed' : 'display-io');
    }
    queue(group, run, delay) {
        run.timer = this.schedule(() => {
            run.timer = null;
            if (group.run !== run) return;
            run.running = this.tick(group, run).catch(error => this.onError(group, run, error));
        }, delay);
    }
    refreshStatic(group) {
        const run = group.run;
        if (!run || group.animation.frames.length !== 1) return;
        if (run.writing) run.refresh = true;
        else if (group.stats.framesSent && run.timer == null) this.queue(group, run, 1);
    }
    async tick(group, run) {
        const { animation, stats } = group;
        const current = () => group.run === run;
        const single = animation.frames.length === 1;
        const elapsed = single ? 0 : Math.max(run.nextOffset, this.now() - run.epoch);
        const frame = animation.frameAt(elapsed);
        stats.droppedFrames += Math.max(0, frame.ordinal - run.ordinal - 1);
        run.ordinal = frame.ordinal;
        run.nextOffset = frame.end;
        let images = run.cache.get(frame.index);
        if (images) stats.cacheHits++;
        else {
            await animation.render(frame.index, current);
            if (!current()) return;
            images = await this.encode(animation.pixels, animation);
            if (!current()) return;
            const size = images.reduce((sum, image) => sum + image.length, 0);
            // Loops revisit every frame in order. Retain a bounded subset instead
            // of evicting each image immediately before it would be reused.
            if (run.cacheBytes + size <= CACHE_LIMIT) {
                run.cache.set(frame.index, images);
                run.cacheBytes += size;
            }
        }
        const owners = keyOwners(group);
        const start = this.now();
        run.writing = true;
        const sent = await run.output.writeFrame(images, new Set(owners.keys()), key =>
            current() && (key == null || keyOwners(group).get(key) === owners.get(key)), this.gate ? () => this.gate.clear() : undefined);
        if (!current()) return;
        run.writing = false;
        if (sent === false) {
            stats.droppedFrames++;
            this.queue(group, run, 1);
            return;
        }
        const end = this.now();
        stats.usbWriteMs = Math.round((end - start) * 10) / 10;
        run.completions.push(end);
        while (run.completions[0] <= end - 2000) run.completions.shift();
        if (++stats.framesSent === 1) {
            for (const context of group.contexts.keys()) this.report(context);
        }
        // Target 2 is the desktop preview. Throttle it independently of USB. An
        // animation sends the keys of one snapshot in turn, then takes the next.
        if (end >= run.nextPreview || single) {
            run.nextPreview = end + PREVIEW_INTERVAL;
            const live = keyOwners(group);
            if (single || !run.preview.keys.length) run.preview = { images, keys: [...live.keys()] };
            for (const key of run.preview.keys.splice(0, single ? 12 : 1)) {
                if (!this.ready()) { stats.previewDrops++; break; }
                if (live.has(key)) this.send({ event: 'setImage', context: live.get(key),
                    payload: { image: 'data:image/jpeg;base64,' + run.preview.images[key + 1].toString('base64'), target: 2 } });
            }
        } else stats.previewDrops++;
        if (!single) this.queue(group, run, Math.max(1, run.epoch + frame.end - this.now()));
        else if (run.refresh) {
            run.refresh = false;
            this.queue(group, run, 1);
        }
    }
    handle(message) {
        const { context, event, device, payload = {} } = message;
        if (event === 'deviceDidDisconnect') {
            // Stream Deck still considers these keys visible: it sends no new
            // willAppear when the device returns, only willDisappear once the page
            // changes. Keep them registered and close just the USB session.
            for (const group of this.groups.values()) if (group.device === device) this.release(group);
            return;
        }
        if (event === 'deviceDidConnect') {
            for (const group of this.groups.values()) {
                if (group.device === device && group.owner && !group.run &&
                    !['conflicting-animation', 'invalid-animation'].includes(group.errorCode)) this.launch(group, RECONNECT_DELAY);
            }
            return;
        }
        if (message.action !== keyActionUUID) return;
        if (event === 'willDisappear') return this.detach(context);
        if (event === 'propertyInspectorDidAppear' || (event === 'sendToPlugin' && payload.command === 'diagnostics')) {
            this.report(context);
            return;
        }
        const existing = this.contexts.get(context);
        if (event === 'sendToPlugin' && payload.command === 'resync') {
            if (!existing?.owner || existing.errorCode === 'conflicting-animation') {
                this.alert(context, this.diagnostics(undefined, context).errorCode || 'incomplete-profile');
            } else this.launch(existing);
            return;
        }
        if (event !== 'willAppear' && event !== 'didReceiveSettings') return;
        if (event === 'didReceiveSettings' && !existing && !this.invalid.has(context)) return;

        // Profiles hold the original GIF and its placement, or a finished 720x1280 GIF.
        const settings = payload.settings || {};
        const view = settings.sourceGif ? settings.view : null;
        const masterGif = settings.sourceGif || settings.masterGif;
        const reject = code => {
            this.detach(context);
            this.invalid.set(context, { device, code });
            this.alert(context, code);
        };
        if (payload.controller !== 'Keypad' || !Number.isInteger(settings.key) || settings.key < 0 || settings.key >= 12 ||
            typeof settings.animationId !== 'string' || !settings.animationId ||
            (settings.key === 0 && (typeof masterGif !== 'string' || !masterGif || (settings.sourceGif && !isView(view)))) ||
            (settings.key !== 0 && masterGif)) return reject('incomplete-profile');

        // The exported key number identifies the master. The live Stream Deck
        // coordinates determine both the background crop and destination key.
        const key = position(payload.coordinates, existing?.contexts.get(context) ?? settings.key);
        if (key < 0) return reject('invalid-position');
        const id = device + ':' + settings.animationId;
        if (existing && (existing.id !== id || (existing.owner === context && !masterGif))) this.detach(context);
        this.invalid.delete(context);
        let group = this.groups.get(id);
        if (!group) {
            group = { id, device, contexts: new Map(), errorCode: null };
            this.groups.set(id, group);
        }
        if (masterGif && group.owner && group.owner !== context) return reject('conflicting-animation');
        const changed = group.contexts.get(context) !== key;
        this.contexts.set(context, group);
        group.contexts.set(context, key);
        if (masterGif && (group.owner !== context || group.masterGif !== masterGif ||
            JSON.stringify(group.view) !== JSON.stringify(view))) {
            group.owner = context;
            group.masterGif = masterGif;
            group.view = view;
            this.launch(group);
        } else if (changed) this.refreshStatic(group);
    }
    async close() {
        for (const group of this.groups.values()) this.release(group);
        this.groups.clear();
        this.contexts.clear();
        this.invalid.clear();
        await this.closing;
    }
}

module.exports = { SyncPlayer, encodeFrame, REGIONS };
