// Screen Mirror & Cast — Custom CAF WebRTC + Media Receiver
const NAMESPACE = 'urn:x-cast:net.vertexapps.screenmirrorcast.webrtc';

const video = document.getElementById('video');
const mediaPlayer = document.getElementById('mediaPlayer');
const statusEl = document.getElementById('status');

function setStatus(text) {
  if (!statusEl) return;
  statusEl.classList.remove('hidden');
  statusEl.textContent = text;
}

function hideStatus() {
  if (!statusEl) return;
  statusEl.classList.add('hidden');
}

window.addEventListener('error', (evt) => {
  setStatus(`JS: ${evt.message} @ ${(evt.filename || '').split('/').pop()}:${evt.lineno}`);
});
window.addEventListener('unhandledrejection', (evt) => {
  const r = evt.reason;
  setStatus(`JS promise: ${r && (r.message || (r.toString ? r.toString() : r))}`);
});

if (!window.cast || !cast.framework) {
  setStatus('CAF SDK failed to load');
  throw new Error('cast.framework missing');
}

const context = cast.framework.CastReceiverContext.getInstance();
const playerManager = context.getPlayerManager();
const options = new cast.framework.CastReceiverOptions();
options.disableIdleTimeout = true;
options.maxInactivity = 24 * 60 * 60;
options.customNamespaces = {};
options.customNamespaces[NAMESPACE] = cast.framework.system.MessageType.JSON;

let senderId = null;
let pc = null;

function closeCurrentPeer() {
  if (!pc) return;
  try { pc.close(); } catch (_) {}
  pc = null;
}

function showWebRtcMode() {
  if (mediaPlayer) mediaPlayer.classList.add('hidden');
  if (video) video.classList.remove('hidden');
}

function showMediaMode() {
  closeCurrentPeer();
  if (video) {
    video.srcObject = null;
    video.classList.add('hidden');
  }
  if (mediaPlayer) mediaPlayer.classList.remove('hidden');
  hideStatus();
}

playerManager.setMessageInterceptor(
  cast.framework.messages.MessageType.LOAD,
  (loadRequestData) => {
    showMediaMode();
    return loadRequestData;
  }
);

function createPeer() {
  const p = new RTCPeerConnection({ iceServers: [] });
  const remoteStream = new MediaStream();
  video.srcObject = remoteStream;

  p.ontrack = (evt) => {
    remoteStream.addTrack(evt.track);
    const vp = video.play();
    if (vp && typeof vp.catch === 'function') {
      vp.catch(() => {
        video.muted = true;
        video.play().catch(() => {});
      });
    }
  };

  p.onicecandidate = (evt) => {
    if (!evt.candidate) return;
    sendSignal({
      type: 'ICE',
      candidate: {
        candidate: evt.candidate.candidate,
        sdpMid: evt.candidate.sdpMid,
        sdpMLineIndex: evt.candidate.sdpMLineIndex,
      },
    });
  };

  p.onconnectionstatechange = () => {
    const s = p.connectionState;
    if (s === 'connected') hideStatus();
    else if (s === 'failed') setStatus('WebRTC connection failed');
    else if (s === 'disconnected') setStatus('Sender disconnected');
    else setStatus(`Connecting (${s})…`);
  };

  return p;
}

function sendSignal(obj) {
  try {
    context.sendCustomMessage(NAMESPACE, senderId, obj);
  } catch (e) {
    console.warn('sendCustomMessage', e);
  }
}

context.addCustomMessageListener(NAMESPACE, async (evt) => {
  senderId = evt.senderId || senderId;
  const msg = evt.data;
  if (!msg || typeof msg !== 'object') return;
  try {
    if (msg.type === 'OFFER') {
      showWebRtcMode();
      closeCurrentPeer();
      pc = createPeer();
      await pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      sendSignal({ type: 'ANSWER', sdp: answer.sdp });
      setStatus('Connecting stream…');
    } else if (msg.type === 'ICE' && msg.candidate && pc && msg.candidate.candidate) {
      await pc.addIceCandidate({
        candidate: msg.candidate.candidate,
        sdpMid: msg.candidate.sdpMid,
        sdpMLineIndex: msg.candidate.sdpMLineIndex,
      });
    } else if (msg.type === 'BYE') {
      setStatus('Mirroring stopped');
      closeCurrentPeer();
      video.srcObject = null;
    }
  } catch (err) {
    setStatus(`Signal ${msg.type} failed: ${err && err.message ? err.message : err}`);
  }
});

context.start(options);
setStatus('Ready to mirror — waiting for phone');
sendSignal({ type: 'READY' });
