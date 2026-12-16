// Curated cel-shaded studio vector asset bank for The Tony Lab (Inside-Out V4).
// Every asset is drawn centered at (0, 0) within ~[-180..180] local bounds with #1A1A1E ink outlines,
// 2-tone cel shading, and optional subtle animation via `opts.t`.
import { ctx, C, TAU, rr, circle, ell, line, linGrad, radGrad, glow } from './lib.js';

const ASSETS = {
  diver(opt = {}) {
    const t = opt.t || 0;
    rr(-110, -28, 120, 44, 18); ctx.fillStyle = '#FFD43B'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    rr(-96, -24, 90, 12, 6); ctx.fillStyle = '#FFF3BF'; ctx.fill();
    ctx.beginPath(); ctx.ellipse(0, 12, 105, 36, -0.08, 0, TAU);
    ctx.fillStyle = '#1E2D42'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    // Flippers with subtle kick
    const kick = Math.sin(t * 6) * 8;
    ctx.beginPath(); ctx.moveTo(-98, 20); ctx.lineTo(-175, 4 + kick); ctx.lineTo(-165, 44 + kick); ctx.closePath();
    ctx.fillStyle = C.cyan; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
    // Helmet + glowing cyan visor
    circle(105, -8, 42, '#2B3E56'); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    rr(98, -28, 44, 30, 12); ctx.fillStyle = C.cyan; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
    circle(130, -18, 6, C.white);
    if (opt.bubbles !== false) {
      for (const [i, [bx, by, r]] of [[148, -48, 8], [164, -76, 11], [150, -108, 7]].entries()) {
        const rise = ((t * 28 + i * 12) % 36);
        ctx.beginPath(); ctx.arc(bx + Math.sin(t * 3 + i) * 4, by - rise, r, 0, TAU);
        ctx.strokeStyle = '#B4F3FF'; ctx.lineWidth = 4; ctx.stroke();
      }
    }
  },

  submarine(opt = {}) {
    const t = opt.t || 0;
    rr(-42, -96, 84, 52, 14); ctx.fillStyle = '#E09F1F'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    line([[0, -96], [0, -132], [26, -132]], C.ink, 8);
    // Searchlight cone
    ctx.save();
    const lg = linGrad(150, 0, 290, 0, [[0, 'rgba(180,243,255,0.45)'], [1, 'rgba(180,243,255,0)']]);
    ctx.fillStyle = lg;
    ctx.beginPath(); ctx.moveTo(145, -14); ctx.lineTo(290, -70); ctx.lineTo(290, 70); ctx.lineTo(145, 14); ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.beginPath(); ctx.ellipse(0, 0, 155, 62, 0, 0, TAU);
    ctx.fillStyle = C.yellow; ctx.fill();
    ctx.save(); ctx.clip();
    ctx.fillStyle = '#D99316'; ctx.fillRect(-165, 16, 330, 56);
    ell(-30, -36, 95, 16, '#FFF3BF');
    ctx.restore();
    ctx.beginPath(); ctx.ellipse(0, 0, 155, 62, 0, 0, TAU); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    // Spinning propeller
    const ps = 0.65 + 0.35 * Math.sin(t * 20);
    rr(-174, -28 * ps, 22, 56 * ps, 8); ctx.fillStyle = C.red; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
    for (const px of [-55, 5, 65]) {
      circle(px, -4, 22, C.navy); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
      circle(px - 6, -10, 6, C.cyan);
    }
  },

  shark() {
    ctx.beginPath();
    ctx.moveTo(-160, 0); ctx.lineTo(-195, -54); ctx.lineTo(-175, 0); ctx.lineTo(-195, 48); ctx.closePath();
    ctx.fillStyle = '#4B647D'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-32, -38); ctx.quadraticCurveTo(-8, -120, 26, -42); ctx.closePath();
    ctx.fillStyle = '#4B647D'; ctx.fill(); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-165, 0); ctx.quadraticCurveTo(-20, -68, 165, 4); ctx.quadraticCurveTo(20, 60, -165, 0);
    ctx.fillStyle = '#5C7996'; ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-90, 22); ctx.quadraticCurveTo(30, 56, 155, 6); ctx.quadraticCurveTo(30, 26, -90, 22);
    ctx.fillStyle = '#E6EEF5'; ctx.fill();
    circle(108, -10, 8, C.ink); circle(110, -12, 3, C.white);
    for (const gx of [42, 56, 70]) line([[gx, -6], [gx - 4, 20]], C.ink, 4);
  },

  lanternfish(opt = {}) {
    const t = opt.t || 0;
    // Bioluminescent angler/lanternfish with glowing esca lure
    ctx.beginPath(); ctx.moveTo(-140, 0); ctx.lineTo(-178, -42); ctx.lineTo(-165, 0); ctx.lineTo(-178, 42); ctx.closePath();
    ctx.fillStyle = '#1E3352'; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.beginPath(); ctx.ellipse(0, 0, 128, 72, 0, 0, TAU);
    ctx.fillStyle = '#253D63'; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    // Photophore glow dots along belly
    for (let i = -70; i <= 55; i += 25) {
      glow(C.cyan, 10, () => circle(i, 36, 5.5, C.cyan));
    }
    // Glowing eye + jaws + needle teeth
    circle(64, -18, 18, C.cyan); circle(68, -18, 7, C.ink); circle(71, -22, 3, C.white);
    ctx.beginPath(); ctx.moveTo(46, 22); ctx.lineTo(122, 16); ctx.lineTo(114, 40); ctx.closePath();
    ctx.fillStyle = '#0D1520'; ctx.fill();
    for (let tx = 58; tx <= 112; tx += 13) {
      ctx.beginPath(); ctx.moveTo(tx, 20); ctx.lineTo(tx + 4, 34); ctx.lineTo(tx + 8, 20); ctx.closePath();
      ctx.fillStyle = C.white; ctx.fill();
    }
    // Illicium lure stalk & pulsing cyan bulb
    ctx.beginPath(); ctx.moveTo(56, -54); ctx.quadraticCurveTo(106, -138, 152, -74);
    ctx.strokeStyle = C.ink; ctx.lineWidth = 8; ctx.stroke();
    ctx.strokeStyle = '#6A8CAF'; ctx.lineWidth = 4; ctx.stroke();
    const pulse = 1 + 0.16 * Math.sin(t * 7);
    glow(C.cyan, 24, () => circle(152, -70, 18 * pulse, '#8DF0FF'));
    circle(152, -70, 9 * pulse, C.white);
  },

  whale() {
    // Sleek cel-shaded deep-ocean blue whale
    ctx.beginPath(); ctx.moveTo(-148, 8); ctx.lineTo(-190, -34); ctx.lineTo(-175, 10); ctx.lineTo(-190, 44); ctx.closePath();
    ctx.fillStyle = '#244A73'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-155, 8); ctx.bezierCurveTo(-110, -78, 75, -88, 162, -6);
    ctx.bezierCurveTo(175, 28, 110, 66, -155, 22); ctx.closePath();
    ctx.fillStyle = '#2F6194'; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-60, 26); ctx.quadraticCurveTo(75, 64, 154, 14); ctx.quadraticCurveTo(60, 22, -60, 26);
    ctx.fillStyle = '#B8D4EA'; ctx.fill();
    for (const gx of [10, 38, 66]) line([[gx, 28], [gx + 40, 26]], '#6B8FB5', 3);
    circle(112, -10, 7, C.ink); circle(114, -12, 2.5, C.white);
  },

  jellyfish(opt = {}) {
    const t = opt.t || 0;
    for (const [i, ox] of [-58, -28, 0, 28, 58].entries()) {
      const sw = Math.sin(t * 4 + i * 1.1) * 18;
      ctx.beginPath(); ctx.moveTo(ox, -10);
      ctx.quadraticCurveTo(ox + sw, 68, ox - sw * 0.7, 148);
      ctx.strokeStyle = i % 2 ? C.cyan : C.pinkLight; ctx.lineWidth = 9; ctx.lineCap = 'round'; ctx.stroke();
    }
    glow(C.cyan, 18, () => {
      ctx.beginPath(); ctx.arc(0, -14, 96, Math.PI, 0);
      ctx.quadraticCurveTo(96, 18, 0, 10); ctx.quadraticCurveTo(-96, 18, -96, -14); ctx.closePath();
      ctx.fillStyle = '#4FD1E8'; ctx.fill();
    });
    ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    ell(-34, -56, 30, 14, 'rgba(255,255,255,0.55)', -0.45);
  },

  squid() {
    for (const [ox, tx] of [[-24, -58], [-8, -18], [8, 18], [24, 58]]) {
      ctx.beginPath(); ctx.moveTo(ox, 20); ctx.quadraticCurveTo(tx * 1.1, 88, tx, 152);
      ctx.strokeStyle = C.pinkDark; ctx.lineWidth = 14; ctx.lineCap = 'round'; ctx.stroke();
      ctx.strokeStyle = C.pink; ctx.lineWidth = 8; ctx.stroke();
    }
    ctx.beginPath(); ctx.moveTo(0, -155); ctx.lineTo(-68, -76); ctx.lineTo(68, -76); ctx.closePath();
    ctx.fillStyle = C.pink; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.beginPath(); ctx.ellipse(0, -40, 56, 86, 0, 0, TAU);
    ctx.fillStyle = C.pink; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    circle(-20, 4, 14, C.white); circle(-20, 4, 6, C.ink);
    circle(20, 4, 14, C.white); circle(20, 4, 6, C.ink);
  },

  krill(opt = {}) {
    const t = opt.t || 0;
    // Detailed miniature crustacean / bioluminescent krill
    for (let i = 0; i < 5; i++) {
      const lx = -36 + i * 22, kick = Math.sin(t * 14 + i) * 6;
      line([[lx, 18], [lx - 14, 52 + kick]], '#FF9E64', 5);
    }
    ctx.beginPath(); ctx.moveTo(-125, 18); ctx.quadraticCurveTo(-40, -56, 118, -12);
    ctx.quadraticCurveTo(35, 36, -125, 18); ctx.closePath();
    ctx.fillStyle = '#FF7B54'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    for (const sx of [-55, -20, 15, 50]) line([[sx, -24], [sx - 6, 16]], C.ink, 3.5);
    line([[112, -16], [168, -48]], '#FFB26B', 4);
    line([[112, -8], [164, 12]], '#FFB26B', 4);
    circle(92, -14, 8, C.ink); circle(94, -16, 2.5, C.white);
  },

  tick() {
    ctx.strokeStyle = C.ink; ctx.lineWidth = 8; ctx.lineCap = 'round';
    for (const sd of [-1, 1]) {
      for (const [y0, y1, x1] of [[-46, -92, 95], [-16, -34, 118], [16, 26, 116], [46, 86, 92]]) {
        line([[sd * 44, y0], [sd * (x1 * 0.72), y0 + (y1 - y0) * 0.4], [sd * x1, y1]], '#4A2511', 9);
      }
    }
    rr(-16, -118, 32, 42, 8); ctx.fillStyle = '#3B1C0C'; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.beginPath(); ctx.ellipse(0, 10, 68, 92, 0, 0, TAU);
    ctx.fillStyle = '#8C3B22'; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.beginPath(); ctx.ellipse(0, -34, 42, 34, 0, 0, TAU); ctx.fillStyle = '#4A1F12'; ctx.fill(); ctx.stroke();
    circle(0, -16, 11, C.white);
  },

  virus() {
    for (let i = 0; i < 12; i++) {
      const a = (i * TAU) / 12;
      const x1 = Math.cos(a) * 86, y1 = Math.sin(a) * 86;
      const x2 = Math.cos(a) * 134, y2 = Math.sin(a) * 134;
      line([[x1, y1], [x2, y2]], C.ink, 14);
      line([[x1, y1], [x2, y2]], C.red, 8);
      circle(x2, y2, 16, C.yellow); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
    }
    circle(0, 0, 92, C.red); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    circle(-26, -24, 22, C.pink); circle(30, 18, 16, C.pinkDark); circle(-14, 34, 12, C.pinkDark);
  },

  bacteria() {
    ctx.beginPath(); ctx.moveTo(-90, 0); ctx.bezierCurveTo(-150, -30, -135, 40, -180, 12);
    ctx.strokeStyle = '#6CE08A'; ctx.lineWidth = 9; ctx.lineCap = 'round'; ctx.stroke();
    rr(-96, -54, 192, 108, 54); ctx.fillStyle = '#3FB968'; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    ell(-24, -18, 42, 16, '#8FF0A8', -0.1);
    circle(36, 12, 16, '#1E703B'); circle(-44, 18, 12, '#1E703B');
  },

  redBloodCell() {
    ctx.beginPath(); ctx.ellipse(0, 0, 132, 92, -0.15, 0, TAU);
    ctx.fillStyle = '#D62839'; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.beginPath(); ctx.ellipse(0, 4, 74, 44, -0.15, 0, TAU);
    ctx.fillStyle = '#8E1624'; ctx.fill();
    ell(-46, -42, 34, 12, '#FF7585', -0.35);
  },

  whiteBloodCell() {
    ctx.beginPath();
    for (let i = 0; i < 16; i++) {
      const a = (i * TAU) / 16, r = 112 + (i % 2 ? 16 : -10);
      const x = Math.cos(a) * r, y = Math.sin(a) * r;
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = '#E8F4FA'; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    circle(-20, -8, 34, '#6E8FD6'); circle(26, 14, 28, '#6E8FD6');
    ell(-36, -46, 22, 10, C.white, -0.4);
  },

  rocket(opt = {}) {
    const t = opt.t || 0;
    const flk = 1 + 0.16 * Math.sin(t * 28);
    ctx.beginPath(); ctx.moveTo(-24, 96); ctx.lineTo(0, 175 * flk); ctx.lineTo(24, 96); ctx.closePath();
    ctx.fillStyle = C.yellow; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
    for (const sd of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(sd * 44, 36); ctx.lineTo(sd * 96, 108); ctx.lineTo(sd * 44, 96); ctx.closePath();
      ctx.fillStyle = C.red; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    }
    ctx.beginPath(); ctx.moveTo(0, -145); ctx.quadraticCurveTo(64, -40, 48, 100);
    ctx.lineTo(-48, 100); ctx.quadraticCurveTo(-64, -40, 0, -145); ctx.closePath();
    ctx.fillStyle = C.white; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, -145); ctx.quadraticCurveTo(32, -96, 36, -68); ctx.lineTo(-36, -68); ctx.quadraticCurveTo(-32, -96, 0, -145);
    ctx.fillStyle = C.red; ctx.fill(); ctx.stroke();
    circle(0, -8, 28, C.cyan); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    circle(-8, -16, 8, C.white);
  },

  spacecraft() {
    // Sleek futuristic orbital crew capsule / probe
    for (const sd of [-1, 1]) {
      rr(sd < 0 ? -175 : 75, -36, 100, 72, 8); ctx.fillStyle = '#1E5B94'; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
    }
    ctx.beginPath(); ctx.moveTo(-42, -110); ctx.lineTo(42, -110); ctx.lineTo(74, 44); ctx.lineTo(-74, 44); ctx.closePath();
    ctx.fillStyle = '#E6EEF5'; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    rr(-66, 44, 132, 44, 10); ctx.fillStyle = '#2B3E56'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    circle(0, -32, 26, C.cyan); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
  },

  astronaut() {
    // Cel-shaded spacesuit host/astronaut bust & suit
    rr(-74, -30, 148, 155, 36); ctx.fillStyle = '#EEF3F8'; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    rr(-34, 14, 68, 48, 10); ctx.fillStyle = '#273547'; ctx.fill(); ctx.lineWidth = 4; ctx.strokeStyle = C.ink; ctx.stroke();
    circle(-12, 38, 8, C.cyan); circle(12, 38, 8, C.red);
    circle(0, -74, 72, '#EEF3F8'); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.beginPath(); ctx.ellipse(0, -72, 52, 40, 0, 0, TAU);
    ctx.fillStyle = '#F5B041'; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
    ell(-18, -86, 16, 8, 'rgba(255,255,255,0.65)', -0.4);
  },

  comet(opt = {}) {
    const t = opt.t || 0;
    const lg = linGrad(-160, -90, 90, 70, [[0, 'rgba(79,209,232,0)'], [1, 'rgba(79,209,232,0.85)']]);
    ctx.beginPath(); ctx.moveTo(-165, -95); ctx.lineTo(105, 18); ctx.lineTo(50, 82); ctx.closePath();
    ctx.fillStyle = lg; ctx.fill();
    glow(C.cyan, 18 + Math.sin(t * 9) * 5, () => circle(72, 46, 54, '#8FA6C2'));
    ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    circle(56, 36, 14, '#5A708D'); circle(88, 60, 10, '#5A708D');
  },

  diamond() {
    // Multi-faceted brilliant cut crystal diamond with sparkle
    ctx.beginPath(); ctx.moveTo(-90, -52); ctx.lineTo(90, -52); ctx.lineTo(138, -2); ctx.lineTo(0, 128); ctx.lineTo(-138, -2); ctx.closePath();
    ctx.fillStyle = '#7FE5F8'; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-90, -52); ctx.lineTo(0, -2); ctx.lineTo(90, -52); ctx.closePath(); ctx.fillStyle = '#D4FAFF'; ctx.fill();
    ctx.beginPath(); ctx.moveTo(-138, -2); ctx.lineTo(0, -2); ctx.lineTo(0, 128); ctx.closePath(); ctx.fillStyle = '#38B2D6'; ctx.fill();
    line([[-138, -2], [138, -2]], C.ink, 4.5);
    line([[-90, -52], [-46, -2], [0, 128], [46, -2], [90, -52]], C.ink, 4);
  },

  anvil() {
    // Heavy steel hydraulic press / blacksmith anvil
    rr(-105, 68, 210, 44, 10); ctx.fillStyle = '#2C3748'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    rr(-62, -16, 124, 90, 8); ctx.fillStyle = '#3E4C63'; ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-165, -56); ctx.lineTo(120, -56); ctx.lineTo(120, -8); ctx.lineTo(-105, -8); ctx.quadraticCurveTo(-150, -14, -165, -56); ctx.closePath();
    ctx.fillStyle = '#586A85'; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    line([[-95, -42], [104, -42]], '#94A9C4', 6);
  },

  prism() {
    // Optical glass prism splitting white beam into cyan/yellow/red spectrum
    line([[-170, -10], [-20, -10]], C.white, 10);
    line([[20, -12], [170, -52]], C.cyan, 8);
    line([[26, 2], [170, 2]], C.yellow, 8);
    line([[20, 16], [170, 56]], C.red, 8);
    ctx.beginPath(); ctx.moveTo(0, -110); ctx.lineTo(106, 84); ctx.lineTo(-106, 84); ctx.closePath();
    ctx.fillStyle = 'rgba(180,243,255,0.42)'; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.cyan; ctx.stroke();
  },

  magnet() {
    ctx.lineCap = 'butt';
    ctx.beginPath(); ctx.arc(0, 8, 88, Math.PI, 0); ctx.strokeStyle = C.ink; ctx.lineWidth = 54; ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 8, 88, Math.PI, 0); ctx.strokeStyle = C.red; ctx.lineWidth = 42; ctx.stroke();
    for (const sd of [-1, 1]) {
      rr(sd * 88 - 22, 8, 44, 86, 6); ctx.fillStyle = C.red; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
      rr(sd * 88 - 22, 60, 44, 34, 6); ctx.fillStyle = '#DCE4EE'; ctx.fill(); ctx.stroke();
    }
  },

  microscope() {
    rr(-104, 88, 208, 36, 12); ctx.fillStyle = '#2A3B52'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.beginPath(); ctx.arc(28, 12, 82, -1.2, 1.4); ctx.strokeStyle = '#4B647D'; ctx.lineWidth = 22; ctx.lineCap = 'round'; ctx.stroke();
    ctx.save(); ctx.translate(-22, -40); ctx.rotate(-0.35);
    rr(-24, -84, 48, 124, 10); ctx.fillStyle = C.white; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    rr(-16, 40, 32, 24, 4); ctx.fillStyle = C.cyan; ctx.fill(); ctx.stroke();
    ctx.restore();
    rr(-94, 42, 118, 16, 6); ctx.fillStyle = '#141C28'; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
  },

  beaker(opt = {}) {
    const t = opt.t || 0;
    ctx.beginPath(); ctx.moveTo(-42, -120); ctx.lineTo(42, -120); ctx.lineTo(106, 98); ctx.quadraticCurveTo(114, 124, 84, 124);
    ctx.lineTo(-84, 124); ctx.quadraticCurveTo(-114, 124, -106, 98); ctx.closePath();
    ctx.fillStyle = 'rgba(180,243,255,0.22)'; ctx.fill();
    ctx.save(); ctx.clip();
    ctx.fillStyle = C.cyan; ctx.fillRect(-120, 12, 240, 120);
    for (let i = 0; i < 4; i++) circle(-40 + i * 26, 70 - ((t * 45 + i * 25) % 60), 8, '#D4FAFF');
    ctx.restore();
    ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    rr(-54, -134, 108, 18, 8); ctx.fillStyle = '#D6E4F0'; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
  },

  airplane() {
    ctx.beginPath(); ctx.moveTo(-18, -30); ctx.lineTo(-165, 36); ctx.lineTo(-165, 64); ctx.lineTo(-18, 26); ctx.closePath();
    ctx.fillStyle = '#CBD6E2'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(18, -30); ctx.lineTo(165, 36); ctx.lineTo(165, 64); ctx.lineTo(18, 26); ctx.closePath();
    ctx.fillStyle = '#CBD6E2'; ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-12, 86); ctx.lineTo(-64, 128); ctx.lineTo(-64, 144); ctx.lineTo(-12, 122); ctx.closePath();
    ctx.fillStyle = '#A8B9CC'; ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(12, 86); ctx.lineTo(64, 128); ctx.lineTo(64, 144); ctx.lineTo(12, 122); ctx.closePath();
    ctx.fillStyle = '#A8B9CC'; ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(0, 0, 26, 145, 0, 0, TAU);
    ctx.fillStyle = C.white; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    rr(-16, -110, 32, 18, 8); ctx.fillStyle = C.navy; ctx.fill();
  },

  car() {
    ctx.beginPath(); ctx.moveTo(-124, 18); ctx.lineTo(-96, -48); ctx.lineTo(48, -48); ctx.lineTo(94, 4); ctx.lineTo(148, 18);
    ctx.lineTo(148, 64); ctx.lineTo(-144, 64); ctx.lineTo(-144, 24); ctx.closePath();
    ctx.fillStyle = C.red; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-82, -36); ctx.lineTo(38, -36); ctx.lineTo(74, 4); ctx.lineTo(-82, 4); ctx.closePath();
    ctx.fillStyle = C.cyan; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
    for (const wx of [-84, 86]) { circle(wx, 66, 34, C.ink); circle(wx, 66, 16, '#B8C4D4'); }
  },

  clock() {
    circle(0, 0, 126, '#273547'); ctx.lineWidth = 8; ctx.strokeStyle = C.ink; ctx.stroke();
    circle(0, 0, 102, C.white); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
    for (let i = 0; i < 12; i++) {
      const a = (i * TAU) / 12;
      line([[Math.cos(a) * 82, Math.sin(a) * 82], [Math.cos(a) * 94, Math.sin(a) * 94]], C.ink, 5);
    }
    line([[0, 0], [0, -64]], C.ink, 9);
    line([[0, 0], [48, 18]], C.red, 7);
    circle(0, 0, 11, C.ink);
  },

  hourglass() {
    for (const py of [-114, 96]) { rr(-86, py, 172, 22, 8); ctx.fillStyle = '#C8734A'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(-68, -92); ctx.lineTo(68, -92); ctx.lineTo(14, 0); ctx.lineTo(68, 96); ctx.lineTo(-68, 96); ctx.lineTo(-14, 0); ctx.closePath();
    ctx.fillStyle = 'rgba(180,243,255,0.28)'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-48, 92); ctx.lineTo(0, 38); ctx.lineTo(48, 92); ctx.closePath(); ctx.fillStyle = C.yellow; ctx.fill();
    ctx.beginPath(); ctx.moveTo(-44, -76); ctx.lineTo(44, -76); ctx.lineTo(0, -18); ctx.closePath(); ctx.fillStyle = C.yellow; ctx.fill();
  },

  volcano() {
    ctx.beginPath(); ctx.moveTo(-36, -42); ctx.quadraticCurveTo(0, -175, 36, -42); ctx.closePath();
    ctx.fillStyle = '#FF6B1A'; ctx.fill();
    circle(0, -125, 38, C.yellow); circle(-28, -108, 24, '#FF6B1A'); circle(28, -108, 24, '#FF6B1A');
    ctx.beginPath(); ctx.moveTo(-160, 125); ctx.lineTo(-42, -46); ctx.lineTo(42, -46); ctx.lineTo(160, 125); ctx.closePath();
    ctx.fillStyle = '#52443D'; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-20, -46); ctx.quadraticCurveTo(-8, 24, -46, 86); ctx.quadraticCurveTo(0, 34, 24, -46);
    ctx.fillStyle = '#FF5400'; ctx.fill();
  },

  iceberg() {
    ctx.beginPath(); ctx.moveTo(-76, -12); ctx.lineTo(-28, -124); ctx.lineTo(36, -86); ctx.lineTo(78, -12); ctx.closePath();
    ctx.fillStyle = '#E8F7FF'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-76, -12); ctx.lineTo(-132, 48); ctx.lineTo(-42, 152); ctx.lineTo(66, 134); ctx.lineTo(126, 44); ctx.lineTo(78, -12); ctx.closePath();
    ctx.fillStyle = '#3DA7D6'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
  },

  tornado(opt = {}) {
    const t = opt.t || 0;
    for (let i = 0; i < 6; i++) {
      const y = -98 + i * 38, w = 134 - i * 19, sw = Math.sin(t * 7 + i) * 14;
      ell(sw, y, w, 20, i % 2 ? '#6E8199' : '#4E5E73');
      ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
    }
  },

  lightningCloud() {
    circle(-54, -36, 48, '#53647A'); circle(0, -56, 58, '#5E728A'); circle(56, -34, 46, '#53647A');
    rr(-86, -42, 172, 56, 26); ctx.fillStyle = '#5E728A'; ctx.fill();
    ctx.beginPath(); ctx.moveTo(14, 14); ctx.lineTo(-34, 82); ctx.lineTo(4, 82); ctx.lineTo(-14, 154); ctx.lineTo(44, 68); ctx.lineTo(6, 68); ctx.closePath();
    ctx.fillStyle = C.yellow; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
  },

  citySkyline() {
    const bldgs = [[-140, -54, 58, 170, '#2B3E56'], [-74, -126, 64, 242, '#364F6E'], [-2, -88, 56, 204, '#24364B'], [62, -142, 68, 258, '#415F82'], [134, -64, 46, 180, '#2B3E56']];
    for (const [bx, by, bw, bh, col] of bldgs) {
      rr(bx, by, bw, bh, 6); ctx.fillStyle = col; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
      for (let wy = by + 18; wy < by + bh - 24; wy += 24) {
        for (let wx = bx + 12; wx < bx + bw - 16; wx += 20) {
          rr(wx, wy, 10, 12, 2); ctx.fillStyle = (wx + wy) % 3 ? C.yellow : C.cyan; ctx.fill();
        }
      }
    }
  },

  tree() {
    rr(-18, 20, 36, 106, 8); ctx.fillStyle = '#734B32'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    circle(-52, -14, 52, '#4BA65C'); circle(52, -14, 52, '#4BA65C'); circle(0, -64, 64, '#5BAE6A');
    ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.beginPath(); ctx.arc(0, -64, 64, 0, TAU); ctx.stroke();
  },

  mountain() {
    ctx.beginPath(); ctx.moveTo(-165, 110); ctx.lineTo(-22, -118); ctx.lineTo(44, -22); ctx.lineTo(94, -84); ctx.lineTo(165, 110); ctx.closePath();
    ctx.fillStyle = '#4B647D'; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-54, -66); ctx.lineTo(-22, -118); ctx.lineTo(10, -66); ctx.lineTo(-10, -52); ctx.lineTo(-32, -64); ctx.closePath();
    ctx.fillStyle = C.white; ctx.fill();
  },

  neuron() {
    const dend = [[-130, -88], [-145, 0], [-115, 88], [-42, -118], [-42, 118]];
    for (const [dx, dy] of dend) {
      line([[-32, dy * 0.25], [dx, dy]], C.cyan, 10);
      circle(dx, dy, 10, C.yellow);
    }
    line([[42, 0], [165, 0]], C.cyan, 16);
    for (const ax of [74, 112, 148]) { rr(ax - 12, -16, 24, 32, 8); ctx.fillStyle = '#FFD43B'; ctx.fill(); ctx.lineWidth = 4; ctx.strokeStyle = C.ink; ctx.stroke(); }
    circle(0, 0, 56, C.cyan); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    circle(0, 0, 22, C.white);
  },

  tongue() {
    // Detailed anatomical tongue with papillae & median sulcus
    ctx.beginPath();
    ctx.moveTo(-68, -110); ctx.quadraticCurveTo(0, -134, 68, -110);
    ctx.bezierCurveTo(96, -10, 86, 126, 0, 126);
    ctx.bezierCurveTo(-86, 126, -96, -10, -68, -110); ctx.closePath();
    ctx.fillStyle = '#E57A8A'; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    line([[0, -102], [0, 74]], '#C9566E', 7);
    for (const [px, py] of [[-34, -44], [34, -44], [-42, 14], [42, 14], [-22, 62], [22, 62]]) {
      circle(px, py, 7, '#F29AA7');
    }
  },

  eye() {
    ctx.beginPath(); ctx.moveTo(-148, 0); ctx.quadraticCurveTo(0, -96, 148, 0); ctx.quadraticCurveTo(0, 96, -148, 0); ctx.closePath();
    ctx.fillStyle = C.white; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    circle(0, 0, 54, '#4FD1E8'); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
    circle(0, 0, 26, C.ink); circle(-18, -18, 12, C.white);
  },

  ear() {
    ctx.beginPath(); ctx.ellipse(0, 0, 72, 112, 0.15, 0, TAU);
    ctx.fillStyle = C.skin; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.beginPath(); ctx.arc(0, -10, 44, -1.6, 1.9); ctx.strokeStyle = C.ink; ctx.lineWidth = 7; ctx.stroke();
    ctx.beginPath(); ctx.arc(-6, 18, 22, -0.8, 2.2); ctx.strokeStyle = C.skinShade; ctx.lineWidth = 9; ctx.stroke();
  },

  tooth() {
    ctx.beginPath();
    ctx.moveTo(-66, -84); ctx.quadraticCurveTo(-24, -108, 0, -76); ctx.quadraticCurveTo(24, -108, 66, -84);
    ctx.bezierCurveTo(96, -42, 84, 34, 54, 112); ctx.quadraticCurveTo(32, 126, 14, 52);
    ctx.lineTo(-14, 52); ctx.quadraticCurveTo(-32, 126, -54, 112); ctx.bezierCurveTo(-84, 34, -96, -42, -66, -84); ctx.closePath();
    ctx.fillStyle = C.white; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    ell(-36, -42, 16, 26, '#D4FAFF', -0.25);
  },

  syringe() {
    ctx.save(); ctx.rotate(-0.6);
    line([[0, -110], [0, -165]], '#B8C4D4', 6);
    rr(-30, -86, 60, 142, 8); ctx.fillStyle = 'rgba(180,243,255,0.45)'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    rr(-24, -22, 48, 72, 4); ctx.fillStyle = C.cyan; ctx.fill();
    line([[0, 56], [0, 128]], '#8FA3B8', 12);
    rr(-42, 122, 84, 16, 6); ctx.fillStyle = C.ink; ctx.fill();
    ctx.restore();
  },

  pill() {
    ctx.save(); ctx.rotate(-0.45);
    rr(-96, -44, 96, 88, [44, 0, 0, 44]); ctx.fillStyle = C.red; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    rr(0, -44, 96, 88, [0, 44, 44, 0]); ctx.fillStyle = C.white; ctx.fill(); ctx.stroke();
    ell(-36, -18, 28, 8, 'rgba(255,255,255,0.48)');
    ctx.restore();
  },

  shield() {
    ctx.beginPath(); ctx.moveTo(0, -128); ctx.lineTo(106, -92); ctx.quadraticCurveTo(104, 56, 0, 132);
    ctx.quadraticCurveTo(-104, 56, -106, -92); ctx.closePath();
    ctx.fillStyle = C.cyan; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, -96); ctx.lineTo(74, -68); ctx.quadraticCurveTo(72, 38, 0, 96);
    ctx.quadraticCurveTo(-72, 38, -74, -68); ctx.closePath();
    ctx.fillStyle = '#1E5B94'; ctx.fill();
  },

  lock() {
    ctx.beginPath(); ctx.arc(0, -44, 56, Math.PI, 0); ctx.strokeStyle = C.ink; ctx.lineWidth = 28; ctx.stroke();
    ctx.beginPath(); ctx.arc(0, -44, 56, Math.PI, 0); ctx.strokeStyle = '#B8C4D4'; ctx.lineWidth = 16; ctx.stroke();
    rr(-92, -36, 184, 144, 22); ctx.fillStyle = C.yellow; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    circle(0, 26, 20, C.ink); rr(-8, 32, 16, 34, 6); ctx.fillStyle = C.ink; ctx.fill();
  },

  trophy() {
    ctx.beginPath(); ctx.moveTo(-78, -110); ctx.lineTo(78, -110); ctx.quadraticCurveTo(74, 26, 0, 38); ctx.quadraticCurveTo(-74, 26, -78, -110); ctx.closePath();
    ctx.fillStyle = C.yellow; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    rr(-16, 36, 32, 54, 4); ctx.fillStyle = '#E09F1F'; ctx.fill(); ctx.stroke();
    rr(-62, 88, 124, 34, 8); ctx.fillStyle = '#273547'; ctx.fill(); ctx.stroke();
  },

  bomb(opt = {}) {
    const t = opt.t || 0;
    ctx.beginPath(); ctx.moveTo(22, -74); ctx.quadraticCurveTo(64, -124, 96, -104); ctx.strokeStyle = C.ink; ctx.lineWidth = 10; ctx.stroke();
    glow(C.yellow, 18, () => circle(100, -104, 14 + Math.sin(t * 20) * 4, C.yellow));
    circle(0, 16, 98, '#1E242E'); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    ell(-36, -24, 24, 12, 'rgba(255,255,255,0.28)', -0.6);
  },

  balanceScale() {
    rr(-72, 92, 144, 26, 8); ctx.fillStyle = '#2A3B52'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    line([[0, -86], [0, 92]], '#4B647D', 14);
    line([[-132, -64], [132, -64]], C.yellow, 12);
    for (const sx of [-132, 132]) {
      line([[sx, -64], [sx - 34, 12]], C.ink, 4);
      line([[sx, -64], [sx + 34, 12]], C.ink, 4);
      ctx.beginPath(); ctx.arc(sx, 14, 44, 0, Math.PI); ctx.closePath();
      ctx.fillStyle = sx < 0 ? C.cyan : C.red; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
    }
    circle(0, -64, 14, C.ink);
  },

  burger() {
    rr(-118, 44, 236, 46, 20); ctx.fillStyle = '#D98A3C'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    rr(-128, 6, 256, 44, 18); ctx.fillStyle = '#5C2C1D'; ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-124, 6); ctx.lineTo(0, 34); ctx.lineTo(124, 6); ctx.closePath();
    ctx.fillStyle = C.yellow; ctx.fill(); ctx.stroke();
    rr(-132, -16, 264, 26, 12); ctx.fillStyle = C.leaf; ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, -14, 120, Math.PI, 0); ctx.closePath();
    ctx.fillStyle = '#E69B45'; ctx.fill(); ctx.stroke();
    for (const [sx, sy] of [[-48, -68], [0, -84], [52, -62], [-22, -46], [30, -44]]) ell(sx, sy, 9, 5, '#FFF3C4', 0.3);
  },

  smartphone() {
    rr(-86, -152, 172, 304, 26); ctx.fillStyle = '#1E2A3B'; ctx.fill(); ctx.lineWidth = 7; ctx.strokeStyle = C.ink; ctx.stroke();
    rr(-72, -124, 144, 248, 14); ctx.fillStyle = '#0D1E33'; ctx.fill();
    rr(-28, -140, 56, 8, 4); ctx.fillStyle = '#090D14'; ctx.fill();
    line([[-48, 0], [-18, 0], [-6, -34], [12, 36], [26, 0], [48, 0]], C.cyan, 8);
  },

  skull() {
    rr(-46, 36, 92, 58, 16); ctx.fillStyle = '#EAE6DC'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    circle(0, -18, 86, '#EAE6DC'); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    circle(-32, -12, 24, C.ink); circle(32, -12, 24, C.ink);
    ctx.beginPath(); ctx.moveTo(0, 12); ctx.lineTo(-14, 38); ctx.lineTo(14, 38); ctx.closePath(); ctx.fillStyle = C.ink; ctx.fill();
    for (const tx of [-22, 0, 22]) line([[tx, 58], [tx, 90]], C.ink, 5);
  },

  fungiTower() {
    ctx.beginPath(); ctx.moveTo(-42, 118); ctx.quadraticCurveTo(-26, 0, -20, -96); ctx.lineTo(20, -96);
    ctx.quadraticCurveTo(28, 0, 44, 118); ctx.closePath(); ctx.fillStyle = '#D9B99B'; ctx.fill();
    ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    ell(0, -94, 52, 28, '#9D65C9'); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
    for (const sy of [-40, 15, 65]) line([[-18, sy], [18, sy - 6]], '#A67B5B', 5);
  },

  scorpion() {
    for (let i = 0; i < 4; i++) { ell(-10 + i * 24, 18, 22, 18, '#8C3B22'); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke(); }
    for (const dx of [-25, -5, 15]) line([[dx, 28], [dx - 16, 62]], C.ink, 6);
    line([[52, 10], [82, -26], [68, -66], [34, -82]], '#8C3B22', 16); line([[52, 10], [82, -26], [68, -66], [34, -82]], C.ink, 5);
    circle(28, -84, 10, '#FFD43B');
    line([[-24, 12], [-66, -12], [-86, -4]], C.ink, 8); ell(-92, -6, 18, 12, '#B54A28', -0.4);
  },

  fossil() {
    circle(0, 0, 96, '#8D8273'); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    ctx.strokeStyle = '#EDE6D6'; ctx.lineWidth = 9; ctx.beginPath();
    for (let a = 0; a < 14; a++) { const r = a * 4.8; ctx.lineTo(Math.cos(a * 0.9) * r, Math.sin(a * 0.9) * r); }
    ctx.stroke();
  },

  leaf() {
    ctx.beginPath(); ctx.moveTo(-78, 48); ctx.quadraticCurveTo(-40, -76, 84, -56); ctx.quadraticCurveTo(46, 66, -78, 48);
    ctx.fillStyle = '#48B56B'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    line([[-84, 54], [62, -40]], '#2D6B40', 6);
  },

  dnaHelix() {
    for (let i = -3; i <= 3; i++) {
      const y = i * 28, sx = Math.sin(i * 0.9) * 38;
      line([[-sx, y], [sx, y]], C.yellow, 6);
      circle(-sx, y, 9, C.cyan); circle(sx, y, 9, C.pink);
    }
  },

  lungsDetail() {
    for (const s of [-1, 1]) {
      ctx.beginPath(); ctx.moveTo(s * 12, -56); ctx.bezierCurveTo(s * 88, -56, s * 102, 72, s * 18, 72);
      ctx.closePath(); ctx.fillStyle = '#E57A8A'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
      line([[s * 16, -24], [s * 54, 12]], '#F2B5C0', 5);
    }
    line([[0, -96], [0, -24]], '#F2CBB0', 12);
  },

  gravityWave() {
    for (const r of [28, 52, 78, 104]) {
      ctx.beginPath(); ctx.ellipse(0, 0, r * 1.15, r * 0.45, -0.2, 0, TAU);
      ctx.strokeStyle = r < 60 ? C.cyan : 'rgba(79,209,232,0.5)'; ctx.lineWidth = 5; ctx.stroke();
    }
    circle(-18, 0, 14, C.ink); circle(18, 0, 14, C.yellow);
  },

  tectonicPlate() {
    rr(-104, -18, 96, 56, 8); ctx.fillStyle = '#5B6C7D'; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
    rr(8, -28, 96, 56, 8); ctx.fillStyle = '#73889E'; ctx.fill(); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
    rr(-96, 36, 192, 34, 8); ctx.fillStyle = '#FF6B35'; ctx.fill();
  },

  compassRose() {
    circle(0, 0, 88, '#162233'); ctx.lineWidth = 6; ctx.strokeStyle = C.yellow; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, -68); ctx.lineTo(18, 0); ctx.lineTo(0, -12); ctx.closePath(); ctx.fillStyle = C.red; ctx.fill();
    ctx.beginPath(); ctx.moveTo(0, 68); ctx.lineTo(-18, 0); ctx.lineTo(0, 12); ctx.closePath(); ctx.fillStyle = C.white; ctx.fill();
  },

  telescope() {
    ctx.save(); ctx.rotate(-0.45);
    rr(-72, -22, 132, 44, 10); ctx.fillStyle = C.white; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    rr(56, -26, 22, 52, 6); ctx.fillStyle = C.cyan; ctx.fill(); ctx.stroke();
    ctx.restore();
    line([[0, 14], [-42, 92]], C.ink, 8); line([[0, 14], [42, 92]], C.ink, 8);
  },

  gearSystem() {
    for (const [gx, gy, gr, col] of [[-28, -14, 46, C.cyan], [36, 24, 34, C.yellow]]) {
      circle(gx, gy, gr, col); ctx.lineWidth = 5; ctx.strokeStyle = C.ink; ctx.stroke();
      circle(gx, gy, gr * 0.36, '#162233');
    }
  },

  radioDish() {
    ctx.beginPath(); ctx.arc(0, -10, 74, Math.PI * 0.15, Math.PI * 0.85); ctx.closePath();
    ctx.fillStyle = '#DCE4ED'; ctx.fill(); ctx.lineWidth = 6; ctx.strokeStyle = C.ink; ctx.stroke();
    line([[0, -10], [0, -78]], C.ink, 6); circle(0, -82, 10, C.cyan);
    line([[-36, 52], [0, 12], [36, 52]], C.ink, 7);
  },
};

export const ASSET_NAMES = Object.keys(ASSETS);

/** Draw a curated cel-shaded studio vector asset centered at (x, y). */
export function drawAsset(name, x, y, s = 1, rot = 0, opts = {}) {
  const norm = String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const fn = ASSETS[norm] || ASSETS[Object.keys(ASSETS).find((k) => k.toLowerCase().replace(/[^a-z0-9]/g, '') === norm)];
  if (!fn) return false;
  ctx.save();
  ctx.translate(x, y);
  if (rot) ctx.rotate(rot);
  ctx.scale(s, s);
  fn(opts);
  ctx.restore();
  return true;
}
