const app = {
  user: null,
  data: null,
  course: null,
  tab: 'overview',
  timer: null,
  mfaChallenge: null,
  gradebook: null,
  lowData: false,
  modalReturnFocus: null
};

const main = document.querySelector('#main');
const header = document.querySelector('#header-actions');

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

function toast(message) {
  const element = document.querySelector('#toast');
  element.textContent = message;
  element.classList.add('show');
  clearTimeout(toast.timeout);
  toast.timeout = setTimeout(() => element.classList.remove('show'), 2800);
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const result = response.headers.get('content-type')?.includes('application/json') ? await response.json() : {};
  if (!response.ok) throw new Error(result.error || 'Something went wrong. Please try again.');
  return result;
}

function setHeader() {
  if (!app.user) {
    header.innerHTML = '<button class="btn secondary small" data-action="show-login">Sign in</button>';
    return;
  }
  const passwordAction = app.user.mustChangePassword ? '' : '<button class="btn ghost small" data-action="change-password">Change password</button>';
  const mfaAction = app.user.mustChangePassword ? '' : `<button class="btn ghost small" data-action="mfa-settings">${app.data?.mfaEnabled ? 'MFA settings' : 'Enable MFA'}</button>`;
  const lowDataAction = `<button class="btn ghost small" data-action="toggle-low-data">${app.lowData ? 'Low-data: on' : 'Low-data: off'}</button>`;
  header.innerHTML = `<span class="pill">${escapeHtml(app.user.role)}</span><span class="muted" style="font-size:12px">${escapeHtml(app.user.name)}</span>${passwordAction}${mfaAction}${lowDataAction}<button class="btn ghost small" data-action="logout">Sign out</button>`;
}

function showPasswordChange(message = '') {
  app.course = null;
  clearInterval(app.timer);
  setHeader();
  main.innerHTML = `
    <section class="auth-wrap">
      <div class="auth-side"><div><span class="eyebrow">Account security</span><h1>${app.user.mustChangePassword ? 'Set a new password to continue.' : 'Keep your account secure.'}</h1><p>Choose a password with at least 12 characters. Avoid reusing a password from another account.</p></div></div>
      <div class="auth-form"><h2>Change password</h2><p class="muted">${app.user.mustChangePassword ? 'Your temporary password must be replaced before you can use the portal.' : 'Enter your current password and choose a new one.'}</p>
        ${message ? `<div class="alert">${escapeHtml(message)}</div>` : ''}
        <form id="password-change-form">
          <div class="field"><label for="current-password">Current password</label><input id="current-password" name="currentPassword" type="password" autocomplete="current-password" required></div>
          <div class="field"><label for="new-password">New password</label><input id="new-password" name="newPassword" type="password" minlength="12" autocomplete="new-password" required><div class="field-help">Use at least 12 characters.</div></div>
          <div class="field"><label for="confirm-password">Confirm new password</label><input id="confirm-password" name="confirmPassword" type="password" minlength="12" autocomplete="new-password" required></div>
          <button class="btn" type="submit" style="width:100%">Update password</button>
        </form>
      </div>
    </section>`;
}

function setLogin(register = false, message = '') {
  app.course = null;
  app.mfaChallenge = null;
  setHeader();
  main.innerHTML = `
    <section class="auth-wrap">
      <div class="auth-side">
        <div><span class="eyebrow">Kenya University · Learning Portal</span><h1>Welcome to Kenya University.</h1><p>Your learning journey starts here. Explore your courses, connect with your lecturers, and grow your skills at your own pace.</p></div>
        <ul><li>↗ &nbsp; Pick up your course materials anywhere</li><li>↗ &nbsp; Practice with timed online assessments</li><li>↗ &nbsp; Learn together, topic by topic</li></ul>
      </div>
      <div class="auth-form">
        <h2>${register ? 'Create your learner account' : 'Welcome back'}</h2>
        <p class="muted">${register ? 'Use your official registration number to get started.' : 'Sign in to continue to your learning space.'}</p>
        ${message ? `<div class="alert">${escapeHtml(message)}</div>` : ''}
        <form id="auth-form">
          ${register ? '<div class="field"><label for="name">Full name</label><input id="name" name="name" autocomplete="name" required></div>' : ''}
          <div class="field"><label for="username">${register ? 'Registration number' : 'Username or registration number'}</label><input id="username" name="${register ? 'registrationNumber' : 'username'}" autocomplete="username" required></div>
          <div class="field"><label for="password">Password</label><input id="password" name="password" type="password" minlength="${register ? '12' : '1'}" autocomplete="${register ? 'new-password' : 'current-password'}" required>${register ? '<div class="field-help">Use at least 12 characters.</div>' : ''}</div>
          <button class="btn" type="submit" style="width:100%;margin-top:5px">${register ? 'Create account' : 'Sign in'}</button>
        </form>
        <div class="auth-toggle">${register ? 'Already have an account?' : 'New learner?'} <button class="text-button" data-action="${register ? 'show-login' : 'show-register'}">${register ? 'Sign in' : 'Create an account'}</button></div>
      </div>
    </section>`;
}

function setMfaLogin(challenge, message = '') {
  app.mfaChallenge = challenge;
  app.course = null;
  setHeader();
  main.innerHTML = `<section class="auth-wrap"><div class="auth-side"><div><span class="eyebrow">Account security</span><h1>Verify your sign-in.</h1><p>Enter the six-digit code from your authenticator app. The code changes every 30 seconds.</p></div></div><div class="auth-form"><h2>Authenticator verification</h2><p class="muted">Enter a code to finish signing in.</p>${message ? `<div class="alert">${escapeHtml(message)}</div>` : ''}<form id="mfa-login-form"><div class="field"><label for="mfa-login-code">Authenticator code</label><input id="mfa-login-code" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required autofocus></div><button class="btn" type="submit" style="width:100%">Verify and sign in</button></form><div class="auth-toggle"><button class="text-button" data-action="show-login">Back to sign in</button></div></div></section>`;
  document.querySelector('#mfa-login-code')?.focus();
}

function showMfaSettings() {
  const enabled = Boolean(app.data?.mfaEnabled);
  openModal('Authenticator MFA', enabled
    ? `<p class="muted">Multi-factor authentication is enabled for your account.</p><form data-form="mfa-disable"><div class="field"><label>Current password</label><input name="password" type="password" autocomplete="current-password" required></div><div class="field"><label>Authenticator code</label><input name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" required></div><div class="form-actions"><button class="btn danger">Disable MFA</button></div></form>`
    : `<p class="muted">Add an authenticator app as a second sign-in step. Your password remains required.</p><div class="form-actions"><button class="btn" data-action="start-mfa">Set up authenticator</button></div>`);
}

async function beginMfaSetup() {
  const result = await api('/api/mfa/setup', { method: 'POST', body: '{}' });
  openModal('Finish authenticator setup', `<p>In your authenticator app, add an account using this secret:</p><p class="secret-code">${escapeHtml(result.secret)}</p><p class="field-help">Issuer: Kenya University Learning Portal. The secret is shown once here; store it securely.</p><form data-form="mfa-enable"><div class="field"><label>Six-digit authenticator code</label><input name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" required></div><div class="form-actions"><button class="btn">Verify and enable MFA</button></div></form>`);
  document.querySelector('[data-form="mfa-enable"] input')?.focus();
}

function courseEnrollmentCount(courseId) {
  return Number(app.data.enrollmentCounts?.[courseId] || 0);
}

function isEnrolled(courseId) {
  return app.data.enrollments.some(item => item.courseId === courseId && item.learnerId === app.user.id);
}

function renderCourseCards(courses, opts = {}) {
  if (!courses.length) return `<div class="empty"><strong>${opts.emptyTitle || 'No courses here yet'}</strong>${opts.emptyText || 'When a course is available, it will appear here.'}</div>`;
  return `<div class="grid">${courses.map(course => {
    const enrolled = isEnrolled(course.id);
    const request = app.data.enrollmentRequests?.find(item => item.courseId === course.id);
    const count = courseEnrollmentCount(course.id);
    let action = `<button class="btn small" data-action="open-course" data-id="${course.id}">Open course</button>`;
    if (app.user.role === 'learner' && !enrolled) action = request ? '<span class="pill amber">Enrollment pending verification</span>' : `<button class="btn small" data-action="enroll" data-id="${course.id}">Request enrollment</button>`;
    return `<article class="course-card"><span class="course-code">${escapeHtml(course.code)}</span><h3>${escapeHtml(course.title)}</h3><p>${escapeHtml(course.description || 'Course materials and learning activities.')}</p><div class="course-meta"><span>${count} learner${count === 1 ? '' : 's'}</span><span>${escapeHtml(course.lecturerName || 'Lecturer')}</span></div>${action}</article>`;
  }).join('')}</div>`;
}

function renderHome() {
  clearInterval(app.timer);
  app.course = null;
  setHeader();
  const courses = app.data.courses;
  if (app.user.role === 'learner') {
    const enrolled = courses.filter(course => isEnrolled(course.id));
    const available = courses.filter(course => !isEnrolled(course.id));
    const myAttempts = app.data.attempts.filter(attempt => attempt.learnerId === app.user.id);
    main.innerHTML = `
      <section class="hero"><span class="eyebrow">Your learning space</span><h1>Good to see you, ${escapeHtml(app.user.name.split(' ')[0])}.</h1><p>Keep making progress. Your enrolled courses, class materials and assessments are ready when you are.</p><div class="hero-actions"><button class="btn secondary" data-action="browse-courses">Browse courses</button></div></section>
      <section class="stats"><div class="stat"><div class="stat-label">My courses</div><div class="stat-value">${enrolled.length}</div></div><div class="stat"><div class="stat-label">Assessments submitted</div><div class="stat-value">${myAttempts.length}</div></div><div class="stat"><div class="stat-label">Available courses</div><div class="stat-value">${available.length}</div></div><div class="stat"><div class="stat-label">Learning mode</div><div class="stat-value" style="font-size:17px">Anytime</div></div></section>
      <section class="section"><div class="section-heading"><div><h2>My courses</h2><p>Continue where you left off.</p></div><button class="text-button" data-action="browse-courses">Find a course →</button></div>${renderCourseCards(enrolled, { emptyTitle: 'Your learning journey starts here', emptyText: 'Browse the course catalogue and enroll in a course.' })}</section>
      ${renderLearnerReminders()}
      ${available.length ? `<section class="section"><div class="section-heading"><div><h2>Explore courses</h2><p>Courses available to join.</p></div></div>${renderCourseCards(available.slice(0, 3))}</section>` : ''}`;
  } else if (app.user.role === 'lecturer') {
    const students = app.data.uniqueLearnerCount;
    const requests = app.data.enrollmentRequests || [];
    main.innerHTML = `
      <div class="dashboard-head"><div><h1 class="page-title">Lecturer workspace</h1><p class="muted">Build course spaces, share learning materials and follow student progress.</p></div><button class="btn" data-action="new-course">＋ Create course</button></div>
      <section class="stats"><div class="stat"><div class="stat-label">My courses</div><div class="stat-value">${courses.length}</div></div><div class="stat"><div class="stat-label">Learners enrolled</div><div class="stat-value">${students}</div></div><div class="stat"><div class="stat-label">Assessments</div><div class="stat-value">${app.data.cats.length}</div></div><div class="stat"><div class="stat-label">Submitted assessments</div><div class="stat-value">${app.data.attempts.length}</div></div></section>
      ${requests.length ? `<section class="section"><div class="section-heading"><div><h2>Enrollment verification</h2><p>Approve learners requesting access to your courses.</p></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Learner</th><th>Registration number</th><th>Course</th><th>Requested</th><th></th></tr></thead><tbody>${requests.map(request => `<tr><td>${escapeHtml(request.learnerName)}</td><td>${escapeHtml(request.registrationNumber)}</td><td>${escapeHtml(courses.find(course => course.id === request.courseId)?.title || '')}</td><td>${new Date(request.requestedAt).toLocaleDateString()}</td><td><button class="btn small" data-action="approve-enrollment" data-id="${escapeHtml(request.id)}">Verify</button></td></tr>`).join('')}</tbody></table></div></section>` : ''}
      <section class="section"><div class="section-heading"><div><h2>My courses</h2><p>Your courses and their current enrollment.</p></div></div>${renderCourseCards(courses, { emptyTitle: 'Create your first course', emptyText: 'Add a course to start organizing topics and learning materials.' })}</section>`;
  } else {
    const learners = app.data.learners.length;
    main.innerHTML = `
      <div class="dashboard-head"><div><h1 class="page-title">Administrator dashboard</h1><p class="muted">Manage lecturer accounts and learner access.</p></div><button class="btn" data-action="new-lecturer">＋ Add lecturer</button></div>
      <section class="stats"><div class="stat"><div class="stat-label">Learner accounts</div><div class="stat-value">${learners}</div></div><div class="stat"><div class="stat-label">Lecturers</div><div class="stat-value">${app.data.lecturers.length}</div></div></section>
      <section class="section"><div class="section-heading"><div><h2>Learner accounts</h2><p>Deleting a learner also permanently deletes their enrollments, marks, discussions, integrity flags, and redo approvals.</p></div></div>${app.data.learners.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Learner</th><th>Registration number</th><th>Actions</th></tr></thead><tbody>${app.data.learners.map(learner => `<tr><td>${escapeHtml(learner.name)}</td><td>${escapeHtml(learner.registrationNumber)}</td><td><button class="btn danger small" data-action="delete-learner" data-id="${escapeHtml(learner.id)}" data-name="${escapeHtml(learner.name)}">Delete</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty"><strong>No learner accounts</strong>Learners can register themselves or contact an administrator for assistance.</div>'}</section>
      <section class="section"><div class="section-heading"><div><h2>Lecturer accounts</h2><p>Lecturers create and manage their own course spaces.</p></div></div>${app.data.lecturers.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Lecturer</th><th>Lecturer code</th></tr></thead><tbody>${app.data.lecturers.map(lecturer => `<tr><td>${escapeHtml(lecturer.name)}</td><td>${escapeHtml(lecturer.code)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty"><strong>No lecturer accounts</strong>Create a lecturer account to get started.</div>'}</section>`;
    const auditRows = app.auditEvents || [];
    main.innerHTML += `<section class="section"><div class="section-heading"><div><h2>Security audit log</h2><p>Recent sign-ins and administrative or academic actions. Entries are cryptographically chained.</p></div></div>${auditRows.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Time</th><th>Actor</th><th>Role</th><th>Action</th><th>Reference</th></tr></thead><tbody>${auditRows.map(item => `<tr><td>${new Date(item.createdAt).toLocaleString()}</td><td>${escapeHtml(item.actorId)}</td><td>${escapeHtml(item.actorRole)}</td><td>${escapeHtml(item.action)}</td><td>${escapeHtml(item.targetId)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty"><strong>No audit events yet</strong>Security-relevant actions will appear here.</div>'}</section>`;
  }
}

function courseTabs() {
  const lecturer = app.user.role === 'lecturer';
  const tabs = [['overview', 'Overview'], ['topics', 'Topics & forum'], ['materials', 'Materials'], ['assessments', 'Assessments'], ['assignments', 'Assignments'], ['calendar', 'Calendar']];
  if (lecturer) tabs.push(['question-banks', 'Question banks'], ['gradebook', 'Gradebook'], ['results', 'Results']);
  else tabs.push(['marks', 'My marks']);
  return tabs.map(([id, title]) => `<button class="nav-item ${app.tab === id ? 'active' : ''}" data-action="course-tab" data-tab="${id}">${title}</button>`).join('');
}

function resourceHtml(resource) {
  if (resource.type === 'note') {
    const printable = encodeURIComponent(resource.content);
    return `<div class="resource-row"><div><span class="resource-type">Written notes</span><div><strong>${escapeHtml(resource.title)}</strong></div></div><span><button class="text-button" data-action="read-note-pdf" data-id="${resource.id}">Open PDF</button><button class="text-button" data-action="download-note-pdf" data-id="${resource.id}">Download PDF</button></span><span class="hidden" data-print-content="${resource.id}">${printable}</span></div>`;
  }
  if (resource.type === 'link') {
    return `<div class="resource-row"><div><span class="resource-type">Video / website</span><div><strong>${escapeHtml(resource.title)}</strong></div></div><a href="${escapeHtml(resource.content)}" rel="noopener noreferrer" target="_blank">Open tutorial ↗</a></div>`;
  }
  const filename = escapeHtml(resource.fileName || 'Download material');
  const isVideo = /\.(mp4|webm|ogg|mov)$/i.test(resource.fileName || '');
  const type = isVideo ? 'Video lesson' : 'Uploaded material';
  const preload = app.lowData || navigator.connection?.saveData ? 'none' : 'metadata';
  return `<div class="resource-row"><div><span class="resource-type">${type}</span><div><strong>${escapeHtml(resource.title)}</strong></div></div>${isVideo ? `<video controls preload="${preload}" src="${escapeHtml(resource.content)}">Your browser does not support video playback.</video>` : ''}<a href="${escapeHtml(resource.content)}" download="${filename}">${isVideo ? 'Download video ↓' : 'Download ↓'}</a></div>`;
}

function renderLearnerReminders() {
  const now = Date.now();
  const courseIds = new Set(app.data.enrollments.map(item => item.courseId));
  const items = [
    ...(app.data.assignments || []).filter(item => courseIds.has(item.courseId) && new Date(item.dueAt).getTime() >= now && !(app.data.assignmentSubmissions || []).some(submission => submission.assignmentId === item.id && submission.learnerId === app.user.id)).map(item => ({ title: item.title, date: item.dueAt, type: 'Assignment due' })),
    ...(app.data.courseEvents || []).filter(item => item.startAt && new Date(item.startAt).getTime() >= now).map(item => ({ title: item.title, date: item.startAt, type: 'Course event' }))
  ].sort((a, b) => new Date(a.date) - new Date(b.date)).slice(0, 5);
  return items.length ? `<section class="section"><div class="section-heading"><div><h2>Upcoming reminders</h2><p>Your next deadlines and course events.</p></div></div><div class="reminder-list">${items.map(item => `<div class="reminder"><span class="pill">${item.type}</span><strong>${escapeHtml(item.title)}</strong><time>${new Date(item.date).toLocaleString()}</time></div>`).join('')}</div></section>` : '';
}

function topicsFor(courseId) {
  return app.data.topics.filter(topic => topic.courseId === courseId);
}

function renderCourse() {
  clearInterval(app.timer);
  const course = app.course;
  if (!course) return renderHome();
  setHeader();
  const enrolled = isEnrolled(course.id);
  if (app.user.role === 'learner' && !enrolled) {
    app.course = null;
    renderHome();
    return toast('Enroll in this course to open its learning space.');
  }
  const topics = topicsFor(course.id);
  const resources = app.data.resources.filter(item => item.courseId === course.id);
  const cats = app.data.cats.filter(item => item.courseId === course.id);
  const courseDiscussions = app.data.discussions.filter(item => item.courseId === course.id);
  const assignments = (app.data.assignments || []).filter(item => item.courseId === course.id);
  const courseEvents = (app.data.courseEvents || []).filter(item => item.courseId === course.id);
  const questionBanks = (app.data.questionBanks || []).filter(item => item.courseId === course.id);
  const canEdit = app.user.role === 'lecturer' && course.lecturerId === app.user.id;
  const count = courseEnrollmentCount(course.id);
  main.innerHTML = `
    <div class="toolbar" style="margin-bottom:17px"><button class="text-button" data-action="home">← Dashboard</button><span class="muted">/</span><span class="muted">${escapeHtml(course.code)}</span></div>
    <div class="course-layout">
      <aside class="sidebar"><h3>Course space</h3>${courseTabs()}${canEdit ? '<div style="border-top:1px solid var(--line);margin:12px 0"></div><button class="btn small" style="width:100%" data-action="new-topic">＋ Add topic</button><button class="btn secondary small" style="width:100%;margin-top:8px" data-action="new-resource">＋ Add material</button><button class="btn secondary small" style="width:100%;margin-top:8px" data-action="new-cat">＋ Create CAT</button>' : ''}</aside>
      <section class="course-main">
        <div class="course-banner"><span class="course-code">${escapeHtml(course.code)}</span><h1>${escapeHtml(course.title)}</h1><p>${escapeHtml(course.description || 'Explore your course materials, discussions and assessments.')}</p><div class="course-meta"><span>${count} learners enrolled</span><span>Lecturer: ${escapeHtml(course.lecturerName || 'Course team')}</span></div></div>
        <div class="tab-panel ${app.tab === 'overview' ? 'active' : ''}"><div class="section-heading"><div><h2>Course overview</h2><p>Everything you need to get started.</p></div></div><div class="stats"><div class="stat"><div class="stat-label">Topics</div><div class="stat-value">${topics.length}</div></div><div class="stat"><div class="stat-label">Learning materials</div><div class="stat-value">${resources.length}</div></div><div class="stat"><div class="stat-label">Online CATs</div><div class="stat-value">${cats.length}</div></div><div class="stat"><div class="stat-label">Enrolled learners</div><div class="stat-value">${count}</div></div></div><div class="card" style="padding:20px"><h3 style="margin:0 0 8px;font:700 15px Manrope">Start learning</h3><p class="muted" style="font-size:13px;line-height:1.6;margin:0">Browse topics and course notes, ask questions in each topic's forum, and complete online CATs before their timers run out.</p></div></div>
        <div class="tab-panel ${app.tab === 'topics' ? 'active' : ''}"><div class="section-heading"><div><h2>Topics & discussion forum</h2><p>Each topic has its own discussion thread.</p></div></div>${topics.length ? topics.map(topic => {
          const replies = courseDiscussions.filter(item => item.topicId === topic.id);
          const parent = topics.find(item => item.id === topic.parentId);
          return `<article class="topic-card"><h3>${escapeHtml(topic.title)} ${topic.parentId ? '<span class="pill">Subtopic</span>' : ''}</h3>${parent ? `<div class="muted" style="font-size:11px;margin:0 0 8px">Part of ${escapeHtml(parent.title)}</div>` : ''}<p>${escapeHtml(topic.description || '')}</p><div>${replies.length ? replies.map(item => `<div class="discussion"><strong>${escapeHtml(item.userName)} <span class="pill">${escapeHtml(item.role)}</span></strong><time>${new Date(item.createdAt).toLocaleString()}</time><p>${escapeHtml(item.message)}</p></div>`).join('') : '<p class="muted" style="margin:13px 0 0">No posts yet. Start the conversation.</p>'}</div><form class="discussion-form" data-form="discussion" data-topic="${topic.id}"><textarea name="message" aria-label="Write a forum message" placeholder="Share a question or thought…" required></textarea><button class="btn small">Post</button></form></article>`;
        }).join('') : '<div class="empty"><strong>No topics yet</strong>The lecturer will add course topics and subtopics here.</div>'}</div>
        <div class="tab-panel ${app.tab === 'materials' ? 'active' : ''}"><div class="section-heading"><div><h2>Course materials</h2><p>Read notes, download files or open a video lesson.</p></div>${canEdit ? '<button class="btn small" data-action="new-resource">＋ Add material</button>' : ''}</div>${resources.length ? resources.map(resourceHtml).join('') : '<div class="empty"><strong>No materials shared yet</strong>Course notes, files and video tutorials will appear here.</div>'}</div>
        <div class="tab-panel ${app.tab === 'assessments' ? 'active' : ''}"><div class="section-heading"><div><h2>Online assessments</h2><p>Read the instructions and keep an eye on the timer.</p></div>${canEdit ? '<button class="btn small" data-action="new-cat">＋ Create CAT</button>' : ''}</div>${cats.length ? cats.map(cat => {
          const attempts = app.data.attempts.filter(item => item.catId === cat.id && item.learnerId === app.user.id);
          const attempt = attempts[attempts.length - 1];
          return `<article class="assessment"><div class="section-heading" style="margin:0"><div><h3>${escapeHtml(cat.title)}</h3><div class="assessment-meta"><span>${cat.duration} minute timer</span><span>${cat.questionCount || cat.questions.length} questions</span></div></div>${app.user.role === 'learner' ? attempt ? cat.redoAllowed ? `<button class="btn small" data-action="start-cat" data-id="${cat.id}">Redo CAT</button>` : `<span class="pill">${cat.releaseMarks ? `Score: ${attempt.score}%` : 'Submitted'}</span>` : `<button class="btn small" data-action="start-cat" data-id="${cat.id}">Start CAT</button>` : !cat.releaseMarks ? `<button class="btn secondary small" data-action="release-marks" data-id="${cat.id}">Release marks</button>` : '<span class="pill">Marks released</span>'}</div></article>`;
        }).join('') : '<div class="empty"><strong>No assessments available</strong>When your lecturer creates a CAT, it will show up here.</div>'}</div>
        <div class="tab-panel ${app.tab === 'marks' ? 'active' : ''}"><div class="section-heading"><div><h2>My marks</h2><p>Results are shown when your lecturer releases them.</p></div></div>${app.data.attempts.filter(attempt => attempt.courseId === course.id && attempt.learnerId === app.user.id && app.data.cats.find(cat => cat.id === attempt.catId)?.releaseMarks).length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Assessment</th><th>Score</th><th>Correct</th><th>Submitted</th></tr></thead><tbody>${app.data.attempts.filter(attempt => attempt.courseId === course.id && attempt.learnerId === app.user.id && app.data.cats.find(cat => cat.id === attempt.catId)?.releaseMarks).map(attempt => `<tr><td>${escapeHtml(attempt.catTitle)}</td><td>${attempt.score}%</td><td>${attempt.correct}/${attempt.total}</td><td>${new Date(attempt.submittedAt).toLocaleDateString()}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty"><strong>No released marks yet</strong>Your submitted assessment results will appear here once they are released.</div>'}</div>
        <div class="tab-panel ${app.tab === 'results' ? 'active' : ''}"><div id="results-panel"><div class="section-heading"><div><h2>Course results</h2><p>Assessment submissions and learner performance.</p></div><div class="toolbar"><button class="btn secondary small" data-action="download-results">Download CSV</button><button class="btn small" data-action="download-results-pdf">Download PDF</button></div></div><div class="empty">Loading course results…</div></div></div>
        <div class="tab-panel ${app.tab === 'assignments' ? 'active' : ''}"><div class="section-heading"><div><h2>Assignments</h2><p>Deadlines, submissions, rubric scores and lecturer feedback.</p></div>${canEdit ? '<button class="btn small" data-action="new-assignment">＋ Create assignment</button>' : ''}</div>${assignments.length ? assignments.map(assignment => {
          const submission = (app.data.assignmentSubmissions || []).find(item => item.assignmentId === assignment.id && item.learnerId === app.user.id);
          const submissions = (app.data.assignmentSubmissions || []).filter(item => item.assignmentId === assignment.id);
          const due = new Date(assignment.dueAt);
          if (canEdit) return `<article class="topic-card"><h3>${escapeHtml(assignment.title)} <span class="pill">${assignment.points} points</span></h3><p>${escapeHtml(assignment.instructions || '')}</p><p class="muted">Due ${due.toLocaleString()} · ${submissions.length} submission${submissions.length === 1 ? '' : 's'}</p>${assignment.rubric?.length ? `<ul>${assignment.rubric.map(item => `<li>${escapeHtml(item.title)} — ${item.points} pts</li>`).join('')}</ul>` : ''}${submissions.length ? submissions.map(item => `<details class="submission"><summary>${escapeHtml(item.learnerName)} · ${new Date(item.submittedAt).toLocaleString()}</summary><p class="submission-text">${escapeHtml(item.text)}</p><form data-form="assignment-grade" data-id="${escapeHtml(item.id)}"><div class="form-grid"><div class="field"><label>Grade (out of ${assignment.points})</label><input name="grade" type="number" min="0" max="${assignment.points}" step="0.1" value="${item.grade ?? ''}" required></div><div class="field"><label>Feedback</label><textarea name="feedback">${escapeHtml(item.feedback || '')}</textarea></div></div><button class="btn small">Save grade</button></form></details>`).join('') : '<p class="muted">No submissions yet.</p>'}</article>`;
          return `<article class="topic-card"><h3>${escapeHtml(assignment.title)} <span class="pill">${assignment.points} points</span></h3><p>${escapeHtml(assignment.instructions || '')}</p><p class="muted">Due ${due.toLocaleString()}${Date.now() > due.getTime() ? ' · Deadline passed' : ''}</p>${submission ? `<div class="success alert"><strong>Submitted ${new Date(submission.submittedAt).toLocaleString()}</strong>${submission.grade !== null ? `<p>Grade: ${submission.grade}/${assignment.points}</p><p>${escapeHtml(submission.feedback || 'No feedback provided.')}</p>` : '<p>Waiting for lecturer feedback.</p>'}</div>` : Date.now() <= due.getTime() ? `<form data-form="assignment-submit" data-id="${escapeHtml(assignment.id)}"><div class="field"><label>Your submission</label><textarea name="text" maxlength="20000" required aria-describedby="assignment-help-${escapeHtml(assignment.id)}"></textarea><div id="assignment-help-${escapeHtml(assignment.id)}" class="field-help">Up to 20,000 characters. You can revise your submission before the deadline.</div></div><button class="btn small">Submit assignment</button></form>` : '<div class="empty">The deadline passed before a submission was received.</div>'}</article>`;
        }).join('') : '<div class="empty"><strong>No assignments yet</strong>New coursework and deadlines will appear here.</div>'}</div>
        <div class="tab-panel ${app.tab === 'calendar' ? 'active' : ''}"><div class="section-heading"><div><h2>Course calendar & announcements</h2><p>Upcoming events, deadline reminders and lecturer announcements.</p></div>${canEdit ? '<button class="btn small" data-action="new-event">＋ Publish update</button>' : ''}</div>${[...assignments.map(item => ({ ...item, type: 'deadline', startAt: item.dueAt })), ...courseEvents].sort((a, b) => new Date(a.startAt || a.createdAt) - new Date(b.startAt || b.createdAt)).map(item => `<article class="topic-card"><span class="pill">${item.type === 'deadline' ? 'Assignment deadline' : item.type === 'event' ? 'Course event' : 'Announcement'}</span><h3>${escapeHtml(item.title)}</h3>${item.startAt ? `<p class="muted">${new Date(item.startAt).toLocaleString()}</p>` : ''}<p>${escapeHtml(item.instructions || item.body || '')}</p></article>`).join('') || '<div class="empty"><strong>No upcoming events or announcements</strong>Course updates will appear here.</div>'}</div>
        <div class="tab-panel ${app.tab === 'question-banks' ? 'active' : ''}"><div class="section-heading"><div><h2>Question banks</h2><p>Reuse questions across CATs; assessments draw a randomized subset and shuffle response options.</p></div>${canEdit ? '<button class="btn small" data-action="new-question-bank">＋ Create bank</button>' : ''}</div>${questionBanks.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Bank</th><th>Questions</th><th>Created</th></tr></thead><tbody>${questionBanks.map(bank => `<tr><td>${escapeHtml(bank.title)}</td><td>${bank.questionCount}</td><td>${new Date(bank.createdAt).toLocaleDateString()}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty"><strong>No question banks yet</strong>Create a bank to draw randomized questions for future CATs.</div>'}</div>
        <div class="tab-panel ${app.tab === 'gradebook' ? 'active' : ''}"><div id="gradebook-panel"><div class="section-heading"><div><h2>Unified gradebook</h2><p>CAT and graded-assignment averages are normalized to percentages.</p></div><button class="btn small" data-action="download-gradebook-pdf">Download PDF</button></div><div class="empty">Loading gradebook…</div></div></div>
      </section>
    </div>`;
  if (app.tab === 'results') loadResults(course.id);
  if (app.tab === 'gradebook') loadGradebook(course.id);
}

async function loadResults(courseId, catId = '') {
  const panel = document.querySelector('#results-panel');
  if (!panel) return;
  try {
    const query = new URLSearchParams({ courseId });
    if (catId) query.set('catId', catId);
    const { results, integrityEvents = [] } = await api(`/api/results?${query}`);
    app.courseResults = results;
    const cats = app.data.cats.filter(cat => cat.courseId === courseId);
    const selectedCat = cats.find(cat => cat.id === catId);
    const subtitle = selectedCat
      ? `${results.length} enrolled learner${results.length === 1 ? '' : 's'} · ${results.filter(result => result.attempted).length} submitted`
      : `${results.length} assessment submission${results.length === 1 ? '' : 's'} recorded. Select a CAT to download its complete learner roster as a PDF.`;
    const integritySection = `<section class="section"><div class="section-heading"><div><h2>CAT integrity flags</h2><p>Recorded copy, paste, and screenshot signals during timed assessments.</p></div></div>${integrityEvents.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Learner</th><th>Assessment</th><th>Flag</th><th>Time</th><th>Redo</th></tr></thead><tbody>${integrityEvents.map(item => `<tr><td>${escapeHtml(item.learnerName)}</td><td>${escapeHtml(item.catTitle)}</td><td>${escapeHtml(integrityEventLabel(item.eventType))}</td><td>${new Date(item.createdAt).toLocaleString()}</td><td>${item.redoApproved ? '<span class="pill">Approved</span>' : `<button class="btn secondary small" data-action="approve-redo" data-incident-id="${escapeHtml(item.id)}">Approve redo</button>`}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty"><strong>No integrity flags recorded</strong>Copy, paste, and browser-reported screenshot signals will appear here.</div>'}</section>`;
    panel.innerHTML = `<div class="section-heading"><div><h2>Course results</h2><p>${subtitle}</p></div><div class="toolbar"><button class="btn secondary small" data-action="download-results">Download CSV</button><button class="btn small" data-action="download-results-pdf">Download PDF</button></div></div><div class="field results-filter no-print"><label for="results-cat-filter">Assessment roster</label><select id="results-cat-filter" data-course="${escapeHtml(courseId)}"><option value="">All submissions</option>${cats.map(cat => `<option value="${escapeHtml(cat.id)}" ${cat.id === catId ? 'selected' : ''}>${escapeHtml(cat.title)}</option>`).join('')}</select></div>${results.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Learner</th><th>Registration no.</th><th>Assessment</th><th>Score</th><th>Correct</th><th>Submitted</th></tr></thead><tbody>${results.map(result => `<tr><td>${escapeHtml(result.learnerName)}</td><td>${escapeHtml(result.registrationNumber)}</td><td>${escapeHtml(result.catTitle)}</td><td><strong>${result.attempted ? `${escapeHtml(result.score)}%` : 'Not submitted'}</strong></td><td>${result.attempted ? `${escapeHtml(result.correct)}/${escapeHtml(result.total)}` : '—'}</td><td>${result.submittedAt ? new Date(result.submittedAt).toLocaleString() : '—'}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty"><strong>No results available</strong>Enroll learners and create an assessment to see results here.</div>'}${integritySection}`;
  } catch (error) {
    panel.innerHTML = `<div class="alert">${escapeHtml(error.message)}</div>`;
  }
}

async function loadGradebook(courseId) {
  const panel = document.querySelector('#gradebook-panel');
  if (!panel) return;
  try {
    const result = await api(`/api/gradebook?courseId=${encodeURIComponent(courseId)}`);
    app.gradebook = result;
    panel.innerHTML = `<div class="section-heading"><div><h2>Unified gradebook</h2><p>${escapeHtml(result.courseTitle)} · CAT and graded-assignment category averages.</p></div><button class="btn small" data-action="download-gradebook-pdf">Download PDF</button></div>${result.rows.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>Learner</th><th>Registration no.</th><th>CAT average</th><th>Assignment average</th><th>Overall</th></tr></thead><tbody>${result.rows.map(row => `<tr><td>${escapeHtml(row.learnerName)}</td><td>${escapeHtml(row.registrationNumber)}</td><td>${row.catAverage === null ? '—' : `${row.catAverage}%`}</td><td>${row.assignmentAverage === null ? '—' : `${row.assignmentAverage}%`}</td><td><strong>${row.overall === null ? '—' : `${row.overall}%`}</strong></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty"><strong>No learners enrolled</strong>Verified learners will appear in the gradebook.</div>'}`;
  } catch (error) {
    panel.innerHTML = `<div class="alert">${escapeHtml(error.message)}</div>`;
  }
}

async function refreshData() {
  const result = await api('/api/data');
  app.user = result.user;
  app.data = result;
  app.auditEvents = app.user.role === 'admin' ? (await api('/api/audit')).events : [];
}

function openModal(title, content) {
  document.querySelector('.modal-backdrop')?.remove();
  app.modalReturnFocus = document.activeElement;
  const wrapper = document.createElement('div');
  wrapper.className = 'modal-backdrop';
  wrapper.innerHTML = `<section class="modal" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}"><button class="modal-close" data-action="close-modal" aria-label="Close">×</button><h2>${escapeHtml(title)}</h2>${content}</section>`;
  document.body.append(wrapper);
  (wrapper.querySelector('input:not([disabled]),textarea:not([disabled]),select:not([disabled])') || wrapper.querySelector('button:not([disabled])'))?.focus();
}

function closeModal() {
  document.querySelector('.modal-backdrop')?.remove();
  app.modalReturnFocus?.focus?.();
  app.modalReturnFocus = null;
}

function showCourseForm() {
  openModal('Create a course', `<form data-form="course"><div class="field"><label>Course title</label><input name="title" placeholder="e.g. Introduction to Biology" required></div><div class="field"><label>Course code</label><input name="code" placeholder="e.g. BIO 101" required></div><div class="field"><label>Description</label><textarea name="description" placeholder="What will learners study?"></textarea></div><div class="form-actions"><button class="btn">Create course</button></div></form>`);
}

function showLecturerForm() {
  openModal('Create lecturer account', `<p class="muted" style="font-size:13px;margin-top:-8px">Give this lecturer a unique code to use when signing in.</p><form data-form="lecturer"><div class="field"><label>Lecturer name</label><input name="name" required></div><div class="field"><label>Unique lecturer code</label><input name="code" placeholder="e.g. LEC-1042" required></div><div class="field"><label>Temporary password</label><input name="password" type="password" minlength="12" required><div class="field-help">At least 12 characters. They must change it at first sign-in.</div></div><div class="form-actions"><button class="btn">Create lecturer</button></div></form>`);
}

function showTopicForm() {
  const topics = topicsFor(app.course.id);
  openModal('Add a course topic', `<form data-form="topic"><div class="field"><label>Topic title</label><input name="title" placeholder="e.g. Cell structure" required></div><div class="field"><label>Description</label><textarea name="description" placeholder="A short overview for learners"></textarea></div><div class="field"><label>Parent topic <span class="muted">(optional — leave empty for a main topic)</span></label><select name="parentId"><option value="">Main topic</option>${topics.filter(topic => !topic.parentId).map(topic => `<option value="${topic.id}">${escapeHtml(topic.title)}</option>`).join('')}</select></div><div class="form-actions"><button class="btn">Add topic</button></div></form>`);
}

function showResourceForm() {
  const topics = topicsFor(app.course.id);
  openModal('Add learning material', `<form data-form="resource"><div class="field"><label>Material title</label><input name="title" required placeholder="e.g. Week 1 lecture notes"></div><div class="field"><label>Material type</label><select name="type"><option value="note">Write notes</option><option value="file">Upload a file or video</option><option value="link">Link to a video or website</option></select></div><div class="field"><label>Topic</label><select name="topicId"><option value="">General course material</option>${topics.map(topic => `<option value="${topic.id}">${topic.parentId ? '↳ ' : ''}${escapeHtml(topic.title)}</option>`).join('')}</select></div><div class="field" data-resource-field="note"><label>Notes</label><textarea name="content" placeholder="Write or paste the learning notes here…" style="min-height:145px"></textarea><div class="field-help">Learners can open or download these notes as a PDF.</div></div><div class="field hidden" data-resource-field="file"><label>Choose a file</label><input name="file" type="file" accept=".pdf,.txt,.doc,.docx,.ppt,.pptx,.mp4,.webm,.ogg,.jpg,.png" disabled><div class="field-help">Maximum upload size: 10 MB. Video files can be watched in the course.</div></div><div class="field hidden" data-resource-field="link"><label>Website or video URL</label><input name="content" type="url" placeholder="https://…" disabled><div class="field-help">Use a full http:// or https:// web address.</div></div><div class="form-actions"><button class="btn">Share material</button></div></form>`);
}

function showCatForm() {
  const banks = (app.data.questionBanks || []).filter(bank => bank.courseId === app.course.id);
  openModal('Create an online CAT', `<p class="muted" style="font-size:13px;margin-top:-8px">Choose manual questions or draw a randomized subset from a reusable question bank.</p><form data-form="cat"><div class="form-grid"><div class="field"><label>CAT title</label><input name="title" required placeholder="e.g. Topic 1 Quiz"></div><div class="field"><label>Time limit (minutes)</label><input name="duration" type="number" min="1" max="240" value="20" required></div></div>${banks.length ? `<div class="field"><label for="cat-question-bank">Question bank</label><select id="cat-question-bank" name="questionBankId"><option value="">Write questions manually</option>${banks.map(bank => `<option value="${escapeHtml(bank.id)}" data-count="${bank.questionCount}">${escapeHtml(bank.title)} (${bank.questionCount} questions)</option>`).join('')}</select></div><div class="field hidden" data-bank-count><label>Random questions per attempt</label><input name="questionCount" type="number" min="1" max="200" value="5"></div>` : ''}<label class="inline-check"><input name="releaseMarks" type="checkbox" checked> Release marks as soon as learners submit</label><label class="inline-check"><input name="randomize" type="checkbox" checked> Randomize question and choice order</label><div id="manual-question-list">${questionBuilder(1)}</div><button type="button" class="btn secondary small" data-action="add-question">＋ Add another question</button><div class="form-actions"><button class="btn">Create CAT</button></div></form>`);
  updateCatQuestionMode();
}

function showAssignmentForm() {
  openModal('Create an assignment', `<form data-form="assignment"><div class="field"><label>Assignment title</label><input name="title" maxlength="160" required></div><div class="field"><label>Instructions</label><textarea name="instructions" maxlength="5000"></textarea></div><div class="form-grid"><div class="field"><label>Due date and time</label><input name="dueAt" type="datetime-local" required></div><div class="field"><label>Maximum points</label><input name="points" type="number" min="1" max="1000" value="100" required></div></div><div class="field"><label>Rubric criteria (one per line: criterion | points)</label><textarea name="rubric" placeholder="Analysis | 40&#10;Evidence | 30&#10;Clarity | 30"></textarea></div><div class="form-actions"><button class="btn">Publish assignment</button></div></form>`);
}

function showEventForm() {
  openModal('Publish a course update', `<form data-form="course-event"><div class="field"><label>Update type</label><select name="type"><option value="announcement">Announcement</option><option value="event">Calendar event</option></select></div><div class="field"><label>Title</label><input name="title" maxlength="160" required></div><div class="field hidden" data-event-date><label>Event date and time</label><input name="startAt" type="datetime-local" disabled></div><div class="field"><label>Description</label><textarea name="body" maxlength="5000"></textarea></div><div class="form-actions"><button class="btn">Publish update</button></div></form>`);
}

function showQuestionBankForm() {
  openModal('Create a question bank', `<form data-form="question-bank"><div class="field"><label>Bank title</label><input name="title" maxlength="120" required></div><div id="question-bank-list">${questionBuilder(1)}</div><button type="button" class="btn secondary small" data-action="add-question">＋ Add another question</button><div class="form-actions"><button class="btn">Save question bank</button></div></form>`);
}

function questionBuilder(index) {
  return `<div class="question-builder" data-question-builder><div class="field"><label>Question ${index}</label><textarea name="prompt" required placeholder="Enter the question"></textarea></div><div class="field"><label>Response type</label><select name="questionType"><option value="text">Learner types an answer</option><option value="multiple-choice">Multiple choice</option></select></div><div class="field" data-question-field="text"><label>Correct answer</label><input name="answer" required placeholder="Accepted answer"></div><div class="hidden" data-question-field="multiple-choice"><div class="field"><label>Choices (one per line)</label><textarea name="options" placeholder="Enter one choice per line" disabled></textarea></div><div class="field"><label>Correct choice</label><select name="correctAnswer" disabled><option value="">Add choices, then select the correct one</option></select></div></div></div>`;
}

function showCatAttempt(catId, cat, deadline) {
  const deadlineMs = new Date(deadline).getTime();
  openModal(`Timed CAT: ${cat.title}`, `<div class="section-heading"><div><p class="muted" style="font-size:12px;margin:0">Your answers are submitted automatically when time runs out.</p></div><div id="cat-timer" class="timer"></div></div><div class="alert">Copying or cutting questions, pasting into this CAT, or a Print Screen key event will submit your answers and sign you out. Screenshots taken with external or operating-system tools cannot be reliably detected by this website.</div><form data-form="attempt" data-cat="${catId}"><div>${cat.questions.map((question, index) => `<fieldset class="question" data-question-id="${escapeHtml(question.id)}"><legend>${index + 1}. ${escapeHtml(question.prompt)}</legend>${question.type === 'multiple-choice' ? question.options.map((option, optionIndex) => `<label class="choice-option"><input type="radio" name="${escapeHtml(question.id)}" value="${escapeHtml(option)}"><span>${escapeHtml(option)}</span></label>`).join('') : `<input class="field-input" type="text" name="${escapeHtml(question.id)}" placeholder="Type your answer" autocomplete="off">`}</fieldset>`).join('')}</div><div class="form-actions"><button class="btn">Submit CAT</button></div></form>`);
  const timer = document.querySelector('#cat-timer');
  const update = () => {
    const remaining = Math.max(0, Math.ceil((deadlineMs - Date.now()) / 1000));
    if (timer) timer.textContent = `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`;
    if (remaining <= 1) {
      clearInterval(app.timer);
      const form = document.querySelector('[data-form="attempt"]');
      if (form) submitCat(form, true);
    }
  };
  update();
  app.timer = setInterval(update, 1000);
}

async function submitCat(form, automatic = false) {
  if (form.dataset.submitting === 'true') return;
  form.dataset.submitting = 'true';
  clearInterval(app.timer);
  const answers = collectCatAnswers(form);
  try {
    const result = await api('/api/cats/submit', { method: 'POST', body: JSON.stringify({ catId: form.dataset.cat, answers }) });
    document.querySelector('.modal-backdrop')?.remove();
    if (result.released) {
      openModal('CAT submitted', `<div class="result-card"><span class="pill">Assessment complete</span><div class="result-score">${result.score}%</div><p class="muted">${result.correct} out of ${result.total} correct${automatic ? ' · Time ran out and your answers were submitted.' : ''}</p><button class="btn" data-action="close-modal">Done</button></div>`);
    } else {
      toast('Assessment submitted. Your lecturer will release the marks.');
    }
    await refreshData();
    if (app.course) renderCourse();
  } catch (error) {
    form.dataset.submitting = 'false';
    toast(error.message);
  }
}

function collectCatAnswers(form) {
  return [...form.querySelectorAll('[data-question-id]')].map(question => {
    const selected = question.querySelector('input[type="radio"]:checked');
    const typed = question.querySelector('input[type="text"]');
    return { questionId: question.dataset.questionId, answer: selected ? selected.value : (typed?.value || '') };
  });
}

function integrityEventLabel(eventType) {
  return ({
    copy: 'Copying question text',
    cut: 'Cutting question text',
    paste: 'Pasting into CAT',
    screenshot_paste: 'Pasted screenshot/image',
    print_screen: 'Print Screen key event'
  })[eventType] || 'Unrecognized integrity signal';
}

async function flagCatIntegrity(form, eventType) {
  if (form.dataset.submitting === 'true') return;
  form.dataset.submitting = 'true';
  clearInterval(app.timer);
  try {
    await api('/api/cats/incident', {
      method: 'POST',
      body: JSON.stringify({ catId: form.dataset.cat, eventType, answers: collectCatAnswers(form) })
    });
    document.querySelector('.modal-backdrop')?.remove();
    app.user = null;
    app.data = null;
    app.course = null;
    setLogin(false, `Warning: ${integrityEventLabel(eventType)} detected during your CAT. Your CAT was submitted automatically and you have been signed out. Your course lecturer can view this flag.`);
  } catch (error) {
    form.dataset.submitting = 'false';
    toast(`The integrity event could not be recorded and your CAT was not submitted: ${error.message}`);
  }
}

async function startCat(catId) {
  try {
    const result = await api('/api/cats/start', { method: 'POST', body: JSON.stringify({ catId }) });
    showCatAttempt(catId, result.cat, result.deadline);
  } catch (error) { toast(error.message); }
}

function selectedQuestionText(form) {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed) return false;
  return [...form.querySelectorAll('[data-question-id]')].some(question => {
    const ranges = Array.from({ length: selection.rangeCount }, (_, index) => selection.getRangeAt(index));
    return ranges.some(range => {
      try {
        return range.intersectsNode(question);
      } catch {
        return false;
      }
    });
  });
}

document.addEventListener('copy', event => {
  const form = document.querySelector('[data-form="attempt"]');
  if (!form || !selectedQuestionText(form)) return;
  event.preventDefault();
  flagCatIntegrity(form, 'copy');
}, true);

document.addEventListener('cut', event => {
  const form = document.querySelector('[data-form="attempt"]');
  if (!form || !selectedQuestionText(form)) return;
  event.preventDefault();
  flagCatIntegrity(form, 'cut');
}, true);

document.addEventListener('paste', event => {
  const form = event.target.closest?.('[data-form="attempt"]');
  if (!form) return;
  event.preventDefault();
  const containsImage = [...(event.clipboardData?.items || [])].some(item => item.type.startsWith('image/'));
  flagCatIntegrity(form, containsImage ? 'screenshot_paste' : 'paste');
}, true);

document.addEventListener('keydown', event => {
  if (event.key !== 'PrintScreen') return;
  const form = document.querySelector('[data-form="attempt"]');
  if (!form) return;
  event.preventDefault();
  flagCatIntegrity(form, 'print_screen');
}, true);

function downloadResults() {
  const rows = app.courseResults || [];
  const columns = ['Learner', 'Registration number', 'Course', 'Assessment', 'Score', 'Correct', 'Total', 'Submitted'];
  const values = rows.map(row => [row.learnerName, row.registrationNumber, row.courseTitle, row.catTitle, row.attempted ? `${row.score}%` : 'Not submitted', row.attempted ? row.correct : '', row.total, row.submittedAt ? new Date(row.submittedAt).toLocaleString() : '']);
  const quote = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const csv = [columns, ...values].map(row => row.map(quote).join(',')).join('\r\n');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  link.download = `${(app.course?.code || 'course').replace(/[^a-z0-9_-]/gi, '_')}-results.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
}

function createTablePdf(title, columns, rows, weights) {
  const Pdf = window.jspdf?.jsPDF;
  if (!Pdf) throw new Error('PDF generation is unavailable. Restart the server after installing dependencies.');
  const pdf = new Pdf({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const margin = 12;
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const tableWidth = pageWidth - margin * 2;
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const widths = weights.map(weight => tableWidth * weight / totalWeight);
  let y = 0;
  const drawPageHeader = () => {
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(15);
    pdf.text(title, margin, 13);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8);
    pdf.text(`Generated ${new Date().toLocaleString()}`, margin, 19);
    y = 25;
    pdf.setFillColor(19, 124, 120);
    pdf.setTextColor(255, 255, 255);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8);
    let x = margin;
    columns.forEach((column, index) => {
      pdf.rect(x, y, widths[index], 8, 'F');
      pdf.text(pdf.splitTextToSize(String(column), widths[index] - 4), x + 2, y + 5.2);
      x += widths[index];
    });
    y += 8;
    pdf.setTextColor(24, 50, 56);
    pdf.setFont('helvetica', 'normal');
  };
  drawPageHeader();
  for (const row of rows) {
    const cells = columns.map((_, index) => pdf.splitTextToSize(String(row[index] ?? ''), widths[index] - 4));
    const rowHeight = Math.max(8, ...cells.map(lines => lines.length * 4 + 4));
    if (y + rowHeight > pageHeight - margin) {
      pdf.addPage();
      drawPageHeader();
    }
    let x = margin;
    cells.forEach((lines, index) => {
      pdf.setDrawColor(220, 229, 226);
      pdf.rect(x, y, widths[index], rowHeight);
      pdf.text(lines, x + 2, y + 5);
      x += widths[index];
    });
    y += rowHeight;
  }
  const pageCount = pdf.internal.getNumberOfPages();
  for (let page = 1; page <= pageCount; page++) {
    pdf.setPage(page);
    pdf.setFontSize(8);
    pdf.setTextColor(105, 122, 124);
    pdf.text(`Page ${page} of ${pageCount}`, pageWidth - margin, pageHeight - 5, { align: 'right' });
  }
  return pdf;
}

function createTextPdf(title, content) {
  const Pdf = window.jspdf?.jsPDF;
  if (!Pdf) throw new Error('PDF generation is unavailable. Restart the server after installing dependencies.');
  const pdf = new Pdf({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const margin = 16;
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const lines = pdf.splitTextToSize(content, pageWidth - margin * 2);
  const lineHeight = 5;
  let y = 30;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(16);
  pdf.text(title, margin, 16);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8);
  pdf.text(`Generated ${new Date().toLocaleString()}`, margin, 22);
  pdf.setFontSize(11);
  for (const line of lines) {
    if (y > pageHeight - margin) {
      pdf.addPage();
      y = margin;
    }
    pdf.text(line, margin, y);
    y += lineHeight;
  }
  return pdf;
}

function downloadResultsPdf() {
  const columns = ['Learner', 'Registration number', 'Course', 'Assessment', 'Score', 'Correct', 'Total', 'Submitted'];
  const rows = (app.courseResults || []).map(row => [row.learnerName, row.registrationNumber, row.courseTitle, row.catTitle, row.attempted ? `${row.score}%` : 'Not submitted', row.attempted ? `${row.correct}` : '', `${row.total}`, row.submittedAt ? new Date(row.submittedAt).toLocaleString() : '']);
  const courseCode = app.course?.code || 'course';
  createTablePdf(`${courseCode} CAT results`, columns, rows, [1.35, 1.4, 1.2, 1.35, 0.65, 0.65, 0.55, 1.3]).save(`${courseCode.replace(/[^a-z0-9_-]/gi, '_')}-results.pdf`);
}

function downloadGradebookPdf() {
  if (!app.gradebook) throw new Error('The gradebook is not loaded yet.');
  const rows = app.gradebook.rows.map(row => [
    row.learnerName,
    row.registrationNumber,
    row.catAverage === null ? '—' : `${row.catAverage}%`,
    row.assignmentAverage === null ? '—' : `${row.assignmentAverage}%`,
    row.overall === null ? '—' : `${row.overall}%`
  ]);
  createTablePdf(`${app.course.code} gradebook`, ['Learner', 'Registration number', 'CAT average', 'Assignment average', 'Overall'], rows, [1.6, 1.6, 1, 1.2, 0.8]).save(`${app.course.code.replace(/[^a-z0-9_-]/gi, '_')}-gradebook.pdf`);
}

function notePdf(resourceId) {
  const encoded = document.querySelector(`[data-print-content="${resourceId}"]`)?.textContent;
  if (encoded === undefined) throw new Error('Course notes could not be found.');
  const note = decodeURIComponent(encoded);
  const title = document.querySelector(`[data-print-content="${resourceId}"]`)?.closest('.resource-row')?.querySelector('strong')?.textContent || 'Course notes';
  return createTextPdf(title, note);
}

function openPdf(pdf) {
  const url = URL.createObjectURL(pdf.output('blob'));
  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

document.addEventListener('click', async event => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const action = button.dataset.action;
  try {
    if (action === 'show-login') setLogin(false);
    if (action === 'show-register') setLogin(true);
    if (action === 'change-password') showPasswordChange();
    if (action === 'mfa-settings') showMfaSettings();
    if (action === 'start-mfa') await beginMfaSetup();
    if (action === 'toggle-low-data') {
      app.lowData = !app.lowData;
      setHeader();
      if (app.course) renderCourse();
      toast(`Low-data mode ${app.lowData ? 'enabled' : 'disabled'}.`);
    }
    if (action === 'close-modal') {
      clearInterval(app.timer);
      closeModal();
    }
    if (action === 'logout') {
      await api('/api/logout', { method: 'POST', body: '{}' });
      app.user = null;
      app.data = null;
      setLogin();
    }
    if (action === 'home') { await refreshData(); renderHome(); }
    if (action === 'browse-courses') document.querySelector('.section:last-of-type')?.scrollIntoView({ behavior: 'smooth' });
    if (action === 'enroll') {
      await api('/api/enroll', { method: 'POST', body: JSON.stringify({ courseId: button.dataset.id }) });
      await refreshData();
      toast('Enrollment request sent to the course lecturer.');
      renderHome();
    }
    if (action === 'approve-enrollment') {
      await api('/api/enrollments/approve', { method: 'POST', body: JSON.stringify({ requestId: button.dataset.id }) });
      await refreshData();
      renderHome();
      toast('Learner enrollment verified.');
    }
    if (action === 'open-course') {
      app.course = app.data.courses.find(course => course.id === button.dataset.id);
      app.tab = 'overview';
      renderCourse();
    }
    if (action === 'new-course') showCourseForm();
    if (action === 'new-lecturer') showLecturerForm();
    if (action === 'delete-learner') {
      const name = button.dataset.name;
      if (!window.confirm(`Permanently delete learner ${name} and all of their enrollments, marks, discussions, integrity flags, and redo approvals?`)) return;
      await api('/api/learners/delete', { method: 'POST', body: JSON.stringify({ id: button.dataset.id }) });
      await refreshData();
      renderHome();
      toast('Learner and linked records deleted.');
    }
    if (action === 'new-topic') showTopicForm();
    if (action === 'new-resource') showResourceForm();
    if (action === 'new-cat') showCatForm();
    if (action === 'new-assignment') showAssignmentForm();
    if (action === 'new-event') showEventForm();
    if (action === 'new-question-bank') showQuestionBankForm();
    if (action === 'add-question') {
      const list = document.querySelector('#manual-question-list, #question-bank-list');
      if (!list) throw new Error('Question editor is unavailable.');
      const index = list.children.length + 1;
      list.insertAdjacentHTML('beforeend', questionBuilder(index));
    }
    if (action === 'course-tab') {
      app.tab = button.dataset.tab;
      renderCourse();
    }
    if (action === 'start-cat') startCat(button.dataset.id);
    if (action === 'download-results') downloadResults();
    if (action === 'download-results-pdf') downloadResultsPdf();
    if (action === 'download-gradebook-pdf') downloadGradebookPdf();
    if (action === 'approve-redo') {
      await api('/api/cats/redo/approve', { method: 'POST', body: JSON.stringify({ incidentId: button.dataset.incidentId }) });
      const selectedCat = document.querySelector('#results-cat-filter')?.value || '';
      await loadResults(app.course.id, selectedCat);
      toast('One CAT redo attempt has been approved for this learner.');
    }
    if (action === 'release-marks') {
      await api('/api/cats/release', { method: 'POST', body: JSON.stringify({ catId: button.dataset.id }) });
      await refreshData();
      renderCourse();
      toast('Marks have been released to learners.');
    }
    if (action === 'download-note-pdf') {
      const pdf = notePdf(button.dataset.id);
      const title = document.querySelector(`[data-print-content="${button.dataset.id}"]`)?.closest('.resource-row')?.querySelector('strong')?.textContent || 'course-notes';
      pdf.save(`${title.replace(/[^a-z0-9_-]/gi, '_') || 'course-notes'}.pdf`);
    }
    if (action === 'read-note-pdf') openPdf(notePdf(button.dataset.id));
  } catch (error) { toast(error.message); }
});

document.addEventListener('change', event => {
  if (event.target.name === 'questionType') {
    const builder = event.target.closest('[data-question-builder]');
    const type = event.target.value;
    builder.querySelectorAll('[data-question-field]').forEach(field => {
      const active = field.dataset.questionField === type;
      field.classList.toggle('hidden', !active);
      field.querySelectorAll('input,textarea,select').forEach(input => {
        input.disabled = !active;
        input.required = active;
      });
    });
    if (type === 'multiple-choice') updateChoiceOptions(builder);
    return;
  }
  if (event.target.name === 'options') {
    updateChoiceOptions(event.target.closest('[data-question-builder]'));
    return;
  }
  if (event.target.id === 'results-cat-filter') {
    loadResults(event.target.dataset.course, event.target.value);
    return;
  }
  if (event.target.id === 'cat-question-bank') {
    updateCatQuestionMode();
    return;
  }
  if (event.target.name === 'type' && event.target.closest('[data-form="course-event"]')) {
    const eventDate = document.querySelector('[data-event-date]');
    const isEvent = event.target.value === 'event';
    eventDate.classList.toggle('hidden', !isEvent);
    eventDate.querySelector('input').disabled = !isEvent;
    eventDate.querySelector('input').required = isEvent;
    return;
  }
  if (event.target.name !== 'type' || !event.target.closest('[data-form="resource"]')) return;
  const type = event.target.value;
  document.querySelectorAll('[data-resource-field]').forEach(field => field.classList.toggle('hidden', field.dataset.resourceField !== type));
  document.querySelectorAll('[data-resource-field] input,[data-resource-field] textarea').forEach(input => {
    const active = input.closest('[data-resource-field]').dataset.resourceField === type;
    input.disabled = !active;
    if (!active && input.name === 'content') input.value = '';
  });
});

document.addEventListener('input', event => {
  if (event.target.name === 'options') updateChoiceOptions(event.target.closest('[data-question-builder]'));
});

document.addEventListener('keydown', event => {
  const modal = document.querySelector('.modal[aria-modal="true"]');
  if (!modal) return;
  if (event.key === 'Escape') {
    if (modal.querySelector('[data-form="attempt"]')) {
      event.preventDefault();
      return;
    }
    closeModal();
    return;
  }
  if (event.key !== 'Tab') return;
  const focusable = [...modal.querySelectorAll('button:not([disabled]),input:not([disabled]),textarea:not([disabled]),select:not([disabled]),a[href]')].filter(item => item.offsetParent !== null);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
});

function updateChoiceOptions(builder) {
  const options = [...new Set(builder.querySelector('[name="options"]').value.split(/\r?\n/).map(option => option.trim()).filter(Boolean))];
  const select = builder.querySelector('[name="correctAnswer"]');
  const previous = select.value;
  select.innerHTML = '<option value="">Select the correct choice</option>' + options.map(option => `<option value="${escapeHtml(option)}">${escapeHtml(option)}</option>`).join('');
  if (options.includes(previous)) select.value = previous;
}

function updateCatQuestionMode() {
  const selector = document.querySelector('#cat-question-bank');
  if (!selector) return;
  const selected = selector.selectedOptions[0];
  const fromBank = Boolean(selector.value);
  const manual = document.querySelector('#manual-question-list');
  const addQuestion = document.querySelector('#manual-question-list')?.nextElementSibling;
  const countField = document.querySelector('[data-bank-count]');
  manual?.classList.toggle('hidden', fromBank);
  addQuestion?.classList.toggle('hidden', fromBank);
  countField?.classList.toggle('hidden', !fromBank);
  manual?.querySelectorAll('input,textarea,select').forEach(input => {
    input.disabled = fromBank;
    input.required = !fromBank && !input.closest('[data-question-field="multiple-choice"]');
  });
  const countInput = countField?.querySelector('input');
  if (countInput && selected?.dataset.count) {
    countInput.max = selected.dataset.count;
    countInput.value = String(Math.min(Number(countInput.value) || 1, Number(selected.dataset.count)));
  }
}

document.addEventListener('submit', async event => {
  const form = event.target;
  if (form.id === 'mfa-login-form') {
    event.preventDefault();
    try {
      const session = await api('/api/login/mfa', { method: 'POST', body: JSON.stringify({ challenge: app.mfaChallenge, code: form.elements.code.value }) });
      app.user = session;
      app.mfaChallenge = null;
      if (app.user.mustChangePassword) return showPasswordChange();
      await refreshData();
      renderHome();
    } catch (error) {
      setMfaLogin(app.mfaChallenge, error.message);
    }
    return;
  }
  if (form.id === 'auth-form') {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form).entries());
    try {
      if (form.querySelector('[name="registrationNumber"]')) {
        await api('/api/register', { method: 'POST', body: JSON.stringify(values) });
        setLogin(false, 'Your account is ready. Sign in with your registration number.');
      } else {
        const session = await api('/api/login', { method: 'POST', body: JSON.stringify(values) });
        if (session.mfaRequired) {
          setMfaLogin(session.challenge);
          return;
        }
        app.user = session;
        if (app.user.mustChangePassword) return showPasswordChange();
        await refreshData();
        renderHome();
      }
    } catch (error) { setLogin(Boolean(form.querySelector('[name="registrationNumber"]')), error.message); }
    return;
  }
  if (form.matches('[data-form="mfa-enable"]')) {
    event.preventDefault();
    try {
      await api('/api/mfa/verify', { method: 'POST', body: JSON.stringify({ code: form.elements.code.value }) });
      document.querySelector('.modal-backdrop')?.remove();
      await refreshData();
      setHeader();
      toast('Authenticator MFA enabled.');
    } catch (error) {
      const alert = document.createElement('div');
      alert.className = 'alert';
      alert.textContent = error.message;
      form.prepend(alert);
    }
    return;
  }
  if (form.matches('[data-form="mfa-disable"]')) {
    event.preventDefault();
    try {
      await api('/api/mfa/disable', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(form).entries())) });
      document.querySelector('.modal-backdrop')?.remove();
      await refreshData();
      setHeader();
      toast('Authenticator MFA disabled.');
    } catch (error) {
      const alert = document.createElement('div');
      alert.className = 'alert';
      alert.textContent = error.message;
      form.prepend(alert);
    }
    return;
  }
  if (form.id === 'password-change-form') {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form).entries());
    if (values.newPassword !== values.confirmPassword) {
      showPasswordChange('The new passwords do not match.');
      return;
    }
    try {
      await api('/api/change-password', { method: 'POST', body: JSON.stringify(values) });
      app.user.mustChangePassword = false;
      await refreshData();
      renderHome();
      toast('Password updated.');
    } catch (error) {
      showPasswordChange(error.message);
    }
    return;
  }
  if (form.matches('[data-form="attempt"]')) {
    event.preventDefault();
    submitCat(form);
    return;
  }
  if (form.matches('[data-form="discussion"]')) {
    event.preventDefault();
    try {
      await api('/api/discussions', { method: 'POST', body: JSON.stringify({ courseId: app.course.id, topicId: form.dataset.topic, message: new FormData(form).get('message') }) });
      await refreshData();
      app.tab = 'topics';
      renderCourse();
      toast('Your post has been added.');
    } catch (error) { toast(error.message); }
    return;
  }
  if (form.matches('[data-form="assignment-submit"]')) {
    event.preventDefault();
    try {
      await api('/api/assignments/submit', { method: 'POST', body: JSON.stringify({ assignmentId: form.dataset.id, text: form.elements.text.value }) });
      await refreshData();
      renderCourse();
      toast('Assignment submitted.');
    } catch (error) { toast(error.message); }
    return;
  }
  if (form.matches('[data-form="assignment-grade"]')) {
    event.preventDefault();
    try {
      await api('/api/assignments/grade', { method: 'POST', body: JSON.stringify({ submissionId: form.dataset.id, grade: form.elements.grade.value, feedback: form.elements.feedback.value }) });
      await refreshData();
      renderCourse();
      toast('Grade and feedback saved.');
    } catch (error) { toast(error.message); }
    return;
  }
  event.preventDefault();
  const data = Object.fromEntries(new FormData(form).entries());
  try {
    if (form.matches('[data-form="course"]')) {
      await api('/api/courses', { method: 'POST', body: JSON.stringify(data) });
      document.querySelector('.modal-backdrop')?.remove();
      await refreshData();
      renderHome();
      toast('Course created.');
    }
    if (form.matches('[data-form="lecturer"]')) {
      const result = await api('/api/lecturers', { method: 'POST', body: JSON.stringify(data) });
      document.querySelector('.modal-backdrop')?.remove();
      await refreshData();
      renderHome();
      toast(`Lecturer created. Sign-in code: ${result.lecturer.code}`);
    }
    if (form.matches('[data-form="topic"]')) {
      await api('/api/topics', { method: 'POST', body: JSON.stringify({ ...data, courseId: app.course.id }) });
      document.querySelector('.modal-backdrop')?.remove();
      await refreshData();
      app.tab = 'topics';
      renderCourse();
      toast('Topic added.');
    }
    if (form.matches('[data-form="resource"]')) {
      const type = form.elements.type.value;
      const payload = { title: data.title, type, topicId: data.topicId, courseId: app.course.id };
      if (type === 'note' || type === 'link') payload.content = data.content;
      if (type === 'file') {
        const file = form.elements.file.files[0];
        if (!file) throw new Error('Choose a file to upload.');
        if (file.size > 10 * 1024 * 1024) throw new Error('Files must be smaller than 10 MB.');
        payload.fileName = file.name;
        payload.fileData = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(new Error('Could not read the selected file.'));
          reader.readAsDataURL(file);
        });
      }
      await api('/api/resources', { method: 'POST', body: JSON.stringify(payload) });
      document.querySelector('.modal-backdrop')?.remove();
      await refreshData();
      app.tab = 'materials';
      renderCourse();
      toast('Learning material shared.');
    }
    if (form.matches('[data-form="assignment"]')) {
      const rubric = data.rubric.split(/\r?\n/).map(line => {
        const [title, points] = line.split('|').map(value => value.trim());
        return title ? { title, points: Number(points) } : null;
      }).filter(Boolean);
      if (rubric.some(item => !Number.isInteger(item.points) || item.points < 0)) throw new Error('Each rubric row must use the format criterion | points.');
      const dueAt = new Date(data.dueAt);
      if (Number.isNaN(dueAt.getTime())) throw new Error('Enter a valid due date.');
      await api('/api/assignments', { method: 'POST', body: JSON.stringify({ title: data.title, instructions: data.instructions, dueAt: dueAt.toISOString(), points: Number(data.points), rubric, courseId: app.course.id }) });
      document.querySelector('.modal-backdrop')?.remove();
      await refreshData();
      app.tab = 'assignments';
      renderCourse();
      toast('Assignment published.');
    }
    if (form.matches('[data-form="course-event"]')) {
      const payload = { type: data.type, title: data.title, body: data.body, courseId: app.course.id };
      if (data.type === 'event') {
        const startAt = new Date(data.startAt);
        if (Number.isNaN(startAt.getTime())) throw new Error('Enter a valid event date.');
        payload.startAt = startAt.toISOString();
      }
      await api('/api/course-events', { method: 'POST', body: JSON.stringify(payload) });
      document.querySelector('.modal-backdrop')?.remove();
      await refreshData();
      app.tab = 'calendar';
      renderCourse();
      toast('Course update published.');
    }
    if (form.matches('[data-form="question-bank"]')) {
      const questions = [...form.querySelectorAll('[data-question-builder]')].map(builder => {
        const type = builder.querySelector('[name="questionType"]').value;
        const question = { prompt: builder.querySelector('[name="prompt"]').value, type };
        if (type === 'multiple-choice') {
          question.options = [...new Set(builder.querySelector('[name="options"]').value.split(/\r?\n/).map(option => option.trim()).filter(Boolean))];
          question.answer = builder.querySelector('[name="correctAnswer"]').value;
        } else question.answer = builder.querySelector('[name="answer"]').value;
        return question;
      });
      await api('/api/question-banks', { method: 'POST', body: JSON.stringify({ title: data.title, questions, courseId: app.course.id }) });
      document.querySelector('.modal-backdrop')?.remove();
      await refreshData();
      app.tab = 'question-banks';
      renderCourse();
      toast('Question bank saved.');
    }
    if (form.matches('[data-form="cat"]')) {
      const questionBankId = form.elements.questionBankId?.value || '';
      const questions = questionBankId ? [] : [...form.querySelectorAll('#manual-question-list [data-question-builder]')].map(builder => {
        const type = builder.querySelector('[name="questionType"]').value;
        const question = { prompt: builder.querySelector('[name="prompt"]').value, type };
        if (type === 'multiple-choice') {
          question.options = [...new Set(builder.querySelector('[name="options"]').value.split(/\r?\n/).map(option => option.trim()).filter(Boolean))];
          question.answer = builder.querySelector('[name="correctAnswer"]').value;
          if (question.options.length < 2) throw new Error('Each multiple-choice question needs at least two choices.');
          if (!question.answer) throw new Error('Select the correct choice for each multiple-choice question.');
        } else {
          question.answer = builder.querySelector('[name="answer"]').value;
        }
        return question;
      });
      await api('/api/cats', { method: 'POST', body: JSON.stringify({ title: data.title, duration: Number(data.duration), releaseMarks: form.elements.releaseMarks.checked, randomize: form.elements.randomize.checked, questionBankId, questionCount: questionBankId ? Number(form.elements.questionCount.value) : 0, questions, courseId: app.course.id }) });
      document.querySelector('.modal-backdrop')?.remove();
      await refreshData();
      app.tab = 'assessments';
      renderCourse();
      toast('Online CAT created.');
    }
  } catch (error) {
    const old = form.querySelector('.alert');
    old?.remove();
    const alert = document.createElement('div');
    alert.className = 'alert';
    alert.textContent = error.message;
    form.prepend(alert);
  }
});

async function boot() {
  try {
    const { user } = await api('/api/me');
    if (!user) return setLogin();
    app.user = user;
    if (user.mustChangePassword) return showPasswordChange();
    await refreshData();
    renderHome();
  } catch {
    main.innerHTML = '<div class="empty"><strong>Could not reach the learning server</strong>Refresh this page after starting server.ps1.</div>';
  }
}

boot();
