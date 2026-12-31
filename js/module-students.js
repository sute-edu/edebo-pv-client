import { supabase, insertRow, updateRow, deleteRow } from './supabase-client.js';
import { escapeHtml, renderStepper, renderEdeboTable, openModal, openKepModal, bindPersonLinks } from './ui-components.js';

const STUDENT_STEPS = [
  'Навчаються',
  'Відраховані',
  'Завершили навчання',
  'Усі картки'
];

const FOURTH_SUBJECTS = [
  'Історія України',
  'Українська література',
  'Біологія',
  'Географія',
  'Фізика',
  'Хімія',
  'Іноземна мова'
];

const FOREIGN_LANGUAGES = ['Англійська', 'Німецька', 'Французька', 'Іспанська'];

const EXPULSION_REASONS = [
  'за власним бажанням',
  'за невиконання вимог освітньої програми',
  'за порушення умов договору про навчання',
  'неприступлення до занять',
  'інша причина'
];

const CANCEL_REASONS = [
  'непочаток навчання без поважних причин протягом 10 календарних днів за п. 19 Постанови № 1628',
  'виявлення недостовірних даних у заяві',
  'помилкове включення до наказу'
];

function personName(p) {
  return p ? [p.last_name, p.first_name, p.middle_name].filter(Boolean).join(' ') : '—';
}

function statusBadge(flag) {
  return `<span class="status-icon ${flag ? '' : 'off'}">${flag ? '✓' : '–'}</span>`;
}

function formatDateUA(dateStr) {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return String(dateStr);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}.${mm}.${yyyy}`;
}

function calcDaysSince(dateStr) {
  if (!dateStr) return 0;
  const start = new Date(dateStr);
  if (Number.isNaN(start.getTime())) return 0;
  start.setHours(0, 0, 0, 0);
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  return Math.max(0, Math.floor((now - start) / 86400000));
}

function formatSubject(app) {
  if (!app || !app.elective_subject) return '—';
  if (app.elective_subject === 'Іноземна мова' && app.elective_lang_detail) {
    return `${app.elective_subject} (${app.elective_lang_detail})`;
  }
  return app.elective_subject;
}

function formatStatusLabel(status) {
  if (status === 'Навчається') return 'Зараховано';
  return status || '—';
}

async function logAudit(moduleName, actionType, recordId, newValue, kepUsed = false) {
  try {
    await insertRow('audit_logs', {
      module_name: moduleName,
      record_id: String(recordId),
      action_type: actionType,
      new_value: newValue,
      user_full_name: 'Ісіков Ярослав Андрійович',
      kep_signature_used: kepUsed
    });
  } catch {
    // не блокує основну дію
  }
}

async function addStatusHistory(payload) {
  try {
    await insertRow('student_status_history', {
      student_id: payload.student_id,
      status: payload.status,
      event_date: payload.event_date || new Date().toISOString().slice(0, 10),
      order_number: payload.order_number || null,
      order_date: payload.order_date || null,
      reason: payload.reason || null,
      notes: payload.notes || null,
      created_by: 'Ісіков Ярослав Андрійович'
    });
  } catch {
    // безпечний фолбек, якщо таблиця ще не створена
  }
}

async function safeFetchTable(table, orderBy = 'id', ascending = false) {
  try {
    const { data, error } = await supabase.from(table).select('*').order(orderBy, { ascending });
    if (error) return [];
    return data || [];
  } catch {
    return [];
  }
}

function renderAttendanceBadge(student) {
  if (student.actual_attendance_started === true) {
    return '<span class="badge-valid">✓ Приступив</span>';
  }
  const days = calcDaysSince(student.study_start_date);
  if (days <= 10) {
    const left = Math.max(0, 10 - days);
    return `<span class="badge-pending">⏳ Залишилось ${left} дн.</span>`;
  }
  return `<span class="badge-invalid">⚠ Прострочено</span>`;
}

/**
 * Спільна модалка скасування запису про зарахування з накладанням КЕП.
 */
function openCancelEnrollmentModal(student, person, presetReason, onDone) {
  const optionsHtml = CANCEL_REASONS.map(r =>
    `<option value="${escapeHtml(r)}" ${r === presetReason ? 'selected' : ''}>${escapeHtml(r)}</option>`
  ).join('');

  openModal({
    title: `Скасування запису про зарахування (КЕП) — Картка ID: ${student.id}`,
    primaryBtnText: 'ПІДПИСАТИ КЕП ТА СКАСУВАТИ',
    bodyHtml: `
      <div class="warn-note">
        Слухач: <b>${escapeHtml(personName(person))}</b> (ID ФО: ${escapeHtml(student.person_id)}).<br>
        Після накладання КЕП картка перейде у статус <b>«Скасовано»</b>.
      </div>
      <label class="field">Причина скасування *
        <select name="cancel_reason">${optionsHtml}</select>
      </label>
      <label class="field">Додатковий коментар
        <input name="cancel_notes" placeholder="Номер службової записки / акта">
      </label>
      <p class="error"></p>
    `,
    onPrimaryClick(m) {
      const cancel_reason = m.querySelector('[name="cancel_reason"]').value;
      const cancel_notes = m.querySelector('[name="cancel_notes"]').value.trim();
      const today = new Date().toISOString().slice(0, 10);

      openKepModal(async signature => {
        await updateRow('students_pv', student.id, {
          status: 'Скасовано',
          status_date: today,
          cancel_reason
        });
        await addStatusHistory({
          student_id: student.id,
          status: 'Скасовано',
          event_date: today,
          reason: cancel_reason,
          notes: `${cancel_notes ? cancel_notes + '. ' : ''}КЕП: ${signature.provider}`
        });
        await logAudit(
          'students_pv',
          'CANCEL_ENROLLMENT_KEP',
          student.id,
          `Скасовано зарахування картки ID ${student.id}. Причина: ${cancel_reason}. КЕП: ${signature.provider}`,
          true
        );
        if (onDone) await onDone();
      });
      return true;
    }
  });
}

/**
 * Підмодуль 1. «Картки слухачів 0 курсу» (#students)
 */
export async function renderStudentsModule(workspace) {
  const pageTitle = 'Картки слухачів 0 курсу';
  let students = [];
  let persons = [];
  let apps = [];
  let studyPlans = [];
  let groups = [];
  let grants = [];
  let historyList = [];

  let activeStep = 0; // 0: Навчаються
  let hideInactive = true;
  let searchQuery = '';
  let groupFilter = 'ALL';

  async function loadData() {
    const [sRes, pRes, aRes, spRes, gData, grData, hData] = await Promise.all([
      supabase.from('students_pv').select('*').order('id', { ascending: false }),
      supabase.from('physical_persons').select('*').order('last_name'),
      supabase.from('applications').select('*'),
      supabase.from('study_plans').select('*').order('plan_name'),
      safeFetchTable('study_groups', 'group_code', true),
      safeFetchTable('grants_finances', 'id', false),
      safeFetchTable('student_status_history', 'id', true)
    ]);
    if (sRes.error) throw sRes.error;
    students = sRes.data || [];
    persons = pRes.data || [];
    apps = aRes.data || [];
    studyPlans = spRes.data || [];
    groups = gData;
    grants = grData;
    historyList = hData;
  }

  function openStudentCardModal(student) {
    const p = persons.find(x => Number(x.id) === Number(student.person_id)) || {};
    const app = apps.find(x => Number(x.id) === Number(student.application_id)) || {};
    const sp = studyPlans.find(x => Number(x.id) === Number(student.study_plan_id)) || {};
    const grant = grants.find(x => Number(x.student_id) === Number(student.id));
    const stuHistory = historyList.filter(h => Number(h.student_id) === Number(student.id));

    const historyRows = [
      `<tr>
        <td>${escapeHtml(formatDateUA(student.study_start_date))}</td>
        <td><b>Зараховано</b></td>
        <td>${escapeHtml(app.order_number ? `№ ${app.order_number}` : '—')}</td>
        <td>Зарахування на підготовче відділення (${escapeHtml(app.enrollment_wave || '—')})</td>
      </tr>`,
      ...stuHistory.map(h => `
        <tr>
          <td>${escapeHtml(formatDateUA(h.event_date || h.created_at))}</td>
          <td><b>${escapeHtml(h.status || '—')}</b></td>
          <td>${escapeHtml(h.order_number ? `№ ${h.order_number}${h.order_date ? ` від ${formatDateUA(h.order_date)}` : ''}` : '—')}</td>
          <td>${escapeHtml([h.reason, h.notes].filter(Boolean).join('; ') || '—')}</td>
        </tr>`)
    ].join('');

    openModal({
      title: `Картка слухача (ID: ${student.id}) — ${personName(p)}`,
      primaryBtnText: 'ЗАКРИТИ',
      wide: true,
      bodyHtml: `
        <div class="card-section">
          <div class="card-section-title">1. Основні параметри навчання</div>
          <div class="card-section-body">
            <table class="kv-table">
              <tr><th>ПІБ слухача / ID ФО</th><td><b>${escapeHtml(personName(p))}</b> (ID ФО: ${escapeHtml(student.person_id)})</td></tr>
              <tr><th>Статус навчання</th><td>${statusBadge(student.status === 'Навчається')}${escapeHtml(formatStatusLabel(student.status))} (дата: ${escapeHtml(formatDateUA(student.status_date || student.study_start_date))})</td></tr>
              <tr><th>Навчальна група</th><td>${student.group_code ? escapeHtml(student.group_code) : '<span style="color:#d32f2f;">— не призначено</span>'}</td></tr>
              <tr><th>Освітня програма / Форма</th><td>${escapeHtml(sp.plan_name || '—')} (${escapeHtml(student.study_form || '—')})</td></tr>
              <tr><th>Період навчання</th><td>${escapeHtml(formatDateUA(student.study_start_date))} — ${escapeHtml(formatDateUA(student.planned_end_date))}</td></tr>
              <tr><th>Фінансування / Категорія</th><td>${escapeHtml(student.funding_source || '—')} | Кат. ${escapeHtml(student.category_code || '—')}</td></tr>
              <tr><th>Контроль 10 днів</th><td>${renderAttendanceBadge(student)}${student.attendance_started_date ? ` (дата початку: ${escapeHtml(formatDateUA(student.attendance_started_date))})` : ''}</td></tr>
            </table>
          </div>
        </div>
        <div class="card-section">
          <div class="card-section-title">2. Реквізити наказу про зарахування та 4-й предмет (із заяви)</div>
          <div class="card-section-body">
            <table class="kv-table">
              <tr><th>Заява / Наказ</th><td>ID заяви: ${escapeHtml(student.application_id || '—')} | Наказ: ${escapeHtml(app.order_number ? `№ ${app.order_number} від ${formatDateUA(app.order_date)}` : '—')}</td></tr>
              <tr><th>4-й предмет на вибір</th><td>${escapeHtml(formatSubject(app))}</td></tr>
            </table>
          </div>
        </div>
        <div class="card-section">
          <div class="card-section-title">3. Державний грант та споживча допомога (ПФВ)</div>
          <div class="card-section-body">
            ${grant ? `
              <table class="kv-table">
                <tr><th>Статус сертифіката «Дія»</th><td><b>${escapeHtml(grant.diia_status || '—')}</b></td></tr>
                <tr><th>Щомісячний / Загальний грант</th><td>${escapeHtml(grant.grant_monthly_rate || 0)} грн/міс. | Всього: <b>${escapeHtml(grant.grant_total_amount || 0)} грн</b></td></tr>
                <tr><th>Споживча допомога</th><td>${grant.consumer_aid_eligible ? `Так (${escapeHtml(grant.consumer_aid_monthly || 0)} грн/міс.)` : 'Ні'}</td></tr>
                <tr><th>Примітки ПФВ</th><td>${escapeHtml(grant.pfv_notes || '—')}</td></tr>
              </table>
            ` : '<p style="color:#616161;">Запис про державний грант відсутній.</p>'}
          </div>
        </div>
        <div class="card-section">
          <div class="card-section-title">4. Історія навчання</div>
          <div class="card-section-body">
            <table>
              <thead><tr><th>Дата</th><th>Статус / Подія</th><th>Наказ</th><th>Причина / Примітки</th></tr></thead>
              <tbody>${historyRows}</tbody>
            </table>
          </div>
        </div>
      `
    });
  }

  function ensureActiveStudents(selected) {
    const active = selected.filter(s => s.status === 'Навчається');
    if (active.length === 0) {
      alert('Ця дія доступна лише для слухачів у статусі «Навчається».');
      return null;
    }
    return active;
  }

  function openAssignGroupModal(selected) {
    const active = ensureActiveStudents(selected);
    if (!active) return;

    const groupOpts = groups.map(g =>
      `<option value="${escapeHtml(g.group_code)}">${escapeHtml(g.group_code)} — ${escapeHtml(g.group_name || '')} (${escapeHtml(g.study_form || '')})</option>`
    ).join('');

    const modal = openModal({
      title: `Встановити навчальну групу (${active.length} слухачів)`,
      primaryBtnText: 'ПРИЗНАЧИТИ ГРУПУ',
      bodyHtml: `
        <div class="inline-actions">
          <button type="button" class="btn small secondary" id="btn-goto-groups">+ Створити / переглянути групи</button>
        </div>
        <label class="field">Оберіть навчальну групу *
          <select name="group_code">
            <option value="">— оберіть групу —</option>
            ${groupOpts}
          </select>
        </label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const group_code = m.querySelector('[name="group_code"]').value.trim();
        if (!group_code) {
          m.querySelector('.error').textContent = 'Оберіть навчальну групу зі списку.';
          return false;
        }
        for (const s of active) {
          await updateRow('students_pv', s.id, { group_code });
          await logAudit('students_pv', 'ASSIGN_GROUP', s.id, `Призначено групу ${group_code} слухачу ID ${s.id}`);
        }
        await loadData();
        draw();
      }
    });

    modal.querySelector('#btn-goto-groups').addEventListener('click', () => {
      modal.remove();
      window.location.hash = '#study-groups';
    });
  }

  function openConfirmAttendanceModal(selected) {
    const active = ensureActiveStudents(selected);
    if (!active) return;
    const today = new Date().toISOString().slice(0, 10);

    openModal({
      title: `Підтвердити початок навчання (${active.length} слухачів)`,
      primaryBtnText: 'ПІДТВЕРДИТИ',
      bodyHtml: `
        <div class="info-note">Знімає контроль 10-денного строку для обраних слухачів (<b>${active.length}</b>).</div>
        <label class="field">Дата фактичного початку занять *
          <input type="date" name="attendance_started_date" value="${today}">
        </label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const dt = m.querySelector('[name="attendance_started_date"]').value;
        if (!dt) {
          m.querySelector('.error').textContent = 'Вкажіть дату фактичного початку занять.';
          return false;
        }
        for (const s of active) {
          await updateRow('students_pv', s.id, {
            actual_attendance_started: true,
            attendance_started_date: dt
          });
          await addStatusHistory({
            student_id: s.id,
            status: 'Початок занять підтверджено',
            event_date: dt,
            notes: 'Знято з контролю 10-денного строку'
          });
          await logAudit('students_pv', 'CONFIRM_ATTENDANCE', s.id, `Підтверджено початок навчання з ${dt}`);
        }
        await loadData();
        draw();
      }
    });
  }

  function openChangeEndDateModal(selected) {
    const active = ensureActiveStudents(selected);
    if (!active) return;

    openModal({
      title: `Змінити дату закінчення навчання (${active.length} слухачів)`,
      primaryBtnText: 'ЗБЕРЕГТИ',
      bodyHtml: `
        <label class="field">Нова планова дата завершення *
          <input type="date" name="planned_end_date" value="${escapeHtml(active[0]?.planned_end_date || '')}">
        </label>
        <label class="field">Номер наказу *<input name="end_date_order_number" placeholder="Наприклад: 42-ОД"></label>
        <label class="field">Дата наказу *<input type="date" name="end_date_order_date"></label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const planned_end_date = m.querySelector('[name="planned_end_date"]').value;
        const order_number = m.querySelector('[name="end_date_order_number"]').value.trim();
        const order_date = m.querySelector('[name="end_date_order_date"]').value;
        if (!planned_end_date || !order_number || !order_date) {
          m.querySelector('.error').textContent = 'Заповніть усі обов’язкові поля.';
          return false;
        }
        for (const s of active) {
          await updateRow('students_pv', s.id, {
            planned_end_date,
            end_date_order_number: order_number,
            end_date_order_date: order_date
          });
          await addStatusHistory({
            student_id: s.id,
            status: 'Зміна дати закінчення',
            event_date: planned_end_date,
            order_number,
            order_date,
            notes: `Нова планова дата завершення: ${formatDateUA(planned_end_date)}`
          });
          await logAudit('students_pv', 'CHANGE_END_DATE', s.id, `Змінено дату завершення на ${planned_end_date} (наказ № ${order_number})`);
        }
        await loadData();
        draw();
      }
    });
  }

  function openExpulsionModal(selected) {
    const active = ensureActiveStudents(selected);
    if (!active) return;
    const today = new Date().toISOString().slice(0, 10);
    const reasonOpts = EXPULSION_REASONS.map(r => `<option value="${escapeHtml(r)}">${escapeHtml(r)}</option>`).join('');

    openModal({
      title: `Додати статус «Відрахування» (${active.length} слухачів)`,
      primaryBtnText: 'ВІДРАХУВАТИ',
      bodyHtml: `
        <div class="warn-note">Для слухачів із державним грантом (категорії 1–4) статус гранту автоматично зміниться на <b>«Припинено»</b>.</div>
        <label class="field">Дата відрахування *<input type="date" name="expulsion_date" value="${today}"></label>
        <label class="field">Номер наказу про відрахування *<input name="expulsion_order_number" placeholder="Наприклад: 78-К"></label>
        <label class="field">Дата наказу *<input type="date" name="expulsion_order_date" value="${today}"></label>
        <label class="field">Підстава відрахування (класифікатор ЄДЕБО) *
          <select name="expulsion_reason">${reasonOpts}</select>
        </label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const expulsion_date = m.querySelector('[name="expulsion_date"]').value;
        const order_number = m.querySelector('[name="expulsion_order_number"]').value.trim();
        const order_date = m.querySelector('[name="expulsion_order_date"]').value;
        const expulsion_reason = m.querySelector('[name="expulsion_reason"]').value;
        if (!expulsion_date || !order_number || !order_date) {
          m.querySelector('.error').textContent = 'Заповніть дату, номер і дату наказу про відрахування.';
          return false;
        }
        for (const s of active) {
          await updateRow('students_pv', s.id, {
            status: 'Відраховано',
            status_date: expulsion_date,
            expulsion_date,
            expulsion_order_number: order_number,
            expulsion_reason
          });
          await addStatusHistory({
            student_id: s.id,
            status: 'Відраховано',
            event_date: expulsion_date,
            order_number,
            order_date,
            reason: expulsion_reason
          });
          // Обов'язкова інтеграція з грантами
          const grant = grants.find(g => Number(g.student_id) === Number(s.id));
          if (grant) {
            await updateRow('grants_finances', grant.id, {
              diia_status: 'Припинено',
              pfv_notes: `Припинено (відрахування за наказом № ${order_number})`
            });
          }
          await logAudit('students_pv', 'EXPULSION', s.id, `Відраховано (наказ № ${order_number}, підстава: ${expulsion_reason})`);
        }
        await loadData();
        draw();
      }
    });
  }

  function openGraduationModal(selected) {
    const active = ensureActiveStudents(selected);
    if (!active) return;
    const today = new Date().toISOString().slice(0, 10);

    openModal({
      title: `Додати статус «Закінчення навчання» (${active.length} слухачів)`,
      primaryBtnText: 'ЗАВЕРШИТИ НАВЧАННЯ',
      bodyHtml: `
        <div class="info-note">Слухачів буде переведено у статус <b>«Завершено навчання»</b> для подальшого формування свідоцтв (+15 балів).</div>
        <label class="field">Дата закінчення навчання *<input type="date" name="end_date" value="${today}"></label>
        <label class="field">Номер наказу про випуск *<input name="order_number" placeholder="Наприклад: 190-В"></label>
        <label class="field">Дата наказу *<input type="date" name="order_date" value="${today}"></label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const end_date = m.querySelector('[name="end_date"]').value;
        const order_number = m.querySelector('[name="order_number"]').value.trim();
        const order_date = m.querySelector('[name="order_date"]').value;
        if (!end_date || !order_number || !order_date) {
          m.querySelector('.error').textContent = 'Заповніть усі обов’язкові поля.';
          return false;
        }
        for (const s of active) {
          await updateRow('students_pv', s.id, {
            status: 'Завершено навчання',
            status_date: end_date,
            planned_end_date: end_date,
            end_date_order_number: order_number,
            end_date_order_date: order_date
          });
          await addStatusHistory({
            student_id: s.id,
            status: 'Завершено навчання',
            event_date: end_date,
            order_number,
            order_date,
            notes: 'Успішне завершення підготовчого відділення'
          });
          await logAudit('students_pv', 'GRADUATION', s.id, `Завершено навчання (наказ № ${order_number})`);
        }
        await loadData();
        draw();
      }
    });
  }

  function draw() {
    const pMap = new Map(persons.map(p => [p.id, p]));
    const spMap = new Map(studyPlans.map(sp => [sp.id, sp.plan_name]));

    const steps = STUDENT_STEPS.map((label, i) => ({
      label,
      count: i === 0 ? students.filter(s => s.status === 'Навчається').length
        : i === 1 ? students.filter(s => s.status === 'Відраховано').length
        : i === 2 ? students.filter(s => s.status === 'Завершено навчання').length
        : students.length
    }));

    const q = searchQuery.trim().toLowerCase();
    const filtered = students.filter(s => {
      if (activeStep === 0 && s.status !== 'Навчається') return false;
      if (activeStep === 1 && s.status !== 'Відраховано') return false;
      if (activeStep === 2 && s.status !== 'Завершено навчання') return false;

      if (groupFilter === 'NONE' && s.group_code) return false;
      if (groupFilter !== 'ALL' && groupFilter !== 'NONE' && s.group_code !== groupFilter) return false;

      if (!q) return true;
      const p = pMap.get(s.person_id);
      const hay = `${s.id} ${s.person_id} ${personName(p)} ${p?.rnokpp || ''} ${s.group_code || ''}`.toLowerCase();
      return hay.includes(q);
    }).map(s => ({
      ...s,
      active: s.status !== 'Скасовано'
    }));

    const titleEl = document.createElement('h2');
    titleEl.className = 'page-title';
    titleEl.textContent = pageTitle;

    const stepper = renderStepper(steps, activeStep, i => {
      activeStep = i;
      hideInactive = i !== 3; // На вкладці "Усі картки" автоматично показуємо скасовані
      draw();
    });

    const groupOpts = groups.map(g =>
      `<option value="${escapeHtml(g.group_code)}" ${groupFilter === g.group_code ? 'selected' : ''}>${escapeHtml(g.group_code)}</option>`
    ).join('');

    const searchBar = document.createElement('div');
    searchBar.className = 'search-bar';
    searchBar.innerHTML = `
      <span>Пошук:</span>
      <input type="text" id="stu-search" placeholder="ПІБ, ID картки, ID ФО, РНОКПП або шифр групи..." value="${escapeHtml(searchQuery)}">
      <select id="stu-group-filter" style="padding:3px 6px;border:1px solid #bdbdbd;background:#fff;">
        <option value="ALL" ${groupFilter === 'ALL' ? 'selected' : ''}>Усі групи</option>
        <option value="NONE" ${groupFilter === 'NONE' ? 'selected' : ''}>— не призначено</option>
        ${groupOpts}
      </select>
      <button type="button" class="btn small secondary" id="btn-stu-clear">ОЧИСТИТИ</button>
    `;

    const table = renderEdeboTable({
      title: pageTitle,
      columns: [
        { key: 'id', label: 'ID картки', render: r =>
          `<button type="button" class="person-link btn-open-stu" data-stu-id="${escapeHtml(r.id)}">${escapeHtml(r.id)}</button>` },
        { key: 'status_date', label: 'Дата статусу', render: r => escapeHtml(formatDateUA(r.status_date || r.study_start_date)) },
        { key: 'status', label: 'Статус навчання', render: r =>
          `${statusBadge(r.status === 'Навчається')}${escapeHtml(formatStatusLabel(r.status))}` },
        { key: 'full_name', label: 'ПІБ слухача', render: r => {
          const p = pMap.get(r.person_id);
          return `<button type="button" class="person-link" data-person-id="${escapeHtml(r.person_id)}">${escapeHtml(personName(p))}</button>`;
        }},
        { key: 'person_id', label: 'ID ФО' },
        { key: 'group_code', label: 'Навчальна група', render: r =>
          r.group_code ? escapeHtml(r.group_code) : '<span style="color:#d32f2f;">— не призначено</span>' },
        { key: 'attendance', label: 'Контроль 10 днів', render: r => renderAttendanceBadge(r) },
        { key: 'period', label: 'Початок / Завершення', render: r =>
          `${escapeHtml(formatDateUA(r.study_start_date))} — ${escapeHtml(formatDateUA(r.planned_end_date))}` },
        { key: 'plan', label: 'Освітня програма та форма', render: r =>
          `${escapeHtml(spMap.get(r.study_plan_id) || '—')}, ${escapeHtml(r.study_form || '—')}` },
        { key: 'funding', label: 'Фінансування та кат.', render: r =>
          `${escapeHtml(r.funding_source || '—')}, Кат. ${escapeHtml(r.category_code || '—')}` }
      ],
      rows: filtered,
      hideInactive,
      onToggleInactive: v => { hideInactive = v; draw(); },
      actions: [
        { label: 'Картка слухача (перегляд та історія навчання)', min: 1, max: 1, onClick: ([r]) => openStudentCardModal(r) },
        { label: 'Встановити навчальну групу', min: 1, onClick: sel => openAssignGroupModal(sel) },
        { label: 'Підтвердити початок навчання (зняти контроль 10 днів)', min: 1, onClick: sel => openConfirmAttendanceModal(sel) },
        { label: 'Змінити дату закінчення навчання', min: 1, onClick: sel => openChangeEndDateModal(sel) },
        { label: 'Додати статус «Відрахування»', min: 1, onClick: sel => openExpulsionModal(sel) },
        { label: 'Скасувати запис про зарахування (КЕП)', min: 1, max: 1, onClick: ([r]) => {
          const active = ensureActiveStudents([r]);
          if (!active) return;
          openCancelEnrollmentModal(r, pMap.get(r.person_id), CANCEL_REASONS[0], async () => {
            await loadData();
            draw();
          });
        }},
        { label: 'Додати статус «Закінчення навчання»', min: 1, onClick: sel => openGraduationModal(sel) }
      ]
    });

    workspace.replaceChildren(titleEl, stepper, searchBar, table);
    bindPersonLinks(workspace, { onRefresh: async () => { await loadData(); draw(); } });

    workspace.querySelectorAll('.btn-open-stu').forEach(btn => {
      btn.addEventListener('click', e => {
        e.preventDefault();
        const st = students.find(x => String(x.id) === btn.dataset.stuId);
        if (st) openStudentCardModal(st);
      });
    });

    const input = searchBar.querySelector('#stu-search');
    input.addEventListener('input', e => {
      searchQuery = e.target.value;
      const pos = input.selectionStart;
      draw();
      const next = workspace.querySelector('#stu-search');
      if (next) { next.focus(); next.setSelectionRange(pos, pos); }
    });
    searchBar.querySelector('#stu-group-filter').addEventListener('change', e => {
      groupFilter = e.target.value;
      draw();
    });
    searchBar.querySelector('#btn-stu-clear').addEventListener('click', () => {
      searchQuery = '';
      groupFilter = 'ALL';
      draw();
    });
  }

  await loadData();
  draw();
}

/**
 * Підмодуль 2. «Формування навчальних груп (потоків)» (#study-groups)
 */
export async function renderStudyGroupsModule(workspace) {
  const pageTitle = 'Формування навчальних груп (потоків)';
  let groups = [];
  let students = [];
  let persons = [];
  let apps = [];
  let studyPlans = [];

  async function loadData() {
    const [gData, sRes, pRes, aRes, spRes] = await Promise.all([
      safeFetchTable('study_groups', 'id', false),
      supabase.from('students_pv').select('*').order('id', { ascending: false }),
      supabase.from('physical_persons').select('*').order('last_name'),
      supabase.from('applications').select('*'),
      supabase.from('study_plans').select('*').order('plan_name')
    ]);
    groups = gData;
    students = sRes.data || [];
    persons = pRes.data || [];
    apps = aRes.data || [];
    studyPlans = spRes.data || [];
  }

  function countActiveInGroup(groupCode) {
    return students.filter(s => s.status === 'Навчається' && s.group_code === groupCode).length;
  }

  function openGroupFormModal(row = null) {
    const spOpts = studyPlans.map(sp =>
      `<option value="${escapeHtml(sp.id)}" ${Number(row?.study_plan_id) === Number(sp.id) ? 'selected' : ''}>${escapeHtml(sp.plan_name)}</option>`
    ).join('');
    const subjOpts = FOURTH_SUBJECTS.map(s =>
      `<option value="${s}" ${row?.elective_subject === s ? 'selected' : ''}>${s}</option>`
    ).join('');
    const langOpts = FOREIGN_LANGUAGES.map(l =>
      `<option value="${l}" ${row?.elective_lang_detail === l ? 'selected' : ''}>${l}</option>`
    ).join('');

    const modal = openModal({
      title: row ? `Редагувати групу (ID: ${row.id})` : 'Створити навчальну групу',
      primaryBtnText: 'ЗБЕРЕГТИ',
      wide: true,
      bodyHtml: `
        <div class="form-grid">
          <label class="field">Шифр групи *<input name="group_code" value="${escapeHtml(row?.group_code || '')}" placeholder="ПВ-2026-Д1"></label>
          <label class="field">Назва потоку / групи *<input name="group_name" value="${escapeHtml(row?.group_name || '')}" placeholder="Денний потік (Історія України)"></label>
          <label class="field">Форма навчання *
            <select name="study_form">
              <option value="Денна" ${row?.study_form === 'Денна' ? 'selected' : ''}>Денна</option>
              <option value="Дистанційна" ${row?.study_form === 'Дистанційна' ? 'selected' : ''}>Дистанційна</option>
            </select>
          </label>
          <label class="field">Освітня програма
            <select name="study_plan_id">${spOpts}</select>
          </label>
          <label class="field">4-й предмет на вибір *
            <select name="elective_subject">${subjOpts}</select>
          </label>
          <label class="field" id="grp-lang-wrap" style="display:${row?.elective_subject === 'Іноземна мова' ? 'block' : 'none'};">Деталізація іноземної мови
            <select name="elective_lang_detail">${langOpts}</select>
          </label>
          <label class="field">Ліміт місць<input type="number" name="max_students" value="${escapeHtml(row?.max_students || 30)}"></label>
        </div>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const val = name => m.querySelector(`[name="${name}"]`)?.value.trim() || '';
        const group_code = val('group_code');
        const group_name = val('group_name');
        const elective_subject = val('elective_subject');
        if (!group_code || !group_name) {
          m.querySelector('.error').textContent = 'Вкажіть шифр та назву навчальної групи.';
          return false;
        }
        const payload = {
          group_code,
          group_name,
          study_form: val('study_form'),
          study_plan_id: Number(val('study_plan_id')) || null,
          elective_subject,
          elective_lang_detail: elective_subject === 'Іноземна мова' ? val('elective_lang_detail') : null,
          max_students: Number(val('max_students')) || 30
        };
        if (row) {
          await updateRow('study_groups', row.id, payload);
          await logAudit('study_groups', 'UPDATE_GROUP', row.id, `Оновлено групу ${group_code}`);
        } else {
          const created = await insertRow('study_groups', payload);
          await logAudit('study_groups', 'CREATE_GROUP', created.id, `Створено групу ${group_code}`);
        }
        await loadData();
        draw();
      }
    });

    const subjSel = modal.querySelector('[name="elective_subject"]');
    const langWrap = modal.querySelector('#grp-lang-wrap');
    subjSel.addEventListener('change', () => {
      langWrap.style.display = subjSel.value === 'Іноземна мова' ? 'block' : 'none';
    });
  }

  function openEnrollIntoGroupModal(selectedStudents) {
    if (!groups.length) {
      alert('Спершу створіть хоча б одну навчальну групу у верхньому блоці.');
      return;
    }
    const groupOpts = groups.map(g => {
      const cnt = countActiveInGroup(g.group_code);
      return `<option value="${escapeHtml(g.group_code)}">${escapeHtml(g.group_code)} — ${escapeHtml(g.group_name)} [${escapeHtml(g.study_form)}, ${escapeHtml(g.elective_subject || '')}] (${cnt}/${g.max_students || 30})</option>`;
    }).join('');

    openModal({
      title: `Зарахувати виділених у групу (${selectedStudents.length} слухачів)`,
      primaryBtnText: 'ЗАРАХУВАТИ В ГРУПУ',
      bodyHtml: `
        <label class="field">Оберіть цільову групу *
          <select name="group_code">${groupOpts}</select>
        </label>
        <p class="error"></p>
      `,
      async onPrimaryClick(m) {
        const group_code = m.querySelector('[name="group_code"]').value;
        for (const s of selectedStudents) {
          await updateRow('students_pv', s.id, { group_code });
          await logAudit('study_groups', 'ENROLL_TO_GROUP', s.id, `Слухача ID ${s.id} зараховано у групу ${group_code}`);
        }
        await loadData();
        draw();
      }
    });
  }

  function draw() {
    const pMap = new Map(persons.map(p => [p.id, p]));
    const spMap = new Map(studyPlans.map(sp => [sp.id, sp.plan_name]));
    const appMap = new Map(apps.map(a => [a.id, a]));

    const titleEl = document.createElement('h2');
    titleEl.className = 'page-title';
    titleEl.textContent = pageTitle;

    // Верхній блок — Реєстр навчальних груп
    const groupsTable = renderEdeboTable({
      title: 'Реєстр навчальних груп',
      columns: [
        { key: 'id', label: 'ID' },
        { key: 'group_code', label: 'Шифр групи' },
        { key: 'group_name', label: 'Назва потоку/групи' },
        { key: 'study_form', label: 'Форма навчання' },
        { key: 'elective_subject', label: '4-й предмет на вибір', render: r =>
          escapeHtml(r.elective_subject === 'Іноземна мова' && r.elective_lang_detail ? `${r.elective_subject} (${r.elective_lang_detail})` : (r.elective_subject || '—')) },
        { key: 'study_plan_id', label: 'Освітня програма', render: r => escapeHtml(spMap.get(r.study_plan_id) || '—') },
        { key: 'capacity', label: 'Зараховано / Ліміт', render: r => `${countActiveInGroup(r.group_code)} / ${r.max_students || 30}` }
      ],
      rows: groups,
      hideInactive: false,
      actions: [
        { label: 'Створити навчальну групу', onClick: () => openGroupFormModal() },
        { label: 'Редагувати групу', min: 1, max: 1, onClick: ([g]) => openGroupFormModal(g) },
        { label: 'Видалити порожню групу', min: 1, max: 1, onClick: ([g]) => {
          const cnt = countActiveInGroup(g.group_code);
          if (cnt > 0) {
            alert(`Заборонено видалення: у групі «${g.group_code}» є активні слухачі (${cnt} осіб).`);
            return;
          }
          openModal({
            title: 'Видалення навчальної групи',
            primaryBtnText: 'ВИДАЛИТИ',
            bodyHtml: `<p>Ви дійсно бажаєте видалити порожню групу <b>${escapeHtml(g.group_code)}</b>?</p>`,
            async onPrimaryClick() {
              await deleteRow('study_groups', g.id);
              await logAudit('study_groups', 'DELETE_GROUP', g.id, `Видалено групу ${g.group_code}`);
              await loadData();
              draw();
            }
          });
        }}
      ]
    });

    // Нижній блок — Нерозподілені слухачі
    const unassigned = students.filter(s => s.status === 'Навчається' && !s.group_code);
    const subTitle = document.createElement('h3');
    subTitle.className = 'page-title';
    subTitle.style.marginTop = '12px';
    subTitle.textContent = `Комплектування контингентом — нерозподілені слухачі (${unassigned.length})`;

    const unassignedTable = renderEdeboTable({
      title: 'Нерозподілені слухачі',
      columns: [
        { key: 'id', label: 'ID картки' },
        { key: 'full_name', label: 'ПІБ слухача', render: r =>
          `<button type="button" class="person-link" data-person-id="${escapeHtml(r.person_id)}">${escapeHtml(personName(pMap.get(r.person_id)))}</button>` },
        { key: 'study_form', label: 'Форма підготовки' },
        { key: 'elective', label: '4-й предмет (із заяви)', render: r => escapeHtml(formatSubject(appMap.get(r.application_id))) },
        { key: 'study_plan_id', label: 'Освітня програма', render: r => escapeHtml(spMap.get(r.study_plan_id) || '—') },
        { key: 'category_code', label: 'Кат.' }
      ],
      rows: unassigned,
      hideInactive: false,
      actions: [
        { label: 'Зарахувати виділених у групу', min: 1, onClick: sel => openEnrollIntoGroupModal(sel) }
      ]
    });

    workspace.replaceChildren(titleEl, groupsTable, subTitle, unassignedTable);
    bindPersonLinks(workspace, { onRefresh: async () => { await loadData(); draw(); } });
  }

  await loadData();
  draw();
}

/**
 * Підмодуль 3. «Контроль 10-денного строку початку навчання» (#attendance-control)
 */
export async function renderAttendanceControlModule(workspace) {
  const pageTitle = 'Контроль 10-денного строку початку навчання';
  let students = [];
  let persons = [];

  async function loadData() {
    const [sRes, pRes] = await Promise.all([
      supabase.from('students_pv').select('*').order('study_start_date', { ascending: true }),
      supabase.from('physical_persons').select('*')
    ]);
    if (sRes.error) throw sRes.error;
    students = sRes.data || [];
    persons = pRes.data || [];
  }

  function draw() {
    const pMap = new Map(persons.map(p => [p.id, p]));
    const pending = students.filter(s => s.status === 'Навчається' && s.actual_attendance_started !== true);

    const titleEl = document.createElement('h2');
    titleEl.className = 'page-title';
    titleEl.textContent = pageTitle;

    const note = document.createElement('div');
    note.className = 'info-note';
    note.style.margin = '4px 0';
    note.innerHTML = 'Моніторинг виконання <b>Постанови КМУ № 1628</b>: слухачі у статусі «Навчається», для яких ще не підтверджено фактичний початок занять.';

    const table = renderEdeboTable({
      title: pageTitle,
      columns: [
        { key: 'id', label: 'ID картки' },
        { key: 'full_name', label: 'ПІБ слухача', render: r =>
          `<button type="button" class="person-link" data-person-id="${escapeHtml(r.person_id)}">${escapeHtml(personName(pMap.get(r.person_id)))}</button>` },
        { key: 'group_code', label: 'Навчальна група', render: r =>
          r.group_code ? escapeHtml(r.group_code) : '<span style="color:#d32f2f;">— не призначено</span>' },
        { key: 'study_form', label: 'Форма навчання' },
        { key: 'study_start_date', label: 'Дата старту навчання', render: r => escapeHtml(formatDateUA(r.study_start_date)) },
        { key: 'days_passed', label: 'Минуло днів', render: r => escapeHtml(calcDaysSince(r.study_start_date)) },
        { key: 'days_left', label: 'Залишок строку', render: r => {
          const days = calcDaysSince(r.study_start_date);
          if (days <= 10) {
            return `<span class="badge-pending">⏳ Залишилось ${10 - days} дн.</span>`;
          }
          return `<span class="badge-invalid">⚠ ПРОСТРОЧЕНО (+${days - 10} дн.)</span>`;
        }},
        { key: 'phone', label: 'Телефон', render: r => escapeHtml(pMap.get(r.person_id)?.phone || '—') }
      ],
      rows: pending,
      hideInactive: false,
      actions: [
        { label: 'Підтвердити початок занять (зняти з контролю)', min: 1, onClick: sel => {
          const today = new Date().toISOString().slice(0, 10);
          openModal({
            title: `Підтвердити початок занять (${sel.length} слухачів)`,
            primaryBtnText: 'ПІДТВЕРДИТИ',
            bodyHtml: `<label class="field">Дата фактичного початку занять *<input type="date" name="dt" value="${today}"></label>`,
            async onPrimaryClick(m) {
              const dt = m.querySelector('[name="dt"]').value;
              for (const s of sel) {
                await updateRow('students_pv', s.id, {
                  actual_attendance_started: true,
                  attendance_started_date: dt
                });
                await addStatusHistory({
                  student_id: s.id,
                  status: 'Початок занять підтверджено',
                  event_date: dt,
                  notes: 'Знято з контролю 10-денного строку'
                });
                await logAudit('attendance_control', 'CONFIRM_ATTENDANCE', s.id, `Підтверджено початок занять з ${dt}`);
              }
              await loadData();
              draw();
            }
          });
        }},
        { label: 'Скасувати наказ про зарахування через непочаток занять (КЕП)', min: 1, max: 1, onClick: ([r]) => {
          openCancelEnrollmentModal(
            r,
            pMap.get(r.person_id),
            CANCEL_REASONS[0],
            async () => { await loadData(); draw(); }
          );
        }}
      ]
    });

    workspace.replaceChildren(titleEl, note, table);
    bindPersonLinks(workspace, { onRefresh: async () => { await loadData(); draw(); } });
  }

  await loadData();
  draw();
}
