/* eslint-disable @typescript-eslint/no-require-imports */
const { ScreenPlayer } = require('./player.cjs');
const { SyncPlayer } = require('./sync-player.cjs');
const { HostGate } = require('./host-gate.cjs');
const { keyActionUUID } = require('../src/lib/screenPlayer.json');

const args = new Map();
for (let i = 2; i < process.argv.length - 1; i += 2) args.set(process.argv[i], process.argv[i + 1]);
const port = Number(args.get('-port'));
if (!Number.isInteger(port) || port < 1 || port > 65535 || !args.get('-pluginUUID') || args.get('-registerEvent') !== 'registerPlugin') {
    throw new Error('Launch GALLEON Screen Player from Stream Deck.');
}

const socket = new WebSocket(`ws://127.0.0.1:${port}`);
const send = message => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
};
const ready = () => socket.readyState === WebSocket.OPEN && socket.bufferedAmount < 1024 * 1024;
const player = new ScreenPlayer(send, { ready });
// Not getGlobalSettings: Stream Deck looks that up in the Windows credential
// store and writes a log line every time.
const gate = new HostGate(() => {
    const context = synced.probe();
    if (context) send({ event: 'getSettings', context });
    return context !== null;
});
const synced = new SyncPlayer(send, { ready, gate });
const devices = new Map((JSON.parse(args.get('-info') || '{}').devices || []).map(device => [device.id, device.type]));
// MCP clients read playback health on demand with plugin_invoke_method. Titles
// can't carry it: MCP never sees software-only titles, and any other target may
// make Stream Deck write to the display alongside this plugin.
// Never persist metrics, media or identifiers in action settings.
const DIAGNOSTICS = {
    name: 'get_playback_diagnostics',
    description: 'Read the live state of the synchronized GALLEON animation: status, synced key count, recent and target frame rate, '
        + 'frames sent and dropped since playback started, and the duration of the last USB frame write in milliseconds. Read-only.',
    outputSchema: { type: 'object' },
};
function answerMcp({ event, action, id, payload }) {
    const fail = message => ({ error: { code: -32601, message } });
    if (event === 'getConfigurationContext') {
        send({ event: 'didReceiveConfigurationContext', id, payload: action === keyActionUUID
            ? { result: { settingsSchema: { type: 'object', properties: {} }, methods: [DIAGNOSTICS], status: 'configure' } }
            : fail('This action has no configuration context.') });
    } else if (event === 'invokeMethod') {
        send({ event: 'didInvokeMethod', id, payload: payload?.name === DIAGNOSTICS.name
            ? { result: { ...synced.diagnostics(), at: Date.now() } }
            : fail('Method does not exist.') });
    } else return false;
    return true;
}
socket.addEventListener('open', () => socket.send(JSON.stringify({ event: args.get('-registerEvent'), uuid: args.get('-pluginUUID') })));
socket.addEventListener('message', event => {
    try {
        const message = JSON.parse(event.data);
        if (answerMcp(message)) return;
        if (message.event === 'didReceiveSettings') gate.answered();
        if (message.event === 'deviceDidConnect' || message.event === 'deviceDidChange') devices.set(message.device, message.deviceInfo.type);
        player.handle(message);
        if (message.action === keyActionUUID && ['willAppear', 'didReceiveSettings'].includes(message.event) && devices.get(message.device) !== 12) {
            send({ event: 'showAlert', context: message.context });
            return;
        }
        synced.handle(message);
        if (message.event === 'deviceDidDisconnect') devices.delete(message.device);
    }
    catch { console.error('GALLEON Screen Player: invalid event.'); }
});
const stop = () => { player.close(); void synced.close(); };
socket.addEventListener('close', () => { stop(); process.exitCode = 0; });
socket.addEventListener('error', () => { stop(); console.error('GALLEON Screen Player: Stream Deck connection closed.'); socket.close(); });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { stop(); socket.close(); });
