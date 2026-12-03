// The rear camera with the torch on, read as the average colour of each frame.
const W = 160, H = 120;

export async function openCamera(onFrame) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 30 } },
  });
  const track = stream.getVideoTracks()[0];
  const video = Object.assign(document.createElement('video'), { srcObject: stream, muted: true, playsInline: true });
  const ctx = new OffscreenCanvas(W, H).getContext('2d', { willReadFrequently: true });
  let on = true;
  const stop = () => { on = false; stream.getTracks().forEach((t) => t.stop()); };
  const tick = (now, meta) => {
    if (!on) return;
    ctx.drawImage(video, 0, 0, W, H);
    const d = ctx.getImageData(0, 0, W, H).data;
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
    const n = W * H;
    onFrame({ t: meta.captureTime ?? meta.mediaTime * 1000, r: r / n, g: g / n, b: b / n });
    video.requestVideoFrameCallback(tick);
  };
  try {
    await video.play();
  } catch (err) {
    stop();
    throw err;
  }
  const torch = await track.applyConstraints({ advanced: [{ torch: true }] }).then(() => !!track.getSettings().torch, () => false);
  video.requestVideoFrameCallback(tick);
  const light = (on) => track.applyConstraints({ advanced: [{ torch: on }] }).catch(() => {});
  return { torch, stop, light };
}

// A fingertip over a lit lens fills the picture with bright, even red.
export const covered = ({ r, g, b }) => r > 90 && g < r * 0.6 && b < r * 0.6;
