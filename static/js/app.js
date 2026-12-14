const ICONS = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="5" rx="2"/><rect x="14" y="12" width="7" height="9" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/>',
  clipboard: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4.5h6a1.5 1.5 0 0 0-1.5-1.5h-3A1.5 1.5 0 0 0 9 4.5ZM9 10h6M9 14h6M9 18h3"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM20 8v6m3-3h-6"/>',
  chart: '<path d="M3 3v18h18M8 16v-4m5 4V7m5 9v-7"/>',
  shield: '<path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z"/><path d="m9 12 2 2 4-4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/>',
  plus: '<path d="M12 5v14m-7-7h14"/>',
  arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  trend: '<path d="m3 17 6-6 4 4 8-9M15 6h6v6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  award: '<circle cx="12" cy="8" r="6"/><path d="m8.2 13-1 8 4.8-2.5 4.8 2.5-1-8"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  logout: '<path d="M10 17l5-5-5-5m5 5H3m9-9h5a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3h-5"/>',
  spark: '<path d="m12 3 1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2L12 3ZM19 14l1.2 2.8L23 18l-2.8 1.2L19 22l-1.2-2.8L15 18l2.8-1.2L19 14Z"/>',
  close: '<path d="m18 6-12 12M6 6l12 12"/>',
};
const icon = (name, size = 18) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.spark}</svg>`;
const hasPasswordSpecialCharacter = (password) => /[\p{P}\p{S}]/u.test(password);
const app = document.querySelector('#app');
const toastRegion = document.querySelector('#toast-region');
const logoUrl = document.body.dataset.rerfLogo || '/static/images/rerf-logo.jpg';
const brandLockup = (className = '') => `<span class="brand ${className}"><img class="brand-logo" src="${logoUrl}" alt=""><span class="brand-copy"><strong>RERF</strong><small>Regent Education and Research Foundation</small></span></span>`;
const supportUrl = (value) => {
  const raw = String(value || '').trim();
  if (/^\+?[\d\s().-]{7,}$/.test(raw)) return `https://wa.me/${raw.replace(/\D/g, '')}`;
  try { const url = new URL(raw); return url.protocol === 'https:' ? escapeHtml(url.href) : ''; }
  catch (error) { return ''; }
};
function supportDestinations() {
  return {
    whatsapp: supportUrl(document.body.dataset.supportWhatsappUrl || ''),
    facebook: supportUrl(document.body.dataset.supportFacebookUrl || 'https://www.facebook.com/rerfofficial'),
    instagram: supportUrl(document.body.dataset.supportInstagramUrl || 'https://www.instagram.com/rerfofficial/'),
  };
}
const csrf = document.querySelector('input[name="csrfmiddlewaretoken"]')?.value || '';
const state = { user: null, page: 'landing', animatePage: false, allowStudentRegistration: true, resetToken: '', resetChallenge: '', authNotice: '', dashboard: null, workspaceSettings: null, exams: [], students: [], results: [], analytics: null, alerts: [], suspendedSessions: [], securityCenter: { sessions: [], events: [] }, modal: '', editingExam: null, examFormDraft: null, questionDraft: [], editingStudent: null, editingFaculty: null, editingResult: null, exam: null, examQuestions: [], examStartedAt: 0, examDuration: 0, currentQuestion: 0, answers: [], videoStream: null, faceModel: null, monitorTimer: null, countdownTimer: null, lastAlerts: {}, proctorViolationCount: 0, proctorWarningLimit: 3, pendingProctorEvents: 0, examSuspended: false, proctorSuspendReason: '', search: '', examFilter: 'all', resultsSort: 'newest', submitting: false, autoSubmitFailed: false, authError: '' };
const isStaff = () => ['admin', 'faculty'].includes(state.user?.role);
const defaultQuestionPoints = () => Number(state.workspaceSettings?.default_question_points) || 1;
const blankQuestion = () => ({ prompt: '', options: ['', '', '', ''], answer: 0, points: defaultQuestionPoints() });

async function api(url, options = {}) {
  const response = await fetch(url, {
    credentials: 'same-origin',
    ...options,
    headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.method && options.method !== 'GET' ? { 'X-CSRFToken': csrf } : {}), ...(options.headers || {}) },
  });
  const responseText = await response.text();
  let data = {};
  try { data = responseText ? JSON.parse(responseText) : {}; } catch (error) { /* Django may return an HTML error page. */ }
  if (!response.ok) {
    const message = data.error || (response.status === 403
      ? 'The server rejected this request (403). Refresh the page and try again.'
      : response.status >= 500
        ? `The server returned an error (${response.status}). Check the RERF server window for details.`
        : `The request failed (${response.status}).`);
    const error = new Error(message);
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}
const escapeHtml = (value = '') => String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const initials = (name = '') => escapeHtml(name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join('') || 'A');
const fmtDate = (value, options = { month: 'short', day: 'numeric' }) => value ? new Intl.DateTimeFormat('en', options).format(new Date(value)) : 'To be scheduled';
const fmtTime = (seconds) => `${Math.floor((seconds || 0) / 60)}m ${Math.max(0, (seconds || 0) % 60)}s`;
const pct = (score, total) => total ? Math.round(score * 100 / total) : 0;
const examData = (questions) => JSON.stringify(questions || [], null, 2);

function showToast(message, type = 'success') {
  const el = document.createElement('div');
  el.className = `toast toast--${type}`;
  el.innerHTML = `<span class="toast-dot"></span><span>${escapeHtml(message)}</span>`;
  toastRegion.append(el);
  requestAnimationFrame(() => el.classList.add('is-visible'));
  setTimeout(() => { el.classList.remove('is-visible'); setTimeout(() => el.remove(), 250); }, 3400);
}

function clearResetTokenFromUrl() {
  const url = new URL(window.location.href);
  if (!url.hash) return;
  url.hash = '';
  window.history.replaceState({}, '', url.toString());
}

async function init() {
  const bootStartedAt = performance.now();
  const resetToken = new URLSearchParams(window.location.hash.replace(/^#/, '')).get('reset');
  if (resetToken !== null) {
    state.page = 'reset-password';
    state.resetToken = resetToken;
    render();
    return;
  }
  try {
    const data = await api('/api/session/');
    state.user = data.user;
    state.allowStudentRegistration = data.allow_student_registration !== false;
    if (state.user) {
      try { await loadDashboard(); }
      catch (error) { state.dashboard = null; showToast(`Signed in, but the overview could not load: ${error.message}`, 'error'); }
    }
  } catch (error) {
    state.user = null;
    state.authError = error.message;
  }
  const bootTimeRemaining = 550 - (performance.now() - bootStartedAt);
  if (bootTimeRemaining > 0) await new Promise((resolve) => setTimeout(resolve, bootTimeRemaining));
  render();
}

async function loadDashboard() {
  const data = await api('/api/dashboard/');
  state.dashboard = data;
  state.user = data.user;
  state.workspaceSettings = null;
  if (isStaff()) {
    try { state.workspaceSettings = (await api('/api/workspace-settings/')).settings; }
    catch (error) { state.workspaceSettings = null; }
  }
}
async function refreshPageData() {
  if (state.page === 'settings' && state.user?.role === 'admin') state.workspaceSettings = (await api('/api/workspace-settings/')).settings;
  if (state.page === 'examinations') state.exams = (await api('/api/exams/')).exams;
  if (state.page === 'students') state.students = (await api('/api/students/')).students;
  if (state.page === 'faculty') state.faculty = (await api('/api/faculty/')).faculty;
  if (state.page === 'results' || state.page === 'my-results' || state.page === 'performance') state.results = (await api('/api/results/')).results;
  if (state.page === 'results' && isStaff()) {
    const [studentsData, examsData] = await Promise.all([api('/api/students/'), api('/api/exams/')]);
    state.students = studentsData.students;
    state.exams = examsData.exams;
  }
  if (state.page === 'performance') state.performance = await api('/api/performance/');
  if (state.page === 'reports') state.analytics = await api('/api/analytics/');
  if (state.page === 'security') state.securityCenter = await api('/api/security/');
  if (state.page === 'proctoring') {
    const proctoring = await api('/api/proctor/alerts/');
    state.alerts = proctoring.alerts;
    state.suspendedSessions = proctoring.suspended_sessions || [];
  }
}
async function go(page) {
  state.animatePage = state.page !== page;
  state.page = page;
  state.search = '';
  try { await refreshPageData(); } catch (error) { showToast(error.message, 'error'); }
  render();
}
async function finishSave(page, message) {
  state.modal = '';
  state.editingExam = null; state.examFormDraft = null; state.questionDraft = [];
  state.editingStudent = null; state.editingFaculty = null; state.editingResult = null;
  state.page = page;
  render();
  showToast(message);
  try { await refreshPageData(); await loadDashboard(); render(); }
  catch (error) { showToast(`Saved, but the workspace could not refresh: ${error.message}`, 'error'); }
}

function render() {
  if (!state.user) {
    if (state.page === 'login' || state.page === 'register') renderAuth();
    else if (state.page === 'forgot-password') renderPasswordResetRequest();
    else if (state.page === 'reset-password') renderPasswordResetConfirm();
    else renderLanding();
    return;
  }
  if (state.page === 'take-exam' && state.exam) { renderExam(); return; }
  const animatePage = state.animatePage;
  state.animatePage = false;
  app.innerHTML = `<div class="workspace">
    ${sidebar()}
    <main class="main-area">
      ${topbar()}
      <div class="page-wrap ${animatePage ? 'page-wrap--entering' : ''}">${pageContent()}</div>
    </main>
  </div>${state.modal ? renderModal() : ''}`;
  const sideNav = app.querySelector('.side-nav');
  const activeNavItem = sideNav?.querySelector('.nav-item.is-active');
  if (sideNav && activeNavItem) {
    const navBounds = sideNav.getBoundingClientRect();
    const itemBounds = activeNavItem.getBoundingClientRect();
    if (itemBounds.top < navBounds.top) sideNav.scrollTop -= navBounds.top - itemBounds.top;
    else if (itemBounds.bottom > navBounds.bottom) sideNav.scrollTop += itemBounds.bottom - navBounds.bottom;
  }
}

function publicSupportLinks() {
  const { whatsapp, facebook, instagram } = supportDestinations();
  if (!whatsapp && !facebook && !instagram) return '';
  return `<div class="social-support" aria-label="Support links">
    ${whatsapp ? `<a href="${whatsapp}" target="_blank" rel="noopener noreferrer"><span class="social-support-mark social-support-mark--whatsapp">WA</span>WhatsApp support</a>` : ''}
    ${facebook ? `<a href="${facebook}" target="_blank" rel="noopener noreferrer"><span class="social-support-mark social-support-mark--facebook">f</span>Facebook</a>` : ''}
    ${instagram ? `<a href="${instagram}" target="_blank" rel="noopener noreferrer"><span class="social-support-mark social-support-mark--instagram">◎</span>Instagram</a>` : ''}
  </div>`;
}

function supportModal() {
  const { whatsapp, facebook, instagram } = supportDestinations();
  const channels = [
    { url: whatsapp, name: 'WhatsApp', detail: 'Chat with RERF support', mark: 'WA', kind: 'whatsapp' },
    { url: facebook, name: 'Facebook', detail: 'Visit the official RERF page', mark: 'f', kind: 'facebook' },
    { url: instagram, name: 'Instagram', detail: 'Visit the official RERF profile', mark: '◎', kind: 'instagram' },
  ].filter((channel) => channel.url);
  return `<div class="modal-backdrop" data-action="close-modal"><section class="modal-card support-modal-card" role="dialog" aria-modal="true" aria-labelledby="support-modal-title" data-modal-card><div class="modal-header"><div><div class="eyebrow">RERF SUPPORT</div><h2 id="support-modal-title">How can we help?</h2><p>Connect with us through an official support channel.</p></div><button class="icon-button" type="button" data-action="close-modal" aria-label="Close">${icon('close', 18)}</button></div><div class="modal-body"><div class="support-modal-links">${channels.map((channel) => `<a class="support-modal-link" href="${channel.url}" target="_blank" rel="noopener noreferrer"><span class="social-support-mark social-support-mark--${channel.kind}">${channel.mark}</span><span class="support-modal-link-copy"><strong>${channel.name} support</strong><small>${channel.detail}</small></span>${icon('arrow', 15)}</a>`).join('')}</div></div></section></div>`;
}

function renderLanding() {
  app.innerHTML = `<main class="marketing-page">
    <header class="marketing-nav"><a class="marketing-brand" href="#top" aria-label="RERF home">${brandLockup()}</a>
      <nav class="marketing-nav-links" aria-label="Main navigation"><a href="#features">The workspace</a><a href="#how-it-works">How it works</a></nav>
      <div class="marketing-nav-actions">${publicSupportLinks()}<button class="button button--ghost" data-action="landing-login">Sign in</button><button class="button button--primary" data-action="landing-register"><span class="nav-join-full">Create account</span><span class="nav-join-short">Join</span> ${icon('arrow', 15)}</button></div>
    </header>
    <section class="marketing-hero" id="top"><div class="marketing-hero-copy">
      <span class="marketing-kicker"><i></i> A CLEARER WAY TO LEARN</span>
      <h1>Every exam can be <span>a step forward.</span></h1>
      <p>One calm, focused place to prepare, take assessments and understand your progress — for students and educators.</p>
      <div class="marketing-hero-actions"><button class="button button--primary marketing-cta" data-action="landing-register">Get started ${icon('arrow', 16)}</button><button class="button button--ghost marketing-cta-secondary" data-action="landing-login">I already have an account</button></div>
      <div class="marketing-proof"><span class="marketing-proof-icon">${icon('shield', 15)}</span><span>Built for focused learning, fair assessment and useful feedback.</span></div>
    </div><div class="marketing-visual" aria-label="A preview of the RERF student workspace">
      <div class="marketing-orbit marketing-orbit--one"></div><div class="marketing-orbit marketing-orbit--two"></div>
      <div class="preview-note preview-note--top"><span class="preview-live-dot"></span> YOUR LEARNING SPACE</div>
      <article class="preview-main-card"><div class="preview-card-top"><span class="preview-card-icon">${icon('chart', 18)}</span><span class="preview-card-label">YOUR PROGRESS</span><span class="preview-card-menu">···</span></div><div class="preview-score"><strong>Keep going</strong><span>Small steps add up.</span></div><div class="preview-chart" aria-hidden="true"><i style="--bar:34%"></i><i style="--bar:52%"></i><i style="--bar:43%"></i><i style="--bar:68%"></i><i style="--bar:57%"></i><i style="--bar:82%"></i><i style="--bar:72%"></i><i style="--bar:96%"></i></div><div class="preview-card-footer"><span>YOUR MOMENTUM</span><strong>${icon('trend', 14)} One step at a time</strong></div></article>
      <article class="preview-float-card preview-float-card--exam"><span class="preview-float-icon">${icon('clipboard', 15)}</span><span><small>UP NEXT</small><strong>Ready when you are</strong></span><span class="preview-float-arrow">${icon('chevron', 14)}</span></article>
      <article class="preview-float-card preview-float-card--focus"><span class="preview-focus-badge">${icon('spark', 15)}</span><span><small>YOUR FOCUS</small><strong>Learn with clarity</strong></span></article>
      <span class="marketing-spark marketing-spark--one">✳</span><span class="marketing-spark marketing-spark--two">✳</span>
    </div></section>
    <section class="marketing-features" id="features"><div class="marketing-section-heading"><span class="marketing-kicker">MADE FOR THE WHOLE JOURNEY</span><h2>Everything you need, in one place.</h2><p>Stay organized from the first lesson to the final result.</p></div><div class="feature-grid">
      <article class="feature-card feature-card--lavender"><span class="feature-icon">${icon('book', 20)}</span><span class="feature-overline">FOR STUDENTS</span><h3>Know what comes next.</h3><p>Find upcoming exams, keep your work together and return to your progress whenever you need.</p><span class="feature-number">01</span></article>
      <article class="feature-card feature-card--mint"><span class="feature-icon">${icon('clipboard', 20)}</span><span class="feature-overline">FOR EDUCATORS</span><h3>Make assessments simpler.</h3><p>Build examinations, manage classes and review submissions through one clear workspace.</p><span class="feature-number">02</span></article>
      <article class="feature-card feature-card--peach"><span class="feature-icon">${icon('trend', 20)}</span><span class="feature-overline">FOR EVERY RESULT</span><h3>Turn scores into insight.</h3><p>See performance over time and give every learner a clearer next step.</p><span class="feature-number">03</span></article>
    </div></section>
    <section class="marketing-next-step" id="how-it-works"><div class="next-step-copy"><span class="marketing-kicker">YOUR NEXT STEP STARTS HERE</span><h2>Ready to make learning feel more connected?</h2><p>Sign in to pick up where you left off, or create an account to get started.</p></div><div class="next-step-actions"><button class="button button--primary marketing-cta" data-action="landing-register">Create your account ${icon('arrow', 16)}</button><button class="button button--ghost" data-action="landing-login">Sign in</button></div><span class="next-step-orbit"></span></section>
    <footer class="marketing-footer"><div>${brandLockup()}<small>Regent Education and Research Foundation · © 2026</small></div><div class="marketing-footer-links"><a href="#features">The workspace</a><a href="#how-it-works">Get started</a>${publicSupportLinks()}</div></footer>
  </main>`;
}

function authBrandPanel() {
  return `<section class="auth-brand-panel">
    ${brandLockup('brand--inverse')}
    <div class="auth-brand-copy"><span class="eyebrow eyebrow--light">THE EXAM EXPERIENCE, REIMAGINED</span><h1>Better exams.<br><em>Clearer outcomes.</em></h1><p>A focused workspace for learning, assessment and insight — built around every student.</p></div>
    <div class="auth-visual"><div class="visual-orbit orbit-one"></div><div class="visual-orbit orbit-two"></div><div class="visual-card visual-card--main"><span class="visual-icon">${icon('chart', 22)}</span><div><span class="visual-label">Class performance</span><strong>↑ 12.8%</strong></div><div class="visual-bars"><i style="height:32%"></i><i style="height:51%"></i><i style="height:42%"></i><i style="height:73%"></i><i style="height:61%"></i><i style="height:88%"></i><i style="height:72%"></i><i style="height:100%"></i></div></div><div class="visual-card visual-card--float"><span class="live-indicator"></span><span>AI proctoring active</span><strong>All clear</strong></div><div class="visual-sparkle sparkle-one">✳</div><div class="visual-sparkle sparkle-two">✳</div></div>
    <div class="auth-footer"><span>Regent Education and Research Foundation</span><span>© 2026 RERF</span></div>
  </section>`;
}

function renderAuthFrame(content) {
  app.innerHTML = `<main class="auth-layout">${authBrandPanel()}<section class="auth-form-panel"><div class="auth-form-wrap">${brandLockup('auth-mobile-brand')}${content}<p class="auth-home-link"><button type="button" data-action="back-landing">${icon('arrow', 14)} Back to home</button></p>${publicSupportLinks()}</div></section></main>`;
}

function renderAuth() {
  const isRegister = state.page === 'register';
  renderAuthFrame(`<div class="auth-heading"><span class="eyebrow">${isRegister ? 'YOUR NEXT CHAPTER STARTS HERE' : 'WELCOME BACK'}</span><h2>${isRegister ? 'Create your account' : 'Sign in to your workspace'}</h2><p>${isRegister ? 'Join your class and keep your learning on track.' : 'Pick up right where you left off.'}</p></div>
      ${state.authError ? `<div class="connection-alert">${escapeHtml(state.authError)}</div>` : ''}${state.authNotice ? `<div class="auth-success" role="status">${escapeHtml(state.authNotice)}</div>` : ''}<form id="auth-form" class="auth-form" autocomplete="off">
        ${isRegister ? `<label class="field"><span>Full name</span><input name="name" placeholder="e.g. Jordan Lee" autocomplete="name" required minlength="2"></label>` : ''}
        <label class="field"><span>Email address</span><div class="input-wrap"><span class="input-icon">${icon('users', 17)}</span><input name="email" type="email" placeholder="you@school.edu" autocomplete="${isRegister ? 'email' : 'off'}" required></div></label>
        <label class="field"><span>Password</span><div class="input-wrap"><span class="input-icon">${icon('shield', 17)}</span><input name="password" type="password" placeholder="${isRegister ? 'At least 8 characters' : 'Enter your password'}" autocomplete="${isRegister ? 'new-password' : 'current-password'}" required minlength="8" maxlength="256"><button class="password-toggle" type="button" data-action="toggle-password" aria-label="Show password">Show</button></div></label>
        ${isRegister ? `<label class="field"><span>Confirm password</span><div class="input-wrap"><span class="input-icon">${icon('shield', 17)}</span><input name="confirm_password" type="password" placeholder="Enter your password again" autocomplete="new-password" required minlength="8" maxlength="256"><button class="password-toggle" type="button" data-action="toggle-password" aria-label="Show password">Show</button></div></label><small class="auth-security-note">Use at least 8 characters and include one special character, such as !@#$%.</small>` : ''}
        ${!isRegister ? `<div class="auth-meta"><label class="check-label"><input type="checkbox" name="remember_me" checked><span>Remember me</span></label><a href="#" data-action="forgot">Forgot password?</a></div>` : ''}
        ${!isRegister ? '<small class="auth-security-note">5 failed sign-ins pause access for 15 minutes.</small>' : ''}
        <div id="auth-error" class="form-error" role="alert"></div>
        <button class="button button--primary button--wide auth-submit" type="submit">${isRegister ? 'Create account' : 'Sign in'} <span>${icon('arrow', 17)}</span></button>
      </form>
      <p class="auth-switch">${isRegister ? 'Already have an account?' : 'New to RERF?'} <button type="button" data-action="auth-switch">${isRegister ? 'Sign in' : 'Create an account'}</button></p>
      <div class="auth-legal">By continuing, you agree to our <a href="#" data-action="legal">Terms of service</a> and <a href="#" data-action="legal">Privacy policy</a>.</div>`);
}

function renderPasswordResetRequest() {
  renderAuthFrame(`<div class="auth-heading"><span class="eyebrow">ACCOUNT RECOVERY</span><h2>Reset your password</h2><p>Enter the email address on your account and we’ll send a one-time code.</p></div>
    ${state.authError ? `<div class="connection-alert">${escapeHtml(state.authError)}</div>` : ''}${state.authNotice ? `<div class="auth-success" role="status">${escapeHtml(state.authNotice)}</div>` : ''}
    <form id="password-reset-request-form" class="auth-form" autocomplete="on"><label class="field"><span>Email address</span><div class="input-wrap"><span class="input-icon">${icon('users', 17)}</span><input name="email" type="email" placeholder="you@school.edu" autocomplete="email" required></div></label><div class="form-error" role="alert"></div><button class="button button--primary button--wide auth-submit" type="submit">Send verification code <span>${icon('arrow', 17)}</span></button></form>
    <p class="auth-switch"><button type="button" data-action="back-login">Back to sign in</button></p><div class="auth-legal">For your security, we won’t reveal whether an email address has an account.</div>`);
}

function renderPasswordResetConfirm() {
  const hasRecovery = Boolean(state.resetToken || state.resetChallenge);
  const isOtp = Boolean(state.resetChallenge);
  const expiredMessage = !hasRecovery ? `<div class="connection-alert">Request a one-time code to continue.</div>` : '';
  const otpField = isOtp ? `<label class="field"><span>Verification code</span><div class="input-wrap"><span class="input-icon">${icon('shield', 17)}</span><input name="otp" type="text" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="Enter the 6-digit code" autocomplete="one-time-code" required></div></label>` : '';
  const form = hasRecovery ? `<form id="password-reset-confirm-form" class="auth-form" autocomplete="off">${otpField}<label class="field"><span>New password</span><div class="input-wrap"><span class="input-icon">${icon('shield', 17)}</span><input name="password" type="password" placeholder="At least 8 characters" autocomplete="new-password" required minlength="8" maxlength="256"></div></label><label class="field"><span>Confirm new password</span><div class="input-wrap"><span class="input-icon">${icon('shield', 17)}</span><input name="confirm_password" type="password" placeholder="Enter it again" autocomplete="new-password" required minlength="8" maxlength="256"></div></label><small class="auth-security-note">Include one special character, such as !@#$%.</small><div class="form-error" role="alert"></div><button class="button button--primary button--wide auth-submit" type="submit">Update password <span>${icon('arrow', 17)}</span></button></form>` : '';
  const title = isOtp ? 'Enter your code and choose a new password' : 'Choose a new password';
  const description = isOtp ? 'Enter the 6-digit code sent to your email before it expires.' : 'Use a strong password you don’t use anywhere else.';
  const footerLabel = state.resetToken ? 'Remembered your password?' : 'Didn’t receive a code?';
  const footerAction = state.resetToken ? 'back-login' : 'forgot';
  const footerButton = state.resetToken ? 'Sign in' : 'Request a new code';
  renderAuthFrame(`<div class="auth-heading"><span class="eyebrow">ACCOUNT RECOVERY</span><h2>${title}</h2><p>${description}</p></div>${state.authNotice ? `<div class="auth-success" role="status">${escapeHtml(state.authNotice)}</div>` : ''}${expiredMessage}${state.authError ? `<div class="connection-alert">${escapeHtml(state.authError)}</div>` : ''}${form}<p class="auth-switch">${footerLabel} <button type="button" data-action="${footerAction}">${footerButton}</button></p>`);
}

const navItems = () => isStaff() ? [
  { id: 'overview', label: 'Overview', icon: 'grid', group: 'WORKSPACE' },
  { id: 'examinations', label: 'Examinations', icon: 'clipboard', group: 'WORKSPACE', badge: state.dashboard?.stats.exams },
  { id: 'students', label: 'Students', icon: 'users', group: 'MANAGE' },
  ...(state.user.role === 'admin' ? [{ id: 'faculty', label: 'Faculty', icon: 'users', group: 'MANAGE' }] : []),
  { id: 'results', label: 'Results', icon: 'award', group: 'MANAGE' },
  { id: 'reports', label: 'Analytics', icon: 'chart', group: 'INSIGHTS' },
  { id: 'proctoring', label: 'Proctoring', icon: 'shield', group: 'INSIGHTS', alert: state.dashboard?.stats.alerts },
  ...(state.user.role === 'admin' ? [{ id: 'admin-tools', label: 'Administration', icon: 'shield', group: 'SYSTEM' }, { id: 'settings', label: 'Settings', icon: 'spark', group: 'SYSTEM' }] : []),
  { id: 'security', label: 'Security', icon: 'shield', group: 'SYSTEM' },
] : [
  { id: 'overview', label: 'My overview', icon: 'grid', group: 'YOUR SPACE' },
  { id: 'examinations', label: 'Examinations', icon: 'clipboard', group: 'YOUR SPACE' },
  { id: 'my-results', label: 'My results', icon: 'award', group: 'LEARNING' },
  { id: 'performance', label: 'Performance', icon: 'chart', group: 'LEARNING' },
  { id: 'security', label: 'Security', icon: 'shield', group: 'ACCOUNT' },
];

function sidebar() {
  const items = navItems();
  let group = '';
  const nav = items.map((item) => {
    const heading = item.group !== group ? `<div class="nav-heading">${item.group}</div>` : '';
    group = item.group;
    return `${heading}<button class="nav-item ${state.page === item.id ? 'is-active' : ''}" data-action="navigate" data-page="${item.id}"><span class="nav-icon">${icon(item.icon, 18)}</span><span>${item.label}</span>${item.badge ? `<span class="nav-count">${item.badge}</span>` : ''}${item.alert ? `<span class="nav-alert">${item.alert}</span>` : ''}</button>`;
  }).join('');
  return `<aside class="sidebar"><div class="sidebar-brand">${brandLockup('sidebar-lockup')}<button class="sidebar-collapse" aria-label="Collapse menu">${icon('chevron', 16)}</button></div><div class="workspace-switch"><span class="workspace-avatar">${isStaff() ? 'R' : 'S'}</span><span><strong>${isStaff() ? 'Regent Education' : 'My classroom'}</strong><small>${isStaff() ? 'Faculty workspace' : 'Student workspace'}</small></span><span class="switch-dots">•••</span></div><nav class="side-nav">${nav}</nav><div class="sidebar-bottom"><button class="help-link" data-action="help">${icon('book', 17)} <span>Help & support</span><span class="help-shortcut">?</span></button><div class="profile-row"><span class="profile-avatar ${isStaff() ? 'avatar-admin' : ''}">${initials(state.user.name)}</span><span class="profile-copy"><strong>${escapeHtml(state.user.name)}</strong><small>${state.user.role === 'admin' ? 'Administrator' : state.user.role === 'faculty' ? 'Faculty' : escapeHtml(state.user.student_id || '')}</small></span><button class="profile-menu" data-action="logout" title="Sign out">${icon('logout', 17)}</button></div></div></aside>`;
}

function topbar() {
  const labels = { overview: 'Overview', examinations: 'Examinations', students: 'Students', faculty: 'Faculty', 'admin-tools': 'Administration', settings: 'Settings', security: 'Security', results: isStaff() ? 'Results' : 'My results', 'my-results': 'My results', performance: 'Performance', reports: 'Analytics', proctoring: 'Proctoring' };
  const searchable = ['examinations', 'students', 'faculty', 'results', 'my-results'].includes(state.page);
  const search = searchable ? `<label class="search-box">${icon('search', 17)}<input id="global-search" placeholder="Search this list…" value="${escapeHtml(state.search)}"><kbd>⌘ K</kbd></label>` : '';
  return `<header class="topbar"><div class="breadcrumb"><span>Workspace</span>${icon('chevron', 14)}<strong>${labels[state.page] || 'Overview'}</strong></div><div class="topbar-right">${search}<button class="icon-button notification-button" data-action="navigate" data-page="${isStaff() ? 'proctoring' : 'my-results'}" title="Notifications">${icon('bell', 18)}${state.dashboard?.stats.alerts ? '<span class="notification-dot"></span>' : ''}</button><span class="topbar-divider"></span><button class="topbar-user" data-action="profile"><span class="profile-avatar profile-avatar--small ${isStaff() ? 'avatar-admin' : ''}">${initials(state.user.name)}</span><span>${escapeHtml(state.user.name.split(' ')[0])}</span></button></div></header>`;
}

function pageContent() {
  const map = { overview: overviewPage, examinations: examsPage, students: studentsPage, faculty: facultyPage, 'admin-tools': adminToolsPage, settings: workspaceSettingsPage, security: securityCenterPage, results: resultsPage, 'my-results': resultsPage, performance: performancePage, reports: analyticsPage, proctoring: proctorPage };
  return (map[state.page] || overviewPage)();
}

function pageIntro(kicker, title, text, action = '') {
  return `<div class="page-intro"><div><div class="eyebrow">${kicker}</div><h1>${title}</h1><p>${text}</p></div>${action}</div>`;
}
function statCard(label, value, detail, iconName, trend = '', color = 'blue') {
  return `<article class="stat-card"><div class="stat-top"><span class="stat-label">${label}</span><span class="stat-icon stat-icon--${color}">${icon(iconName, 18)}</span></div><div class="stat-value">${value}</div><div class="stat-bottom"><span class="stat-detail">${trend ? `<span class="trend-up">↗ ${trend}</span> ` : ''}${detail}</span><span class="stat-sparkline sparkline--${color}"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span></div></article>`;
}
function scorePill(percentage) { return `<span class="score-pill ${percentage >= 80 ? 'score-good' : percentage >= 60 ? 'score-mid' : 'score-low'}">${percentage}%</span>`; }

function studentStudyFocus(results = []) {
  const subjectTotals = new Map();
  for (const result of results) {
    const subject = result.subject || 'General';
    const entry = subjectTotals.get(subject) || { total: 0, count: 0 };
    entry.total += Number(result.percentage || 0);
    entry.count += 1;
    subjectTotals.set(subject, entry);
  }
  const focus = [...subjectTotals.entries()]
    .map(([subject, entry]) => ({ subject, average: Math.round(entry.total / entry.count), count: entry.count }))
    .sort((a, b) => a.average - b.average)[0];
  const title = focus ? `Your current focus: ${escapeHtml(focus.subject)}` : 'Build your study profile';
  const description = focus
    ? `${focus.average}% average across ${focus.count} ${focus.count === 1 ? 'result' : 'results'}. Review your progress and plan a little extra practice for this subject.`
    : 'Your subject insights will appear after your first completed examination.';
  return `<section class="panel dashboard-insight-card dashboard-insight-card--student"><span class="dashboard-insight-icon">${icon('spark', 18)}</span><div class="dashboard-insight-copy"><div class="eyebrow">PERSONAL STUDY INSIGHT</div><h2>${title}</h2><p>${description}</p></div><button class="button button--soft button--small" data-action="navigate" data-page="performance">View progress ${icon('arrow', 14)}</button></section>`;
}

function staffSupportReview(queue = []) {
  const rows = queue.map((student) => `<div class="support-review-row"><span class="support-review-avatar">${initials(student.student)}</span><span class="support-review-person"><strong>${escapeHtml(student.student)}</strong><small>${escapeHtml(student.student_id || 'Student')} · ${student.recent_attempts} recent results</small></span><span class="support-review-score"><strong>${student.recent_average}%</strong><small>recent avg.</small></span><button class="button button--soft button--small" data-action="review-support-student" data-student-name="${escapeHtml(student.student)}">Review</button></div>`).join('');
  const empty = `<div class="support-review-empty"><strong>No support signals right now</strong><p>This list appears when a student has at least two recent results averaging below 60%.</p></div>`;
  return `<section class="panel dashboard-insight-card dashboard-insight-card--staff"><div class="dashboard-insight-heading"><div><div class="eyebrow">FACULTY FOLLOW-UP</div><h2>Recent scores to review</h2></div><span class="insight-count">${queue.length} ${queue.length === 1 ? 'student' : 'students'}</span></div><div class="support-review-list">${rows || empty}</div><p class="support-review-note">Support signal only. Review each student’s context before reaching out.</p></section>`;
}

function overviewPage() {
  const data = state.dashboard || { stats: {}, upcoming: [], recent: [], my_results: [] };
  const admin = isStaff();
  const administrator = state.user?.role === 'admin';
  const stats = data.stats || {};
  const greeting = new Intl.DateTimeFormat('en', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date());
  const today = new Intl.DateTimeFormat('en', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date()).toUpperCase();
  const hello = Number(greeting) < 12 ? 'Good morning' : Number(greeting) < 17 ? 'Good afternoon' : 'Good evening';
  const upcoming = data.upcoming || [];
  const recent = admin ? (data.recent || []) : (data.my_results || []);
  const latest = recent.slice(0, 4);
  const trendChange = data.trend?.length >= 2 ? data.trend.at(-1) - data.trend[0] : null;
  const nextExam = admin ? null : upcoming[0];
  const examRows = upcoming.slice(0, 3).map((exam, index) => `<div class="exam-row"><span class="subject-icon subject-icon--${index % 3}">${icon(index % 2 ? 'book' : 'clipboard', 17)}</span><span class="exam-row-main"><strong>${escapeHtml(exam.title)}</strong><small>${escapeHtml(exam.subject)} <i>·</i> ${exam.question_count} questions</small></span><span class="exam-row-date"><strong>${fmtDate(exam.start_at)}</strong><small>${exam.duration} min</small></span><span class="exam-row-action">${admin ? `<span class="status-tag status-upcoming">Upcoming</span>` : exam.completed ? scorePill(pct(exam.score, exam.total_points || exam.question_count)) : `<span class="exam-row-actions"><button class="text-action" data-action="take-exam" data-id="${exam.id}">View exam ${icon('chevron', 14)}</button></span>`}</span></div>`).join('') || `<div class="empty-inline"><span>${icon('clipboard', 20)}</span><strong>All caught up</strong><p>No upcoming examinations to show.</p></div>`;
  const resultRows = latest.map((result) => `<div class="result-row"><span class="result-avatar">${initials(result.student)}</span><span class="result-row-main"><strong>${escapeHtml(result.student)}</strong><small>${escapeHtml(result.exam)}</small></span><span class="result-row-date">${fmtDate(result.submitted_at)}</span>${scorePill(result.percentage)}</div>`).join('') || `<div class="empty-inline"><strong>No results yet</strong><p>Completed exams will appear here.</p></div>`;
  const metricCards = admin ? `${statCard('Total students', stats.students ?? '—', 'Across all classes', 'users', '', 'blue')}${statCard('Open examinations', stats.exams ?? '—', 'Available in their schedule window', 'clipboard', '', 'mint')}${statCard('Average score', `${stats.average ?? 0}%`, 'Across all submissions', 'chart', '', 'violet')}${statCard('Completion rate', `${stats.completion ?? 0}%`, 'Student participation', 'award', '', 'amber')}` : `${statCard('Exams completed', stats.submissions ?? 0, 'Your completed attempts', 'clipboard', '', 'blue')}${statCard('Average score', `${stats.average ?? 0}%`, 'Across your attempts', 'chart', '', 'mint')}${statCard('Exams to take', upcoming.filter((exam) => !exam.completed).length, 'Ready when you are', 'clock', '', 'violet')}${statCard('Proctor flags', stats.alerts ?? 0, 'Recorded in your attempts', 'shield', '', 'amber')}`;
  const studentFocus = !admin ? `<section class="panel dashboard-focus-panel"><span class="dashboard-focus-icon">${icon(nextExam ? 'clipboard' : 'spark', 20)}</span><div class="dashboard-focus-copy"><div class="eyebrow">${nextExam ? 'YOUR NEXT STEP' : 'KEEP YOUR MOMENTUM'}</div><h2>${nextExam ? escapeHtml(nextExam.title) : upcoming.length ? 'You’re ready for what’s next.' : 'Explore your learning space.'}</h2><p>${nextExam ? `${escapeHtml(nextExam.subject)} · ${fmtDate(nextExam.start_at)} · ${nextExam.duration} minutes` : 'Check your results and progress, or browse assessments when they are available.'}</p></div><button class="button button--primary button--small" data-action="${nextExam ? 'take-exam' : 'navigate'}" ${nextExam ? `data-id="${escapeHtml(nextExam.id)}"` : 'data-page="examinations"'}>${nextExam ? 'View exam details' : 'Browse examinations'} ${icon('arrow', 14)}</button></section>` : '';
  const dashboardActions = admin ? `<section class="panel admin-ops-panel dashboard-actions-panel"><div class="panel-heading"><div><div class="eyebrow">${administrator ? 'ADMIN SHORTCUTS' : 'TEACHING SHORTCUTS'}</div><h2>${administrator ? 'Run your workspace' : 'Your teaching workspace'}</h2></div><span class="status-tag ${(stats.suspended_attempts || 0) ? 'status-review' : 'status-active'}">${(stats.suspended_attempts || 0) ? `${stats.suspended_attempts} attempts need review` : 'No suspended attempts'}</span></div><div class="admin-ops-grid">${administrator ? `<button class="admin-op-card" data-action="open-modal" data-modal="exam"><span class="admin-op-icon admin-op-icon--mint">${icon('plus', 18)}</span><span><strong>Create examination</strong><small>Build and schedule an assessment</small></span>${icon('chevron', 15)}</button><button class="admin-op-card" data-action="navigate" data-page="admin-tools"><span class="admin-op-icon">${icon('users', 18)}</span><span><strong>Manage accounts</strong><small>Students, faculty and administrators</small></span>${icon('chevron', 15)}</button><button class="admin-op-card" data-action="navigate" data-page="proctoring"><span class="admin-op-icon admin-op-icon--amber">${icon('shield', 18)}</span><span><strong>Review proctoring</strong><small>${stats.alerts || 0} alerts · ${stats.suspended_attempts || 0} suspended</small></span>${icon('chevron', 15)}</button><button class="admin-op-card" data-action="navigate" data-page="reports"><span class="admin-op-icon admin-op-icon--mint">${icon('chart', 18)}</span><span><strong>View analytics</strong><small>Scores and class trends</small></span>${icon('chevron', 15)}</button>` : `<button class="admin-op-card" data-action="open-modal" data-modal="exam"><span class="admin-op-icon admin-op-icon--mint">${icon('plus', 18)}</span><span><strong>Create examination</strong><small>Build and schedule an assessment</small></span>${icon('chevron', 15)}</button><button class="admin-op-card" data-action="navigate" data-page="students"><span class="admin-op-icon">${icon('users', 18)}</span><span><strong>Manage students</strong><small>View classes and student accounts</small></span>${icon('chevron', 15)}</button><button class="admin-op-card" data-action="navigate" data-page="results"><span class="admin-op-icon admin-op-icon--mint">${icon('award', 18)}</span><span><strong>Review results</strong><small>${stats.submissions || 0} submitted attempts</small></span>${icon('chevron', 15)}</button><button class="admin-op-card" data-action="navigate" data-page="proctoring"><span class="admin-op-icon admin-op-icon--amber">${icon('shield', 18)}</span><span><strong>Review proctoring</strong><small>${stats.alerts || 0} alerts · ${stats.suspended_attempts || 0} suspended</small></span>${icon('chevron', 15)}</button>`}</div></section>` : `<section class="panel admin-ops-panel dashboard-actions-panel"><div class="panel-heading"><div><div class="eyebrow">QUICK LINKS</div><h2>Keep learning</h2></div><span class="status-tag status-active">${upcoming.length} upcoming</span></div><div class="admin-ops-grid"><button class="admin-op-card" data-action="navigate" data-page="examinations"><span class="admin-op-icon admin-op-icon--mint">${icon('clipboard', 18)}</span><span><strong>Browse examinations</strong><small>See upcoming and past work</small></span>${icon('chevron', 15)}</button><button class="admin-op-card" data-action="navigate" data-page="my-results"><span class="admin-op-icon">${icon('award', 18)}</span><span><strong>View my results</strong><small>Review scores and feedback</small></span>${icon('chevron', 15)}</button><button class="admin-op-card" data-action="navigate" data-page="performance"><span class="admin-op-icon admin-op-icon--amber">${icon('chart', 18)}</span><span><strong>Track my progress</strong><small>See how scores change over time</small></span>${icon('chevron', 15)}</button></div></section>`;
  const dashboardInsight = admin ? staffSupportReview(data.support_queue || []) : studentStudyFocus(data.my_results || []);
  const dashboardDescription = administrator ? 'Workspace health, assessment activity and account oversight.' : admin ? 'Your classes, assessments and student progress in one place.' : 'A little progress each day adds up. Here’s yours so far.';
  return `<section class="welcome-strip"><div><div class="welcome-date">${today} <span class="welcome-live"><i></i> LIVE WORKSPACE</span></div><h1>${hello}, ${escapeHtml(state.user.name.split(' ')[0])}<span class="wave">✳</span></h1><p>${dashboardDescription}</p></div><div class="welcome-mark"><div class="welcome-ring ring-a"></div><div class="welcome-ring ring-b"></div><span>✳</span></div></section>
    <div class="stats-grid">${metricCards}</div>${studentFocus}${dashboardActions}${dashboardInsight}
    <div class="content-grid content-grid--overview"><section class="panel panel--exams"><div class="panel-heading"><div><div class="eyebrow">UP NEXT</div><h2>${admin ? 'Upcoming examinations' : 'Your next examinations'}</h2></div><button class="button button--soft button--small" data-action="navigate" data-page="examinations">View all ${icon('arrow', 14)}</button></div><div class="exam-list">${examRows}</div></section><section class="panel panel--insights"><div class="panel-heading"><div><div class="eyebrow">AT A GLANCE</div><h2>${admin ? 'Class performance' : 'Your progress'}</h2></div><span class="period-select">All attempts</span></div><div class="chart-score"><strong>${admin ? `${stats.average || 0}%` : `${stats.average || 0}%`}</strong>${trendChange === null ? '' : `<span class="${trendChange >= 0 ? 'trend-up' : 'trend-down'}">${trendChange >= 0 ? '↗ +' : '↘ '}${Math.abs(trendChange)}%</span>`}</div>${miniChart(data.trend?.length ? data.trend : [0, 0])}<div class="chart-xlabels"><span>First attempt</span><span>Latest attempt</span></div><div class="chart-foot"><span><i class="legend-dot"></i> Assessment scores</span><span>Across attempts</span></div></section></div>
    <section class="panel recent-panel"><div class="panel-heading"><div><div class="eyebrow">RECENT ACTIVITY</div><h2>${admin ? 'Latest submissions' : 'Your latest results'}</h2></div><button class="button button--ghost button--small" data-action="navigate" data-page="${admin ? 'results' : 'my-results'}">See all ${icon('arrow', 14)}</button></div><div class="recent-list">${resultRows}</div></section>`;
}

function adminToolsPage() {
  if (state.user?.role !== 'admin') return overviewPage();
  const stats = state.dashboard?.stats || {};
  const createAdminAction = `<button class="button button--primary" data-action="open-modal" data-modal="admin">${icon('plus', 17)} Create admin account</button>`;
  return `${pageIntro('ADMINISTRATOR ONLY', 'Administration', 'Privileged workspace controls for accounts, assessments, security and review.', createAdminAction)}<div class="stats-grid">${statCard('Students', stats.students ?? 0, 'Managed accounts', 'users', '', 'blue')}${statCard('Faculty', stats.faculty ?? 0, 'Workspace staff', 'users', '', 'mint')}${statCard('Administrators', stats.admins ?? 0, 'Privileged accounts', 'shield', '', 'violet')}${statCard('Suspended attempts', stats.suspended_attempts ?? 0, 'Awaiting faculty review', 'shield', '', 'amber')}</div><section class="panel admin-control-panel"><div class="panel-heading"><div><div class="eyebrow">ADMIN CONTROLS</div><h2>Manage the workspace</h2></div><span class="status-tag status-active">Administrator access</span></div><div class="admin-ops-grid"><button class="admin-op-card" data-action="navigate" data-page="faculty"><span class="admin-op-icon">${icon('users', 18)}</span><span><strong>Faculty accounts</strong><small>Add, edit, suspend or remove staff</small></span>${icon('chevron', 15)}</button><button class="admin-op-card" data-action="navigate" data-page="students"><span class="admin-op-icon">${icon('users', 18)}</span><span><strong>Student accounts</strong><small>Manage access and enrollment</small></span>${icon('chevron', 15)}</button><button class="admin-op-card" data-action="open-modal" data-modal="exam"><span class="admin-op-icon admin-op-icon--mint">${icon('plus', 18)}</span><span><strong>Create examination</strong><small>Build and schedule an assessment</small></span>${icon('chevron', 15)}</button><button class="admin-op-card" data-action="navigate" data-page="proctoring"><span class="admin-op-icon admin-op-icon--amber">${icon('shield', 18)}</span><span><strong>Proctoring review</strong><small>${stats.alerts || 0} alerts · ${stats.suspended_attempts || 0} suspended</small></span>${icon('chevron', 15)}</button><button class="admin-op-card" data-action="navigate" data-page="results"><span class="admin-op-icon admin-op-icon--mint">${icon('award', 18)}</span><span><strong>Results and reports</strong><small>Review scores and performance</small></span>${icon('chevron', 15)}</button></div></section><section class="panel admin-security-panel"><span class="admin-op-icon admin-op-icon--amber">${icon('shield', 19)}</span><div><div class="eyebrow">SIGN-IN SAFEGUARDS</div><h2>Login rate limiting is active</h2><p>Twenty failed sign-in attempts for the same email and client IP pause sign-in for 15 minutes.</p></div><span class="status-tag status-active">Protected</span></section>`;
}

function workspaceSettingsPage() {
  if (state.user?.role !== 'admin') return overviewPage();
  const settings = state.workspaceSettings || { allow_student_registration: true, default_exam_duration: 45, default_question_points: 1, proctor_violation_limit: 3 };
  return `${pageIntro('WORKSPACE CONFIGURATION', 'Settings', 'Set enrollment, assessment defaults and proctoring rules for your workspace.')}<form id="workspace-settings-form" class="panel workspace-settings-form"><div class="settings-section"><div><div class="eyebrow">ACCOUNT ACCESS</div><h2>Student enrollment</h2><p>Control whether students can create their own accounts from the sign-in page.</p></div><label class="settings-toggle"><span><strong>Allow student self-registration</strong><small>Faculty can still add student accounts when this is off.</small></span><input type="checkbox" name="allow_student_registration" ${settings.allow_student_registration ? 'checked' : ''}><i aria-hidden="true"></i></label></div><div class="settings-divider"></div><div class="settings-section"><div><div class="eyebrow">ASSESSMENT DEFAULTS</div><h2>New examination defaults</h2><p>These values prefill the exam builder. Faculty can adjust them for each examination.</p></div><div class="workspace-settings-grid"><label class="field"><span>Duration <small>(minutes)</small></span><input type="number" name="default_exam_duration" min="10" max="240" value="${escapeHtml(settings.default_exam_duration)}" required><small class="field-hint">Between 10 and 240 minutes.</small></label><label class="field"><span>Points per question</span><input type="number" name="default_question_points" min="1" max="100" value="${escapeHtml(settings.default_question_points)}" required><small class="field-hint">Between 1 and 100 points.</small></label></div></div><div class="settings-divider"></div><div class="settings-section"><div><div class="eyebrow">EXAM INTEGRITY</div><h2>Proctoring threshold</h2><p>Attempts are paused for faculty review once the warning limit is reached. This applies to active examinations too.</p></div><label class="field settings-warning-limit"><span>Warnings before suspension</span><input type="number" name="proctor_violation_limit" min="1" max="10" value="${escapeHtml(settings.proctor_violation_limit)}" required><small class="field-hint">Between 1 and 10 warnings.</small></label></div><div id="workspace-settings-error" class="form-error" role="alert"></div><div class="settings-form-footer"><span class="muted">Changes are saved for the whole workspace.</span><button class="button button--primary" type="submit">Save settings ${icon('arrow', 15)}</button></div></form>`;
}

function miniChart(values) {
  const chartValues = values.length > 1 ? values : [values[0] || 0, values[0] || 0];
  const points = chartValues.map((value, index) => `${index * 100 / (chartValues.length - 1)},${100 - value}`).join(' ');
  const area = `0,100 ${points} 100,100`;
  return `<div class="mini-chart"><svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="Performance trend chart"><defs><linearGradient id="chart-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#7895f7" stop-opacity=".22"/><stop offset="100%" stop-color="#7895f7" stop-opacity="0"/></linearGradient></defs><path class="chart-gridline" d="M0 25h100M0 50h100M0 75h100"/><polygon points="${area}" fill="url(#chart-fill)"/><polyline points="${points}" fill="none" stroke="#6688f6" stroke-width="2.2" vector-effect="non-scaling-stroke" stroke-linecap="round" stroke-linejoin="round"/><circle cx="100" cy="${100 - chartValues.at(-1)}" r="2.8" fill="#fff" stroke="#6688f6" stroke-width="2" vector-effect="non-scaling-stroke"/></svg></div>`;
}

function examsPage() {
  const admin = isStaff();
  const action = admin ? `<button class="button button--primary" data-action="open-modal" data-modal="exam">${icon('plus', 17)} Create examination</button>` : '';
  const list = state.exams.filter((exam) => {
    const match = `${exam.title} ${exam.subject}`.toLowerCase().includes(state.search.toLowerCase());
    const matchesFilter = state.examFilter === 'all' || (state.examFilter === 'upcoming' && exam.status === 'upcoming') || (state.examFilter === 'completed' && (exam.status === 'completed' || exam.completed)) || (state.examFilter === 'expired' && exam.status === 'expired');
    return match && matchesFilter;
  });
  const cards = list.map((exam, index) => {
    const statusLabel = exam.status === 'expired' ? 'Expired' : exam.status === 'completed' ? 'Completed' : 'Upcoming';
    const statusClass = exam.status === 'expired' ? 'status-review' : exam.status === 'completed' ? 'status-completed' : 'status-upcoming';
    const studentCanOpen = !exam.completed && exam.status !== 'completed' && (exam.status !== 'expired' || exam.can_resume);
    const studentAction = exam.status === 'expired' ? 'Continue examination' : 'View examination';
    const expiry = exam.expires_at ? `<p class="exam-card-expiry">Expires ${fmtDate(exam.expires_at, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</p>` : '';
    return `<article class="exam-card"><div class="exam-card-top"><span class="exam-subject subject-icon--${index % 3}">${icon(index % 2 ? 'book' : 'clipboard', 18)} ${escapeHtml(exam.subject)}</span></div><h3>${escapeHtml(exam.title)}</h3><p class="exam-card-date">${icon('clock', 15)} ${fmtDate(exam.start_at, { weekday: 'short', month: 'short', day: 'numeric' })} <i>·</i> ${exam.duration} minutes</p>${expiry}<div class="exam-card-divider"></div><div class="exam-card-bottom"><span>${icon('clipboard', 15)} ${exam.question_count} questions</span>${exam.completed ? `<span class="exam-completed">${icon('award', 15)} ${pct(exam.score, exam.total_points || exam.question_count)}% score</span>` : `<span class="status-tag ${statusClass}">${statusLabel}</span>`}</div>${admin ? `<div class="management-actions"><button class="button button--soft button--small" data-action="edit-exam" data-id="${exam.id}">Edit</button><button class="button button--danger-quiet" data-action="delete-exam" data-id="${exam.id}">Delete</button></div>` : studentCanOpen ? `<div class="exam-card-actions"><button class="button button--primary button--small exam-card-action" data-action="take-exam" data-id="${exam.id}">${studentAction} ${icon('arrow', 14)}</button></div>` : ''}</article>`;
  }).join('');
  return `${pageIntro(admin ? 'ASSESSMENT MANAGEMENT' : 'YOUR ASSESSMENTS', admin ? 'Examinations' : 'Available examinations', admin ? 'Create, schedule and manage assessments for your students.' : 'Your upcoming assessments, all in one place.', action)}<div class="filter-toolbar"><div class="filter-tabs">${['all', 'upcoming', 'completed', 'expired'].map((filter) => `<button class="filter-tab ${state.examFilter === filter ? 'is-active' : ''}" data-action="exam-filter" data-filter="${filter}">${filter[0].toUpperCase() + filter.slice(1)}</button>`).join('')}</div><span class="filter-count">${list.length} examinations</span></div>${cards ? `<div class="exam-card-grid">${cards}</div>` : `<div class="panel empty-state"><span class="empty-icon">${icon('clipboard', 24)}</span><h3>No examinations found</h3><p>${admin ? 'Create an examination to get started.' : 'There are no examinations matching your filter.'}</p>${admin ? `<button class="button button--primary" data-action="open-modal" data-modal="exam">${icon('plus', 16)} Create examination</button>` : ''}</div>`}`;
}

function studentsPage() {
  const query = state.search.toLowerCase();
  const students = state.students.filter((student) => `${student.name} ${student.email} ${student.student_id}`.toLowerCase().includes(query));
  const rows = students.map((student, index) => `<tr><td><span class="table-person"><span class="table-avatar avatar-tone-${index % 5}">${initials(student.name)}</span><span><strong>${escapeHtml(student.name)}</strong><small>${escapeHtml(student.email)}</small></span></span></td><td><span class="student-id">${escapeHtml(student.student_id || '—')}</span></td><td><span class="status-tag ${student.status === 'suspended' ? 'status-review' : 'status-active'}"><i></i> ${student.status === 'suspended' ? 'Suspended' : 'Active'}</span></td><td>${fmtDate(student.joined_at, { month: 'short', day: 'numeric', year: 'numeric' })}</td><td><div class="management-actions"><button class="button button--soft button--small" data-action="edit-student" data-id="${student.id}">Edit</button><button class="button button--ghost button--small" data-action="toggle-student" data-id="${student.id}" data-status="${student.status === 'suspended' ? 'active' : 'suspended'}">${student.status === 'suspended' ? 'Reactivate' : 'Suspend'}</button><button class="button button--danger-quiet" data-action="delete-student" data-id="${student.id}">Delete</button></div></td></tr>`).join('');
  return `${pageIntro('PEOPLE MANAGEMENT', 'Students', 'Manage profiles, account access and enrollment status.', `<button class="button button--primary" data-action="open-modal" data-modal="student">${icon('plus', 17)} Add student</button>`)}<section class="panel table-panel"><div class="table-toolbar"><div><strong>${students.length} students</strong><span> enrolled in your workspace</span></div><button class="button button--soft button--small" data-action="export-students">${icon('arrow', 15)} Export list</button></div><div class="table-scroll"><table class="data-table"><thead><tr><th>STUDENT</th><th>STUDENT ID</th><th>STATUS</th><th>JOINED</th><th>ACTIONS</th></tr></thead><tbody>${rows || `<tr><td colspan="5" class="table-empty">No students match your search.</td></tr>`}</tbody></table></div><div class="table-footer">Showing <strong>${students.length ? 1 : 0}–${students.length}</strong> of ${students.length} students <div class="pagination"><button disabled>‹</button><button class="is-current">1</button><button disabled>›</button></div></div></section>`;
}

function facultyPage() {
  const query = state.search.toLowerCase();
  const members = (state.faculty || []).filter((member) => `${member.name} ${member.email}`.toLowerCase().includes(query));
  const rows = members.map((member, index) => {
    const isAdmin = member.role === 'admin';
    const isCurrentAdmin = isAdmin && member.id === state.user.id;
    const accountActions = isCurrentAdmin ? '<span class="muted">Your account</span>' : `<div class="management-actions"><button class="button button--soft button--small" data-action="${isAdmin ? 'edit-admin' : 'edit-faculty'}" data-id="${member.id}">Edit</button><button class="button button--ghost button--small" data-action="${isAdmin ? 'toggle-admin' : 'toggle-faculty'}" data-id="${member.id}" data-status="${member.status === 'suspended' ? 'active' : 'suspended'}">${member.status === 'suspended' ? 'Reactivate' : 'Suspend'}</button><button class="button button--danger-quiet button--small" data-action="${isAdmin ? 'delete-admin' : 'delete-faculty'}" data-id="${member.id}">${isAdmin ? 'Remove' : 'Delete'}</button></div>`;
    return `<tr><td><span class="table-person"><span class="table-avatar avatar-tone-${index % 5}">${initials(member.name)}</span><span><strong>${escapeHtml(member.name)}</strong><small>${escapeHtml(member.email)}</small></span></span></td><td><span class="status-tag ${isAdmin ? 'status-review' : 'status-active'}">${isAdmin ? 'Administrator' : 'Faculty'}</span></td><td>${fmtDate(member.joined_at, { month: 'short', day: 'numeric', year: 'numeric' })}</td><td><span class="status-tag ${member.status === 'suspended' ? 'status-review' : 'status-active'}"><i></i> ${member.status === 'suspended' ? 'Suspended' : 'Active'}</span></td><td>${state.user.role === 'admin' ? accountActions : '<span class="muted">Admin only</span>'}</td></tr>`;
  }).join('');
  const action = state.user.role === 'admin' ? `<button class="button button--primary" data-action="open-modal" data-modal="faculty">${icon('plus', 17)} Add faculty</button>` : '';
  return `${pageIntro('WORKSPACE ACCESS', 'Faculty', 'Manage faculty and administrator accounts.', action)}<div class="faculty-note"><span>${icon('shield', 17)}</span><p><strong>Workspace access</strong> Administrators can edit, suspend or remove faculty and other administrator accounts. Your current administrator account is protected, and at least one active administrator must remain.</p></div><section class="panel table-panel"><div class="table-toolbar"><div><strong>${members.length} workspace accounts</strong><span> · Administrators and instructors</span></div></div><div class="table-scroll"><table class="data-table"><thead><tr><th>FACULTY MEMBER</th><th>ROLE</th><th>JOINED</th><th>STATUS</th><th>ACTIONS</th></tr></thead><tbody>${rows || `<tr><td colspan="5" class="table-empty">No accounts match your search.</td></tr>`}</tbody></table></div><div class="table-footer">Showing <strong>${members.length ? 1 : 0}–${members.length}</strong> of ${members.length} members <div class="pagination"><button disabled>‹</button><button class="is-current">1</button><button disabled>›</button></div></div></section>`;
}

function resultsPage() {
  const admin = isStaff();
  const query = state.search.toLowerCase();
  const records = state.results.filter((result) => `${result.student} ${result.exam} ${result.subject}`.toLowerCase().includes(query)).slice().sort((a, b) => {
    const order = new Date(a.submitted_at || 0) - new Date(b.submitted_at || 0);
    return state.resultsSort === 'newest' ? -order : order;
  });
  const rows = records.map((result, index) => `<tr><td><span class="table-person"><span class="table-avatar avatar-tone-${index % 5}">${initials(admin ? result.student : result.exam)}</span><span><strong>${escapeHtml(admin ? result.student : result.exam)}</strong><small>${escapeHtml(admin ? result.student_id : result.subject)}${result.manual ? ' · Manually managed' : ''}</small></span></span></td><td>${escapeHtml(result.exam)}</td><td>${fmtDate(result.submitted_at, { month: 'short', day: 'numeric', year: 'numeric' })}</td><td><div class="score-cell"><span class="score-track"><i style="width:${result.percentage}%"></i></span><strong>${result.score}/${result.total}</strong></div></td><td>${scorePill(result.percentage)}</td><td>${result.alerts ? `<span class="alert-count">${icon('shield', 14)} ${result.alerts}</span>` : '<span class="muted">—</span>'}</td>${admin ? `<td><div class="management-actions"><button class="button button--soft button--small" data-action="edit-result" data-id="${result.id}">Edit</button><button class="button button--danger-quiet" data-action="delete-result" data-id="${result.id}">Delete</button></div></td>` : ''}</tr>`).join('');
  const resultActions = `${admin ? `<button class="button button--primary" data-action="open-modal" data-modal="result">${icon('plus', 17)} Add result</button>` : ''}<button class="button button--soft" data-action="export-results">${icon('arrow', 15)} Export results</button>`;
  return `${pageIntro(admin ? 'ASSESSMENT INSIGHTS' : 'YOUR LEARNING', admin ? 'Results' : 'My results', admin ? 'Review and manage student outcomes.' : 'Every attempt is progress. Review your scores and keep moving forward.', resultActions)}<div class="result-summary-strip"><div><span>SUBMISSIONS</span><strong>${records.length}</strong></div><div><span>AVERAGE SCORE</span><strong>${Math.round(records.reduce((sum, record) => sum + record.percentage, 0) / Math.max(1, records.length))}%</strong></div><div><span>PROCTOR ALERTS</span><strong>${records.reduce((sum, record) => sum + record.alerts, 0)}</strong></div><div><span>PASSING SCORES</span><strong>${Math.round(records.filter((record) => record.percentage >= 60).length / Math.max(1, records.length) * 100)}%</strong></div></div><section class="panel table-panel"><div class="table-toolbar"><div><strong>All submissions</strong><span> · ${state.resultsSort === 'newest' ? 'Newest first' : 'Oldest first'}</span></div><button class="button button--ghost button--small" data-action="sort-results">${state.resultsSort === 'newest' ? 'Sort oldest first' : 'Sort newest first'}</button></div><div class="table-scroll"><table class="data-table"><thead><tr><th>${admin ? 'STUDENT' : 'EXAMINATION'}</th><th>ASSESSMENT</th><th>SUBMITTED</th><th>SCORE</th><th>GRADE</th><th>FLAGS</th>${admin ? '<th>ACTIONS</th>' : ''}</tr></thead><tbody>${rows || `<tr><td colspan="${admin ? 7 : 6}" class="table-empty">No results to display yet.</td></tr>`}</tbody></table></div><div class="table-footer">Showing <strong>${records.length ? 1 : 0}–${records.length}</strong> of ${records.length} submissions <div class="pagination"><button disabled>‹</button><button class="is-current">1</button><button disabled>›</button></div></div></section>`;
}

function performancePage() {
  const results = state.results.slice().reverse();
  const avg = state.performance?.average ?? Math.round(results.reduce((sum, item) => sum + item.percentage, 0) / Math.max(1, results.length));
  const projection = state.performance?.estimate;
  const bars = results.length ? results.map((item, index) => `<div class="performance-bar-item"><div class="performance-bar-label"><strong>${item.percentage}%</strong><span>${escapeHtml(item.subject)}</span></div><div class="performance-bar-track"><i style="height:${Math.max(8, item.percentage)}%;animation-delay:${index * 90}ms"></i></div><small>${fmtDate(item.submitted_at)}</small></div>`).join('') : '<div class="empty-inline">Complete an examination to start building your performance picture.</div>';
  const narrative = avg >= 85 ? 'You’re showing strong mastery across your assessments. Keep the steady pace.' : avg >= 65 ? 'You’re building good momentum. A little review in your lower scoring areas can make a real difference.' : 'Every attempt gives you useful information. Try reviewing your recent topics before the next assessment.';
  return `${pageIntro('YOUR LEARNING JOURNEY', 'Performance', 'A clear view of how your understanding is growing over time.')}
    <div class="performance-hero"><div><span class="eyebrow eyebrow--light">YOUR AVERAGE</span><div class="performance-big">${avg}<small>%</small></div><p>${escapeHtml(narrative)}</p></div><div class="performance-medal"><span>${icon('award', 32)}</span><div>STRONG<br>FOUNDATION</div><i>✳</i></div></div>
    <div class="content-grid content-grid--two"><section class="panel"><div class="panel-heading"><div><div class="eyebrow">BY EXAMINATION</div><h2>Score breakdown</h2></div></div><div class="performance-chart">${bars}</div></section><section class="panel"><div class="panel-heading"><div><div class="eyebrow">YOUR STRENGTHS</div><h2>Learning insights</h2></div><span class="insight-ai">${icon('spark', 14)} AI INSIGHT</span></div><div class="prediction-card"><span class="prediction-icon">${icon('trend', 19)}</span><div><small>ESTIMATED NEXT SCORE</small><strong>${projection === null || projection === undefined ? 'Building your picture' : `${projection}%`}</strong><p>${projection === null || projection === undefined ? 'Complete another assessment to reveal a score trend.' : `Based on your ${state.performance.assessments} recent attempts · ${state.performance.confidence}`}</p></div><span class="prediction-spark">✳</span></div><div class="insight-callout"><span class="insight-callout-icon">${icon('spark', 20)}</span><div><strong>Keep your rhythm</strong><p>${escapeHtml(narrative)}</p></div></div><div class="strength-row"><span class="strength-icon strength-icon--green">${icon('trend', 17)}</span><span><strong>Most recent subject</strong><small>${results.at(-1)?.subject || 'Keep practicing'} · ${results.length ? `${results.at(-1).percentage}% on latest exam` : 'Your first step'}</small></span><span class="strength-value">↗</span></div><div class="strength-row"><span class="strength-icon strength-icon--blue">${icon('clock', 17)}</span><span><strong>Average completion time</strong><small>Across completed examinations</small></span><strong class="strength-value">${results.length ? fmtTime(Math.round(results.reduce((sum, item) => sum + item.time_taken, 0) / results.length)) : '—'}</strong></div><button class="button button--soft button--wide" data-action="navigate" data-page="my-results">Review all results ${icon('arrow', 15)}</button></section></div>`;
}

function analyticsPage() {
  const data = state.analytics || { count: 0, average: 0, bands: {}, exams: [], alerts: 0 };
  const bandColors = ['#50b993', '#8297f2', '#efb74f', '#ee8c79'];
  const distribution = Object.entries(data.bands || {}).map(([label, count], index) => `<div class="distribution-row"><span class="distribution-dot" style="background:${bandColors[index]}"></span><span>${label}</span><strong>${count}</strong><div class="distribution-track"><i style="width:${Math.round(count / Math.max(1, data.count) * 100)}%;background:${bandColors[index]}"></i></div></div>`).join('');
  const rows = data.exams.map((exam) => `<div class="analytics-exam-row"><span class="subject-icon subject-icon--1">${icon('book', 16)}</span><span><strong>${escapeHtml(exam.title)}</strong><small>${escapeHtml(exam.subject)} · ${exam.attempts} attempts</small></span><span class="analytics-average">${exam.average}%<small>average</small></span></div>`).join('') || '<div class="empty-inline">Examination analytics will appear once students submit their work.</div>';
  const questionRows = (data.questions || []).map((question) => `<div class="question-analysis-row"><span><strong>${escapeHtml(question.prompt)}</strong><small>${escapeHtml(question.exam)} · ${question.attempts} responses</small></span><span class="accuracy-pill ${question.accuracy < 60 ? 'accuracy-low' : ''}">${question.accuracy}%<small>accuracy</small></span></div>`).join('') || '<div class="empty-inline">Question analysis will appear after the first submission.</div>';
  return `${pageIntro('MAKE INFORMED DECISIONS', 'Analytics', 'Meaningful trends across your assessments, at a glance.', `<button class="button button--soft" data-action="export-analytics">${icon('arrow', 15)} Download report</button>`)}<div class="stats-grid stats-grid--three">${statCard('Overall average', `${data.average}%`, 'Across all submissions', 'chart', '', 'blue')}${statCard('Completed attempts', data.count, 'Student submissions', 'clipboard', '', 'mint')}${statCard('Proctoring alerts', data.alerts, 'Flagged moments to review', 'shield', '', 'amber')}</div><div class="content-grid content-grid--two analytics-grid"><section class="panel"><div class="panel-heading"><div><div class="eyebrow">SCORE DISTRIBUTION</div><h2>How students are doing</h2></div><span class="period-select">All exams⌄</span></div><div class="distribution-total"><strong>${data.count}</strong><span>total submissions</span></div><div class="distribution-list">${distribution}</div></section><section class="panel"><div class="panel-heading"><div><div class="eyebrow">EXAMINATION BREAKDOWN</div><h2>Assessment outcomes</h2></div><button class="text-action" data-action="navigate" data-page="results">View results ${icon('chevron', 14)}</button></div><div class="analytics-exam-list">${rows}</div></section></div><section class="panel question-analysis-panel"><div class="panel-heading"><div><div class="eyebrow">ANSWER ANALYSIS</div><h2>Questions to revisit</h2></div><span class="insight-ai">${icon('spark', 14)} ITEM INSIGHT</span></div><div class="question-analysis-list">${questionRows}</div></section><div class="ai-note"><span class="ai-note-icon">${icon('spark', 19)}</span><div><strong>Performance outlook</strong><p>Class averages and score bands are calculated from submitted work. Use these trends to identify subjects that may benefit from more review time.</p></div><span class="ai-note-tag">INSIGHT SUMMARY</span></div>`;
}

function securitySessionRow(session, showAccount = false) {
  const account = showAccount ? `${session.name} · ${session.role}` : session.is_current ? 'This device' : 'Another sign-in';
  const accountDetail = showAccount ? `${session.email} · ` : '';
  const activeLabel = session.is_current ? 'Current' : 'Signed in';
  return `<div class="security-session-row"><span class="security-session-icon">${icon('shield', 17)}</span><span class="security-session-copy"><strong>${escapeHtml(account)}</strong><small>${escapeHtml(accountDetail)}${activeLabel} ${fmtDate(session.created_at, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })} · Active ${fmtDate(session.last_seen_at, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</small></span><span class="status-tag ${session.is_current ? 'status-active' : 'status-reviewed'}">${session.is_current ? 'This session' : 'Signed in'}</span>${session.is_current ? '' : `<button class="button button--soft button--small" data-action="revoke-security-session" data-session-id="${escapeHtml(session.id)}">End session</button>`}</div>`;
}

function securityCenterPage() {
  const center = state.securityCenter || { sessions: [], events: [] };
  const sessions = center.sessions || [];
  const ownSessions = sessions.filter((session) => session.user_id === state.user.id);
  const events = center.events || [];
  const isAdmin = state.user.role === 'admin';
  const isFaculty = state.user.role === 'faculty';
  const title = isAdmin ? 'Security center' : isFaculty ? 'Faculty account security' : 'Student account security';
  const intro = isAdmin
    ? 'Review workspace sign-ins, end sessions, and inspect recent security actions.'
    : 'Review sign-ins for your account and end any sessions you no longer recognize.';
  const ownAction = ownSessions.length > 1 ? `<button class="button button--soft button--small" data-action="revoke-other-sessions">Sign out other devices</button>` : '';
  const workspaceSessions = isAdmin ? sessions.filter((session) => session.user_id !== state.user.id) : [];
  const groupedSessions = new Map();
  workspaceSessions.forEach((session) => {
    if (!groupedSessions.has(session.user_id)) groupedSessions.set(session.user_id, []);
    groupedSessions.get(session.user_id).push(session);
  });
  const accountGroups = [...groupedSessions].map(([userId, rows]) => {
    const account = rows[0];
    const signOut = `<button class="button button--danger-quiet button--small" data-action="revoke-account-sessions" data-user-id="${escapeHtml(userId)}" data-user-name="${escapeHtml(account.name)}">End all sessions</button>`;
    return `<section class="security-account-group"><div class="security-account-heading"><span><strong>${escapeHtml(account.name)}</strong><small>${escapeHtml(account.email)} · ${escapeHtml(account.role)}</small></span><span class="security-account-actions"><small>${rows.length} ${rows.length === 1 ? 'session' : 'sessions'}</small>${signOut}</span></div>${rows.map((session) => securitySessionRow(session, false)).join('')}</section>`;
  }).join('');
  const eventRows = events.map((event) => `<div class="security-event-row"><span class="security-event-icon">${icon(event.label.includes('Password') ? 'shield' : 'clock', 16)}</span><span><strong>${escapeHtml(event.label)}</strong><small>${escapeHtml(event.actor === event.subject ? event.actor : `${event.actor} → ${event.subject}`)}${event.session_count ? ` · ${event.session_count} sessions` : ''}</small></span><time>${fmtDate(event.created_at, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</time></div>`).join('');
  const ownRows = ownSessions.map((session) => securitySessionRow(session)).join('');
  return `${pageIntro(isAdmin ? 'WORKSPACE PROTECTION' : 'ACCOUNT PROTECTION', title, intro)}<div class="stats-grid security-stats">${statCard('Your sessions', ownSessions.length, 'Current and recent sign-ins', 'shield', '', 'blue')}${isAdmin ? statCard('Other workspace sessions', workspaceSessions.length, 'Across active accounts', 'users', '', 'mint') : statCard('Account role', isFaculty ? 'Faculty' : 'Student', 'Protected by your sign-in', 'users', '', 'mint')}${statCard('Recent security actions', events.length, 'Sign-ins and account changes', 'clock', '', 'violet')}</div><section class="panel security-panel"><div class="panel-heading"><div><div class="eyebrow">YOUR ACCOUNT</div><h2>Your sign-in sessions</h2><p>Sessions expire automatically. End sign-ins you no longer use.</p></div>${ownAction}</div><div class="security-session-list">${ownRows || `<div class="empty-inline"><strong>No active sign-in sessions</strong><p>Refresh the page to check your account session.</p></div>`}</div></section>${isAdmin ? `<section class="panel security-panel"><div class="panel-heading"><div><div class="eyebrow">ADMINISTRATOR ACCESS</div><h2>Workspace sessions</h2><p>${center.workspace_sessions_truncated ? 'Showing the most recent 200 workspace sessions. Use account controls to revoke access.' : 'End a session or sign out every device for an account that needs access removed.'}</p></div><span class="status-tag status-active">Admin only</span></div><div class="security-account-list">${accountGroups || `<div class="empty-inline"><strong>No other active sessions</strong><p>New account sign-ins will appear here.</p></div>`}</div></section>` : ''}<section class="panel security-panel"><div class="panel-heading"><div><div class="eyebrow">AUDIT TRAIL</div><h2>Recent security activity</h2><p>${isAdmin ? 'Recent sign-ins and security actions across the workspace.' : 'Recent sign-ins and security changes for your account.'}</p></div></div><div class="security-event-list">${eventRows || `<div class="empty-inline"><strong>No security events yet</strong><p>Future sign-ins and password changes will appear here.</p></div>`}</div></section>`;
}

function proctorPage() {
  const items = state.alerts.map((alert, index) => `<div class="alert-row"><span class="alert-symbol ${alert.kind === 'multiple_faces' ? 'alert-symbol--red' : ''}">${icon(alert.kind === 'multiple_faces' ? 'users' : 'shield', 17)}</span><span class="alert-main"><strong>${escapeHtml(alert.message)}</strong><small>${escapeHtml(alert.student)} · ${escapeHtml(alert.exam)}</small></span><span class="alert-kind">${escapeHtml(alert.kind.replaceAll('_', ' '))}</span><span class="alert-time">${fmtDate(alert.created_at, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span><span class="status-tag ${index === 0 ? 'status-review' : 'status-reviewed'}">${index === 0 ? 'Review' : 'Logged'}</span></div>`).join('');
  const suspended = state.suspendedSessions.map((session) => `<div class="suspended-session-row"><span class="alert-symbol alert-symbol--red">${icon('shield', 17)}</span><span class="alert-main"><strong>${escapeHtml(session.student)} · ${escapeHtml(session.exam)}</strong><small>Suspended after ${Number(session.violation_count || 3)} rule violations${session.can_resume ? '' : ' · Outside scheduled window'}</small></span><span class="status-tag ${session.can_resume ? 'status-review' : 'status-reviewed'}">${session.can_resume ? 'Suspended' : 'Unavailable'}</span><button class="button button--soft button--small" data-action="resume-proctor-session" data-exam-id="${escapeHtml(session.exam_id)}" data-student-id="${escapeHtml(session.student_id)}" ${session.can_resume ? '' : 'disabled title="This attempt did not begin within the scheduled examination window."'}>Review &amp; re-enable</button></div>`).join('');
  const suspendedPanel = suspended ? `<section class="panel suspended-sessions-panel"><div class="table-toolbar"><div><strong>Suspended examinations</strong><span> · Faculty review required</span></div><span class="filter-count">${state.suspendedSessions.length}</span></div><div class="suspended-session-list">${suspended}</div></section>` : '';
  return `${pageIntro('INTEGRITY & TRUST', 'Proctoring activity', 'Review monitoring alerts and re-enable examinations after faculty review.', `<div class="intro-actions"><span class="proctor-live"><i></i> MONITORING ACTIVE</span><button class="button button--danger-quiet" data-action="clear-alerts" ${state.alerts.length ? '' : 'disabled'}>Clear activity</button></div>`)}<div class="proctor-summary"><div class="proctor-summary-icon">${icon('shield', 22)}</div><div><strong>${state.dashboard?.stats.alerts || 0} alerts recorded</strong><p>Face and camera status, tab focus, fullscreen, clipboard, and print activity are checked. The configured warning threshold suspends an attempt.</p></div><span class="proctor-privacy">${icon('shield', 14)} Camera video is not stored</span></div>${suspendedPanel}<section class="panel table-panel"><div class="table-toolbar"><div><strong>Recent activity</strong><span> · Latest first</span></div><span class="filter-count">${state.alerts.length} events</span></div><div class="alert-list">${items || `<div class="empty-state empty-state--compact"><span class="empty-icon">${icon('shield', 22)}</span><h3>No alerts to review</h3><p>Any monitoring flags will show up here.</p></div>`}</div></section><div class="ai-note"><span class="ai-note-icon">${icon('spark', 19)}</span><div><strong>Designed with student privacy in mind</strong><p>Face detection is processed on the student’s device. Only event type and timestamp are recorded to support a fair review.</p></div></div>`;
}

function profileModal() {
  const role = state.user.role === 'admin' ? 'Administrator' : state.user.role === 'faculty' ? 'Faculty' : 'Student';
  const passwordMinimum = state.user.role === 'admin' ? 12 : 8;
  return `<div class="modal-backdrop" data-action="close-modal"><section class="modal-card" role="dialog" aria-modal="true" aria-labelledby="modal-title" data-modal-card><div class="modal-header"><div><div class="eyebrow">ACCOUNT SETTINGS</div><h2 id="modal-title">Profile & security</h2><p>Update your name or change your sign-in password.</p></div><button class="icon-button" type="button" data-action="close-modal" aria-label="Close">${icon('close', 18)}</button></div><form id="profile-form"><div class="modal-body"><div class="form-grid"><label class="field field--full"><span>Full name</span><input name="name" value="${escapeHtml(state.user.name)}" required minlength="2" maxlength="120"></label><label class="field field--full"><span>Email address</span><input type="email" value="${escapeHtml(state.user.email)}" disabled></label><label class="field"><span>Account type</span><input value="${role}" disabled></label>${state.user.role === 'student' ? `<label class="field"><span>Student ID</span><input value="${escapeHtml(state.user.student_id || '—')}" disabled></label>` : ''}<label class="field field--full"><span>Current password <small>(required to change password)</small></span><input name="current_password" type="password" autocomplete="current-password"></label><label class="field"><span>New password</span><input name="new_password" type="password" autocomplete="new-password" minlength="${passwordMinimum}" maxlength="256" placeholder="Leave blank to keep it"></label><label class="field"><span>Confirm new password</span><input name="confirm_password" type="password" autocomplete="new-password" minlength="${passwordMinimum}" maxlength="256" placeholder="Re-enter new password"></label></div><div id="profile-form-error" class="form-error"></div></div><div class="modal-footer"><span class="modal-footnote">Use at least ${passwordMinimum} characters and one special character.</span><button class="button button--ghost" type="button" data-action="close-modal">Cancel</button><button class="button button--primary" type="submit">Save profile ${icon('arrow', 15)}</button></div></form></section></div>`;
}

function adminModal() {
  return `<div class="modal-backdrop" data-action="close-modal"><section class="modal-card" role="dialog" aria-modal="true" aria-labelledby="modal-title" data-modal-card><div class="modal-header"><div><div class="eyebrow">ADMINISTRATOR ACCESS</div><h2 id="modal-title">Create admin account</h2><p>This account will have full administrator access to RERF.</p></div><button class="icon-button" type="button" data-action="close-modal" aria-label="Close">${icon('close', 18)}</button></div><form id="admin-form"><div class="modal-body"><div class="form-grid"><label class="field field--full"><span>Full name</span><input name="name" required minlength="2" maxlength="120" placeholder="Administrator name"></label><label class="field field--full"><span>Email address</span><input name="email" type="email" autocomplete="off" required placeholder="admin@school.edu"></label><div class="admin-form-section field--full"><strong>New account credentials</strong><small>Use at least 12 characters and one special character, such as !@#$%.</small></div><label class="field"><span>New administrator password</span><input name="password" type="password" autocomplete="new-password" minlength="12" maxlength="256" required></label><label class="field"><span>Confirm new password</span><input name="confirm_password" type="password" autocomplete="new-password" minlength="12" maxlength="256" required></label></div><div id="admin-form-error" class="form-error"></div></div><div class="modal-footer"><span class="modal-footnote">New accounts are active immediately.</span><button class="button button--ghost" type="button" data-action="close-modal">Cancel</button><button class="button button--primary" type="submit">Create administrator ${icon('arrow', 15)}</button></div></form></section></div>`;
}

function renderModal() {
  if (state.modal === 'support') return supportModal();
  if (state.modal === 'exam') return examModal();
  if (state.modal === 'student') return studentModal();
  if (state.modal === 'faculty') return facultyModal();
  if (state.modal === 'result') return resultModal();
  if (state.modal === 'profile') return profileModal();
  if (state.modal === 'admin' && state.user?.role === 'admin') return adminModal();
  return '';
}
function localDateTime(value) {
  const date = new Date(value);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}
function questionCard(question, index) {
  const options = Array.isArray(question.options) ? question.options : ['', '', '', ''];
  return `<article class="question-editor" data-question-card><div class="question-editor-head"><strong>Question ${index + 1}</strong><button class="button button--danger-quiet" type="button" data-action="remove-question" data-index="${index}" ${state.questionDraft.length <= 1 ? 'disabled' : ''}>Remove</button></div><label class="field field--full"><span>Question</span><textarea data-field="prompt" rows="2" placeholder="Write the question" required>${escapeHtml(question.prompt || '')}</textarea></label><div class="question-option-heading"><span>Answer options</span><small>Select the correct answer</small></div><div class="question-option-list">${options.map((option, optionIndex) => `<div class="question-option-row"><label class="correct-choice" title="Mark as correct"><input type="radio" name="correct-${index}" value="${optionIndex}" ${Number(question.answer || 0) === optionIndex ? 'checked' : ''}><span></span></label><input class="field-input" data-field="option" data-option-index="${optionIndex}" value="${escapeHtml(option)}" placeholder="Option ${optionIndex + 1}" required><button class="icon-button option-remove" type="button" data-action="remove-option" data-question-index="${index}" data-option-index="${optionIndex}" aria-label="Remove option" ${options.length <= 2 ? 'disabled' : ''}>${icon('close', 15)}</button></div>`).join('')}</div><div class="question-editor-footer"><button class="button button--soft button--small" type="button" data-action="add-option" data-index="${index}" ${options.length >= 8 ? 'disabled' : ''}>${icon('plus', 14)} Add option</button><label class="field points-field"><span>Points</span><input data-field="points" type="number" min="1" max="1000" value="${Number(question.points || 1)}" required></label></div></article>`;
}
function readQuestionDraft() {
  return [...document.querySelectorAll('[data-question-card]')].map((card, index) => ({
    prompt: card.querySelector('[data-field="prompt"]')?.value || '',
    options: [...card.querySelectorAll('[data-field="option"]')].map((input) => input.value),
    answer: Number(card.querySelector(`input[name="correct-${index}"]:checked`)?.value ?? -1),
    points: Number(card.querySelector('[data-field="points"]')?.value || 1),
  }));
}
function captureExamDraft() {
  const form = document.querySelector('#exam-form');
  if (form) state.examFormDraft = { title: form.elements.title.value, subject: form.elements.subject.value, duration: form.elements.duration.value, start_at: form.elements.start_at.value, expires_at: form.elements.expires_at.value, shuffle_questions: form.elements.shuffle_questions.checked, shuffle_options: form.elements.shuffle_options.checked };
  state.questionDraft = readQuestionDraft();
}
function examModal() {
  const editing = Boolean(state.editingExam);
  const values = state.examFormDraft || {};
  const defaultStart = localDateTime(state.editingExam?.start_at || Date.now() + 86400000);
  const defaultExpiry = state.editingExam?.expires_at ? localDateTime(state.editingExam.expires_at) : '';
  const shuffleQuestions = Boolean(values.shuffle_questions ?? state.editingExam?.shuffle_questions);
  const shuffleOptions = Boolean(values.shuffle_options ?? state.editingExam?.shuffle_options);
  if (!state.questionDraft.length) state.questionDraft = [blankQuestion()];
  return `<div class="modal-backdrop" data-action="close-modal"><section class="modal-card modal-card--wide" role="dialog" aria-modal="true" aria-labelledby="modal-title" data-modal-card><div class="modal-header"><div><div class="eyebrow">ASSESSMENT BUILDER</div><h2 id="modal-title">${editing ? 'Edit examination' : 'Create examination'}</h2><p>Enter the details and build each question below.</p></div><button class="icon-button" type="button" data-action="close-modal" aria-label="Close">${icon('close', 18)}</button></div><form id="exam-form"><div class="modal-body"><div class="form-grid"><label class="field field--full"><span>Examination title</span><input name="title" value="${escapeHtml(values.title ?? state.editingExam?.title ?? '')}" placeholder="e.g. Cell Biology · Unit 4" required minlength="3"></label><label class="field"><span>Subject</span><input name="subject" value="${escapeHtml(values.subject ?? state.editingExam?.subject ?? '')}" placeholder="e.g. Biology" required></label><label class="field"><span>Duration <small>(minutes)</small></span><input name="duration" type="number" min="1" max="360" value="${escapeHtml(values.duration ?? state.editingExam?.duration ?? state.workspaceSettings?.default_exam_duration ?? 45)}" required></label><label class="field field--full"><span>Start date & time</span><input name="start_at" type="datetime-local" value="${escapeHtml(values.start_at ?? defaultStart)}" required></label><label class="field field--full"><span>Expiry date & time <small>(optional)</small></span><input name="expires_at" type="datetime-local" value="${escapeHtml(values.expires_at ?? defaultExpiry)}"><small class="field-hint">Students can start until this time. Existing attempts can finish.</small></label></div><section class="exam-variation-settings"><div><div class="eyebrow">EXAM VARIATION</div><strong>Reduce answer sharing</strong><p>Each student keeps the same randomized order when they resume.</p></div><div class="exam-variation-options"><label class="settings-toggle"><span><strong>Shuffle question order</strong><small>Present questions in a different order per attempt.</small></span><input type="checkbox" name="shuffle_questions" ${shuffleQuestions ? 'checked' : ''}><i aria-hidden="true"></i></label><label class="settings-toggle"><span><strong>Shuffle answer choices</strong><small>Reorder choices while keeping scoring accurate.</small></span><input type="checkbox" name="shuffle_options" ${shuffleOptions ? 'checked' : ''}><i aria-hidden="true"></i></label></div></section><div class="question-builder-toolbar"><div><strong>Questions</strong><small>Choose one correct option for each question.</small></div><button class="button button--soft button--small" type="button" data-action="add-question">${icon('plus', 15)} Add question</button></div><div id="question-builder">${state.questionDraft.map(questionCard).join('')}</div><div id="exam-form-error" class="form-error"></div></div><div class="modal-footer"><span class="modal-footnote">MCQ answers are scored automatically on submission.</span><button class="button button--ghost" type="button" data-action="close-modal">Cancel</button><button class="button button--primary" type="submit">${editing ? 'Save changes' : 'Create examination'} ${icon('arrow', 15)}</button></div></form></section></div>`;
}
function studentModal() {
  const student = state.editingStudent || {};
  const editing = Boolean(state.editingStudent);
  return `<div class="modal-backdrop" data-action="close-modal"><section class="modal-card" role="dialog" aria-modal="true" aria-labelledby="modal-title" data-modal-card><div class="modal-header"><div><div class="eyebrow">PEOPLE MANAGEMENT</div><h2 id="modal-title">${editing ? 'Edit student' : 'Add a student'}</h2><p>${editing ? 'Update profile details or set a new password.' : 'Create a student account for your workspace.'}</p></div><button class="icon-button" type="button" data-action="close-modal">${icon('close', 18)}</button></div><form id="student-form"><div class="modal-body"><div class="form-grid"><label class="field field--full"><span>Full name</span><input name="name" value="${escapeHtml(student.name || '')}" placeholder="e.g. Jordan Lee" required></label><label class="field field--full"><span>Email address</span><input type="email" name="email" value="${escapeHtml(student.email || '')}" placeholder="student@school.edu" required></label><label class="field"><span>Student ID</span><input name="student_id" value="${escapeHtml(student.student_id || '')}" placeholder="STU-2026-001" maxlength="40" pattern="[A-Za-z0-9_-]*"></label><label class="field"><span>${editing ? 'New password (optional)' : 'Temporary password'}</span><input type="password" name="password" minlength="8" maxlength="256" autocomplete="new-password" ${editing ? 'placeholder="Leave blank to keep current"' : 'required placeholder="Set a temporary password"'}><small class="field-hint">At least 8 characters and one special character.</small></label></div><div id="student-form-error" class="form-error"></div></div><div class="modal-footer"><span class="modal-footnote">Student sign-in is blocked while suspended.</span><button class="button button--ghost" type="button" data-action="close-modal">Cancel</button><button class="button button--primary" type="submit">${editing ? 'Save student' : 'Add student'} ${icon('arrow', 15)}</button></div></form></section></div>`;
}

function facultyModal() {
  const member = state.editingFaculty || {};
  const editing = Boolean(state.editingFaculty);
  const admin = member.role === 'admin';
  const accountLabel = admin ? 'administrator' : 'faculty member';
  const passwordMinimum = admin ? 12 : 8;
  return `<div class="modal-backdrop" data-action="close-modal"><section class="modal-card" role="dialog" aria-modal="true" aria-labelledby="modal-title" data-modal-card><div class="modal-header"><div><div class="eyebrow">WORKSPACE ACCESS</div><h2 id="modal-title">${editing ? `Edit ${accountLabel}` : 'Add a faculty member'}</h2><p>${editing ? 'Update account details or set a new password.' : 'Create an instructor account for your workspace.'}</p></div><button class="icon-button" type="button" data-action="close-modal">${icon('close', 18)}</button></div><form id="faculty-form"><div class="modal-body"><div class="form-grid"><label class="field field--full"><span>Full name</span><input name="name" value="${escapeHtml(member.name || '')}" placeholder="e.g. Taylor Chen" required minlength="2" maxlength="120"></label><label class="field field--full"><span>Email address</span><input type="email" name="email" value="${escapeHtml(member.email || '')}" placeholder="faculty@school.edu" required></label><label class="field field--full"><span>${editing ? 'New password (optional)' : 'Temporary password'}</span><input type="password" name="password" minlength="${passwordMinimum}" maxlength="256" autocomplete="new-password" ${editing ? 'placeholder="Leave blank to keep current"' : 'required placeholder="Set a temporary password"'}><small class="field-hint">At least ${passwordMinimum} characters and one special character.</small></label></div><div id="faculty-form-error" class="form-error"></div></div><div class="modal-footer"><span class="modal-footnote">${admin ? 'At least one active administrator must remain.' : 'Suspended faculty cannot sign in.'}</span><button class="button button--ghost" type="button" data-action="close-modal">Cancel</button><button class="button button--primary" type="submit">${editing ? `Save ${accountLabel}` : 'Add faculty'} ${icon('arrow', 15)}</button></div></form></section></div>`;
}
function resultModal() {
  const result = state.editingResult;
  const selectedExam = result ? { total_points: result.total, title: result.exam } : null;
  const history = (result?.score_history || []).map((entry) => `<li><strong>${entry.previous_score === undefined ? 'Added' : `${entry.previous_score} → ${entry.score}`}</strong><span>${escapeHtml(entry.reason)} · ${fmtDate(entry.at, { month: 'short', day: 'numeric', year: 'numeric' })}</span></li>`).join('');
  return `<div class="modal-backdrop" data-action="close-modal"><section class="modal-card" role="dialog" aria-modal="true" aria-labelledby="modal-title" data-modal-card><div class="modal-header"><div><div class="eyebrow">ASSESSMENT RECORD</div><h2 id="modal-title">${result ? 'Edit result' : 'Add result'}</h2><p>${result ? 'Correct a score and record a reason.' : 'Enter a staff-recorded score for a student.'}</p></div><button class="icon-button" type="button" data-action="close-modal">${icon('close', 18)}</button></div><form id="result-form"><div class="modal-body"><div class="form-grid">${result ? `<label class="field field--full"><span>Student · examination</span><input value="${escapeHtml(result.student)} · ${escapeHtml(result.exam)}" disabled></label>` : `<label class="field field--full"><span>Student</span><select name="student_id" required><option value="">Choose a student</option>${state.students.map((student) => `<option value="${student.id}">${escapeHtml(student.name)} · ${escapeHtml(student.student_id || student.email)}</option>`).join('')}</select></label><label class="field field--full"><span>Examination</span><select id="result-exam" name="exam_id" required><option value="">Choose an examination</option>${state.exams.map((item) => `<option value="${item.id}">${escapeHtml(item.title)} · ${item.total_points} points</option>`).join('')}</select></label>`}<label class="field"><span>Score</span><input name="score" type="number" min="0" max="${selectedExam?.total_points || ''}" value="${result?.score ?? ''}" required></label>${result ? `<label class="field field--full"><span>Correction reason</span><input name="reason" placeholder="Why is this result being changed?" required maxlength="240"></label>` : `<small class="field-hint" id="result-score-hint">Choose an examination to see the maximum score.</small>`}</div>${history ? `<div class="score-history"><strong>Score history</strong><ul>${history}</ul></div>` : ''}<div id="result-form-error" class="form-error"></div></div><div class="modal-footer"><span class="modal-footnote">Score changes are recorded in the result history.</span><button class="button button--ghost" type="button" data-action="close-modal">Cancel</button><button class="button button--primary" type="submit">${result ? 'Save result' : 'Add result'} ${icon('arrow', 15)}</button></div></form></section></div>`;
}

function prepareProctorAudio() {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    state.alertAudioContext ||= new AudioContextClass();
    if (state.alertAudioContext.state === 'suspended') state.alertAudioContext.resume().catch(() => {});
  } catch (error) { /* Browser audio may be disabled. */ }
}
function playProctorBeep() {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    state.alertAudioContext ||= new AudioContextClass();
    const context = state.alertAudioContext;
    if (context.state === 'suspended') context.resume().catch(() => {});
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(880, context.currentTime);
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.13, context.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.24);
    oscillator.connect(gain); gain.connect(context.destination);
    oscillator.start(); oscillator.stop(context.currentTime + 0.25);
  } catch (error) { /* Audio may be disabled by browser settings. */ }
}
function suspensionOverlay() {
  const limit = Number(state.proctorWarningLimit) || 3;
  const count = Math.max(limit, state.proctorViolationCount);
  return `<div class="proctor-suspension-backdrop" role="alertdialog" aria-modal="true" aria-labelledby="proctor-suspension-title"><section class="proctor-suspension-card"><span class="proctor-suspension-icon">${icon('shield', 25)}</span><div class="eyebrow">PROCTORING RULES</div><h2 id="proctor-suspension-title">Examination suspended</h2><p>${escapeHtml(state.proctorSuspendReason || `${limit} proctoring rule violations were recorded.`)}</p><div class="proctor-suspension-count"><span>Warnings recorded</span><strong>${count} / ${limit}</strong></div><p class="proctor-suspension-help">Your answers are saved. Contact your faculty member to review and re-enable this examination.</p><button class="button button--primary button--wide" data-action="leave-suspended-exam">Return to examinations ${icon('arrow', 16)}</button></section></div>`;
}
function suspendExam(reason) {
  if (state.examSuspended) return;
  state.examSuspended = true;
  state.proctorSuspendReason = reason;
  stopProctoring();
  if (state.page === 'take-exam') renderExam();
  showToast(`Examination suspended after ${state.proctorWarningLimit} proctoring warnings.`, 'error');
}
function renderExam() {
  const exam = state.exam;
  const allQuestions = exam.questions;
  const current = state.currentQuestion;
  const progress = state.answers.filter((answer) => answer !== null && answer !== undefined).length;
  app.innerHTML = `<main class="exam-shell"><header class="exam-topbar"><div class="exam-brand">${brandLockup('exam-brand-lockup')}<span><i>/</i> Examination</span></div><div class="exam-session-title"><strong>${escapeHtml(exam.exam.title)}</strong><span>${escapeHtml(exam.exam.subject)} · ${allQuestions.length} questions</span></div><div class="exam-session-right"><span class="proctor-live"><i></i> PROCTORING ON</span><span class="exam-timer" id="exam-timer">${Math.floor(state.examDuration / 60).toString().padStart(2, '0')}:${(state.examDuration % 60).toString().padStart(2, '0')}</span></div></header><div class="exam-main"><aside class="question-sidebar"><div class="question-progress-copy"><span>YOUR PROGRESS</span><strong>${progress} <small>of ${allQuestions.length} answered</small></strong></div><div class="progress-track"><i style="width:${progress / allQuestions.length * 100}%"></i></div><div class="question-nav-label">QUESTIONS</div><div class="question-nav" id="question-nav">${allQuestions.map((_, index) => `<button class="question-number ${state.answers[index] !== null && state.answers[index] !== undefined ? 'is-answered' : ''} ${current === index ? 'is-current' : ''}" data-action="question" data-index="${index}">${(index + 1).toString().padStart(2, '0')}</button>`).join('')}</div><div class="exam-sidebar-note"><span>${icon('clock', 17)}</span><div><strong>Stay focused</strong><p>Your answers are saved as you go.</p></div></div></aside><section class="question-content"><div class="question-kicker"><span>QUESTION ${(current + 1).toString().padStart(2, '0')}</span><span>${allQuestions[current].points || 1} POINT${(allQuestions[current].points || 1) === 1 ? '' : 'S'}</span></div><div id="question-stage">${questionMarkup(current)}</div><div class="question-actions"><button class="button button--ghost" data-action="previous-question" ${current === 0 ? 'disabled' : ''}>${icon('chevron', 15)} Previous</button><span class="autosave-note"><i></i> Your progress is saved automatically</span>${current < allQuestions.length - 1 ? `<button class="button button--primary" data-action="next-question">Next question ${icon('arrow', 15)}</button>` : `<button class="button button--primary" data-action="submit-exam">Submit examination ${icon('arrow', 15)}</button>`}</div></section><aside class="exam-proctor-panel"><div class="proctor-card"><div class="proctor-card-heading"><span class="proctor-camera-icon">${icon('shield', 17)}</span><div><strong>AI proctoring</strong><span><i></i> Active session</span></div><span class="proctor-check">✓</span></div><div class="camera-preview"><video id="camera-video" autoplay muted playsinline></video><div class="camera-no-feed" id="camera-fallback"><span>${icon('users', 23)}</span><small>Camera feed is private<br>and not recorded</small></div><span class="camera-chip"><i></i> LIVE</span></div><div class="proctor-checks"><div><span class="check-state">✓</span> Face presence <strong id="face-status">Checking</strong></div><div><span class="check-state">✓</span> Multiple faces <strong id="multiple-face-status">Monitoring</strong></div><div><span class="check-state">✓</span> Session integrity <strong id="integrity-status">On</strong></div></div></div><div class="exam-guidelines"><strong>${icon('spark', 15)} A quick reminder</strong><p>Keep your face visible and stay in this browser tab while you work.</p></div><button class="button button--danger-quiet" data-action="end-exam">Exit examination</button></aside></div></main>`;
  const video = document.querySelector('#camera-video');
  if (video && state.videoStream) { video.srcObject = state.videoStream; document.querySelector('#camera-fallback').classList.add('is-hidden'); }
  if (state.examSuspended) app.insertAdjacentHTML('beforeend', suspensionOverlay());
  if (!state.examSuspended) startCountdown();
}
function questionMarkup(index) {
  const question = state.exam.questions[index];
  const choiceLetters = ['A', 'B', 'C', 'D', 'E', 'F'];
  return `<div class="question-card"><div class="question-title"><span class="question-title-icon">${icon('spark', 18)}</span><h1>${escapeHtml(question.prompt)}</h1></div><p class="question-instruction">Choose the best answer from the options below.</p><div class="answer-options">${question.options.map((option, optionIndex) => `<button class="answer-option ${state.answers[index] === optionIndex ? 'is-selected' : ''}" data-action="answer" data-index="${optionIndex}"><span class="answer-letter">${choiceLetters[optionIndex] || optionIndex + 1}</span><span>${escapeHtml(option)}</span><span class="answer-check">✓</span></button>`).join('')}</div></div>`;
}
function examProgressKey(examId) {
  return `aiboes-progress:${state.user.id}:${examId}`;
}

function updateQuestion(index) {
  state.currentQuestion = Math.max(0, Math.min(index, state.exam.questions.length - 1));
  const stage = document.querySelector('#question-stage');
  if (!stage) return;
  stage.innerHTML = questionMarkup(state.currentQuestion);
  document.querySelectorAll('.question-number').forEach((button, buttonIndex) => {
    button.classList.toggle('is-current', buttonIndex === state.currentQuestion);
    button.classList.toggle('is-answered', state.answers[buttonIndex] !== null && state.answers[buttonIndex] !== undefined);
  });
  const progress = state.answers.filter((answer) => answer !== null && answer !== undefined).length;
  const strong = document.querySelector('.question-progress-copy strong');
  if (strong) strong.innerHTML = `${progress} <small>of ${state.exam.questions.length} answered</small>`;
  const bar = document.querySelector('.progress-track i');
  if (bar) bar.style.width = `${progress / state.exam.questions.length * 100}%`;
  const kicker = document.querySelector('.question-kicker');
  if (kicker) kicker.innerHTML = `<span>QUESTION ${(state.currentQuestion + 1).toString().padStart(2, '0')}</span><span>${state.exam.questions[state.currentQuestion].points || 1} POINT${(state.exam.questions[state.currentQuestion].points || 1) === 1 ? '' : 'S'}</span>`;
  const actions = document.querySelector('.question-actions');
  if (actions) actions.innerHTML = `<button class="button button--ghost" data-action="previous-question" ${state.currentQuestion === 0 ? 'disabled' : ''}>${icon('chevron', 15)} Previous</button><span class="autosave-note"><i></i> Your progress is saved automatically</span>${state.currentQuestion < state.exam.questions.length - 1 ? `<button class="button button--primary" data-action="next-question">Next question ${icon('arrow', 15)}</button>` : `<button class="button button--primary" data-action="submit-exam">Submit examination ${icon('arrow', 15)}</button>`}`;
  try { localStorage.setItem(examProgressKey(state.exam.exam.id), JSON.stringify({ answers: state.answers, current: state.currentQuestion })); } catch (error) { /* Keep the active attempt usable if browser storage is disabled. */ }
}

async function startExam(examId) {
  try {
    const data = await api(`/api/exams/${examId}/`);
    if (data.already_submitted) { showToast('You have already submitted this examination.', 'error'); await go('examinations'); return; }
    state.exam = { ...data, questions: [] };
    state.examSuspended = false;
    state.proctorViolationCount = 0;
    state.pendingProctorEvents = 0;
    state.proctorSuspendReason = '';
    state.lastAlerts = {};
    state.answers = [];
    state.examDuration = (data.exam.duration || 30) * 60;
    state.currentQuestion = 0;
    state.page = 'exam-preview';
    renderExamPreview();
  } catch (error) { showToast(error.message, 'error'); }
}
function renderExamPreview(errorMessage = '') {
  const exam = state.exam.exam;
  const expiry = exam.expires_at ? `<p class="exam-expiry-note">${exam.status === 'expired' ? 'Expired' : 'Start before'} ${fmtDate(exam.expires_at, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</p>` : '';
  app.innerHTML = `<main class="exam-preview-page"><header class="exam-preview-top">${brandLockup('exam-preview-lockup')}<button class="button button--ghost button--small" data-action="back-exams">${icon('chevron', 15)} Back to examinations</button></header><section class="exam-preview-card"><div class="preview-art"><div class="preview-orbit preview-orbit--a"></div><div class="preview-orbit preview-orbit--b"></div><span class="preview-shield">${icon('shield', 33)}</span><span class="preview-spark preview-spark--a">✳</span><span class="preview-spark preview-spark--b">✦</span></div><div class="eyebrow">READY WHEN YOU ARE</div><h1>${escapeHtml(exam.title)}</h1><p class="preview-subject">${escapeHtml(exam.subject)}</p>${expiry}<div class="preview-stats"><div>${icon('clock', 17)}<span><strong>${exam.duration} min</strong><small>Time allowed</small></span></div><div>${icon('clipboard', 17)}<span><strong>${exam.question_count || state.exam.questions.length} questions</strong><small>Multiple choice</small></span></div><div>${icon('spark', 17)}<span><strong>Auto-evaluated</strong><small>Instant results</small></span></div></div><div class="preview-proctor-note"><span class="preview-note-icon">${icon('shield', 17)}</span><span><strong>Browser proctoring checks</strong><small>Face and tab checks run on this device. Video is not sent to the server; alerts are advisory and cannot prove continuous camera use.</small></span></div><div class="form-error preview-error">${escapeHtml(errorMessage)}</div><button class="button button--primary button--wide preview-start" data-action="begin-exam">${icon('shield', 16)} ${exam.status === 'expired' ? 'Continue existing attempt' : 'Enable camera & begin'}</button><small class="preview-terms">Full-screen mode is used where supported. Copy, paste, context menus, and printing are blocked during the exam.</small></section></main>`;
}
async function beginExam() {
  prepareProctorAudio();
  try {
    if (!document.fullscreenElement) {
      if (document.documentElement.requestFullscreen) {
        try { await document.documentElement.requestFullscreen(); }
        catch (error) { throw new Error('Allow fullscreen mode in your browser to begin this examination.'); }
      }
      else showToast('Fullscreen mode is unavailable on this device. Camera and tab checks will remain active.', 'error');
    }
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access requires a browser that supports webcam use on localhost or HTTPS.');
    state.videoStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
    state.videoStream.getVideoTracks().forEach((track) => track.addEventListener('ended', () => {
      if (state.page === 'take-exam' && !state.examSuspended) sendProctorAlert('camera_stopped', 'Camera feed ended during examination');
    }));
    const examId = state.exam.exam.id;
    const examSession = await api(`/api/exams/${examId}/start/`, { method: 'POST', body: '{}' });
    state.proctorWarningLimit = Number(examSession.threshold) || 3;
    const examDetails = await api(`/api/exams/${examId}/`);
    if (!Array.isArray(examDetails.questions) || !examDetails.questions.length) throw new Error('The examination questions could not be loaded. Refresh and try again.');
    state.exam = { ...examDetails, questions: examDetails.questions };
    let savedProgress = null;
    try { savedProgress = JSON.parse(localStorage.getItem(examProgressKey(examId)) || 'null'); } catch (error) { savedProgress = null; }
    state.answers = Array.isArray(savedProgress?.answers) && savedProgress.answers.length === examDetails.questions.length ? savedProgress.answers : Array(examDetails.questions.length).fill(null);
    state.currentQuestion = Number.isInteger(savedProgress?.current) ? Math.max(0, Math.min(savedProgress.current, examDetails.questions.length - 1)) : 0;
    if (savedProgress?.answers?.some((answer) => answer !== null && answer !== undefined)) showToast('Your saved answers are ready to resume.');
    state.examStartedAt = Date.parse(examSession.started_at) || Date.now();
    state.examDuration = Number(examSession.duration || state.exam.exam.duration || 30) * 60;
    state.proctorViolationCount = Number(examSession.violation_count || 0);
    state.examSuspended = Boolean(examSession.suspended);
    state.autoSubmitFailed = false;
    state.page = 'take-exam';
    renderExam();
    startFaceMonitor();
  } catch (error) {
    if (state.videoStream) state.videoStream.getTracks().forEach((track) => track.stop());
    state.videoStream = null;
    if (error.data?.suspended) {
      state.examSuspended = true;
      state.proctorViolationCount = Number(error.data.violation_count || 3);
      state.proctorWarningLimit = Number(error.data.threshold) || state.proctorWarningLimit;
      state.proctorSuspendReason = `${state.proctorWarningLimit} proctoring rule violations were recorded.`;
      state.examStartedAt = Date.now();
      state.examDuration = (state.exam.exam.duration || 30) * 60;
      state.page = 'take-exam';
      renderExam();
      playProctorBeep();
      return;
    }
    const reason = error.name === 'NotAllowedError' ? 'Allow camera access in your browser to start this proctored examination.' : error.message || 'We could not access your camera. Connect a camera and try again.';
    if (document.fullscreenElement && state.page === 'exam-preview') document.exitFullscreen().catch(() => {});
    renderExamPreview(reason);
  }
}
function startCountdown() {
  clearInterval(state.countdownTimer);
  const tick = () => {
    if (state.examSuspended) return;
    const remaining = Math.max(0, state.examDuration - Math.floor((Date.now() - state.examStartedAt) / 1000));
    const el = document.querySelector('#exam-timer');
    if (el) { el.textContent = `${Math.floor(remaining / 60).toString().padStart(2, '0')}:${(remaining % 60).toString().padStart(2, '0')}`; el.classList.toggle('is-urgent', remaining < 300); }
    if (remaining <= 0 && !state.autoSubmitFailed) submitExam(true);
  };
  tick(); state.countdownTimer = setInterval(tick, 1000);
}
async function sendProctorAlert(kind, message) {
  if (!state.exam || state.page !== 'take-exam' || state.examSuspended) return;
  const now = Date.now();
  if (now - (state.lastAlerts[kind] || 0) < 1000) return;
  state.lastAlerts[kind] = now;
  const predictedCount = state.proctorViolationCount + 1;
  const integrityEvent = ['tab_hidden', 'fullscreen_exit', 'clipboard_attempt', 'context_menu'].includes(kind);
  const checkStatus = document.querySelector(integrityEvent ? '#integrity-status' : kind === 'multiple_faces' ? '#multiple-face-status' : '#face-status');
  if (checkStatus) checkStatus.textContent = integrityEvent ? 'Warning' : kind === 'face_missing' ? 'Not visible' : kind === 'camera_stopped' ? 'Stopped' : 'Flagged';
  playProctorBeep();
  const warningLimit = Number(state.proctorWarningLimit) || 3;
  showToast(`Proctoring warning ${Math.min(predictedCount, warningLimit)} of ${warningLimit}: ${message}`, 'error');
  state.pendingProctorEvents += 1;
  try {
    const data = await api('/api/proctor/alerts/', { method: 'POST', body: JSON.stringify({ exam_id: state.exam.exam.id, kind, message }) });
    state.proctorViolationCount = Math.max(state.proctorViolationCount, Number(data.violation_count || 0));
    state.proctorWarningLimit = Number(data.threshold) || state.proctorWarningLimit;
    if (data.suspended && !state.examSuspended) suspendExam(`${state.proctorWarningLimit} proctoring rule violations were recorded. The examination is locked for faculty review.`);
  } catch (error) {
    if (predictedCount < warningLimit) showToast('This warning could not reach the server. Keep the exam page open while your connection recovers.', 'error');
  } finally {
    state.pendingProctorEvents = Math.max(0, state.pendingProctorEvents - 1);
  }
}
async function startFaceMonitor() {
  try {
    const vision = await import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18');
    const files = await vision.FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm');
    const options = { baseOptions: { modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task' }, runningMode: 'VIDEO', numFaces: 3 };
    try { state.faceModel = await vision.FaceLandmarker.createFromOptions(files, { ...options, baseOptions: { ...options.baseOptions, delegate: 'GPU' } }); }
    catch (gpuError) { state.faceModel = await vision.FaceLandmarker.createFromOptions(files, options); }
    if (state.examSuspended || state.page !== 'take-exam') { state.faceModel?.close?.(); state.faceModel = null; return; }
    const video = document.querySelector('#camera-video');
    let missingSince = 0;
    let missingReported = false;
    let multipleReported = false;
    state.monitorTimer = setInterval(() => {
      if (state.examSuspended || !video || video.readyState < 2 || !state.faceModel) return;
      try {
        const faces = state.faceModel.detectForVideo(video, performance.now()).faceLandmarks || [];
        const status = document.querySelector('#face-status');
        const multipleStatus = document.querySelector('#multiple-face-status');
        if (faces.length === 0) {
          status && (status.textContent = 'Not visible');
          multipleStatus && (multipleStatus.textContent = 'Not checked');
          if (!missingSince) missingSince = Date.now();
          multipleReported = false;
          if (Date.now() - missingSince > 5000 && !missingReported) {
            missingReported = true;
            sendProctorAlert('face_missing', 'Face not visible for more than 5 seconds');
          }
        } else {
          missingSince = 0;
          missingReported = false;
          status && (status.textContent = 'Detected');
          multipleStatus && (multipleStatus.textContent = faces.length > 1 ? `${faces.length} detected` : 'Clear');
          if (faces.length > 1) {
            if (!multipleReported) { multipleReported = true; sendProctorAlert('multiple_faces', `${faces.length} faces detected during examination`); }
          } else multipleReported = false;
        }
      } catch (error) { /* Ignore a single dropped video frame. */ }
    }, 750);
  } catch (error) {
    if (state.examSuspended || state.page !== 'take-exam') return;
    const status = document.querySelector('#face-status');
    if (status) status.textContent = 'Camera active';
    showToast('Camera is on. Face detection could not load, so this session will record camera availability only.', 'error');
  }
}
async function submitExam(auto = false) {
  if (state.examSuspended) { showToast('This examination is suspended. Contact faculty for a review.', 'error'); return; }
  if (state.pendingProctorEvents) { showToast('Saving the current proctoring warning. Submit again in a moment.', 'error'); return; }
  if (state.submitting) return;
  if (!auto && !window.confirm('Submit this examination now? You cannot change your answers after submitting.')) return;
  state.submitting = true;
  clearInterval(state.countdownTimer); clearInterval(state.monitorTimer);
  try {
    const elapsed = Math.floor((Date.now() - state.examStartedAt) / 1000);
    const data = await api(`/api/exams/${state.exam.exam.id}/submit/`, { method: 'POST', body: JSON.stringify({ answers: state.answers, time_taken: elapsed }) });
    state.submitting = false;
    state.autoSubmitFailed = false;
    clearInterval(state.monitorTimer);
    if (state.faceModel?.close) state.faceModel.close();
    if (state.videoStream) state.videoStream.getTracks().forEach((track) => track.stop());
    state.videoStream = null;
    state.faceModel = null;
    state.examResult = data.result;
    try { localStorage.removeItem(examProgressKey(state.exam.exam.id)); } catch (error) { /* Ignore storage cleanup errors. */ }
    state.page = 'exam-result';
    renderExamResult(auto);
    exitExamFullscreen();
  } catch (error) {
    state.submitting = false;
    state.autoSubmitFailed = true;
    showToast(`${error.message} Your answers are still saved; try submitting again.`, 'error');
    renderExam();
    if (state.faceModel?.close) state.faceModel.close();
    state.faceModel = null;
    startFaceMonitor();
  }
}
function renderExamResult(auto = false) {
  const result = state.examResult;
  const percent = result.percentage;
  app.innerHTML = `<main class="exam-result-page"><div class="result-confetti confetti-a">✳</div><div class="result-confetti confetti-b">✦</div><div class="result-brand">${brandLockup('result-brand-lockup')}</div><section class="result-card"><span class="result-medal ${percent >= 75 ? 'medal-success' : 'medal-neutral'}">${icon(percent >= 75 ? 'award' : 'spark', 31)}</span><div class="eyebrow">${auto ? 'TIME IS UP · SUBMITTED AUTOMATICALLY' : 'EXAMINATION SUBMITTED'}</div><h1>${percent >= 85 ? 'Excellent work!' : percent >= 65 ? 'Nice work, keep going.' : 'One step at a time.'}</h1><p>${escapeHtml(state.exam.exam.title)} · ${escapeHtml(state.exam.exam.subject)}</p><div class="result-score-ring" style="--score:${percent}"><div><strong>${percent}<small>%</small></strong><span>YOUR SCORE</span></div></div><div class="result-breakdown"><div><span>Correct answers</span><strong>${result.score} / ${result.total}</strong></div><div><span>Completion time</span><strong>${fmtTime(result.time_taken)}</strong></div><div><span>Proctoring alerts</span><strong>${result.alerts}</strong></div></div><div class="result-feedback"><span>${icon('spark', 17)}</span><p>${percent >= 75 ? 'Your responses show a solid grasp of this material. Keep that momentum going.' : 'Review the topics you found challenging — your next attempt is another chance to grow.'}</p></div><button class="button button--primary button--wide" data-action="result-home">Back to my workspace ${icon('arrow', 16)}</button></section><small class="result-footnote">Your result has been shared with your instructor.</small></main>`;
}

async function handleSubmit(event) {
  const form = event.target;
  if (form.id === 'workspace-settings-form') {
    event.preventDefault();
    const errorEl = form.querySelector('#workspace-settings-error');
    errorEl.textContent = '';
    const data = Object.fromEntries(new FormData(form));
    data.allow_student_registration = form.elements.allow_student_registration.checked;
    data.default_exam_duration = Number(data.default_exam_duration);
    data.default_question_points = Number(data.default_question_points);
    data.proctor_violation_limit = Number(data.proctor_violation_limit);
    try {
      state.workspaceSettings = (await api('/api/workspace-settings/', { method: 'PUT', body: JSON.stringify(data) })).settings;
      state.allowStudentRegistration = state.workspaceSettings.allow_student_registration;
      render();
      showToast('Workspace settings saved.');
    } catch (error) { errorEl.textContent = error.message; }
    return;
  }
  if (form.id === 'password-reset-request-form') {
    event.preventDefault();
    const errorEl = form.querySelector('.form-error');
    errorEl.textContent = '';
    try {
      const result = await api('/api/auth/password-reset/', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(form))) });
      state.authNotice = result.message;
      state.authError = '';
      state.resetChallenge = result.challenge_id || '';
      state.resetToken = '';
      state.page = 'reset-password';
      render();
    } catch (error) { errorEl.textContent = error.message; }
    return;
  }
  if (form.id === 'password-reset-confirm-form') {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    const errorEl = form.querySelector('.form-error');
    errorEl.textContent = '';
    if (data.password !== data.confirm_password) { errorEl.textContent = 'The passwords do not match.'; return; }
    if (!hasPasswordSpecialCharacter(data.password)) { errorEl.textContent = 'Include at least one special character, such as !@#$%.'; return; }
    try {
      const credentials = state.resetChallenge ? { challenge_id: state.resetChallenge, otp: data.otp } : { token: state.resetToken };
      const result = await api('/api/auth/password-reset/confirm/', { method: 'POST', body: JSON.stringify({ ...data, ...credentials }) });
      state.authNotice = result.message;
      state.authError = '';
      state.resetToken = '';
      state.resetChallenge = '';
      state.page = 'login';
      clearResetTokenFromUrl();
      render();
    } catch (error) { errorEl.textContent = error.message; }
    return;
  }
  if (form.id === 'auth-form') {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    const errorEl = document.querySelector('#auth-error');
    errorEl.textContent = '';
    if (state.page === 'register' && data.password !== data.confirm_password) { errorEl.textContent = 'The passwords do not match.'; return; }
    if (state.page === 'register' && !hasPasswordSpecialCharacter(data.password)) { errorEl.textContent = 'Include at least one special character, such as !@#$%.'; return; }
    try {
      const result = await api(state.page === 'register' ? '/api/auth/register/' : '/api/auth/login/', { method: 'POST', body: JSON.stringify(data) });
      state.user = result.user; state.authError = ''; state.authNotice = ''; state.page = 'overview';
      try { await loadDashboard(); }
      catch (dashboardError) { state.dashboard = null; showToast(`Signed in, but the overview could not load: ${dashboardError.message}`, 'error'); }
      render();
    } catch (error) { errorEl.textContent = error.message; }
  }
  if (form.id === 'exam-form') {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    const errorEl = document.querySelector('#exam-form-error');
    const questions = readQuestionDraft();
    if (!questions.length || questions.some((question) => !question.prompt.trim() || question.options.length < 2 || question.options.some((option) => !option.trim()) || question.answer < 0 || question.answer >= question.options.length || !Number.isInteger(question.points) || question.points < 1)) {
      errorEl.textContent = 'Complete every question, fill in each option, and select its correct answer.'; return;
    }
    try {
      const editing = Boolean(state.editingExam);
      const url = editing ? `/api/exams/${state.editingExam.id}/` : '/api/exams/';
      const startAt = new Date(data.start_at);
      const expiresAt = data.expires_at ? new Date(data.expires_at) : null;
      if (expiresAt && expiresAt <= startAt) { errorEl.textContent = 'The expiry date and time must be later than the start date and time.'; return; }
      await api(url, { method: editing ? 'PUT' : 'POST', body: JSON.stringify({ ...data, duration: Number(data.duration), start_at: startAt.toISOString(), expires_at: expiresAt ? expiresAt.toISOString() : null, shuffle_questions: form.elements.shuffle_questions.checked, shuffle_options: form.elements.shuffle_options.checked, questions }) });
      await finishSave('examinations', editing ? 'Examination changes saved.' : 'Your examination is ready to go.');
    } catch (error) { errorEl.textContent = error.message; }
  }
  if (form.id === 'student-form') {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    const errorEl = document.querySelector('#student-form-error');
    if (data.password && !hasPasswordSpecialCharacter(data.password)) { errorEl.textContent = 'Include at least one special character, such as !@#$%.'; return; }
    try {
      const editing = Boolean(state.editingStudent);
      const url = editing ? `/api/students/${state.editingStudent.id}/` : '/api/students/';
      await api(url, { method: editing ? 'PATCH' : 'POST', body: JSON.stringify(data) });
      await finishSave('students', editing ? 'Student details saved.' : 'Student account added.');
    } catch (error) { errorEl.textContent = error.message; }
  }
  if (form.id === 'faculty-form') {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    const errorEl = document.querySelector('#faculty-form-error');
    if (data.password && !hasPasswordSpecialCharacter(data.password)) { errorEl.textContent = 'Include at least one special character, such as !@#$%.'; return; }
    try {
      const editing = Boolean(state.editingFaculty);
      const url = editing ? `/api/faculty/${state.editingFaculty.id}/` : '/api/faculty/';
      await api(url, { method: editing ? 'PATCH' : 'POST', body: JSON.stringify(data) });
      await finishSave('faculty', editing ? 'Faculty details saved.' : 'Faculty account added.');
    } catch (error) { errorEl.textContent = error.message; }
  }
  if (form.id === 'result-form') {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    const errorEl = document.querySelector('#result-form-error');
    try {
      const editing = Boolean(state.editingResult);
      const url = editing ? `/api/results/${state.editingResult.id}/` : '/api/results/';
      await api(url, { method: editing ? 'PATCH' : 'POST', body: JSON.stringify(data) });
      await finishSave('results', editing ? 'Result updated and score history saved.' : 'Result added.');
    } catch (error) { errorEl.textContent = error.message; }
  }
  if (form.id === 'profile-form') {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    const errorEl = document.querySelector('#profile-form-error');
    if (data.new_password && data.new_password !== data.confirm_password) { errorEl.textContent = 'The new passwords do not match.'; return; }
    if (!data.new_password) { data.current_password = ''; data.confirm_password = ''; }
    else if (data.new_password.length < (state.user.role === 'admin' ? 12 : 8) || data.new_password.length > 256) { errorEl.textContent = `Your new password must have at least ${state.user.role === 'admin' ? 12 : 8} characters and no more than 256.`; return; }
    else if (!hasPasswordSpecialCharacter(data.new_password)) { errorEl.textContent = 'Include at least one special character, such as !@#$%.'; return; }
    delete data.confirm_password;
    try {
      const result = await api('/api/profile/', { method: 'PATCH', body: JSON.stringify(data) });
      state.user = result.user;
      if (state.dashboard) state.dashboard.user = result.user;
      state.modal = '';
      render();
      showToast('Profile and security settings saved.');
    } catch (error) { errorEl.textContent = error.message; }
  }
  if (form.id === 'admin-form') {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    const errorEl = document.querySelector('#admin-form-error');
    if (data.password !== data.confirm_password) { errorEl.textContent = 'The administrator passwords do not match.'; return; }
    if (!hasPasswordSpecialCharacter(data.password)) { errorEl.textContent = 'Include at least one special character, such as !@#$%.'; return; }
    delete data.confirm_password;
    try {
      const result = await api('/api/admins/', { method: 'POST', body: JSON.stringify(data) });
      state.modal = '';
      try { await loadDashboard(); } catch (error) { /* The account was created; the next dashboard refresh will update the counts. */ }
      render();
      showToast(`${result.admin.name} was added as an administrator.`);
    } catch (error) { errorEl.textContent = error.message; }
  }
}

function exportCsv(type) {
  let rows = [];
  let file = 'aiboes-export.csv';
  if (type === 'students') { rows = [['Name', 'Email', 'Student ID', 'Joined'], ...state.students.map((student) => [student.name, student.email, student.student_id, student.joined_at])]; file = 'aiboes-students.csv'; }
  if (type === 'results') { rows = [['Student', 'Examination', 'Subject', 'Score', 'Percentage', 'Submitted'], ...state.results.map((result) => [result.student, result.exam, result.subject, `${result.score}/${result.total}`, `${result.percentage}%`, result.submitted_at])]; file = 'aiboes-results.csv'; }
  if (type === 'analytics') { rows = [['Examination', 'Subject', 'Attempts', 'Average'], ...(state.analytics?.exams || []).map((exam) => [exam.title, exam.subject, exam.attempts, `${exam.average}%`])]; file = 'aiboes-analytics.csv'; }
  const csvCell = (value) => {
    let cell = String(value ?? '');
    if (/^[\s\u0000-\u001f]*[=+\-@]/.test(cell)) cell = `'${cell}`;
    return `"${cell.replaceAll('"', '""')}"`;
  };
  const csv = rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
  const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); link.download = file; link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000); showToast('Your report has been downloaded.');
}

app.addEventListener('submit', handleSubmit);
app.addEventListener('input', (event) => {
  if (event.target.id === 'global-search') {
    state.search = event.target.value;
    const cursor = event.target.selectionStart;
    const field = event.target;
    if (state.page === 'examinations' || state.page === 'students' || state.page === 'faculty' || state.page === 'results' || state.page === 'my-results') {
      render(); const next = document.querySelector('#global-search'); next?.focus(); next?.setSelectionRange(cursor, cursor);
    }
  }
});
app.addEventListener('change', (event) => {
  if (event.target.id === 'result-exam') {
    const selected = state.exams.find((exam) => exam.id === event.target.value);
    const score = document.querySelector('#result-form input[name="score"]');
    const hint = document.querySelector('#result-score-hint');
    if (score && selected) score.max = selected.total_points;
    if (hint) hint.textContent = selected ? `Enter a score out of ${selected.total_points}.` : 'Choose an examination to see the maximum score.';
  }
});
app.addEventListener('pointerdown', (event) => {
  const button = event.target.closest('button.button, button.icon-button, button.admin-op-card');
  if (!button || button.disabled) return;
  const bounds = button.getBoundingClientRect();
  button.style.setProperty('--press-x', `${event.clientX - bounds.left}px`);
  button.style.setProperty('--press-y', `${event.clientY - bounds.top}px`);
  button.classList.remove('is-rippling');
  void button.offsetWidth;
  button.classList.add('is-rippling');
});
app.addEventListener('animationend', (event) => {
  if (event.animationName === 'button-ripple') event.target.classList.remove('is-rippling');
});
app.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const action = button.dataset.action;
  if (action === 'close-modal' && button.classList.contains('modal-backdrop') && event.target !== button) return;
  try {
    if (action === 'landing-login' || action === 'back-login') { if (state.page === 'reset-password') { state.resetToken = ''; state.resetChallenge = ''; clearResetTokenFromUrl(); } state.authError = ''; state.authNotice = ''; state.page = 'login'; render(); }
    if (action === 'landing-register') { if (!state.allowStudentRegistration) { showToast('Student self-registration is closed. Contact faculty for an account.', 'error'); return; } state.authError = ''; state.authNotice = ''; state.page = 'register'; render(); }
    if (action === 'back-landing') { if (state.page === 'reset-password') { state.resetToken = ''; state.resetChallenge = ''; clearResetTokenFromUrl(); } state.authError = ''; state.authNotice = ''; state.page = 'landing'; render(); }
    if (action === 'forgot') { event.preventDefault(); if (state.page === 'reset-password') { state.resetToken = ''; state.resetChallenge = ''; clearResetTokenFromUrl(); } state.authError = ''; state.authNotice = ''; state.page = 'forgot-password'; render(); }
    if (action === 'navigate') await go(button.dataset.page);
    if (action === 'review-support-student') {
      await go('results');
      state.search = button.dataset.studentName || '';
      render();
    }
    if (action === 'auth-switch') { if (state.page !== 'register' && !state.allowStudentRegistration) { showToast('Student self-registration is closed. Contact faculty for an account.', 'error'); return; } state.authError = ''; state.authNotice = ''; state.page = state.page === 'register' ? 'login' : 'register'; render(); }
    if (action === 'toggle-password') { const input = button.parentElement.querySelector('input'); input.type = input.type === 'password' ? 'text' : 'password'; button.textContent = input.type === 'password' ? 'Show' : 'Hide'; }
    if (action === 'logout') { await api('/api/auth/logout/', { method: 'POST', body: '{}' }); state.user = null; state.dashboard = null; state.page = 'login'; stopProctoring(); render(); }
    if (action === 'open-modal') {
      state.editingExam = null; state.examFormDraft = null; state.questionDraft = [];
      state.editingStudent = null; state.editingFaculty = null; state.editingResult = null;
      if (button.dataset.modal === 'exam') state.questionDraft = [blankQuestion()];
      state.modal = button.dataset.modal; render();
    }
    if (action === 'add-question') { captureExamDraft(); state.questionDraft.push(blankQuestion()); render(); }
    if (action === 'remove-question') { captureExamDraft(); state.questionDraft.splice(Number(button.dataset.index), 1); if (!state.questionDraft.length) state.questionDraft.push(blankQuestion()); render(); }
    if (action === 'add-option') { captureExamDraft(); const question = state.questionDraft[Number(button.dataset.index)]; if (question && question.options.length < 8) question.options.push(''); render(); }
    if (action === 'remove-option') {
      captureExamDraft(); const question = state.questionDraft[Number(button.dataset.questionIndex)]; const optionIndex = Number(button.dataset.optionIndex);
      if (question && question.options.length > 2) { question.options.splice(optionIndex, 1); if (question.answer === optionIndex) question.answer = 0; else if (question.answer > optionIndex) question.answer -= 1; render(); }
    }
    if (action === 'edit-exam') {
      const data = await api(`/api/exams/${button.dataset.id}/`);
      state.editingExam = data.exam; state.questionDraft = data.questions;
      state.examFormDraft = { title: data.exam.title, subject: data.exam.subject, duration: data.exam.duration, start_at: localDateTime(data.exam.start_at), expires_at: data.exam.expires_at ? localDateTime(data.exam.expires_at) : '', shuffle_questions: Boolean(data.exam.shuffle_questions), shuffle_options: Boolean(data.exam.shuffle_options) };
      state.modal = 'exam'; render();
    }
    if (action === 'delete-exam' && window.confirm('Delete this examination, its submissions, and its proctoring alerts? This cannot be undone.')) {
      await api(`/api/exams/${button.dataset.id}/`, { method: 'DELETE' });
      await finishSave('examinations', 'Examination and related records deleted.');
    }
    if (action === 'edit-student') { state.editingStudent = state.students.find((item) => item.id === button.dataset.id); state.modal = 'student'; render(); }
    if (action === 'toggle-student') {
      const verb = button.dataset.status === 'suspended' ? 'Suspend' : 'reactivate';
      if (window.confirm(`${verb} this student account?`)) { await api(`/api/students/${button.dataset.id}/`, { method: 'PATCH', body: JSON.stringify({ status: button.dataset.status }) }); await finishSave('students', `Student account ${button.dataset.status === 'suspended' ? 'suspended' : 'reactivated'}.`); }
    }
    if (action === 'delete-student' && window.confirm('Permanently delete this student and remove their results, exam sessions and proctoring alerts?')) {
      await api(`/api/students/${button.dataset.id}/`, { method: 'DELETE' });
      await finishSave('students', 'Student and related records deleted.');
    }
    if (action === 'edit-faculty' || action === 'edit-admin') { state.editingFaculty = (state.faculty || []).find((item) => item.id === button.dataset.id); state.modal = 'faculty'; render(); }
    if (action === 'toggle-faculty' || action === 'toggle-admin') {
      const verb = button.dataset.status === 'suspended' ? 'Suspend' : 'reactivate';
      const account = action === 'toggle-admin' ? 'administrator' : 'faculty';
      if (window.confirm(`${verb} this ${account} account?`)) { await api(`/api/faculty/${button.dataset.id}/`, { method: 'PATCH', body: JSON.stringify({ status: button.dataset.status }) }); await finishSave('faculty', `${account[0].toUpperCase()}${account.slice(1)} account ${button.dataset.status === 'suspended' ? 'suspended' : 'reactivated'}.`); }
    }
    if ((action === 'delete-faculty' || action === 'delete-admin') && window.confirm(action === 'delete-admin' ? 'Permanently remove this administrator account? You cannot remove the last active administrator.' : 'Permanently delete this faculty account?')) {
      await api(`/api/faculty/${button.dataset.id}/`, { method: 'DELETE' });
      await finishSave('faculty', action === 'delete-admin' ? 'Administrator account removed.' : 'Faculty account deleted.');
    }
    if (action === 'edit-result') { state.editingResult = state.results.find((item) => item.id === button.dataset.id); state.modal = 'result'; render(); }
    if (action === 'delete-result' && window.confirm('Delete this result and reset the student’s attempt timer and proctoring alerts? The student can then retake the examination.')) {
      await api(`/api/results/${button.dataset.id}/`, { method: 'DELETE' });
      await finishSave('results', 'Result deleted.');
    }
    if (action === 'clear-alerts' && window.confirm('Clear all recorded proctoring activity? This cannot be undone.')) {
      const data = await api('/api/proctor/alerts/', { method: 'DELETE' });
      state.alerts = []; if (state.dashboard?.stats) state.dashboard.stats.alerts = 0;
      render(); showToast(`${data.deleted} proctoring events cleared.`);
    }
    if (action === 'resume-proctor-session' && window.confirm('Re-enable this attempt? This clears the warning count and restarts its timer for the full allotted time. The student can refresh to continue.')) {
      await api(`/api/proctor/sessions/${encodeURIComponent(button.dataset.examId)}/${encodeURIComponent(button.dataset.studentId)}/resume/`, { method: 'POST', body: '{}' });
      await refreshPageData(); render(); showToast('Examination re-enabled. The student can refresh and continue.');
    }
    if (action === 'revoke-other-sessions' && window.confirm('Sign out all other devices for your account? This device will stay signed in.')) {
      const result = await api('/api/security/', { method: 'POST', body: JSON.stringify({ action: 'revoke_others' }) });
      await refreshPageData(); render(); showToast(`${result.revoked} other ${result.revoked === 1 ? 'session' : 'sessions'} signed out.`);
    }
    if (action === 'revoke-security-session' && window.confirm('End this sign-in session? The device will need to sign in again.')) {
      await api('/api/security/', { method: 'POST', body: JSON.stringify({ action: 'revoke_session', session_id: button.dataset.sessionId }) });
      await refreshPageData(); render(); showToast('Sign-in session ended.');
    }
    if (action === 'revoke-account-sessions' && window.confirm(`Sign out every device for ${button.dataset.userName}? They will need to sign in again.`)) {
      const result = await api('/api/security/', { method: 'POST', body: JSON.stringify({ action: 'revoke_user_sessions', user_id: button.dataset.userId }) });
      await refreshPageData(); render(); showToast(`${result.revoked} sessions ended for ${button.dataset.userName}.`);
    }
    if (action === 'close-modal') { state.modal = ''; state.editingExam = null; state.examFormDraft = null; state.questionDraft = []; state.editingStudent = null; state.editingFaculty = null; state.editingResult = null; render(); }
    if (action === 'exam-filter') { state.examFilter = button.dataset.filter; render(); }
    if (action === 'take-exam') await startExam(button.dataset.id);
    if (action === 'begin-exam') await beginExam();
    if (action === 'question') updateQuestion(Number(button.dataset.index));
    if (action === 'answer') { state.answers[state.currentQuestion] = Number(button.dataset.index); updateQuestion(state.currentQuestion); }
    if (action === 'next-question') updateQuestion(state.currentQuestion + 1);
    if (action === 'previous-question') updateQuestion(state.currentQuestion - 1);
    if (action === 'submit-exam') await submitExam(false);
    if (action === 'end-exam') { if (window.confirm('Exit this examination? Your current answers will not be submitted.')) { stopProctoring(); await go('examinations'); exitExamFullscreen(); } }
    if (action === 'leave-suspended-exam') { stopProctoring(); state.exam = null; state.examSuspended = false; state.proctorViolationCount = 0; state.proctorSuspendReason = ''; await go('examinations'); exitExamFullscreen(); }
    if (action === 'back-exams') await go('examinations');
    if (action === 'result-home') { state.exam = null; state.page = 'overview'; try { await loadDashboard(); } catch (error) { showToast(error.message, 'error'); } render(); }
    if (action === 'export-students') exportCsv('students');
    if (action === 'export-results') exportCsv('results');
    if (action === 'export-analytics') exportCsv('analytics');
    if (action === 'help') { state.modal = 'support'; render(); }
    if (action === 'legal') { event.preventDefault(); showToast('Terms and privacy details are managed by your school.'); }
    if (action === 'profile') { state.modal = 'profile'; render(); }
    if (action === 'sort-results') { state.resultsSort = state.resultsSort === 'newest' ? 'oldest' : 'newest'; render(); }
  } catch (error) { showToast(error.message, 'error'); }
});
function stopProctoring() {
  clearInterval(state.monitorTimer); clearInterval(state.countdownTimer);
  if (state.faceModel?.close) state.faceModel.close();
  if (state.videoStream) state.videoStream.getTracks().forEach((track) => track.stop());
  state.videoStream = null; state.faceModel = null;
}
function exitExamFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}
function activeExamGuard() {
  return state.page === 'take-exam' && !state.examSuspended && Boolean(state.exam);
}
function blockExamClipboard(event, kind = 'clipboard_attempt', message = 'Clipboard or print action attempted during examination') {
  if (!activeExamGuard()) return;
  event.preventDefault();
  sendProctorAlert(kind, message);
}
['copy', 'cut', 'paste'].forEach((eventName) => document.addEventListener(eventName, (event) => blockExamClipboard(event), true));
document.addEventListener('contextmenu', (event) => blockExamClipboard(event, 'context_menu', 'Context menu opened during examination'), true);
document.addEventListener('dragstart', (event) => blockExamClipboard(event), true);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.page === 'take-exam' && state.exam) sendProctorAlert('tab_hidden', 'Examination tab was moved to the background');
});
document.addEventListener('fullscreenchange', () => {
  if (!activeExamGuard() || document.fullscreenElement) return;
  const status = document.querySelector('#integrity-status');
  if (status) status.textContent = 'Fullscreen exited';
  sendProctorAlert('fullscreen_exit', 'Fullscreen mode exited during examination');
});
window.addEventListener('beforeunload', (event) => {
  if (!activeExamGuard() || state.submitting) return;
  event.preventDefault();
  event.returnValue = '';
});
window.addEventListener('beforeprint', (event) => {
  if (!activeExamGuard()) return;
  event.preventDefault();
  document.body.classList.add('exam-print-blocked');
  sendProctorAlert('clipboard_attempt', 'Print action attempted during examination');
});
window.addEventListener('afterprint', () => document.body.classList.remove('exam-print-blocked'));
document.addEventListener('keydown', (event) => {
  if (activeExamGuard()) {
    const key = event.key.toLowerCase();
    if (((event.ctrlKey || event.metaKey) && ['c', 'x', 'v', 'p'].includes(key)) || event.key === 'PrintScreen') {
      event.preventDefault();
      sendProctorAlert('clipboard_attempt', 'Clipboard or print shortcut attempted during examination');
      return;
    }
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); document.querySelector('#global-search')?.focus(); }
  if (event.key === 'Escape' && state.modal) { state.modal = ''; render(); }
});
init();
