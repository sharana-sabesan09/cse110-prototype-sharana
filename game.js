/**
 * BugShot — core game logic
 * Vanilla JS, no frameworks. All state lives in the `G` object.
 */

/* ── Constants ────────────────────────────────────────────────── */
const ROUNDS_PER_GAME   = 3;
const ROUND_TIME        = 20;       // seconds
const STAMINA_CORRECT   = 15;
const STAMINA_WRONG     = -20;
const STAMINA_TIMEOUT   = -15;
const SCORE_BASE        = { high: 3, mid: 2, low: 1 };
const STORAGE_KEY       = 'bugshot_save';

/* ── Persistent player state ──────────────────────────────────── */
const save = loadSave();
function loadSave() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || defaultSave();
  } catch { return defaultSave(); }
}
function defaultSave() {
  return { level: 1, xp: 0, streak: 0, highScore: 0, totalGames: 0 };
}
function persist() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(save));
}

/* ── Game session state ───────────────────────────────────────── */
const G = {
  bugs:           [],       // shuffled pool for this session
  bugIdx:         0,        // current bug index
  round:          0,        // 1-based
  playerScore:    0,
  oppScore:       0,
  stamina:        70,
  timer:          null,
  timeLeft:       0,
  selectedLine:   null,
  selectedType:   null,
  currentBug:     null,
  correctLine:    null,
  roundActive:    false,
  sessionCorrect: 0,
  sessionWrong:   0,
  sessionTimes:   [],
  roundStart:     0,
};

/* ── DOM refs ─────────────────────────────────────────────────── */
const $ = id => document.getElementById(id);
const screens = {
  home:    $('screen-home'),
  game:    $('screen-game'),
  gameover:$('screen-gameover'),
};

/* ── Screen manager ───────────────────────────────────────────── */
function showScreen(name) {
  Object.values(screens).forEach(s => s.classList.remove('active'));
  screens[name].classList.add('active');
}

/* ── Pack loader ──────────────────────────────────────────────── */
async function loadPack(path) {
  const res = await fetch(path);
  const data = await res.json();
  return data.bugs;
}

/* ── Fisher-Yates shuffle ─────────────────────────────────────── */
function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/* ── Stamina helpers ──────────────────────────────────────────── */
function staminaTier() {
  if (G.stamina >= 60) return 'high';
  if (G.stamina >= 30) return 'mid';
  return 'low';
}
function updateStaminaBar() {
  const fill = $('stamina-bar-fill');
  const val  = $('stamina-val');
  const pct  = Math.max(0, Math.min(100, G.stamina));
  fill.style.width = pct + '%';
  val.textContent  = Math.round(pct);
  const tier = staminaTier();
  fill.style.background =
    tier === 'high' ? '#2ecc71' :
    tier === 'mid'  ? '#f5a623' : '#e74c3c';
}

/* ── Minimal syntax highlighter ──────────────────────────────── */
const KW = /\b(function|return|let|const|var|if|else|for|while|new|null|undefined|true|false|typeof|instanceof|class|this|of|in|do|break|continue|switch|case|default)\b/g;
const STR = /(["'`])(?:(?!\1)[^\\]|\\.)*\1/g;
const NUM = /\b(\d+\.?\d*)\b/g;
const CMT = /(\/\/.*$|\/\*[\s\S]*?\*\/)/gm;
const FN  = /\b([a-zA-Z_$][a-zA-Z0-9_$]*)\s*(?=\()/g;

function highlight(raw) {
  let s = raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  s = s.replace(CMT, m => `<span class="cmt">${m}</span>`);
  s = s.replace(STR, m => `<span class="str">${m}</span>`);
  s = s.replace(KW,  m => `<span class="kw">${m}</span>`);
  s = s.replace(FN,  (m, fn) => `<span class="fn">${fn}</span>(`);
  s = s.replace(NUM, m => `<span class="num">${m}</span>`);
  return s;
}

/* ── Render code panel ────────────────────────────────────────── */
function renderCode(bug) {
  const body = $('code-body');
  body.innerHTML = '';
  const lines = bug.code.split('\n');
  lines.forEach((raw, i) => {
    const lineNum = i + 1;
    const div = document.createElement('div');
    div.className = 'code-line';
    div.dataset.line = lineNum;
    div.innerHTML =
      `<span class="line-num">${lineNum}</span>` +
      `<span class="line-content">${highlight(raw) || ' '}</span>`;
    div.addEventListener('click', () => onLineClick(lineNum, div));
    body.appendChild(div);
  });
}

/* ── Render bug-type chips ────────────────────────────────────── */
const ALL_TYPES = ['ReferenceError', 'TypeError', 'SyntaxError', 'LogicError'];
function renderChips(tier) {
  const wrap = $('bug-type-wrap');
  wrap.innerHTML = '';
  ALL_TYPES.forEach(t => {
    const btn = document.createElement('button');
    btn.className = 'bug-chip';
    btn.textContent = t;
    btn.addEventListener('click', () => onChipClick(t, btn));
    wrap.appendChild(btn);
  });
}

/* ── Input handlers ───────────────────────────────────────────── */
function onLineClick(lineNum, el) {
  if (!G.roundActive) return;
  document.querySelectorAll('.code-line.selected').forEach(e => e.classList.remove('selected'));
  el.classList.add('selected');
  G.selectedLine = lineNum;
}

function onChipClick(type, el) {
  if (!G.roundActive) return;
  document.querySelectorAll('.bug-chip.selected').forEach(e => e.classList.remove('selected'));
  el.classList.add('selected');
  G.selectedType = type;
}

/* ── Timer ────────────────────────────────────────────────────── */
function startTimer() {
  G.timeLeft  = ROUND_TIME;
  G.roundStart = Date.now();
  updateTimerDisplay();
  G.timer = setInterval(() => {
    G.timeLeft--;
    updateTimerDisplay();
    if (G.timeLeft <= 5) $('timer').classList.add('urgent');
    if (G.timeLeft <= 0) onTimeout();
  }, 1000);
}
function stopTimer() {
  clearInterval(G.timer);
  $('timer').classList.remove('urgent');
}
function updateTimerDisplay() {
  $('timer').textContent = G.timeLeft;
}

/* ── Round flow ───────────────────────────────────────────────── */
function startRound() {
  if (G.bugIdx >= G.bugs.length) {
    G.bugIdx = 0;
    G.bugs = shuffle(G.bugs);
  }
  G.currentBug   = G.bugs[G.bugIdx++];
  G.correctLine  = G.currentBug.bugLine;
  G.selectedLine = null;
  G.selectedType = null;
  G.roundActive  = true;

  $('round-label').textContent = `Round ${G.round} / ${ROUNDS_PER_GAME}`;
  $('bug-type-label').textContent =
    `Bug type${staminaTier() === 'high' ? ' (optional)' : ''}`;
  $('hint-text').classList.remove('visible');

  renderCode(G.currentBug);
  renderChips(staminaTier());
  updateHUD();
  startTimer();
}

function endRound(outcome) {
  G.roundActive = false;
  stopTimer();

  const elapsed = (Date.now() - G.roundStart) / 1000;
  G.sessionTimes.push(elapsed);

  if (outcome === 'correct') {
    const tier   = staminaTier();
    const pts    = SCORE_BASE[tier];
    G.playerScore += pts;
    G.stamina = Math.min(100, G.stamina + STAMINA_CORRECT);
    G.sessionCorrect++;
    save.streak++;
    showFeedback('correct', pts);
  } else if (outcome === 'wrong') {
    G.oppScore++;
    G.stamina = Math.max(0, G.stamina + STAMINA_WRONG);
    G.sessionWrong++;
    save.streak = 0;
    showFeedback('wrong', 0);
  } else {
    G.oppScore++;
    G.stamina = Math.max(0, G.stamina + STAMINA_TIMEOUT);
    G.sessionWrong++;
    save.streak = 0;
    showFeedback('timeout', 0);
  }

  updateStaminaBar();
  updateHUD();
  persist();
}

function onTimeout() {
  if (!G.roundActive) return;
  playSound('buzzer');
  endRound('timeout');
}

/* ── Submit ───────────────────────────────────────────────────── */
function onSubmit() {
  if (!G.roundActive) return;

  if (G.selectedLine === null) {
    toast('Tap a line first!');
    return;
  }

  stopTimer();
  const lineOk = G.selectedLine === G.correctLine;
  const typeOk = G.selectedType === null || G.selectedType === G.currentBug.bugType;

  highlightResult(lineOk);

  if (lineOk && typeOk) {
    playSound('correct');
    endRound('correct');
  } else {
    playSound('wrong');
    endRound('wrong');
  }
}

function onHint() {
  const h = $('hint-text');
  h.textContent = '💡 ' + G.currentBug.hint;
  h.classList.add('visible');
  G.stamina = Math.max(0, G.stamina - 5);
  updateStaminaBar();
}

/* ── Visual line feedback ─────────────────────────────────────── */
function highlightResult(lineOk) {
  document.querySelectorAll('.code-line').forEach(el => {
    el.classList.remove('selected');
    if (Number(el.dataset.line) === G.correctLine) el.classList.add('correct');
  });
  if (!lineOk && G.selectedLine !== null) {
    const wrong = document.querySelector(`.code-line[data-line="${G.selectedLine}"]`);
    if (wrong) { wrong.classList.remove('correct'); wrong.classList.add('wrong'); }
  }
}

/* ── Feedback overlay ─────────────────────────────────────────── */
function showFeedback(outcome, pts) {
  const overlay = $('feedback-overlay');
  const icon    = $('feedback-icon');
  const title   = $('feedback-title');
  const body    = $('feedback-body');
  const hint    = $('feedback-hint-line');

  title.className = '';

  if (outcome === 'correct') {
    icon.textContent = '🏀';
    title.textContent = `+${pts} pts — Nice catch!`;
    title.classList.add('correct');
    body.textContent = G.currentBug.explanation;
  } else if (outcome === 'wrong') {
    icon.textContent = '🚫';
    title.textContent = 'Turnover!';
    title.classList.add('wrong');
    body.textContent = G.currentBug.explanation;
  } else {
    icon.textContent = '⏱️';
    title.textContent = 'Time\'s up!';
    title.classList.add('wrong');
    body.textContent = G.currentBug.explanation;
  }

  const lines = G.currentBug.code.split('\n');
  const bugLineText = lines[G.correctLine - 1]?.trim() || '';
  hint.textContent = `Line ${G.correctLine}: ${bugLineText}`;

  overlay.classList.add('show');
}

function closeFeedback() {
  $('feedback-overlay').classList.remove('show');
  G.round++;
  if (G.round > ROUNDS_PER_GAME) {
    endGame();
  } else {
    startRound();
  }
}

/* ── HUD update ───────────────────────────────────────────────── */
function updateHUD() {
  $('player-score').textContent = G.playerScore;
  $('opp-score').textContent    = G.oppScore;
  updateStaminaBar();
}

/* ── End game ─────────────────────────────────────────────────── */
function endGame() {
  const won = G.playerScore > G.oppScore;
  if (won) save.level = Math.min(20, save.level + 1);
  save.xp += G.sessionCorrect * 10;
  if (G.playerScore > save.highScore) save.highScore = G.playerScore;
  save.totalGames++;
  persist();

  $('final-verdict').textContent = won ? '🏆 Victory!' : '💔 Defeat';
  $('final-verdict').className   = 'final-verdict ' + (won ? 'win' : 'loss');
  $('final-sub').textContent     = won
    ? 'LeBron is proud. Level up!'
    : 'The opponent scored. Try again!';
  $('final-player-pts').textContent = G.playerScore;
  $('final-opp-pts').textContent    = G.oppScore;

  const avg = G.sessionTimes.length
    ? (G.sessionTimes.reduce((a,b)=>a+b,0) / G.sessionTimes.length).toFixed(1)
    : '--';
  $('stat-correct').textContent  = G.sessionCorrect;
  $('stat-wrong').textContent    = G.sessionWrong;
  $('stat-avg-time').textContent = avg + 's';
  $('stat-streak').textContent   = save.streak;

  showScreen('gameover');
}

/* ── Start new game ───────────────────────────────────────────── */
async function startGame() {
  const bugs = await loadPack('./packs/js-errors.json');
  G.bugs         = shuffle(bugs);
  G.bugIdx       = 0;
  G.round        = 1;
  G.playerScore  = 0;
  G.oppScore     = 0;
  G.stamina      = 70;
  G.sessionCorrect = 0;
  G.sessionWrong   = 0;
  G.sessionTimes   = [];

  showScreen('game');
  updateHUD();
  startRound();
}

/* ── Minimal audio (Web Audio API tones, no file dependency) ──── */
let audioCtx = null;
function getAudio() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  return audioCtx;
}
function playSound(type) {
  try {
    const ctx = getAudio();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (type === 'correct') {
      osc.frequency.setValueAtTime(523, ctx.currentTime);
      osc.frequency.setValueAtTime(659, ctx.currentTime + 0.1);
      osc.frequency.setValueAtTime(784, ctx.currentTime + 0.2);
      gain.gain.setValueAtTime(0.15, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.5);
    } else if (type === 'wrong') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(220, ctx.currentTime);
      osc.frequency.setValueAtTime(180, ctx.currentTime + 0.15);
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.4);
    } else if (type === 'buzzer') {
      osc.type = 'square';
      osc.frequency.setValueAtTime(80, ctx.currentTime);
      gain.gain.setValueAtTime(0.2, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.6);
    }
  } catch {}
}

/* ── Toast notification ───────────────────────────────────────── */
let toastTimer = null;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
}

/* ── Boot ─────────────────────────────────────────────────────── */
function boot() {
  $('home-level').textContent  = `Lvl ${save.level}`;
  $('home-streak').textContent = `${save.streak} 🔥`;

  $('btn-play').addEventListener('click', startGame);
  $('btn-play-again').addEventListener('click', startGame);
  $('btn-home').addEventListener('click', () => showScreen('home'));
  $('btn-submit').addEventListener('click', onSubmit);
  $('btn-hint').addEventListener('click', onHint);
  $('btn-feedback-next').addEventListener('click', closeFeedback);

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  showScreen('home');
}

document.addEventListener('DOMContentLoaded', boot);
