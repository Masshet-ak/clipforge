export interface SrtCue {
  index: number;
  start: number;
  end: number;
  text: string;
}

function parseTimestamp(value: string): number {
  const match = value.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})[,.](\d{1,3})$/);
  if (!match) return NaN;
  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (minutes > 59 || seconds > 59) return NaN;
  const millis = Number(match[4].padEnd(3, '0'));
  return hours * 3600 + minutes * 60 + seconds + millis / 1000;
}

export function stripSrtMarkup(value: string): string {
  return value
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\{\\[^}]+\}/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');
}

/** Client-side SRT parser used for live caption preview in the editor. */
export function parseSrt(raw: string): SrtCue[] {
  const normalized = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!normalized) return [];
  const blocks = normalized.split(/\n{2,}/);
  const cues: SrtCue[] = [];

  for (const block of blocks) {
    const lines = block.split('\n').map((line) => line.trimEnd());
    const timeIndex = lines.findIndex((line) => line.includes('-->'));
    if (timeIndex === -1) continue;
    const [startRaw, endRaw] = lines[timeIndex].split('-->');
    if (!startRaw || !endRaw) continue;
    const start = parseTimestamp(startRaw);
    const end = parseTimestamp(endRaw.trim().split(/\s+/)[0] ?? '');
    const text = stripSrtMarkup(lines.slice(timeIndex + 1).join('\n')).trim();
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !text) continue;
    cues.push({ index: cues.length + 1, start, end, text });
  }
  return cues.sort((a, b) => a.start - b.start);
}

export function srtTime(seconds: number): string {
  const total = Math.max(0, seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = Math.floor(total % 60);
  const millis = Math.round((total - Math.floor(total)) * 1000);
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(millis % 1000).padStart(3, '0')}`;
}

/** Builds a short sample caption track sized to the selected clip. */
export function buildSampleSrt(clipDuration: number, clipTitle: string): string {
  const span = Math.max(3, Math.min(clipDuration, 3600));
  const lines = [
    `Welcome to this ClipForge clip from ${clipTitle}.`,
    'Subtitles are burned in with FFmpeg and libass.',
    'Edit this .srt file and drop it back in to restyle your captions.',
  ];
  const seg = span / lines.length;
  return lines
    .map((text, i) => {
      const start = i * seg + Math.min(0.15, seg * 0.05);
      const end = (i + 1) * seg - Math.min(0.15, seg * 0.05);
      return `${i + 1}\n${srtTime(start)} --> ${srtTime(end)}\n${text}`;
    })
    .join('\n\n');
}
