import { checkConnection } from './supabase-client.js';
import { escapeHtml, renderStepper, renderEdeboTable, openModal, openKepModal, closeModals } from './ui-components.js';
import { renderPersonsModule } from './module-persons.js';
import { renderAdmissionsModule, renderContractsModule, renderOrdersModule } from './module-admissions.js';
import { renderStudentsModule, renderStudyGroupsModule, renderAttendanceControlModule } from './module-students.js';
import { renderCuratorsModule, renderCuratorScheduleModule, renderJournalModule } from './module-curators.js';
import { renderGrantsModule } from './module-grants.js';
import { renderConsumerAidModule, renderDormCompensationModule } from './module-finances.js';
import { renderStudyPlansModule, renderDisciplinesModule } from './module-courses.js';
import { renderExamsModule, renderCertificatesModule } from './module-attestation.js';

const MENU = [
  ['Фізичні особи', [['persons', 'Реєстр фізичних осіб'], ['privileged', 'Особи з пільговими категоріями (1–9)']]],
  ['Приймальна комісія ПВ', [['admissions', 'Заяви на вступ'], ['contracts', 'Контракти та оплата'], ['orders', 'Накази про зарахування']]],
  ['Контингент слухачів', [['students', 'Картки слухачів 0 курсу'], ['study-groups', 'Формування навчальних груп'], ['attendance-control', 'Контроль початку навчання']]],
  ['Гранти та фінанси (ПФВ)', [['grants', 'Державні гранти (Сертифікати Дії)'], ['consumer-aid', 'Споживча допомога'], ['dorm-compensation', 'Компенсація проживання в гуртожитку']]],
  ['Конструктор курсів', [['study-plans', 'Освітні програми'], ['disciplines', 'Навчальні дисципліни']]],
  ['Кураторський кабінет', [['curators', 'Закріплення кураторів груп'], ['curator-schedule', 'Графік чергувань та кураторських годин'], ['journal', 'Журнал відвідуваності та успішності']]],
  ['Атестація та свідоцтва', [['exams', 'Відомості випускних екзаменів'], ['certificates', 'Замовлення свідоцтв про закінчення ПВ']]],
  ['Адміністрування', [['directories', 'Довідники Постанови № 1628'], ['export', 'Експорт даних до ЄДЕБО / МОН'], ['audit', 'Журнал аудиту та КЕП']]]
];
const STATUSES = ['Усі', 'Чернетка', 'Потребує розгляду', 'Вирішено', 'Відмова'];

const sidebar = document.getElementById('sidebar');
const workspace = document.getElementById('workspace');
const appTitle = document.getElementById('app-title');
const store = new Map();

sidebar.innerHTML = MENU.map(([section, items]) => `
  <div class="section">
    <button type="button" class="section-head" aria-expanded="false"><span class="arrow">v</span><span>${section}</span></button>
    <ul>${items.map(([hash, label]) => `<li><a href="#${hash}">${label}</a></li>`).join('')}</ul>
  </div>`).join('');

function setOpen(section, open) {
  if (!section) return;
  section.classList.toggle('open', open);
  section.querySelector('.arrow').textContent = open ? '^' : 'v';
  section.querySelector('.section-head').setAttribute('aria-expanded', open);
}

function openOnlySection(targetSection) {
  sidebar.querySelectorAll('.section').forEach(section => {
    setOpen(section, section === targetSection);
  });
}

sidebar.addEventListener('click', e => {
  const head = e.target.closest('.section-head');
  if (!head) return;
  const section = head.parentElement;
  const willOpen = !section.classList.contains('open');
  if (willOpen) {
    openOnlySection(section);
  } else {
    setOpen(section, false);
  }
});
document.getElementById('toggle-menu').addEventListener('click', () => sidebar.classList.toggle('collapsed'));

function demoRows() {
  return [1, 2, 3, 4, 2, 3].map((status, i) => ({
    id: i + 1, name: `Тестовий запис № ${i + 1}`, date: `0${i + 1}.12.2026`, status, active: i !== 5
  }));
}

function renderPage(route, label) {
  if (!store.has(route)) store.set(route, demoRows());
  const rows = store.get(route);
  let step = 0;
  let hideInactive = true;

  function draw() {
    const pool = rows.filter(r => !hideInactive || r.active);
    const steps = STATUSES.map((name, i) => ({ label: name, count: pool.filter(r => !i || r.status === i).length }));
    const setStatus = (selected, status) => { selected.forEach(r => { r.status = status; }); draw(); };

    const edit = row => openModal({
      title: row ? 'Редагування запису' : 'Додавання запису',
      bodyHtml: `
        <label class="field">Найменування *<input name="name" value="${escapeHtml(row?.name)}"></label>
        <p class="error"></p>`,
      onPrimaryClick(modal) {
        const name = modal.querySelector('[name="name"]').value.trim();
        if (!name) {
          modal.querySelector('.error').textContent = 'Необхідно заповнити поле «Найменування»';
          return false;
        }
        if (row) row.name = name;
        else rows.push({ id: rows.length + 1, name, date: new Date().toLocaleDateString('uk-UA'), status: 1, active: true });
        draw();
      }
    });

    const table = renderEdeboTable({
      title: label,
      columns: [
        { key: 'id', label: 'ID' },
        { key: 'name', label: 'Найменування' },
        { key: 'date', label: 'Дата створення' },
        { key: 'status', label: 'Статус', render: r =>
          `<span class="status-icon ${r.active ? '' : 'off'}">${r.active ? '✓' : '–'}</span>${STATUSES[r.status]}` }
      ],
      rows: rows.filter(r => !step || r.status === step),
      hideInactive,
      onToggleInactive: value => { hideInactive = value; draw(); },
      actions: [
        { label: 'Додати запис', onClick: () => edit() },
        { label: 'Редагувати', min: 1, max: 1, onClick: ([row]) => edit(row) },
        { label: 'Підтвердити', min: 1, onClick: selected => openModal({
          title: 'Підтвердження', primaryBtnText: 'ПІДТВЕРДИТИ',
          bodyHtml: `<p>Перевести вибрані записи (${selected.length}) у статус «Вирішено»?</p>`,
          onPrimaryClick: () => setStatus(selected, 3) }) },
        { label: 'Підписати КЕП', min: 1, onClick: selected => openKepModal(signature => {
          selected.forEach(r => { r.signature = signature; });
          setStatus(selected, 3);
        }) },
        { label: 'Зробити недіючими', min: 1, onClick: selected => { selected.forEach(r => { r.active = false; }); draw(); } }
      ]
    });

    const title = document.createElement('h2');
    title.className = 'page-title';
    title.textContent = label;
    workspace.replaceChildren(title, renderStepper(steps, step, i => { step = i; draw(); }), table);
  }
  draw();
}

async function router() {
  closeModals();
  const route = window.location.hash.slice(1);
  workspace.replaceChildren();
  sidebar.querySelectorAll('a').forEach(a => a.classList.toggle('active', a.hash === `#${route}`));
  const item = MENU.flatMap(([, items]) => items).find(([hash]) => hash === route);
  if (!item) {
    if (appTitle) appTitle.textContent = 'ЄДЕБО Клієнт';
    openOnlySection(null);
    return;
  }
  const activeLink = sidebar.querySelector('a.active');
  if (appTitle) appTitle.textContent = item[1];
  openOnlySection(activeLink?.closest('.section'));

  try {
    if (route === 'persons' || route === 'privileged') {
      await renderPersonsModule(workspace, route);
    } else if (route === 'contracts') {
      await renderContractsModule(workspace);
    } else if (route === 'orders') {
      await renderOrdersModule(workspace);
    } else if (route === 'admissions') {
      await renderAdmissionsModule(workspace, route);
    } else if (route === 'students') {
      await renderStudentsModule(workspace);
    } else if (route === 'study-groups') {
      await renderStudyGroupsModule(workspace);
    } else if (route === 'attendance-control') {
      await renderAttendanceControlModule(workspace);
    } else if (route === 'curators') {
      await renderCuratorsModule(workspace);
    } else if (route === 'curator-schedule') {
      await renderCuratorScheduleModule(workspace);
    } else if (route === 'journal') {
      await renderJournalModule(workspace);
    } else if (route === 'grants') {
      await renderGrantsModule(workspace);
    } else if (route === 'consumer-aid') {
      await renderConsumerAidModule(workspace);
    } else if (route === 'dorm-compensation') {
      await renderDormCompensationModule(workspace);
    } else if (route === 'study-plans') {
      await renderStudyPlansModule(workspace);
    } else if (route === 'exams') {
      await renderExamsModule(workspace);
    } else if (route === 'certificates') {
      await renderCertificatesModule(workspace);
    } else if (route === 'disciplines') {
      await renderDisciplinesModule(workspace);
    } else {
      renderPage(...item);
    }
  } catch (err) {
    workspace.innerHTML = `<div class="page-title" style="color:#d32f2f;">Помилка завантаження модуля: ${escapeHtml(err.message)}</div>`;
  }
}

async function updateDbStatus() {
  const { online, message } = await checkConnection();
  const badge = document.getElementById('db-status');
  badge.className = `db-status ${online ? 'online' : 'offline'}`;
  badge.textContent = online ? '● БД' : '● Офлайн';
  badge.title = `Supabase: ${online ? 'Підключено' : 'Офлайн'} (${message})`;
}

window.addEventListener('hashchange', router);
router();
updateDbStatus();
setInterval(updateDbStatus, 60000);
