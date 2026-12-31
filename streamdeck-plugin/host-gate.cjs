// Leaving the animation page makes Stream Deck send the main key's settings,
// which hold the whole GIF. Building that message takes up to half a second, and
// only then does the plugin learn that the page is gone. Meanwhile Stream Deck
// already paints the next page. Two programs writing images at once can hang the
// display module, which resets itself about three seconds later.
//
// Stream Deck cannot answer requests while it changes pages. So keep asking a
// tiny question during USB writes, and stop writing as soon as no answer comes.
const FRESH = 16; // ms an answer remains valid, counted from its question
const BUSY = 20; // ms without an answer that mean Stream Deck is busy
const LOST = 2000;

class HostGate {
    constructor(ask, { now = () => performance.now() } = {}) {
        Object.assign(this, { ask, now });
        this.confirmed = -Infinity;
        this.pending = null;
        this.supported = true;
        this.answers = 0;
    }
    answered() {
        // A late first answer, such as during startup, turns the gate back on.
        this.supported = true;
        this.answers++;
        if (!this.pending) return;
        this.confirmed = this.pending.at;
        this.settle();
    }
    // Stream Deck does not answer for a key that has gone. Don't wait for it.
    cancel() {
        if (this.pending) this.settle();
    }
    settle() {
        const { timer, resolve } = this.pending;
        clearTimeout(timer);
        this.pending = null;
        resolve();
    }
    question() {
        if (!this.pending) {
            const pending = this.pending = { at: this.now() };
            pending.promise = new Promise(resolve => { pending.resolve = resolve; });
            pending.timer = setTimeout(() => {
                // Never block playback on a host that does not answer at all.
                if (!this.answers) this.supported = false;
                this.settle();
            }, LOST);
            // Without anything small to ask about, play on as if it had answered.
            if (!this.ask()) {
                this.confirmed = pending.at;
                this.settle();
            }
            return pending.promise;
        }
        return this.pending.promise;
    }
    // True, or a promise of whether writing may go on with the current image.
    clear() {
        if (!this.supported) return true;
        const age = this.now() - this.confirmed;
        if (age >= FRESH / 2) void this.question();
        return age < FRESH || this.wait();
    }
    async wait() {
        const start = this.now();
        await this.question();
        return !this.supported || this.now() - start < BUSY;
    }
}

module.exports = { HostGate };
