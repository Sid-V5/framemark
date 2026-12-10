import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = dirname(fileURLToPath(import.meta.url));
const out = join(directory, 'out');
const windowsFfmpeg = 'C:/ffmpeg/bin/ffmpeg.exe';
const ffmpeg = process.env.FFMPEG || (existsSync(windowsFfmpeg) ? windowsFfmpeg : 'ffmpeg');
const work = await mkdtemp(join(directory, '.demo-work-'));
const fps = 24;
const ink = '151e26';
const paper = 'f3f2e9';
const mint = 'b9f0d3';
const dim = '99b6b2';

function run(args) {
  const command = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { cwd: work, stdio: 'inherit' });
  if (command.error) throw command.error;
  if (command.status !== 0) throw new Error(`FFmpeg failed with exit code ${command.status}`);
}

async function chooseFont(name, candidates) {
  const source = candidates.find((path) => path && existsSync(path));
  if (!source) throw new Error(`Set DEMO_FONT_${name.toUpperCase()} to a TrueType font file.`);
  await copyFile(resolve(source), join(work, `${name}.ttf`));
}

const box = (x, y, w, h, color, thickness = 'fill') =>
  `drawbox=x=${x}:y=${y}:w=${w}:h=${h}:color=0x${color}:t=${thickness}`;
const source = (color, seconds) => `color=c=0x${color}:s=1280x720:r=${fps}:d=${seconds},format=yuv444p`;

async function makeGraph(version) {
  let textIndex = 0;
  async function text(label, x, y, size, color = paper, font = 'bold', when) {
    const file = `text-${textIndex++}.txt`;
    await writeFile(join(work, file), label);
    return `drawtext=fontfile=${font}.ttf:textfile=${file}:expansion=none:fontsize=${size}:fontcolor=0x${color}:x='${x}':y='${y}':y_align=font${when ? `:enable='${when}'` : ''}`;
  }
  const darkFrame = async (duration, section) => [
    source('14282b', duration),
    box(35, 32, 1210, 656, '35514e', 1),
    box(74, 67, 34, 34, mint),
    await text('V', 81, 65, 25, ink),
    await text('Veyldock Systems', 122, 70, 25),
    await text(section, '1202-text_w', 73, 18, dim, 'regular'),
    box(74, 126, 1128, 1, '46625e'),
  ];

  const intro = [
    ...await darkFrame(4.5, 'Product release'),
    box(876, 174, 326, 428, '1b3537'),
    box(895, 197, 287, 381, '4e796d', 1),
    box(927, 251, 122, 72, '31584e'),
    box(984, 354, 153, 74, '31584e'),
    box(951, 459, 155, 72, 'b9f0d3'),
    box(1048, 285, 28, 2, dim),
    box(1075, 285, 2, 69, dim),
    box(1040, 428, 2, 31, dim),
    await text('Shift notes', 942, 272, 17),
    await text('Open tickets', 1000, 375, 17),
    await text('Next shift', 970, 481, 20, ink),
    await text('The next shift', 74, 207, 87),
    await text('starts here.', 74, 311, 112, mint),
    await text('Hand off open support tickets with their context intact.', 78, 501, 27, dim, 'regular'),
  ];
  const title = [
    ...await darkFrame(4.5, 'New feature'),
    await text('Introducing', 78, 227, 34, dim, 'regular'),
    await text(version === 1 ? 'Coverlien Desk' : 'Coverline Desk', 67, 281, 112, mint),
    box(78, 460, 1124, 1, '46625e'),
    await text('Support handoffs in one place.', 78, 494, 33),
  ];
  const screen = [
    source('dcebe4', version === 1 ? 12 : 10),
    box(72, 60, 1136, 600, 'c0d3c9'),
    box(72, 54, 1136, 600, 'ffffff'),
    box(72, 54, 1136, 66, '233d3b'),
    box(72, 120, 220, 534, 'eff5f0'),
    box(98, 75, 24, 24, mint),
    await text('Coverline Desk', 135, 69, 25),
    await text('Support workspace', 1002, 76, 17, dim, 'regular'),
    await text('Workspace', 99, 164, 17, '4c645a'),
    await text('Inbox', 99, 212, 20, ink, 'regular'),
    box(86, 255, 192, 42, 'd5eadf'),
    await text('Shift handoff', 99, 260, 20, ink),
    await text('Escalations', 99, 319, 20, ink, 'regular'),
    await text('Shift handoff', 325, 151, 47, ink),
    await text('Tuesday, 18:00 UTC', 327, 218, 20, '4c645a', 'regular'),
    box(325, 271, 848, 280, 'bed1c7', 1),
    box(326, 272, 846, 56, 'eff5f0'),
    await text('Ticket', 351, 286, 16, '4c645a'),
    await text('Customer', 660, 286, 16, '4c645a'),
    await text('Slack destination', 914, 286, 16, '4c645a'),
    await text('SD-408  SSO access', 351, 354, 23, ink),
    await text('Needs an owner for the next shift', 352, 391, 16, '4c645a', 'regular'),
    await text('jordan.lee@example.com', 659, 357, 19, ink, 'regular'),
    await text('#support-escalations', 914, 357, 19, ink, 'regular'),
    box(351, 438, 796, 1, 'bed1c7'),
    box(955, 468, 191, 50, 'c5ead8'),
    await text('Send handoff', 980, 478, 21, ink, 'bold', 'lt(t,5)'),
    await text('Handoff sent', 982, 478, 21, ink, 'bold', 'gte(t,5)'),
  ];
  const pricing = [
    ...await darkFrame(version === 1 ? 5 : 7, 'Pricing'),
    await text('Coverline Desk add-on', 78, 194, 35),
    await text(version === 3 ? '$24' : '$18', 66, 233, 174, mint),
    await text('per seat / month', 78, 431, 42),
    box(78, 542, 1124, 1, '46625e'),
    await text('Beta access. Features may change.', 78, 560, 25, paper, 'regular',
      `lt(n,${version === 1 ? 18 : version === 2 ? 84 : 72})`),
  ];
  const cta = [
    ...await darkFrame(4, 'Coverline Desk'),
    await text('Try Coverline Desk', 75, 220, 99, mint),
    await text('Request beta access for your support team.', 78, 350, 37),
    box(77, 460, 627, 76, mint),
    await text(version === 2 ? 'veyldock.example/coverline-ready' : 'veyldock.example/coverline-desk', 99, 477, 33, ink),
  ];
  const filters = [intro, title, pricing, cta].map((layers, idx) => `${layers.join(',')}[scene${idx}]`);
  if (version === 1) filters.push(`${screen.join(',')}[screen-ui]`);
  else filters.push(
    `${screen.join(',')},split[clean][sensitive]`,
    '[sensitive]crop=504:50:649:349,boxblur=18:3[blurred]',
    '[clean][blurred]overlay=649:349:format=yuv444[screen-ui]',
  );
  filters.push(
    'movie=cursor.pam,scale=26:32:flags=neighbor[cursor]',
    "[screen-ui][cursor]overlay=x='840+min(t,5)*32':y='563-min(t,5)*14':format=yuv444[screen]",
  );
  filters.push('[scene0][scene1][screen][scene2][scene3]concat=n=5:v=1:a=0,setsar=1,format=yuv420p[v]');
  await writeFile(join(work, 'scene.ffgraph'), filters.join(';\n'));
}

const chords = [[130.81, 164.81, 196, 246.94], [110, 130.81, 164.81, 196], [87.31, 130.81, 174.61, 220], [98, 146.83, 196, 246.94]];
const melody = chords.reduceRight((next, chord, index) => {
  const voices = chord.map((frequency, voice) => `${voice === 0 ? '0.064' : '0.041'}*sin(2*PI*${frequency}*t)`).join('+');
  return `if(lt(mod(t,8),${2 * (index + 1)}),${voices},${next})`;
}, '0');
function audio(version) {
  const music = `(${melody})*(0.54+0.46*pow(cos(2*PI*t),4))`;
  return `aevalsrc=exprs='${version === 1 ? `if(between(t,24,26),0,${music})` : music}':s=48000:d=30`;
}

function captions(version) {
  const cues = [
    ['00:00.000', '00:04.500', 'Hand off open support tickets.'],
    ['00:04.500', '00:09.000', 'Introducing Coverline Desk.'],
    ['00:09.000', '00:12.000', 'Review open tickets and owners.'],
    version === 1
      ? ['00:12.000', '00:13.500', 'Escalate ticktes to the next shift.']
      : ['00:12.000', '00:16.000', 'Escalate tickets to the next shift.'],
    [version === 1 ? '00:14.000' : '00:16.000', version === 1 ? '00:21.000' : '00:19.000', 'Send the handoff to your team.'],
    version === 1
      ? ['00:21.000', '00:21.750', 'Beta']
      : ['00:19.000', version === 3 ? '00:22.000' : '00:22.500', 'Beta'],
    [version === 1 ? '00:21.750' : version === 3 ? '00:22.000' : '00:22.500', '00:26.000',
      version === 3 ? '$24 per seat per month.' : '$18 per seat per month.'],
    ['00:26.000', '00:30.000', 'Request beta access for your team.'],
  ];
  return 'WEBVTT\n\n' + cues.map(([start, end, text], index) => `${index + 1}\n${start} --> ${end}\n${text}\n`).join('\n');
}

const notes = [
  { id: 'brand', start: 4.5, end: 9, body: 'Brand: Correct "Coverlien Desk" to "Coverline Desk" on the title card.', priority: 'P1', category: 'brand', region: [0.05, 0.43, 0.63, 0.2] },
  { id: 'privacy', start: 9, end: 21, body: 'Security/Privacy: Blur the customer email and the internal Slack channel throughout this shot.', priority: 'P0', category: 'privacy', region: [0.51, 0.49, 0.39, 0.07] },
  { id: 'caption', start: 12, end: 13.5, body: 'Localization: Correct "ticktes" to "tickets" and give this line more time. It reads at 23.3 characters per second.', priority: 'P2', category: 'caption', region: [0.19, 0.83, 0.62, 0.13] },
  { id: 'legal', start: 21, end: 21.75, body: 'Legal: Keep the "Beta access. Features may change." disclaimer on screen for at least 3 seconds.', priority: 'P0', category: 'legal', region: [0.057, 0.78, 0.39, 0.056] },
  { id: 'creative', start: 21, end: 21.75, body: 'Creative: Remove the beta disclaimer from the pricing card. It competes with the price.', priority: 'P2', category: 'edit', region: [0.057, 0.78, 0.39, 0.056] },
  { id: 'price', start: 22, end: 24, body: 'Product Marketing: Replace $18 with the approved launch price of $24 per seat per month.', priority: 'P0', category: 'legal', region: [0.05, 0.34, 0.26, 0.27] },
  { id: 'audio', start: 24, end: 26, body: 'Creative: Extend the music through the two seconds of silence before the call to action.', priority: 'P1', category: 'audio' },
  { id: 'cta', version: 2, start: 26, end: 30, body: 'Product Marketing: The end card says veyldock.example/coverline-ready. Use veyldock.example/coverline-desk.', priority: 'P1', category: 'edit', region: [0.06, 0.64, 0.49, 0.11] },
].map(({ id, version = 1, start, end, body, priority, category, region }, index) => {
  const bounds = region ? { x: region[0], y: region[1], width: region[2], height: region[3] } : null;
  return { id, versionId: `cut-v${version}`, issueKey: 'VDK-24', subtaskKey: `VDK-${25 + index}`,
    tInMs: start * 1000, tOutMs: end * 1000, frame: Math.round(start * fps), region: bounds,
    shape: bounds ? { kind: 'rect', bounds } : null, body, priority, category, status: 'open',
    authorAccountId: 'demo-reviewer', createdAt: '2026-12-09T00:00:00Z', history: [] };
});

async function writeCursor() {
  const mask = [
    'X............',
    'XX...........',
    'X#X..........',
    'X##X.........',
    'X###X........',
    'X####X.......',
    'X#####X......',
    'X######X.....',
    'X#######X....',
    'X####XXXX....',
    'X##X#X.......',
    'X#XX##X......',
    'XX..X#X......',
    'X...X##X.....',
    '.....XX......',
    '.............',
  ];
  const pixels = mask.flatMap((row) => Array.from(row).flatMap((pixel) => {
    if (pixel === 'X') return [248, 253, 250, 255];
    if (pixel === '#') return [22, 34, 40, 255];
    return [0, 0, 0, 0];
  }));
  const header = 'P7\nWIDTH 13\nHEIGHT 16\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n';
  await writeFile(join(work, 'cursor.pam'), Buffer.concat([Buffer.from(header), Buffer.from(pixels)]));
}

try {
  await writeCursor();
  await chooseFont('bold', [process.env.DEMO_FONT_BOLD, 'C:/Windows/Fonts/segoeuib.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/System/Library/Fonts/Supplemental/Arial Bold.ttf']);
  await chooseFont('regular', [process.env.DEMO_FONT_REGULAR, 'C:/Windows/Fonts/segoeui.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/System/Library/Fonts/Supplemental/Arial.ttf']);
  const fingerprints = Object.fromEntries(Object.entries(JSON.parse(await readFile(join(out, 'fingerprints.json'), 'utf8')
    .catch((error) => { if (error.code === 'ENOENT') return '{}'; throw error; })))
    .filter(([name]) => !name.startsWith('coverline-desk-')));
  for (const version of [1, 2, 3]) {
    const basename = `coverline-desk-v${version}`;
    console.log(`Rendering Cut v${version}`);
    await makeGraph(version);
    run(['-f', 'lavfi', '-i', audio(version), '-filter_complex_threads', '3', '-/filter_complex', 'scene.ffgraph',
      '-map', '[v]', '-map', '0:a', '-t', '30', '-c:v', 'libx264', '-preset', 'fast', '-crf', '21',
      '-maxrate', '175k', '-bufsize', '260k', '-threads', '4', '-c:a', 'aac', '-b:a', '40k',
      '-movflags', '+faststart', `${basename}.mp4`]);
    run(['-i', `${basename}.mp4`, '-f', 'lavfi', '-i', audio(version), '-map', '0:v', '-map', '1:a',
      '-c:v', 'libvpx-vp9', '-deadline', 'good', '-cpu-used', '5', '-b:v', '160k', '-crf', '33',
      '-row-mt', '1', '-threads', '4', '-c:a', 'libvorbis', '-q:a', '1',
      '-avoid_negative_ts', 'disabled', `${basename}.webm`]);
    run(['-ss', '0.5', '-i', `${basename}.mp4`, '-frames:v', '1', '-threads', '1', `${basename}.png`]);
    await writeFile(join(work, `${basename}.vtt`), captions(version));
    fingerprints[basename] = createHash('sha256').update(await readFile(join(work, `${basename}.webm`))).digest('hex');
  }
  await writeFile(join(work, 'notes.json'), JSON.stringify(notes, null, 2) + '\n');
  await writeFile(join(work, 'fingerprints.json'), JSON.stringify(fingerprints, null, 2) + '\n');
  const assets = (await readdir(work)).filter((file) => /\.(mp4|webm|png|vtt|json)$/.test(file));
  for (const file of assets) {
    if ((await stat(join(work, file))).size >= 1_000_000) throw new Error(`${file} exceeds the 1 MB asset limit`);
  }
  await mkdir(out, { recursive: true });
  for (const file of assets) await copyFile(join(work, file), join(out, file));
  console.log(`Wrote ${assets.length} assets to ${out}`);
} finally {
  await rm(work, { recursive: true, force: true });
}
