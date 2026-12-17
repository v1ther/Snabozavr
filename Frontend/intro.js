const entry = document.querySelector('.entry');
const mascot = entry.querySelector('.mascot');
const slot = document.querySelector('.icon-slot');
const curtain = document.querySelector('.curtain');
const main = document.querySelector('main');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
let flight;

function dockMascot() {
  if (!entry.isConnected) return;
  const moveFocus = document.activeElement === entry;
  mascot.classList.add('armored');
  slot.append(mascot);
  entry.remove();
  window.removeEventListener('keydown', onEntryKey);
  flight?.cancel();
  main.inert = false;
  document.body.classList.remove('intro-open');
  if (moveFocus) document.querySelector('#home-title').focus({ preventScroll: true });
  motion.removeEventListener('change', onMotionPreference);
  window.removeEventListener('resize', dockMascot);
}

function onMotionPreference() {
  if (motion.matches) dockMascot();
}

function enter() {
  if (flight) return;
  // Measure both centres before moving the one shared SVG into the header.
  window.scrollTo(0, 0);
  const from = mascot.getBoundingClientRect();
  const to = slot.getBoundingClientRect();
  const dx = to.left + to.width / 2 - from.left - from.width / 2;
  const dy = to.top + to.height / 2 - from.top - from.height / 2;
  const scale = to.width / from.width;
  const pose = (x, y, size) =>
    'translateX(-50%) translate(' + x + 'px,' + y + 'px) scale(' + size + ')';
  const duration = 1320;
  mascot.classList.add('armored');
  flight = mascot.animate([
    { transform: pose(0, 0, 1), easing: 'ease-out' },
    { offset: .14, transform: pose(0, 7, 1.025), easing: 'cubic-bezier(.5,0,.85,.6)' },
    { offset: .49, transform: pose(dx * .31, dy * .49, .76), easing: 'cubic-bezier(.18,.52,.28,1)' },
    { transform: pose(dx, dy, scale) }
  ], { duration, fill: 'forwards' });
  curtain.animate([
    { transform: 'translateY(0)', offset: 0 },
    { transform: 'translateY(0)', offset: .14, easing: 'cubic-bezier(.55,0,.25,1)' },
    { transform: 'translateY(-101%)' }
  ], { duration, fill: 'forwards' });
  flight.onfinish = dockMascot;
  window.addEventListener('resize', dockMascot);
}

function onEntryKey(event) {
  if (event.key !== ' ' && event.key !== 'Enter') return;
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
  event.preventDefault();
  if (event.repeat || flight) return;
  entry.focus({ preventScroll: true });
  enter();
}

entry.addEventListener('click', enter);
window.addEventListener('keydown', onEntryKey);
motion.addEventListener('change', onMotionPreference);
onMotionPreference();
