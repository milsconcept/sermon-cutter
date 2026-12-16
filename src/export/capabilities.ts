export interface ExportCapabilities {
  webCodecsAvailable: boolean;
  h264Codec: string | null;
  aacSupported: boolean;
  webCodecsMp4Supported: boolean;
  vp9AlphaSupported: boolean;
  mediaRecorderSupported: boolean;
  bannerMessage: string | null;
}

export async function detectExportCapabilities(): Promise<ExportCapabilities> {
  const hasVideoEncoder = typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
  const hasAudioEncoder = typeof AudioEncoder !== 'undefined' && typeof AudioData !== 'undefined';
  const mediaRecorderSupported = typeof MediaRecorder !== 'undefined';

  if (!hasVideoEncoder || !hasAudioEncoder) {
    return {
      webCodecsAvailable: false,
      h264Codec: null,
      aacSupported: false,
      webCodecsMp4Supported: false,
      vp9AlphaSupported: false,
      mediaRecorderSupported,
      bannerMessage:
        'WebCodecs API is unavailable in this browser. Fast MP4 export will automatically fall back to real-time WebM capture via MediaRecorder.',
    };
  }

  let h264Codec: string | null = null;
  for (const candidate of ['avc1.640028', 'avc1.4d002a', 'avc1.42001f']) {
    try {
      const sup = await VideoEncoder.isConfigSupported({
        codec: candidate,
        width: 1920,
        height: 1080,
        bitrate: 6_000_000,
        framerate: 30,
      });
      if (sup.supported) {
        h264Codec = candidate;
        break;
      }
    } catch {
      // Try next codec profile
    }
  }

  let aacSupported = false;
  try {
    const aSup = await AudioEncoder.isConfigSupported({
      codec: 'mp4a.40.2',
      sampleRate: 48000,
      numberOfChannels: 2,
      bitrate: 128_000,
    });
    aacSupported = Boolean(aSup.supported);
  } catch {
    aacSupported = false;
  }

  let vp9AlphaSupported = false;
  try {
    const vSup = await VideoEncoder.isConfigSupported({
      codec: 'vp09.00.10.08',
      width: 1280,
      height: 720,
      bitrate: 4_000_000,
      framerate: 30,
      alpha: 'keep',
    } as VideoEncoderConfig);
    vp9AlphaSupported = Boolean(vSup.supported);
  } catch {
    vp9AlphaSupported = false;
  }

  const webCodecsMp4Supported = Boolean(h264Codec && aacSupported);
  const bannerMessage = webCodecsMp4Supported
    ? null
    : 'Hardware H.264/AAC WebCodecs encoding is unavailable in this browser. Exports will fall back automatically to real-time WebM (MediaRecorder).';

  return {
    webCodecsAvailable: true,
    h264Codec,
    aacSupported,
    webCodecsMp4Supported,
    vp9AlphaSupported,
    mediaRecorderSupported,
    bannerMessage,
  };
}
